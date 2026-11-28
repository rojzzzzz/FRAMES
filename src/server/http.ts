import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoardError } from '../domain/board.ts';
import type { ProjectStore } from './store.ts';

export const clientDirectory = fileURLToPath(new URL('../../dist/client/', import.meta.url));
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const browserToken = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function createBoardServer(store: ProjectStore, instanceId: string, directory = clientDirectory) {
  // Cookies are scoped to the hostname, so restarting on another port keeps attribution.
  const cookieName = `frames_${digest(store.boardId)}`;
  const server = createServer(async (request, response) => {
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); response.end(JSON.stringify(body));
    };
    try {
      const address = server.address();
      const origin = address && typeof address === 'object' ? `http://127.0.0.1:${address.port}` : '';
      if (`http://${request.headers.host}` !== origin) return reply(403, { error: 'Use the local FRAMES address shown in your terminal.' });
      const url = URL.parse(request.url ?? '/', origin);
      if (!url) return reply(404, { error: 'Not found.' });
      const token = request.headers.cookie?.split(';').map(cookie => cookie.trim())
        .find(cookie => cookie.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      const participantId = token && browserToken.test(token) ? `browser-${digest(token)}` : undefined;
      if (url.pathname === '/api/host' && request.method === 'GET') return reply(200, { app: 'frames', instanceId, boardId: store.boardId });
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
        const maxBytes = 4_000_000;
        const body: Buffer[] = [];
        let size = 0;
        for await (const chunk of request.iterator({ destroyOnReturn: false })) {
          size += chunk.length;
          if (size > maxBytes) break;
          body.push(chunk);
        }
        if (size > maxBytes) {
          // Drain the remaining upload without buffering it so the 413 can reach the client.
          request.resume();
          return reply(413, { error: 'This change is too large. Save smaller changes.' });
        }
        return reply(200, await store.change(JSON.parse(Buffer.concat(body, size).toString('utf8')), participantId));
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
      const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain', '.svg': 'image/svg+xml' };
      if (pathname === '/index.html' && !participantId) {
        response.setHeader('Set-Cookie', `${cookieName}=${randomUUID()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=34560000`);
      }
      response.writeHead(200, { 'Content-Type': `${types[extname(actual)] ?? 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'" });
      response.end(data);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return reply(404, { error: 'Not found.' });
      if (error instanceof SyntaxError) return reply(400, { error: 'The board change is not valid JSON.' });
      reply(error instanceof BoardError ? error.status : 503, { error: (error as Error).message });
    }
  });
  return server;
}
