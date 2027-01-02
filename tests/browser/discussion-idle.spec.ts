import { once } from 'node:events';
import type { Page } from '@playwright/test';
import { expect, pollUnheld, test } from './fixtures';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { deterministicAgent } from '../deterministic-agent';
import { cleanup, object, project } from '../helpers';
import { node } from './canvas';
import type { RunLog } from '../../src/server/run-records';

/** Counts what React commits to the page, through the hook it reports to when developer tools are installed. */
function countCommits() {
  const counter = window as { commits?: number; __REACT_DEVTOOLS_GLOBAL_HOOK__?: object };
  counter.commits = 0;
  counter.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, inject: () => 1, onCommitFiberRoot: () => { counter.commits!++; }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {} };
}
const commits = (page: Page) => page.evaluate(() => (window as { commits?: number }).commits!);
/** Commits made while the page hears the host's board news, which carries agent runs, three more times. */
async function commitsOverThreePolls(page: Page) {
  const poll = () => page.waitForResponse(response => response.url().includes('/api/board?'));
  // The answer already on its way may still change the panel.
  await poll(); await poll();
  const before = await commits(page);
  await poll(); await poll(); await poll();
  return await commits(page) - before;
}

test('an open discussion renders again only when an agent run starts, advances or ends', async ({ page }) => {
  test.setTimeout(120_000);
  const folder = await project('Discussion idle ');
  const store = await ProjectStore.open(folder);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let activity: RunLog | undefined;
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', {
    async open(binding) {
      const session = await deterministicAgent.open(binding);
      return { async run(payload, context) { activity = context.run; await gate; return session.run(payload, context); } };
    },
  });
  try {
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: object('origin') },
      { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'first', text: 'Plan release', mentions: [] } } },
    ] });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture host address');
    const url = `http://127.0.0.1:${address.port}/`;
    await page.addInitScript(countCommits);
    // Unheld, the page hears the news every 750 ms instead of when it changes or after 5 s.
    await pollUnheld(page);
    await page.goto(url);
    await node(page, 'origin').getByRole('button', { name: 'Discussion, 1 message' }).click();
    const panel = page.getByRole('complementary', { name: 'Discussion' });
    const request = panel.getByRole('article').filter({ hasText: 'Plan release' });
    await expect(request).toBeVisible();
    await expect.poll(() => commitsOverThreePolls(page), { message: 'no run yet', timeout: 30_000 }).toBe(0);
    expect(await commits(page), 'the counter hears React').toBeGreaterThan(0);

    const accepted = await fetch(url + 'api/agent/tasks', {
      method: 'POST', headers: { Authorization: 'Bearer fixture-secret', 'X-Frames-Agent': 'Planner' },
      body: JSON.stringify({ discussionId: 'thread', requestId: 'first', payload: { outcome: 'completed' } }),
    });
    expect(accepted.status).toBe(202);
    await expect(request.getByRole('status')).toHaveText('Working…');
    await expect.poll(() => commitsOverThreePolls(page), { message: 'a run that has not moved', timeout: 30_000 }).toBe(0);
    activity?.activity?.('image');
    await expect(request.getByRole('status')).toHaveText('Generating an image…');
    release();
    await expect(request.getByRole('status')).toHaveText('Completed');
    await expect.poll(() => commitsOverThreePolls(page), { message: 'a finished run', timeout: 30_000 }).toBe(0);
  } finally {
    release();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    await cleanup(folder);
  }
});
