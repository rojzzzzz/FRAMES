import { createServer, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, relative, extname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { commit, fresh, parseSnapshot, releaseTask, serializeSnapshot, startTask, undoTask, type Actor, type Snapshot } from '../src/collaboration.ts';
import type { Board } from '../src/document.ts';

export function createProofServer(initial: Board, directory = resolve('dist')) {
  let state: Snapshot = fresh(initial), generation = randomUUID();
  const streams = new Map<ServerResponse, Actor>();
  const participants = () => [...new Map([...streams.values()].map(a => [a.id, a])).values()];
  const room = () => ({ generation, state, participants: participants() });
  function broadcast() {
    const event = `data: ${JSON.stringify(room())}\n\n`;
    for (const response of streams.keys()) response.write(event);
  }
  const server = createServer(async (request, response) => {
    function json(status: number, body: unknown) {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(body));
    }
    try {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (url.pathname === '/api/state' && request.method === 'GET') return json(200, room());
      if (url.pathname === '/api/events' && request.method === 'GET') {
        const id = url.searchParams.get('id'), name = url.searchParams.get('name');
        if (!id || !name) return json(400, { error: 'Participant identity is required.' });
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        response.write(': connected\n\n');
        streams.set(response, { id, name, kind: 'human' }); broadcast();
        const heartbeat = setInterval(() => response.write(': heartbeat\n\n'), 15000);
        response.on('close', () => { clearInterval(heartbeat); streams.delete(response); broadcast(); });
        return;
      }
      if (url.pathname === '/api/export' && request.method === 'GET') {
        response.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="collaboration-proof.json"', 'Cache-Control': 'no-store' });
        response.end(serializeSnapshot(state)); return;
      }
      if (url.pathname.startsWith('/api/') && request.method === 'POST') {
        const origin = request.headers.origin;
        if (origin && origin !== `http://${request.headers.host}`) return json(403, { error: 'Cross-origin changes are not supported.' });
        request.setEncoding('utf8');
        let body = ''; for await (const chunk of request) { body += chunk; if (Buffer.byteLength(body) > 2_000_000) return json(413, { error: 'Proof document exceeds 2 MB.' }); }
        const command = JSON.parse(body);
        if (command.generation !== generation) return json(409, { error: 'This board was reopened. Refresh before editing.', ...room() });
        if (!command.actor || command.actor.kind !== 'human' || typeof command.actor.id !== 'string' || !command.actor.id || typeof command.actor.name !== 'string' || !command.actor.name || typeof command.id !== 'string' || !command.id) return json(400, { error: 'Invalid participant or command identity.' });
        const previous = state.history.find(e => e.id === command.id);
        if (previous) {
          if (previous.kind === 'edit' && previous.actor.id !== command.actor.id) return json(409, { error: 'Command identity already belongs to another participant.' });
          return json(200, { ...room(), entry: previous });
        }
        if (url.pathname === '/api/edit') {
          if (!Array.isArray(command.proposals)) return json(400, { error: 'Expected structured changes.' });
          state = commit(state, command.actor, command.proposals, { id: command.id }).state;
        } else if (url.pathname === '/api/task') {
          state = startTask(state, `task-${command.id}`, command.id, command.actor);
        } else if (url.pathname === '/api/release') {
          state = releaseTask(state, command.taskId, command.id);
        } else if (url.pathname === '/api/undo') {
          state = undoTask(state, command.taskId, command.actor, command.id);
        } else if (url.pathname === '/api/open') {
          if (command.expectedRevision !== state.revision) return json(409, { error: 'The board changed while this file was being opened.', ...room() });
          const opened = parseSnapshot(JSON.stringify(command.snapshot));
          state = opened; generation = randomUUID();
        } else return json(404, { error: 'Unknown proof operation.' });
        broadcast(); return json(200, { ...room(), entry: state.history.at(-1) });
      }
      if (request.method !== 'GET' || url.pathname.startsWith('/api/')) return json(404, { error: 'Not found.' });
      const path = resolve(directory, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      const within = relative(directory, path);
      if (within.startsWith('..') || resolve(directory) === path) return json(404, { error: 'Not found.' });
      const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.txt': 'text/plain' };
      const data = await readFile(path);
      response.writeHead(200, { 'Content-Type': `${mime[extname(path)] ?? 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-store' }); response.end(data);
    } catch (error) { json(400, { error: error instanceof Error ? error.message : 'Invalid proof request.' }); }
  });
  return server;
}
