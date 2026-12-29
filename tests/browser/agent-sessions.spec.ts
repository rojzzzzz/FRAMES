import { once } from 'node:events';
import { expect, test } from './fixtures';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { deterministicAgent } from '../deterministic-agent';
import { must, cleanup, hostHeaders, object, project } from '../helpers';
import { node } from './canvas';
import type { RunLog } from '../../src/server/run-records';

for (const colorScheme of ['light', 'dark'] as const) {
test(`a dedicated session queues requests and keeps their results attached to the origin (${colorScheme})`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  const folder = await project('Agent sessions ');
  const store = await ProjectStore.open(folder);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let activity: RunLog | undefined;
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', {
    async open(binding) {
      const session = await deterministicAgent.open(binding);
      return {
        async run(payload, context) {
          if (context.requestId === 'first') { activity = context.run; await gate; }
          return session.run(payload, context);
        },
      };
    },
  });
  try {
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: { ...object('origin'), name: 'Pricing' } },
      { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'first', text: 'Plan release', mentions: [] } } },
      { type: 'reply', discussionId: 'thread', message: { id: 'second', text: 'Review release', mentions: [] } },
      { type: 'reply', discussionId: 'thread', message: { id: 'third', text: 'Check dependencies', mentions: [] } },
    ] });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture host address');
    const url = `http://127.0.0.1:${address.port}/`;
    const dispatch = (requestId: string, agent: string, payload: object) => fetch(url + 'api/agent/tasks', {
      method: 'POST',
      headers: { ...hostHeaders(server), Authorization: 'Bearer fixture-secret', 'X-Frames-Agent': agent },
      body: JSON.stringify({ discussionId: 'thread', requestId, payload }),
    });
    await page.goto(server.browserUrl(url));
    await node(page, 'origin').getByRole('button', { name: 'Discussion, 3 messages' }).click();
    const panel = page.getByRole('complementary', { name: 'Discussion' });
    const first = panel.getByRole('article').filter({ hasText: 'Plan release' });
    const second = panel.getByRole('article').filter({ hasText: 'Review release' });
    const payload = { outcome: 'completed', output: { text: 'Release checklist', x: 420, y: 100, basedOn: 1 } };
    const accepted = await dispatch('first', 'Planner', payload);
    expect(accepted.status).toBe(202);
    const duplicate = await dispatch('first', 'planner', payload);
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toMatchObject({ requestId: 'first', taskId: 'first' });
    expect((await dispatch('second', 'Planner', { outcome: 'interrupted' })).status).toBe(202);
    expect((await dispatch('third', 'Reviewer', { outcome: 'permission_denied' })).status).toBe(202);
    await expect(first.getByRole('status')).toHaveText('Working…');
    await expect(second).toContainText('Queued');
    await expect(panel.getByText('Permission denied.')).toBeVisible();
    const message = panel.getByRole('combobox', { name: 'Message' });
    await message.fill('A person can edit while the agent runs');
    await message.press('Enter');
    await expect.poll(() => must(store.read().discussions[0], 'store.read().discussions[0]').messages.map(message => message.text)).toContain('A person can edit while the agent runs');
    const reading = await fetch(url + 'api/agent/call', {
      method: 'POST', headers: { Authorization: 'Bearer fixture-secret', 'X-Frames-Agent': 'Planner' },
      body: JSON.stringify({ requestId: 'read-pricing', taskId: 'first', tool: 'read_objects', arguments: { ids: ['origin'] } }),
    });
    expect(reading.status).toBe(200);
    await expect(first.getByRole('status')).toHaveText('Reading Pricing…');
    activity?.activity?.('image');
    await expect(first.getByRole('status')).toHaveText('Generating an image…');
    activity?.activity?.('project');
    await expect(first.getByRole('status')).toHaveText('Working in the project…');
    release();
    await expect(first).toContainText('Completed');
    await expect(second).toContainText('Interrupted');
    await page.reload();
    expect((await dispatch('first', 'Planner', payload)).status).toBe(200);
    expect(store.read().objects.filter(item => item.content.text === 'Release checklist')).toHaveLength(1);
    const generated = store.read().objects.find(item => item.content.text === 'Release checklist')!;
    await expect(node(page, generated.id).getByRole('button', { name: 'Agent request' })).toHaveCount(0);
    await node(page, 'origin').getByRole('button', { name: /^Discussion,/ }).click();
    await expect(first).toContainText('Completed');
    await expect(panel.getByText('Created a note.')).toBeVisible();
    await message.fill('Reviewing the generated checklist');
    await message.press('Enter');
    await expect(panel.getByText('Reviewing the generated checklist')).toBeVisible();
    await expect(message).toBeFocused();
  } finally {
    release();
    const closed = server.listening ? once(server, 'close') : Promise.resolve();
    server.close();
    server.closeAllConnections();
    await closed;
    await store.idle();
    await cleanup(folder);
  }
});
}
