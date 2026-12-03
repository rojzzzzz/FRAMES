import { join } from 'node:path';
import { expect, test } from 'vitest';
import { once } from 'node:events';
import { createBoardServer } from '../src/server/http';
import { claudeCodeAgent } from '../src/server/claude-code';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

test('a session ID cannot deliver a request and a missing CLI fails visibly', async () => {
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
    server = createBoardServer(store, 'fixture', undefined, 'fixture-secret', claudeCodeAgent(folder, join(folder, 'missing-claude.exe')));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture host address');
    const url = `http://127.0.0.1:${address.port}/`;
    const dispatch = (requestId: string, payload: object) => fetch(url + 'api/agent/tasks', {
      method: 'POST', headers: { Authorization: 'Bearer fixture-secret', 'X-Frames-Agent': 'Claude Code' },
      body: JSON.stringify({ discussionId: 'thread', requestId, payload }),
    });
    expect((await dispatch('foreign', { scenario: 'resume', sessionId: crypto.randomUUID() })).status).toBe(202);
    expect((await dispatch('resume', { scenario: 'resume' })).status).toBe(202);
    expect((await dispatch('missing', { scenario: 'discussion' })).status).toBe(202);
    await expect.poll(async () => {
      const response = await fetch(url + 'api/agent-task-progress?object=origin&board=' + store.boardId);
      const progress = await response.json() as Array<{ error?: { code: string } }>;
      return progress.map(task => task.error?.code);
    }).toEqual(['capability_unavailable', 'session_unavailable', 'runtime_unavailable']);
    expect(store.read().discussions[0].messages.map(message => message.text)).toContain(
      'Install Claude Code and make claude available on the host PATH.',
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
