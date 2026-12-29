import { expect, test, vi } from 'vitest';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createBoardServer } from '../src/server/http';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { hostHeaders, must, cleanup, project  } from './helpers';

test('saving a mention returns and exposes its task while document context is still loading', async () => {
  const folder = await project('Slow mention ');
  const store = await ProjectStore.open(folder);
  const attached = await callAgentTool(store, 'Writer', { requestId: 'attach', tool: 'attach_asset', arguments: { basedOn: store.revision, name: 'notes.md', text: '# Selected notes' } });
  const doc = (attached.body as { objectId: string }).objectId;
  const file = store.registeredAsset(store.read().objects.find(item => item.id === doc)!.content.assetId as string)!.file;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const readFile = fs.readFile;
  const read = vi.spyOn(fs, 'readFile').mockImplementation((async (...args: Parameters<typeof fs.readFile>) => {
    if (args[0] === file) await gate;
    return readFile(...args);
  }) as typeof fs.readFile);
  syncBuiltinESMExports();
  const run = vi.fn(async (_payload: unknown, _context: unknown) => ({ status: 'completed' as const, explanation: 'Read the notes.' }));
  const server = createBoardServer(store, 'slow-mention', undefined, undefined, { agents: ['Codex'], async open() { return { run }; } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    await expect.poll(() => Object.values(store.read().participants).some(p => p.name === 'Codex')).toBe(true);
    const board = await (await fetch(url + 'api/board')).json();
    const agent = Object.values(board.participants).find((p: any) => p.name === 'Codex') as { id: string };
    const save = fetch(url + 'api/commands', { method: 'POST', headers: { ...hostHeaders(server), 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'save', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'ask', text: '@Codex read', mentions: [agent.id], selection: [doc] } } }] }) });
    let saved = false;
    void save.then(() => { saved = true; }).catch(() => { /* A failing save is asserted elsewhere; here only whether it finished matters. */ });
    await expect.poll(() => saved, { timeout: 1000 }).toBe(true);
    expect((await save).status).toBe(200);
    const progress = await (await fetch(url + `api/agent-task-progress?board=${store.boardId}&scope=board`)).json();
    expect(progress).toMatchObject([{ requestId: 'ask', agentName: 'Codex', status: expect.stringMatching(/queued|active/) }]);
    expect(run).not.toHaveBeenCalled();
    release();
    await expect.poll(() => run.mock.calls.length).toBe(1);
    expect(must(run.mock.calls[0], 'run.mock.calls[0]')[0]).toMatchObject({ attachments: { items: [{ source: '# Selected notes' }] } });
    await expect.poll(async () => (await (await fetch(url + `api/agent-task-progress?board=${store.boardId}&scope=board`)).json())[0].status).toBe('completed');
  } finally {
    release(); read.mockRestore(); syncBuiltinESMExports();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await store.idle(); await cleanup(folder);
  }
});



