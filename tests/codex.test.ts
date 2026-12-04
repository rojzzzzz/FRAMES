import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { once } from 'node:events';
import { createBoardServer } from '../src/server/http';
import type { Board } from '../src/domain/board';
import { codexAgent } from '../src/server/codex';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

test.each(['missing runtime', 'approval request'] as const)('Codex reports %s on the board', async mode => {
  const folder = await project();
  let server: ReturnType<typeof createBoardServer> | undefined;
  try {
    const store = await ProjectStore.open(folder);
    const ids = ['foreign', 'resume', 'missing'];
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: object('origin') },
      { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: ids[0], text: 'Use a saved ID', mentions: [] } } },
      ...ids.slice(1).map(id => ({ type: 'reply' as const, discussionId: 'thread', message: { id, text: id, mentions: [] } })),
    ] });
    const approval = mode === 'approval request';
    const mock = join(folder, 'app-server.mjs');
    if (approval) await writeFile(mock, `
      import { createInterface } from 'node:readline';
      const send = message => console.log(JSON.stringify(message));
      for await (const line of createInterface({ input: process.stdin })) {
        const { id, method, params } = JSON.parse(line);
        if (method === 'initialize') send({ id, result: {} });
        if (method === 'thread/start' && Object.keys(params).join() === 'cwd') {
          send({ id, result: { thread: { id: 'dedicated' } } });
        }
        if (method === 'turn/start' && params.threadId === 'dedicated'
          && Object.keys(params).sort().join() === 'input,threadId') {
          send({ id, result: { turn: { id: 'task' } } });
          send({ id: 99, method: 'item/fileChange/requestApproval', params: {} });
        }
      }
    `);
    const adapter = approval
      ? codexAgent(folder, process.execPath, [mock])
      : codexAgent(folder, join(folder, 'missing-codex.exe'));
    server = createBoardServer(store, 'fixture', undefined, 'fixture-secret', adapter);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture host address');
    const url = `http://127.0.0.1:${address.port}/`;
    const dispatch = (requestId: string, payload: object) => fetch(url + 'api/agent/tasks', {
      method: 'POST', headers: { Authorization: 'Bearer fixture-secret', 'X-Frames-Agent': 'Codex' },
      body: JSON.stringify({ discussionId: 'thread', requestId, payload }),
    });
    expect((await dispatch('foreign', { scenario: 'resume', sessionId: crypto.randomUUID() })).status).toBe(202);
    expect((await dispatch('resume', { scenario: 'resume' })).status).toBe(202);
    expect((await dispatch('missing', { scenario: approval ? 'write' : 'discussion' })).status).toBe(202);
    await expect.poll(async () => {
      const response = await fetch(url + 'api/agent-task-progress?object=origin&board=' + store.boardId);
      const progress = await response.json() as Array<{ error?: { code: string } }>;
      return progress.map(task => task.error?.code);
    }).toEqual(['capability_unavailable', 'session_unavailable', approval ? 'permission_required' : 'runtime_unavailable']);
    const board = await (await fetch(url + 'api/board')).json() as Board;
    expect(board.discussions[0].messages.map(message => message.text)).toContain(
      approval ? 'Codex requested approval. The agent task stopped.' : 'Install Codex and make codex available on the host PATH.',
    );
  } finally {
    if (server?.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
      await server.idleAgentTasks();
    }
    await cleanup(folder);
  }
});
