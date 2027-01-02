import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { archiveName, exportBoard } from './archive.ts';
import { BoardError, HTML_TYPE, MARKDOWN_TYPE, objectName } from '../domain/board.ts';
import { authorizedAgent, decide, joinRefusal, whereFrom } from './access.ts';
import { htmlApp, htmlAppHeaders, readAppStorage, writeAppStorage } from './html-app.ts';
import { sharedPayload } from './shared-state.ts';
import { AppFiles } from './app-files.ts';
import { boardAnswer } from './board-answer.ts';
import { Body, sendBody } from './send-body.ts';
import { addMarks, readMarks } from './message-marks.ts';
import { dataAddress, htmlPreview, htmlPreviewPolicy, type InlineImages } from './html-preview.ts';
import type { ProjectStore } from './store.ts';
import { AGENT_TOOLS, callAgentTool } from './agent.ts';
import { AgentSessions, type AgentAdapter } from './agent-sessions.ts';
import { RunRecords } from './run-records.ts';
import { HostError, HostLog } from './host-log.ts';
import { fetchLinkPreview, type LinkFetchOptions } from './link-preview.ts';
import { isLinkAddress } from '../domain/link.ts';
import { ICON_TOO_LARGE, iconAssetProblem } from '../domain/participant-icons.ts';
import { EMBED_ORIGINS } from '../domain/link-embed.ts';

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
/** The JSON a caller sent, or a refusal saying `problem`. A file of the host's own that does not parse is the host's failure, not the caller's. */
function parseBody(body: Buffer, problem: string) {
  try { return JSON.parse(body.toString('utf8')); } catch { throw new BoardError(problem); }
}
export const clientDirectory = fileURLToPath(new URL('../../dist/client/', import.meta.url));
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
/** A download header naming the file as saved on the board, with a plain-ASCII fallback for old clients. */
const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`;
const BROWSER_COOKIE = 'frames_browser';
const MAX_HEADER_BYTES = 256 * 1024;
/** How long a board poll that has heard all the news may wait for more before the host answers that there is none. */
const HOLD_MS = 5000;
/**
 * How many polls of one browser the host holds at a time. A browser opens six connections to one address, shared by all its
 * tabs: the rest stay free for saves and files, and tabs past this are answered at once and ask again after a pause.
 */
const MAX_HELD_PER_BROWSER = 4;
/** The messages each browser marks for itself: those it cleared from view and the mentions it read. */
const MESSAGE_MARKS = {
  '/api/cleared': { mark: 'cleared-messages', tooMany: 'Too many messages to clear at once.', unreadable: 'List the messages to clear.' },
  '/api/read-mentions': { mark: 'read-mentions', tooMany: 'Too many mentions to mark as read at once.', unreadable: 'List the mentions you read.' },
} as const;
const browserToken = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function createBoardServer(
  store: ProjectStore, instanceId: string, directory = clientDirectory, agentSecret?: string, adapter?: AgentAdapter,
  sharing: { publicOrigin?: string | undefined } = {}, log = new HostLog(), links: LinkFetchOptions = {},
) {
  // Cookies are scoped to the hostname, so restarting on another port keeps attribution. One browser-wide cookie serves
  // every board; the board-specific cookie that earlier versions set still wins, so people who joined keep their identity.
  const boardCookie = `frames_${digest(store.boardId)}`;
  const tasks = adapter && new AgentSessions(store, adapter, log, new RunRecords(store.project, { log, secrets: agentSecret ? [agentSecret] : [] }));
  /** The pictures a card attached for its HTML, read as `data:` addresses for the page that shows it. */
  const cardImages = async (objectId: string, assetId: string): Promise<InlineImages> => {
    const images: InlineImages = new Map();
    for (const [reference, { mediaType, file }] of await store.cardImages(objectId, assetId)) images.set(reference, dataAddress(mediaType, await readFile(file)));
    return images;
  };
  const appFiles = new AppFiles();
  /**
   * Keeps a request open while `same` says there is nothing new to tell, for at most `HOLD_MS`. It looks again each time the host
   * has news, and at `next`, when something changes by itself. False when the browser went away meanwhile.
   */
  const held = new Map<string, number>();
  const hold = async (response: ServerResponse, holder: string, same: () => boolean, next: () => number | undefined = () => undefined) => {
    const count = held.get(holder) ?? 0;
    if (count >= MAX_HELD_PER_BROWSER) return true;
    held.set(holder, count + 1);
    const gone = new AbortController(), leave = () => { gone.abort(); };
    response.once('close', leave);
    const until = Date.now() + HOLD_MS;
    try {
      do await store.news.next(Math.min(until, next() ?? Infinity) - Date.now(), gone.signal);
      while (!gone.signal.aborted && Date.now() < until && same());
    } finally {
      response.off('close', leave);
      const left = held.get(holder)! - 1;
      if (left) held.set(holder, left); else held.delete(holder);
    }
    return !gone.signal.aborted;
  };
  /** What every answer to the board poll tells a browser in its headers, and a short name for all of it with the board's revision. */
  const boardNews = () => {
    const headers: Record<string, string> = {};
    const online = store.members.onlineIds();
    if (online.length) headers['X-Frames-Online'] = encodeURIComponent(JSON.stringify(online));
    const past = store.members.removedIds();
    if (past.length) headers['X-Frames-Past'] = encodeURIComponent(JSON.stringify(past));
    // The agents people can mention and the runs everyone may see, on the poll every browser already makes: an idle board adds no request.
    const agents = tasks?.agentNames() ?? [], runs = tasks?.visibleRuns() ?? [], badges = tasks?.visibleBadges() ?? [];
    if (agents.length || runs.length || badges.length) headers['X-Frames-Agents'] = encodeURIComponent(JSON.stringify({ agents, ...runs.length ? { runs } : {}, ...badges.length ? { badges } : {} }));
    const effect = store.effects.current();
    if (effect) headers['X-Frames-Effect'] = encodeURIComponent(JSON.stringify(effect));
    // Any board change may rename or admit someone a running card shows, so the version moves with the board too.
    headers['X-Frames-Shared'] = `${store.shared.version}.${store.revision}`;
    headers['X-Frames-Debates'] = tasks?.debates.signature() ?? '0';
    if (sharing.publicOrigin) headers['X-Frames-Public'] = sharing.publicOrigin + '/';
    return { headers, id: digest(JSON.stringify([store.boardId, store.revision, headers])).slice(0, 16) };
  };
  // Connected agents join the board as participants so collaborators can mention them.
  const connected = tasks?.connect() ?? Promise.resolve();
  // A failed agent connection must not stop the host from starting; it is logged instead.
  connected.catch((error: unknown) => { log.error('connecting the agents to the board', error); });
  // Browsers still carry the old board-specific cookies, so accept far more than Node's default 16 KB of headers.
  // eslint-disable-next-line @typescript-eslint/no-misused-promises -- the handler catches its own errors and answers 500.
  const server = createServer({ maxHeaderSize: MAX_HEADER_BYTES }, async (request, response) => {
    const reply = (status: number, body: unknown) => sendBody(request, response, status, JSON_HEADERS, new Body(JSON.stringify(body)));
    let routeId = 'a request';
    try {
      const address = server.address();
      const localOrigin = address && typeof address === 'object' ? `http://127.0.0.1:${address.port}` : '';
      const where = whereFrom(request.headers, localOrigin, sharing.publicOrigin);
      if ('status' in where) return reply(where.status, where.body);
      const { remote, origin } = where;
      const host = !remote;
      const url = URL.parse(request.url ?? '/', origin);
      if (!url) return reply(404, { error: 'Not found.' });
      const cookies = request.headers.cookie?.split(';').map(cookie => cookie.trim()) ?? [];
      const cookie = (name: string) => cookies.find(value => value.startsWith(name + '='))?.slice(name.length + 1);
      const token = [cookie(boardCookie), cookie(BROWSER_COOKIE)].find(value => value && browserToken.test(value));
      const browserId = token && `browser-${digest(token)}`;
      // The local address saves as Host. Keep a browser's earlier participant when a debate needs it to identify an asker or voter.
      if (host && browserId && Object.hasOwn(store.participants, browserId)) {
        await store.adoptHostBrowser(browserId, () => !tasks?.debates.keepsParticipant(browserId));
      }
      const participantId = host ? store.ownerId : browserId !== store.ownerId ? browserId : undefined;
      const joined = !remote || (participantId !== undefined && Object.hasOwn(store.participants, participantId));
      const boardHeader = request.headers['x-frames-board'];
      // Who may call this address, and from where, is decided in access.ts; below, a route only does its work.
      const decision = decide(
        { method: request.method ?? 'GET', pathname: url.pathname, origin: request.headers.origin, boardHeader: typeof boardHeader === 'string' ? boardHeader : undefined, contentType: request.headers['content-type'], ownOrigin: origin, boardId: store.boardId },
        { remote, host, participantId, joined, agent: authorizedAgent(request.headers.authorization, agentSecret) },
      );
      if ('status' in decision) return reply(decision.status, decision.body);
      const { route, match } = decision;
      routeId = route.id;
      switch (route.id) {
        case 'effects':
        case 'html-app-effect': {
          const cardId = match?.at(1);
          if (cardId && !store.htmlCardAsset(cardId, match!.at(2)!, match!.at(3)!)) return reply(404, { error: 'Not found.' });
          const bytes = await readRequestBody(request, route.body!);
          if (!bytes) return reply(413, { error: 'This effect request is too large.' });
          let body: unknown;
          try { body = JSON.parse(bytes.toString('utf8')); } catch { /* Refused below. */ }
          const kind = (body as { kind?: unknown } | null)?.kind;
          if (kind !== 'confetti' && kind !== 'rain') return reply(400, { error: 'Choose confetti or rain.' });
          const board = store.peek(), object = cardId ? board.objects.find(item => item.id === cardId) : undefined;
          const card = object ? objectName(board, object).slice(0, 120) : undefined;
          return reply(200, store.effects.play(kind, store.participants[participantId!]!.name, card, cardId));
        }
        case 'link-preview': {
          const bytes = await readRequestBody(request, route.body!);
          let body: unknown;
          try { body = JSON.parse((bytes ?? Buffer.alloc(0)).toString('utf8')); } catch { /* Refused below. */ }
          const address = (body as { url?: unknown } | null)?.url;
          if (!bytes) return reply(413, { error: 'This link is too long.' });
          if (!isLinkAddress(address)) return reply(400, { error: 'Enter a web address that starts with http:// or https://.' });
          return reply(200, await fetchLinkPreview(address, (data, mediaType, name) => store.addAsset(data, mediaType, name), links));
        }
        case 'health': return reply(200, { lastError: log.lastError ?? null, failedSaves: log.failedSaves, agentQueue: tasks?.queue() ?? { queued: 0, active: 0 } });
        case 'agent-tools': return reply(200, { tools: AGENT_TOOLS });
        case 'agent-call':
        case 'agent-tasks': {
          const dispatch = route.id === 'agent-tasks' && tasks;
          if (route.id === 'agent-tasks' && !dispatch) break;
          let name = '';
          try { name = decodeURIComponent(String(request.headers['x-frames-agent'] ?? '')); } catch { /* Reported as a missing name. */ }
          const body = await readRequestBody(request, route.body!);
          if (!body) return reply(413, { error: { code: 'too_large', message: 'Calls can be up to 2 MB.', details: { limit: route.body } } });
          let call: unknown;
          try { call = JSON.parse(body.toString('utf8')); }
          catch { return reply(400, { error: { code: 'invalid_arguments', message: 'Send the call as JSON.' } }); }
          try {
            const result = dispatch ? dispatch.dispatch(name, call) : await (tasks?.call(name, call) ?? callAgentTool(store, name, call));
            return reply(result.status, result.body);
          } catch (error) {
            log.error('answering an agent call', error);
            return reply(503, { error: { code: 'host_error', message: 'The FRAMES host could not complete the request.' } });
          }
        }
        case 'agent-other': break;
        case 'debates': return reply(200, { signature: tasks?.debates.signature() ?? '0', debates: tasks?.debates.views() ?? [] });
        case 'debate-act': {
          if (!tasks) break;
          const [, id, action] = match!;
          if (!participantId) return reply(403, { error: 'Join the board first.' });
          let body: unknown;
          const bytes = await readRequestBody(request, route.body!);
          if (!bytes) return reply(413, { error: 'This request is too large.' });
          try { body = JSON.parse(bytes.toString('utf8')); } catch { /* A vote without a side is refused below. */ }
          const side = (body as { side?: unknown } | null)?.side;
          const answer = action === 'vote' ? await tasks.debates.vote(id!, participantId, side) : action === 'end' ? await tasks.debates.end(id!, participantId) : await tasks.debates.stop(id!, participantId);
          return 'error' in answer ? reply(answer.status, { error: answer.error }) : reply(200, answer);
        }
        case 'task-progress': {
          if (url.searchParams.get('board') !== store.boardId) return reply(409, { error: 'This address now serves a different board.' });
          if (!tasks) {
            response.writeHead(204, { 'Cache-Control': 'no-store' });
            return response.end();
          }
          return reply(200, tasks.progress(url.searchParams.get('scope') === 'board' ? null : url.searchParams.get('object') ?? ''));
        }
        case 'check': return reply(200, await (adapter?.settings?.check(url.searchParams.get('agent') ?? '') ?? {}));
        case 'check-other': return reply(405, { error: 'Agents are checked with GET.' });
        case 'connectors': return reply(200, await (adapter?.settings?.connectors(url.searchParams.get('agent') ?? '', { refresh: url.searchParams.get('refresh') === '1' }) ?? { connectors: [] }));
        case 'connectors-other': return reply(405, { error: 'Connectors are listed with GET.' });
        case 'settings': return reply(200, adapter?.settings ? await adapter.settings.read() : { agents: (adapter?.agents ?? []).map(name => ({ name })) });
        case 'settings-other': return reply(405, { error: 'Agent settings cannot be changed here.' });
        case 'settings-save': {
          const settings = adapter?.settings;
          if (!settings) return reply(405, { error: 'Agent settings cannot be changed here.' });
          const body = await readRequestBody(request, route.body!);
          if (!body) return reply(413, { error: 'Send fewer agent settings.' });
          let input: unknown;
          try { input = JSON.parse(body.toString('utf8')); } catch { input = undefined; }
          const saved = await settings.update(input);
          if ('problem' in saved) return reply(400, { error: saved.problem });
          // An agent turned off or renamed leaves the names every open board offers to mention.
          store.news.changed();
          // An agent enabled or renamed just now joins the board, so collaborators can mention it.
          await tasks?.connect();
          return reply(200, saved);
        }
        case 'host': return reply(200, { app: 'frames', instanceId, boardId: store.boardId, publicUrl: sharing.publicOrigin && sharing.publicOrigin + '/' });
        // The participant this browser saves as; it appears on the board after its first save.
        case 'me': return reply(200, { id: participantId ?? null, host });
        case 'marks-read': {
          const marks = MESSAGE_MARKS[url.pathname as keyof typeof MESSAGE_MARKS];
          return reply(200, participantId ? await readMarks({ project: store.project, boardId: store.boardId, participantId, mark: marks.mark }) : []);
        }
        case 'marks-add': {
          const marks = MESSAGE_MARKS[url.pathname as keyof typeof MESSAGE_MARKS];
          const body = await readRequestBody(request, route.body!);
          if (!body) return reply(413, { error: marks.tooMany });
          let ids: unknown;
          try { ids = JSON.parse(body.toString('utf8')); } catch { ids = undefined; }
          if (!Array.isArray(ids)) return reply(400, { error: marks.unreadable });
          // Only messages on the board are kept, so the file never grows past the discussions.
          const messages = new Set(store.peek().discussions.flatMap(d => d.messages.map(m => m.id)));
          return reply(200, await addMarks({ project: store.project, boardId: store.boardId, participantId: participantId!, mark: marks.mark }, ids.filter(id => messages.has(id))));
        }
        case 'members': return reply(200, store.members.view(store.read()));
        case 'members-remove': {
          const bytes = await readRequestBody(request, route.body!);
          if (!bytes) return reply(413, { error: 'Remove fewer members at once.' });
          let body: unknown;
          try { body = JSON.parse(bytes.toString('utf8')); } catch { /* Refused below. */ }
          const ids = (body as { ids?: unknown } | null)?.ids;
          if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) return reply(400, { error: 'List the members to remove.' });
          const outcome = await store.members.remove(ids, store.peek());
          return reply(200, { ...outcome, ...store.members.view(store.peek()) });
        }
        case 'board': {
          // The poll every open board already makes says who is connected. Whoever removed them, a guest whose board asks again is a member again.
          if (remote && participantId && Object.hasOwn(store.participants, participantId)) store.members.polled(participantId);
          // Only an open board says which board and revision it has: a script reading the board is not the Host looking at it.
          else if (host && url.searchParams.get('board') === store.boardId && url.searchParams.has('after')) store.members.hostPolled(store.ownerId);
          const current = () => url.searchParams.get('board') === store.boardId && url.searchParams.get('after') === String(store.revision);
          let news = boardNews();
          // A board that has heard the latest news waits here until there is more, instead of asking again and again.
          const heard = url.searchParams.get('news');
          if (heard !== null && heard === news.id && current()) {
            const stayed = await hold(response, browserId ?? request.socket.remoteAddress ?? '', () => { news = boardNews(); return news.id === heard && current(); }, () => Math.min(tasks?.nextBadgeChange() ?? Infinity, store.members.nextChange() ?? Infinity, store.effects.nextChange() ?? Infinity));
            if (!stayed) return;
          }
          for (const [name, value] of Object.entries(news.headers)) response.setHeader(name, value);
          response.setHeader('X-Frames-News', news.id);
          if (current()) {
            response.writeHead(204, { 'Cache-Control': 'no-store' });
            return response.end();
          }
          return await sendBody(request, response, 200, JSON_HEADERS, boardAnswer(store.peek(), url.searchParams.get('history') ?? ''));
        }
        case 'export': {
          const board = store.read();
          const archive = await exportBoard(board, asset => store.registeredAsset(asset.id)!.file,
            store.project, () => ({ id: store.boardId, revision: store.revision }));
          response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': attachment(archiveName(board.title)), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          // A file that goes missing mid-download ends the connection, so the browser reports a failed download instead of keeping a cut-short archive.
          return pipeline(Readable.from(archive), response).catch((error: unknown) => { log.error('exporting the board', error); });
        }
        case 'commands': {
          if (boardHeader !== undefined && boardHeader !== store.boardId) return reply(409, { error: 'This address now serves a different board.' });
          if (!request.headers['content-type']?.startsWith('application/json')) return reply(415, { error: 'Board changes must use JSON.' });
          const body = await readRequestBody(request, route.body!);
          if (!body) return reply(413, { error: 'This change is too large. Save smaller changes.' });
          const change = parseBody(body, 'The board change is not valid JSON.');
          const commands: ({ type?: string; participantId?: string } | null)[] = Array.isArray(change?.commands) ? change.commands : [];
          const notJoining = !joined && joinRefusal(commands, participantId);
          if (notJoining) return reply(notJoining.status, notJoining.body);
          const saved = await store.change(change, participantId, undefined, tasks?.journalMentions);
          // Anyone with the board link can address a connected agent. A dispatch problem never fails the save.
          await tasks?.dispatchMentions(saved.createdMessages).catch((error: unknown) => { log.error('starting agents for the saved mentions', error, { opaque: true }); });
          let mark = '';
          try { mark = decodeURIComponent(String(request.headers['x-frames-history'] ?? '')); } catch { /* Answered with the whole board. */ }
          return await sendBody(request, response, 200, JSON_HEADERS, boardAnswer(saved.board, mark));
        }
        case 'assets-add': {
          const bytes = await readRequestBody(request, joined ? route.body! : route.unjoinedBody!);
          if (!bytes) return reply(413, { error: joined ? 'Files can be up to 25 MB.' : ICON_TOO_LARGE });
          const mediaType = (request.headers['content-type'] ?? '').split(';', 1).join('').trim().toLowerCase();
          // Until a guest joins, the only file they need is their icon.
          const problem = joined ? undefined : iconAssetProblem({ mediaType, size: bytes.length });
          if (problem) return reply(415, { error: problem });
          let name = 'file';
          try { name = decodeURIComponent(String(request.headers['x-frames-asset-name'] ?? 'file')); } catch { /* Keep the default name. */ }
          return reply(201, await (joined ? store.addAsset(bytes, mediaType, name) : store.addJoinIcon(participantId!, bytes, mediaType, name)));
        }
        case 'html-app':
        case 'html-app-save':
        case 'html-app-shared':
        case 'html-app-shared-write': {
          const objectId = match?.at(1), incarnation = match?.at(2), assetId = match?.at(3);
          if (objectId === undefined || incarnation === undefined || assetId === undefined) return reply(404, { error: 'Not found.' });
          const asset = store.htmlCardAsset(objectId, incarnation, assetId);
          if (!asset) return reply(404, { error: 'Not found.' });
          const card = { objectId, incarnation: asset.incarnation };
          const shared = (view: Awaited<ReturnType<typeof store.shared.read>>) => sharedPayload(view, store.participants, participantId, joined, instanceId);
          if (route.id === 'html-app-shared') {
            const view = await store.shared.read(card);
            if (url.searchParams.get('after') === shared(view).tag) {
              response.writeHead(204, { 'Cache-Control': 'no-store' });
              return response.end();
            }
            return reply(200, shared(view));
          }
          if (route.id === 'html-app-shared-write') {
            const body = await readRequestBody(request, route.body!);
            if (!body) return reply(413, { error: 'A card can keep up to 64 KiB of shared data.' });
            let change: unknown;
            try { change = JSON.parse(body.toString('utf8')); } catch { /* Refused as not valid below. */ }
            return reply(200, shared(await store.shared.write(card, participantId!, change, () => store.htmlCardAsset(objectId, incarnation, assetId) !== undefined)));
          }
          const scope = { project: store.project, boardId: store.boardId, participantId: participantId!, objectId, incarnation: asset.incarnation, assetId };
          if (route.id === 'html-app') {
            const [source, state, view] = await Promise.all([readFile(asset.file), participantId ? readAppStorage(scope) : '[]', store.shared.read(card)]);
            const rendered = htmlApp(source, state, origin, await cardImages(objectId, assetId), shared(view));
            response.writeHead(200, { ...htmlAppHeaders, 'Content-Length': Buffer.byteLength(rendered) });
            return response.end(rendered);
          }
          const body = await readRequestBody(request, route.body!);
          if (!body) return reply(413, { error: 'This card reached its storage limit.' });
          await store.serialize(async () => {
            if (!Object.hasOwn(store.participants, scope.participantId)) throw new BoardError('Join the board before making changes.', 403);
            await writeAppStorage(scope, Number(request.headers['x-frames-app-revision']), body);
          });
          response.writeHead(204, { 'Cache-Control': 'no-store' });
          return response.end();
        }
        case 'asset': {
          const assetId = match?.at(1), previewPart = match?.at(2);
          if (assetId === undefined) return reply(404, { error: 'Not found.' });
          const asset = store.registeredAsset(assetId);
          const preview = Boolean(previewPart);
          if (!asset || (preview && asset.mediaType !== HTML_TYPE)) return reply(404, { error: 'Not found.' });
          const data = await readFile(asset.file);
          if (preview) {
            const rendered = htmlPreview(data, await cardImages(url.searchParams.get('card') ?? '', assetId));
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
        case 'static': {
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
          const { body, headers, isCurrent } = appFiles.of(pathname, actual, data);
          const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf' };
          if (pathname === '/index.html' && !token) {
            response.setHeader('Set-Cookie', `${BROWSER_COOKIE}=${randomUUID()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000`);
          }
          const kept = { ...headers, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self' ${EMBED_ORIGINS.join(' ')}; frame-ancestors 'none'` };
          if (isCurrent(request.headers['if-none-match'])) {
            response.writeHead(304, kept);
            return response.end();
          }
          const type = types[extname(actual)] ?? 'application/octet-stream';
          return await sendBody(request, response, 200, { 'Content-Type': `${type}; charset=utf-8`, ...kept }, body, { compress: type !== 'image/png' });
        }
        default: route.id satisfies never;
      }
      // A route that has nothing to give this call, such as a task endpoint with no agent connected.
      return reply(404, route.who === 'agent' ? { error: { code: 'unknown_endpoint', message: 'No agent endpoint at this address for this method.' } } : { error: 'Not found.' });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      const writing = request.method !== 'GET' && request.method !== 'HEAD';
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR' || code === 'ENAMETOOLONG') {
        if (writing && !log.isLogged(error)) log.error(`answering ${request.method} ${routeId}`, error);
        return reply(404, { error: 'Not found.' });
      }
      if (!(error instanceof BoardError) && !log.isLogged(error)) log.error(`answering ${request.method ?? 'GET'} ${routeId}`, error);
      // Whoever asked may be a guest, and the system's own words can hold a path on this PC. The host reads them in its log.
      if (error instanceof BoardError) return reply(error.status, { error: error.message });
      await reply(503, { error: error instanceof HostError ? error.message : 'The FRAMES host could not complete the request.' });
    }
  });
  return Object.assign(server, { idleAgentTasks: () => tasks?.idle(), agentsConnected: () => connected });
}
