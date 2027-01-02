import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, expect, it } from 'vitest';
import { boardPoll } from '../src/client/board-poll';
import { Editor } from '../src/client/editor';
import { applyRequest, clone, createBoard, type Board } from '../src/domain/board';
import { updateSince } from '../src/domain/board-update';
import { object } from './helpers';

const actor = { id: 'host', name: 'Host', kind: 'human' as const };
const add = (board: Board, id: string) => applyRequest(board, { id: `add-${id}`, commands: [{ type: 'create', object: object(id) }] }, actor.id);
const whole = (response: ServerResponse, text: string) => { response.end(text); };
/** Sends the board in pieces 100 ms apart, so all of it takes about 3 s. */
const drip = async (response: ServerResponse, text: string) => {
  for (let i = 0; i < 30; i++) { response.write(text.slice(Math.floor(i * text.length / 30), Math.floor((i + 1) * text.length / 30))); await wait(100); }
  response.end();
};

const finish: (() => unknown)[] = [];
afterEach(async () => { for (const step of finish.splice(0).reverse()) await step(); });

/** An open board polling a host that answers like FRAMES does. `silence` is 2 s here, not 3 s. */
async function open(opened = (board: Board) => board) {
  const start = add(createBoard('Project', actor), 'note');
  const host = {
    board: start, send: whole as (response: ServerResponse, text: string) => unknown, mute: false,
    holds: 0, news: [] as (string | null)[], thinking: 0, bodies: 0, answers: [] as number[], entries: [] as number[], wholeMute: false,
  };
  const server = createServer((request, response) => { void answer(request, response); });
  async function answer(request: IncomingMessage, response: ServerResponse) {
    if (host.mute) return;
    if (host.thinking) await wait(host.thinking);
    const asked = new URL(request.url!, 'http://host').searchParams;
    if (!asked.size && host.wholeMute) return;
    const current = asked.get('board') === host.board.id && asked.get('after') === String(host.board.revision);
    // A host that holds polls, as FRAMES does: one that heard the latest news waits, here for `holds` ms.
    if (host.holds) {
      host.news.push(asked.get('news'));
      if (current && asked.get('news') === `n${host.board.revision}`) await wait(host.holds);
      response.setHeader('X-Frames-News', `n${host.board.revision}`);
    }
    response.setHeader('X-Frames-Shared', `a1b2c3d4.0.${host.board.revision}`);
    host.answers.push(current ? 204 : 200);
    if (current) { response.writeHead(204); response.end(); return; }
    const sent = updateSince(host.board, asked.get('history') ?? '');
    host.entries.push(sent.history.length);
    response.writeHead(200); response.flushHeaders();
    void host.send(response, JSON.stringify(sent));
  }
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const editor = new Editor(opened(clone(start)), async request => { host.board = applyRequest(host.board, request, actor.id); return clone(host.board); });
  const settled: boolean[] = [], heard: (string | null)[] = [], stop = new AbortController();
  const poll = boardPoll(editor, {
    signal: stop.signal, silence: 2000, heard: headers => { heard.push(headers.get('X-Frames-Shared')); },
    settle: reachable => { settled.push(reachable); editor.setConnected(reachable); },
    request: async (path, init) => {
      const response = await fetch(url + String(path), init);
      // Chromium gives even an answer without content a body, which Node does not.
      if (response.status === 204) return Object.defineProperty(response, 'body', { value: new Blob([]).stream() });
      // Counts the boards read to their end, not those the browser was only offered.
      const body = response.body?.pipeThrough(new TransformStream({ flush() { host.bodies++; } }));
      return body ? new Response(body, response) : response;
    },
  });
  finish.push(() => { stop.abort(); editor.dispose(); server.closeAllConnections(); return new Promise(resolve => { server.close(resolve); }); });
  const seen = () => editor.getSnapshot().board.objects.map(o => o.id);
  return { host, editor, poll, settled, heard, seen, server };
}

it('stays connected while a board takes longer than the silence limit to arrive, and shows it', async () => {
  const { host, poll, settled, seen } = await open();
  host.board = add(host.board, 'remote'); host.send = drip;
  await poll();
  await expect.poll(() => settled).toEqual([true]);
  expect(seen()).toEqual(['note', 'remote']);
});

