import { expect, test } from 'vitest';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

test('answers a progress request that has seen the latest progress as soon as an agent run moves on', async () => {
  const folder = await project('Progress news ');
  const store = await ProjectStore.open(folder);
  let finish!: () => void;
  const finished = new Promise<void>(resolve => { finish = resolve; });
  const server = createBoardServer(store, 'progress-news', undefined, undefined, { agents: ['Codex'], async open() {
    return { run: async () => { await finished; return { status: 'completed' as const, explanation: 'Done.' }; } };
  } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const progress = (seen?: string) => fetch(url + `api/agent-task-progress?${new URLSearchParams({ board: store.boardId, scope: 'board', ...seen === undefined ? {} : { seen } })}`);
  try {
    await expect.poll(() => Object.values(store.read().participants).some(p => p.name === 'Codex')).toBe(true);
    const idle = await progress();
    expect(await idle.json()).toEqual([]);
    const seen = idle.headers.get('X-Frames-Progress')!;
    expect(seen).toMatch(/^[0-9a-f]{16}$/);
    const waiting = progress(seen);
    await wait(200);
    const agent = Object.values(store.read().participants).find(p => p.name === 'Codex')!;
    const start = performance.now();
    await fetch(url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'save', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'ask', text: '@Codex hi', mentions: [agent.id] } } }] }) });
    const started = await waiting;
    expect(performance.now() - start).toBeLessThan(2000);
    expect(await started.json()).toMatchObject([{ requestId: 'ask', status: expect.stringMatching(/queued|active/) }]);
    let latest = started.headers.get('X-Frames-Progress')!;
    // However many steps it shows on the way, the run's end is answered without waiting for the hold.
    finish();
    for (;;) {
      const before = performance.now(), next = await progress(latest), body = await next.json() as { status: string }[];
      expect(performance.now() - before).toBeLessThan(2000);
      latest = next.headers.get('X-Frames-Progress')!;
      if (body[0]?.status === 'completed') break;
    }
  } finally {
    finish();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await store.idle(); await cleanup(folder);
  }
});
