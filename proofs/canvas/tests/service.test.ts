import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { it, expect } from 'vitest';
import { createProofServer } from '../server/service';
import { parseBoard } from '../src/document';
import { field, propose } from '../src/collaboration';

const board = parseBoard(readFileSync(new URL('../public/fixtures/board.json', import.meta.url), 'utf8'));
const actor = { id: 'alice', name: 'Alice', kind: 'human' };
async function serve() {
  const server = createProofServer(board); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  return { url, server, stop: async () => { const stopped = once(server, 'close'); server.close(); server.closeAllConnections(); await stopped; } };
}
it('exports history, reopens it on a fresh authority and continues safe undo', async () => {
  const first = await serve(); let saved: any;
  try {
    const room = await (await fetch(first.url + '/api/state')).json();
    const command = { actor, generation: room.generation, id: 'one-task' };
    await fetch(first.url + '/api/task', { method: 'POST', body: JSON.stringify(command) });
    const retry = await (await fetch(first.url + '/api/task', { method: 'POST', body: JSON.stringify(command) })).json();
    expect(retry.state.history).toHaveLength(1);
    const human = propose(retry.state, field('note-question', 'data', 'text'), { exists: true, value: 'Human retained across restart' });
    await fetch(first.url + '/api/edit', { method: 'POST', body: JSON.stringify({ ...command, id: 'human-edit', proposals: [human] }) });
    saved = await (await fetch(first.url + '/api/export')).json();
    expect(saved.history).toHaveLength(2);
  } finally { await first.stop(); }
  const second = await serve();
  try {
    const initial = await (await fetch(second.url + '/api/state')).json();
    let room = await (await fetch(second.url + '/api/open', { method: 'POST', body: JSON.stringify({ actor, generation: initial.generation, id: 'open', expectedRevision: 0, snapshot: saved }) })).json();
    expect(room.state).toEqual(saved);
    expect(room.generation).not.toBe(initial.generation);
    const staleEpoch = await fetch(second.url + '/api/undo', { method: 'POST', body: JSON.stringify({ actor, generation: initial.generation, id: 'stale-undo', taskId: saved.tasks[0].id }) });
    expect(staleEpoch.status).toBe(409);
    room = await (await fetch(second.url + '/api/undo', { method: 'POST', body: JSON.stringify({ actor, generation: room.generation, id: 'undo-after-restart', taskId: saved.tasks[0].id }) })).json();
    expect(room.state.board.nodes[1].data.text).toBe('Human retained across restart');
    expect(room.state.tasks[0].status).toBe('partial');
    expect(room.state.history.at(-1).actor).toEqual(actor);
  } finally { await second.stop(); }
});
it('rejects a racing reopen or malformed history without changing the authority', async () => {
  const fixture = await serve();
  try {
    let room = await (await fetch(fixture.url + '/api/state')).json();
    const before = structuredClone(room.state);
    const headers = { 'Content-Type': 'application/json' };
    const command = { actor, generation: room.generation, id: 'task-race' };
    await fetch(fixture.url + '/api/task', { method: 'POST', headers, body: JSON.stringify(command) });
    const race = await fetch(fixture.url + '/api/open', { method: 'POST', headers, body: JSON.stringify({ ...command, id: 'open-race', snapshot: before, expectedRevision: 0 }) });
    expect(race.status).toBe(409);
    room = await (await fetch(fixture.url + '/api/state')).json();
    const malformed = structuredClone(room.state); malformed.history = [];
    const rejected = await fetch(fixture.url + '/api/open', { method: 'POST', headers, body: JSON.stringify({ ...command, id: 'open-invalid', expectedRevision: room.state.revision, snapshot: malformed }) });
    expect(rejected.status).toBe(400);
    expect((await (await fetch(fixture.url + '/api/state')).json()).state).toEqual(room.state);
  } finally { await fixture.stop(); }
});
it('preserves Unicode when a multibyte character crosses HTTP body chunks', async () => {
  const fixture = await serve();
  try {
    const room = await (await fetch(fixture.url + '/api/state')).json();
    const text = '日本語 · café · ñ';
    const command = { actor, generation: room.generation, id: 'unicode-chunks', proposals: [
      propose(room.state, field('note-question', 'data', 'text'), { exists: true, value: text })
    ] };
    const bytes = Buffer.from(JSON.stringify(command)), split = bytes.indexOf(Buffer.from('日')) + 1;
    const result = await new Promise<any>((resolve, reject) => {
      const outgoing = httpRequest(fixture.url + '/api/edit', { method: 'POST', headers: { 'Transfer-Encoding': 'chunked' } }, incoming => {
        incoming.setEncoding('utf8'); let body = '';
        incoming.on('data', data => { body += data; });
        incoming.on('end', () => { try { resolve(JSON.parse(body)); } catch (error) { reject(error); } });
      });
      outgoing.on('error', reject); outgoing.write(bytes.subarray(0, split)); outgoing.end(bytes.subarray(split));
    });
    expect(result.state.board.nodes[1].data.text).toBe(text);
    expect(result.entry.changes[0].after.value).toBe(text);
  } finally { await fixture.stop(); }
});