it('is disconnected when the host does not answer', async () => {
  const { host, poll, settled } = await open();
  host.mute = true;
  const asked = performance.now(); await poll();
  expect(settled).toEqual([false]);
  expect(performance.now() - asked).toBeGreaterThan(1900);
});

it('is disconnected when a board stops arriving halfway, then takes the whole board', async () => {
  const { host, poll, settled, seen } = await open();
  host.board = add(host.board, 'remote');
  host.send = (response, text) => { response.write(text.slice(0, 100)); };
  await poll();
  await expect.poll(() => settled).toEqual([false]);
  host.send = whole;
  await poll();
  await expect.poll(() => settled).toEqual([false, true]);
  expect(seen()).toEqual(['note', 'remote']);
});

it('is disconnected as soon as the connection drops halfway through a board', async () => {
  const { host, poll, settled } = await open();
  host.board = add(host.board, 'remote');
  host.send = async (response, text) => { response.write(text.slice(0, 100)); await wait(50); response.destroy(); };
  await poll();
  await expect.poll(() => settled).toEqual([false]);
});

it('keeps hearing the host while a board is still arriving, without asking for it twice', async () => {
  const { host, poll, settled, heard, seen } = await open();
  host.board = add(host.board, 'remote'); host.send = drip;
  await poll(); await poll(); await poll();
  expect(heard).toEqual(['a1b2c3d4.0.2', 'a1b2c3d4.0.2', 'a1b2c3d4.0.2']);
  expect(host.answers).toEqual([200, 204, 204]);
  await expect.poll(seen).toEqual(['note', 'remote']);
  expect(settled).not.toContain(false);
});

it('ignores an unanswered question while a board is still arriving', async () => {
  const { host, poll, settled, seen } = await open();
  host.board = add(host.board, 'remote'); host.send = drip;
  await poll(); host.mute = true; await poll();
  await expect.poll(seen).toEqual(['note', 'remote']);
  expect(settled).toEqual([true]);
});

it('leaves a board on the host during a drag, keeps hearing the host, and takes it on release', async () => {
  const { host, editor, poll, settled, heard, seen } = await open();
  editor.beginGesture();
  host.board = add(host.board, 'remote');
  for (let i = 0; i < 4; i++) await poll();
  host.board = add(host.board, 'second');
  for (let i = 0; i < 4; i++) await poll();
  expect(host.bodies).toBe(0);
  expect(host.answers).toEqual([200, 204, 204, 204, 200, 204, 204, 204]);
  expect(heard).toEqual(['a1b2c3d4.0.2', 'a1b2c3d4.0.2', 'a1b2c3d4.0.2', 'a1b2c3d4.0.2', 'a1b2c3d4.0.3', 'a1b2c3d4.0.3', 'a1b2c3d4.0.3', 'a1b2c3d4.0.3']);
  expect(settled).toEqual(Array(8).fill(true));
  expect(seen()).toEqual(['note']);
  editor.endGesture();
  await poll();
  await expect.poll(seen).toEqual(['note', 'remote', 'second']);
  expect(host.bodies).toBe(1);
});

it('keeps a board that arrived after a drag began and shows it on release without asking again', async () => {
  const { host, editor, poll, seen } = await open();
  host.board = add(host.board, 'remote'); host.send = drip;
  await poll(); editor.beginGesture();
  await expect.poll(async () => { await poll(); return host.bodies; }).toBe(1);
  await poll();
  expect(seen()).toEqual(['note']);
  editor.endGesture(); await poll();
  expect(seen()).toEqual(['note', 'remote']);
  expect(host.bodies).toBe(1);
});

it('does not download a board again and again while the draft conflicts with it', async () => {
  const { host, editor, poll, seen, settled } = await open();
  host.board = applyRequest(host.board, { id: 'theirs', commands: [{ type: 'set', objectId: 'note', field: 'text', value: 'theirs', expected: 1, incarnation: 1 }] }, actor.id);
  editor.update('note', 'text', 'mine');
  for (let i = 0; i < 4; i++) { await poll(); await expect.poll(() => settled.length).toBe(i + 1); }
  expect(host.bodies).toBe(1);
  await editor.save();
  expect(editor.getSnapshot().conflict).toBe(true);
  host.board = add(host.board, 'later');
  for (let i = 0; i < 4; i++) await poll();
  expect(host.bodies).toBe(1);
  expect(seen()).toEqual(['note']);
  expect(settled).not.toContain(false);
});

