import { createServer, type IncomingMessage } from 'node:http';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoardError, HTML_TYPE, MARKDOWN_TYPE, MAX_ASSET_BYTES } from '../domain/board.ts';
import { maxAppStorageBytes } from '../domain/html-app.ts';
import { htmlApp, htmlAppHeaders, readAppStorage, writeAppStorage } from './html-app.ts';
import { addMarks, readMarks } from './message-marks.ts';
import { dataAddress, htmlPreview, htmlPreviewPolicy, type InlineImages } from './html-preview.ts';
import type { ProjectStore } from './store.ts';
import { AGENT_TOOLS, callAgentTool } from './agent.ts';
import { AgentSessions, type AgentAdapter } from './agent-sessions.ts';

/** Reads a request body, or returns undefined once it exceeds `maxBytes`. */
async function readRequestBody(request: IncomingMessage, maxBytes: number): Promise<Buffer | undefined> {
  const body: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) break;
    body.push(chunk);
  }
  if (size <= maxBytes) return Buffer.concat(body, size);
  // Drain the remaining upload without buffering it so the 413 can reach the client.
  request.resume();
  return undefined;
}
export const clientDirectory = fileURLToPath(new URL('../../dist/client/', import.meta.url));
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
/** A download header naming the file as saved on the board, with a plain-ASCII fallback for old clients. */
const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
const BROWSER_COOKIE = 'frames_browser';
const MAX_HEADER_BYTES = 256 * 1024;
/** The messages each browser marks for itself: those it cleared from view and the mentions it read. */
const MESSAGE_MARKS = {
  '/api/cleared': { mark: 'cleared-messages', tooMany: 'Too many messages to clear at once.', unreadable: 'List the messages to clear.' },
  '/api/read-mentions': { mark: 'read-mentions', tooMany: 'Too many mentions to mark as read at once.', unreadable: 'List the mentions you read.' },
} as const;
const browserToken = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** Whether an `Authorization` header carries the agent secret. Without a secret, no agent call is accepted. */
function authorizedAgent(header: string | undefined, secret: string | undefined) {
  if (!secret || !header?.startsWith('Bearer ')) return false;
  return timingSafeEqual(createHash('sha256').update(header.slice(7)).digest(), createHash('sha256').update(secret).digest());
}
export function createBoardServer(store: ProjectStore, instanceId: string, directory = clientDirectory, agentSecret?: string, adapter?: AgentAdapter, sharing: { publicOrigin?: string } = {}) {
  // Cookies are scoped to the hostname, so restarting on another port keeps attribution. One browser-wide cookie serves
  // every board; the board-specific cookie that earlier versions set still wins, so people who joined keep their identity.
  const boardCookie = `frames_${digest(store.boardId)}`;
  const tasks = adapter && new AgentSessions(store, adapter);
  /** The pictures a card attached for its HTML, read as `data:` addresses for the page that shows it. */
  const cardImages = async (objectId: string, assetId: string): Promise<InlineImages> => {
    const images: InlineImages = new Map();
    for (const [reference, { mediaType, file }] of await store.cardImages(objectId, assetId)) images.set(reference, dataAddress(mediaType, await readFile(file)));
    return images;
  };
  // Connected agents join the board as participants so collaborators can mention them.
  const connected = tasks?.connect() ?? Promise.resolve();
  connected.catch(() => { /* A failed agent connection must not stop the host from starting. */ });
  // Browsers still carry the old board-specific cookies, so accept far more than Node's default 16 KB of headers.
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the handler catches its own errors and answers 500.
  const server = createServer({ maxHeaderSize: MAX_HEADER_BYTES }, async (request, response) => {
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.end(JSON.stringify(body));
    };
    try {
      const address = server.address();
      const localOrigin = address && typeof address === 'object' ? `http://127.0.0.1:${address.port}` : '';
      // Share-link guests arrive through the Funnel proxy, which always adds forwarding headers and passes their Host through,
      // so a guest who rewrites Host to the local address is still remote. The host is whoever opens the local address directly.
      const forwarded = request.headers['x-forwarded-for'] !== undefined || request.headers.forwarded !== undefined;
      const remote = forwarded || Boolean(sharing.publicOrigin && request.headers.host === new URL(sharing.publicOrigin).host);
      if (remote && !sharing.publicOrigin) return reply(403, { error: 'This board is not shared.' });
      const origin = remote ? sharing.publicOrigin! : localOrigin;
      if (!remote && `http://${request.headers.host}` !== localOrigin) return reply(403, { error: 'Use the FRAMES address shown in your terminal.' });
      const host = !remote;
      const url = URL.parse(request.url ?? '/', origin);
      if (!url) return reply(404, { error: 'Not found.' });
      const cookies = request.headers.cookie?.split(';').map(cookie => cookie.trim()) ?? [];
      const cookie = (name: string) => cookies.find(value => value.startsWith(name + '='))?.slice(name.length + 1);
      const token = [cookie(boardCookie), cookie(BROWSER_COOKIE)].find(value => value && browserToken.test(value));
      const browserId = token && `browser-${digest(token)}`;
      // Whoever opens the local address is the host and saves as the Host participant, with or without a cookie. A browser that
      // saved under its own identity before is folded into Host once. A guest is only ever the participant its cookie names.
      if (host && browserId) await store.adoptHostBrowser(browserId);
      const participantId = host ? store.ownerId : browserId !== store.ownerId ? browserId : undefined;
      if (url.pathname.startsWith('/api/agent/')) {
        if (remote) return reply(403, { error: 'Agent tools are available only on the local address.' });
        if (!authorizedAgent(request.headers.authorization, agentSecret)) {
          return reply(401, { error: { code: 'unauthorized', message: 'Use the agent secret in .frames/agent-secret.' } });
        }
        if (url.pathname === '/api/agent/tools' && request.method === 'GET') return reply(200, { tools: AGENT_TOOLS });
        const dispatch = url.pathname === '/api/agent/tasks' && tasks;
        if ((url.pathname === '/api/agent/call' || dispatch) && request.method === 'POST') {
          let name = '';
          try { name = decodeURIComponent(String(request.headers['x-frames-agent'] ?? '')); } catch { /* Reported as a missing name. */ }
          const body = await readRequestBody(request, 2_000_000);
          if (!body) return reply(413, { error: { code: 'too_large', message: 'Calls can be up to 2 MB.', details: { limit: 2_000_000 } } });
          let call: unknown;
          try { call = JSON.parse(body.toString('utf8')); }
          catch { return reply(400, { error: { code: 'invalid_arguments', message: 'Send the call as JSON.' } }); }
          try {
            const result = dispatch ? dispatch.dispatch(name, call) : await callAgentTool(store, name, call);
            return reply(result.status, result.body);
          } catch {
            return reply(503, { error: { code: 'host_error', message: 'The FRAMES host could not complete the request.' } });
          }
        }
        return reply(404, { error: { code: 'unknown_endpoint', message: 'No agent endpoint at this address for this method.' } });
      }
      if (url.pathname === '/api/agent-task-progress' && request.method === 'GET') {
        if (url.searchParams.get('board') !== store.boardId) return reply(409, { error: 'This address now serves a different board.' });
        if (!tasks) {
          response.writeHead(204, { 'Cache-Control': 'no-store' });
          return response.end();
        }
        return reply(200, tasks.progress(url.searchParams.get('scope') === 'board' ? null : url.searchParams.get('object') ?? ''));
      }
      if (url.pathname === '/api/agent-settings/check') {
        if (!host) return reply(403, { error: 'Only the host can manage agents.' });
        // A check starts a process, so only the board may ask. A same-origin GET carries no Origin, so one that is sent must be ours.
        if ((request.headers.origin !== undefined && request.headers.origin !== origin) || request.headers['x-frames-board'] !== store.boardId) {
          return reply(403, { error: 'Checks must come from this board.' });
        }
        if (request.method !== 'GET') return reply(405, { error: 'Agents are checked with GET.' });
        return reply(200, await (adapter?.settings?.check(url.searchParams.get('agent') ?? '') ?? {}));
      }
      if (url.pathname === '/api/agent-settings') {
        if (!host) return reply(403, { error: 'Only the host can manage agents.' });
        // Any page open in the host's browser can send to the local address, so changes must come from the board itself.
        if (request.method !== 'GET' && (request.headers.origin !== origin || request.headers['x-frames-board'] !== store.boardId)) {
          return reply(403, { error: 'Changes must come from this board.' });
        }
        const settings = adapter?.settings;
        if (request.method === 'GET') return reply(200, settings ? await settings.read() : { agents: (adapter?.agents ?? []).map(name => ({ name })) });
        if (request.method !== 'PUT' || !settings) return reply(405, { error: 'Agent settings cannot be changed here.' });
        const body = await readRequestBody(request, 64_000);
        if (!body) return reply(413, { error: 'Send fewer agent settings.' });
        let input: unknown;
        try { input = JSON.parse(body.toString('utf8')); } catch { input = undefined; }
        const saved = await settings.update(input);
        if ('problem' in saved) return reply(400, { error: saved.problem });
        // An agent enabled or renamed just now joins the board, so collaborators can mention it.
        await tasks?.connect();
        return reply(200, saved);
      }
      // One rule for guests: a Share-link browser without its cookie has no identity, so it can read but never write.
      if (remote && !participantId && request.method !== 'GET' && request.method !== 'HEAD') {
        return reply(403, { error: 'Enable cookies in your browser to join this board.' });
      }
      // The cookie comes with the page, before a guest has chosen a name. Until the host accepts them, the only writes allowed
      // are the join itself: an icon image, then a change that names them (see `joining` below).
      const accepted = !remote || (participantId !== undefined && Object.hasOwn(store.read().participants, participantId));
      const unaccepted = !accepted && request.method !== 'GET' && request.method !== 'HEAD';
      const joinWrite = request.method === 'POST' && (url.pathname === '/api/commands' || (url.pathname === '/api/assets' && String(request.headers['content-type']).startsWith('image/')));
      if (unaccepted && !joinWrite) return reply(403, { error: 'Join the board before making changes.' });
      if (url.pathname === '/api/host' && request.method === 'GET') return reply(200, { app: 'frames', instanceId, boardId: store.boardId, publicUrl: sharing.publicOrigin && sharing.publicOrigin + '/' });
      // The participant this browser saves as; it appears on the board after its first save.
      if (url.pathname === '/api/me' && request.method === 'GET') return reply(200, { id: participantId ?? null, host });
      const marks = Object.hasOwn(MESSAGE_MARKS, url.pathname) ? MESSAGE_MARKS[url.pathname as keyof typeof MESSAGE_MARKS] : undefined;
      if (marks && request.method === 'GET') {
        return reply(200, participantId ? await readMarks({ project: store.project, boardId: store.boardId, participantId, mark: marks.mark }) : []);
      }
      if (marks && request.method === 'POST') {
        if (!participantId || request.headers.origin !== origin || request.headers['x-frames-board'] !== store.boardId) return reply(403, { error: 'Changes must come from this board.' });
        const body = await readRequestBody(request, 4_000_000);
        if (!body) return reply(413, { error: marks.tooMany });
        let ids: unknown;
        try { ids = JSON.parse(body.toString('utf8')); } catch { ids = undefined; }
        if (!Array.isArray(ids)) return reply(400, { error: marks.unreadable });
        // Only messages on the board are kept, so the file never grows past the discussions.
        const messages = new Set(store.read().discussions.flatMap(d => d.messages.map(m => m.id)));
        return reply(200, await addMarks({ project: store.project, boardId: store.boardId, participantId, mark: marks.mark }, ids.filter(id => messages.has(id))));
      }
      if (url.pathname === '/api/board' && request.method === 'GET') {
        if (url.searchParams.get('board') === store.boardId && url.searchParams.get('after') === String(store.revision)) {
          response.writeHead(204, { 'Cache-Control': 'no-store' });
          return response.end();
        }
        return reply(200, store.read());
      }
      if (url.pathname === '/api/commands' && request.method === 'POST') {
        if (request.headers.origin && request.headers.origin !== origin) return reply(403, { error: 'Changes must come from this board.' });
        const boardId = request.headers['x-frames-board'];
        if (boardId !== undefined && boardId !== store.boardId) return reply(409, { error: 'This address now serves a different board.' });
        if (!request.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'Board changes must use JSON.' });
        const body = await readRequestBody(request, 4_000_000);
        if (!body) return reply(413, { error: 'This change is too large. Save smaller changes.' });
        const change = JSON.parse(body.toString('utf8'));
        // Joining sets a name and icon, so a guest who is not on the board yet can send nothing else.
        const commands: { type?: string; participantId?: string }[] = Array.isArray(change?.commands) ? change.commands : [];
        const joins = (c: { type?: string; participantId?: string } | null) => c?.type === 'asset' || ((c?.type === 'rename' || c?.type === 'icon') && c.participantId === participantId);
        if (unaccepted && !(commands.some(c => c?.type === 'rename') && commands.every(joins))) return reply(403, { error: 'Join the board before making changes.' });
        const saved = await store.change(change, participantId);
        // Anyone with the board link can address a connected agent. A dispatch problem never fails the save.
        await tasks?.dispatchMentions(saved.createdMessages).catch(() => { /* Dispatch problems never fail the save, as the comment above says. */ });
        return reply(200, saved.board);
      }
      if (url.pathname === '/api/assets' && request.method === 'POST') {
        if (request.headers.origin && request.headers.origin !== origin) return reply(403, { error: 'Files must come from this board.' });
        const bytes = await readRequestBody(request, MAX_ASSET_BYTES);
        if (!bytes) return reply(413, { error: 'Files can be up to 25 MB.' });
        let name = 'file';
        try { name = decodeURIComponent(String(request.headers['x-frames-asset-name'] ?? 'file')); } catch { /* Keep the default name. */ }
        return reply(201, await store.addAsset(bytes, (request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(), name));
      }
      const appMatch = url.pathname.match(/^\/api\/html-apps\/([a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127})\/(\d+)\/([0-9a-f]{64})$/);
      if (appMatch) {
        const [, objectId, incarnation, assetId] = appMatch;
        const asset = store.htmlCardAsset(objectId, incarnation, assetId);
        if (!asset || !participantId) return reply(404, { error: 'Not found.' });
        const scope = { project: store.project, boardId: store.boardId, participantId, objectId, incarnation: asset.incarnation, assetId };
        if (request.method === 'GET') {
          const [source, state] = await Promise.all([readFile(asset.file), readAppStorage(scope)]);
          const rendered = htmlApp(source, state, origin, await cardImages(objectId, assetId));
          response.writeHead(200, { ...htmlAppHeaders, 'Content-Length': Buffer.byteLength(rendered) });
          return response.end(rendered);
        }
        if (request.method === 'PUT') {
          if (request.headers.origin !== origin || request.headers['x-frames-board'] !== store.boardId) return reply(403, { error: 'Changes must come from this board.' });
          const body = await readRequestBody(request, maxAppStorageBytes);
          if (!body) return reply(413, { error: 'This card reached its storage limit.' });
          await writeAppStorage(scope, Number(request.headers['x-frames-app-revision']), body);
          response.writeHead(204, { 'Cache-Control': 'no-store' });
          return response.end();
        }
      }
      const assetMatch = url.pathname.match(/^\/api\/assets\/([0-9a-f]{64})(\/preview)?$/);
      if (assetMatch && request.method === 'GET') {
        const asset = store.registeredAsset(assetMatch[1]);
        const preview = Boolean(assetMatch[2]);
        if (!asset || (preview && asset.mediaType !== HTML_TYPE)) return reply(404, { error: 'Not found.' });
        const data = await readFile(asset.file);
        if (preview) {
          const rendered = htmlPreview(data, await cardImages(url.searchParams.get('card') ?? '', assetMatch[1]));
          response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(rendered),
            'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': htmlPreviewPolicy });
          return response.end(rendered);
        }
        const contentType = asset.mediaType === HTML_TYPE ? 'application/octet-stream'
          : asset.mediaType === MARKDOWN_TYPE ? `${MARKDOWN_TYPE}; charset=utf-8` : asset.mediaType;
        const headers: Record<string, string | number> = { 'Content-Type': contentType, 'Content-Length': data.length, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" };
        if (url.searchParams.has('download')) headers['Content-Disposition'] = attachment(asset.name);
        else if (asset.mediaType === HTML_TYPE) headers['Content-Disposition'] = 'attachment';
        response.writeHead(200, headers);
        return response.end(data);
      }
      if (request.method !== 'GET' || url.pathname.startsWith('/api/')) return reply(404, { error: 'Not found.' });
      let pathname: string;
      try {
        pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      } catch (error) {
        if (error instanceof URIError) return reply(404, { error: 'Not found.' });
        throw error;
      }
      if (pathname.includes('\0')) return reply(404, { error: 'Not found.' });
      const file = resolve(directory, '.' + pathname);
      const actual = await realpath(file), root = await realpath(directory), within = relative(root, actual);
      if (within.startsWith('..') || !within || resolve(root, within) !== actual) return reply(404, { error: 'Not found.' });
      if (!(await stat(actual)).isFile()) return reply(404, { error: 'Not found.' });
      const data = await readFile(actual);
      const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf' };
      if (pathname === '/index.html' && !token) {
        response.setHeader('Set-Cookie', `${BROWSER_COOKIE}=${randomUUID()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000`);
      }
      response.writeHead(200, { 'Content-Type': `${types[extname(actual)] ?? 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'" });
      response.end(data);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return reply(404, { error: 'Not found.' });
      if (error instanceof SyntaxError) return reply(400, { error: 'The board change is not valid JSON.' });
      reply(error instanceof BoardError ? error.status : 503, { error: (error as Error).message });
    }
  });
  return Object.assign(server, { idleAgentTasks: () => tasks?.idle(), agentsConnected: () => connected });
}