it('asks again after a refused board changes on the host', async () => {
  const { host, editor, poll, settled, seen } = await open();
  editor.documentDraft('note', 'editing');
  const saved = host.board;
  host.board = applyRequest(saved, { id: 'gone', commands: [{ type: 'delete', objectId: 'note', expected: 1, incarnation: 1 }] }, actor.id);
  for (let i = 0; i < 3; i++) { await poll(); await expect.poll(() => settled.length).toBe(i + 1); }
  expect(host.bodies).toBe(1);
  host.board = add(host.board, 'later');
  for (let i = 0; i < 4; i++) { await poll(); await expect.poll(() => settled.length).toBe(i + 4); }
  expect(host.bodies).toBe(2);
  expect(seen()).toEqual(['note']);
  editor.documentDraft('note'); await poll();
  expect(seen()).toEqual(['later']);
});

it.each([0, 1, 2])('notices during a drag that the address now serves another board, at revision %i', async revision => {
  const { host, editor, poll, settled } = await open();
  editor.beginGesture();
  let other = createBoard('Another', actor);
  for (let i = 0; i < revision; i++) other = add(other, `other-${i}`);
  host.board = other;
  await poll(); await poll();
  expect(settled.at(-1)).toBe(false);
});

it('allows a full silence after the headers, however late they came', async () => {
  const { host, poll, settled, seen } = await open();
  host.board = add(host.board, 'remote'); host.thinking = 1400;
  host.send = async (response, text) => { await wait(1200); response.end(text); };
  await poll();
  await expect.poll(() => settled).toEqual([true]);
  expect(seen()).toEqual(['note', 'remote']);
});

it('takes the newer board before it saves a draft made while disconnected', async () => {
  const { host, editor, poll, settled, seen } = await open();
  editor.setConnected(false);
  editor.update('note', 'text', 'offline edit');
  host.board = add(host.board, 'remote'); host.send = drip;
  await poll(); await poll(); await poll();
  expect(settled).toEqual([]);
  await wait(1000);
  expect(host.board.revision).toBe(2);
  await expect.poll(() => settled).toEqual([true]);
  expect(seen()).toEqual(['note', 'remote']);
  await expect.poll(() => host.board.objects[0]?.content.text).toBe('offline edit');
});

it('does not read the answer to a question asked during a drag, even when the drag ends first', async () => {
  const { host, editor, poll, seen } = await open();
  editor.beginGesture();
  host.board = add(host.board, 'remote'); await poll();
  host.board = add(host.board, 'second'); host.thinking = 300;
  const asked = poll(); editor.endGesture(); await asked;
  await poll();
  await expect.poll(seen).toEqual(['note', 'remote', 'second']);
  // The third question asks after the editor's own board, so its answer has one. Had the second been read, this would be a 204.
  expect(host.answers).toEqual([200, 200, 200]);
});

it('is sent only the changes it does not have, also when it does not read them, and keeps the whole history', async () => {
  const { host, editor, poll, settled } = await open();
  host.board = add(host.board, 'remote'); await poll();
  await expect.poll(() => settled).toEqual([true]);
  editor.beginGesture(); host.board = add(host.board, 'second'); await poll(); editor.endGesture();
  await poll();
  await expect.poll(() => editor.getSnapshot().board).toEqual(host.board);
  expect(host.entries).toEqual([1, 1, 1]);
});

/** Someone the host no longer knows, so its changes do not join the board held here and the whole board is asked for. */
const withStranger = (board: Board): Board => ({ ...board, participants: { ...board.participants, gone: { id: 'gone', name: 'Gone', kind: 'human' } } });

it('takes the whole board when the changes do not join the one it holds', async () => {
  const { host, editor, poll, settled } = await open(withStranger);
  host.board = add(host.board, 'remote'); await poll();
  await expect.poll(() => settled).toEqual([true]);
  expect(host.entries).toEqual([1, 2]);
  expect(editor.getSnapshot().board).toEqual(host.board);
});

it('is disconnected when the host goes silent before the whole board it then asks for', async () => {
  const { host, poll, settled } = await open(withStranger);
  host.board = add(host.board, 'remote'); host.wholeMute = true;
  await poll();
  await expect.poll(() => settled).toEqual([false]);
});

it('stays connected while that whole board takes longer than the silence limit to arrive', async () => {
  const { host, poll, settled, seen } = await open(withStranger);
  host.board = add(host.board, 'remote'); host.send = (response, text) => text.includes('historyAfter') ? whole(response, text) : drip(response, text);
  await poll();
  await expect.poll(() => settled).toEqual([true]);
  expect(seen()).toEqual(['note', 'remote']);
});

it('is disconnected when that whole board stops arriving halfway', async () => {
  const { host, poll, settled } = await open(withStranger);
  host.board = add(host.board, 'remote'); host.send = (response, text) => text.includes('historyAfter') ? whole(response, text) : response.write(text.slice(0, 100));
  await poll();
  await expect.poll(() => settled).toEqual([false]);
});

it('joins an answer to the board it asked with when a save finishes first', async () => {
  const { host, editor, poll, settled } = await open();
  host.board = add(host.board, 'remote'); host.thinking = 300;
  const asked = poll();
  editor.update('note', 'text', 'mine'); await editor.save();
  await asked;
  await expect.poll(() => settled).toEqual([true]);
  expect(host.entries).toEqual([2]);
  expect(editor.getSnapshot().board).toEqual(host.board);
});

it.each([200, 204])('takes the newer board before the draft when a drag ends while the host, back again, answers %i', async status => {
  const { host, editor, poll, settled, seen } = await open();
  editor.beginGesture(); editor.update('note', 'text', 'offline edit');
  host.board = add(host.board, 'remote');
  if (status === 204) await poll();
  editor.setConnected(false); settled.length = 0; host.thinking = 300;
  const asked = poll(); editor.endGesture(); await asked;
  expect(host.answers.at(-1)).toBe(status);
  expect(settled).toEqual([]);
  await poll();
  await expect.poll(() => settled).toEqual([true]);
  expect(seen()).toEqual(['note', 'remote']);
});

it('is connected again while the draft still conflicts with the board it was sent', async () => {
  const { host, editor, poll, settled } = await open();
  editor.documentDraft('note', 'editing');
  host.board = applyRequest(host.board, { id: 'gone', commands: [{ type: 'delete', objectId: 'note', expected: 1, incarnation: 1 }] }, actor.id);
  await poll(); await expect.poll(() => settled).toEqual([true]);
  editor.setConnected(false); await poll();
  expect(settled).toEqual([true, true]);
});

it('sends back the news it heard, waits out a held poll without counting the host gone, and says the next may be asked at once', async () => {
  const { host, poll, settled } = await open();
  host.holds = 3000;
  expect(await poll()).toBe(true);
  const asked = performance.now();
  expect(await poll()).toBe(true);
  expect(performance.now() - asked).toBeGreaterThan(2900);
  expect(host.news).toEqual([null, 'n1']);
  expect(settled).toEqual([true, true]);
});

it('asks again only after a pause when the host does not hold polls', async () => {
  const { poll } = await open();
  expect(await poll()).toBe(false);
});

it('forgets the news it heard once the host cannot be reached', async () => {
  const { host, poll, settled } = await open();
  host.holds = 100;
  await poll();
  host.mute = true;
  expect(await poll()).toBe(false);
  host.mute = false;
  await poll();
  // The muted question is not recorded; the one after it carries no news.
  expect(host.news).toEqual([null, null]);
  expect(settled).toEqual([true, false, true]);
});

it('is not held while the editor cannot take a board, and asks again after a pause, so a board kept during a drag shows soon after', async () => {
  const { host, editor, poll, seen } = await open();
  host.holds = 3000;
  expect(await poll()).toBe(true);
  editor.beginGesture();
  host.board = add(host.board, 'remote');
  const asked = performance.now();
  expect(await poll()).toBe(false);
  expect(performance.now() - asked).toBeLessThan(1000);
  expect(host.news.at(-1)).toBeNull();
  editor.endGesture();
  // As the board's own loop does: the board is read, and the poll after it may be asked at once.
  expect(await poll() || await poll.afterArrival()).toBe(true);
  expect(seen()).toEqual(['note', 'remote']);
});

it('does not ask again at once while a board is arriving, but as soon as it is in', async () => {
  const { host, poll, seen } = await open();
  host.holds = 3000;
  expect(await poll()).toBe(true);
  host.board = add(host.board, 'remote'); host.send = drip;
  expect(await poll()).toBe(false);
  expect(await poll.afterArrival()).toBe(true);
  expect(seen()).toEqual(['note', 'remote']);
  expect(await poll.afterArrival()).toBe(false);
});
