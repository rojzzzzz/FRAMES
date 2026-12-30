import { expect, test } from './fixtures';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { must, cleanup, project, repository, startHost  } from '../helpers';
import { board, menuItem, node, saved } from './canvas';

test('late public tool writes preserve newer browser work and replay their conflicts after restart', async ({ page: first, browser }) => {
  const folder = await project('Late agent ');
  let host = await startHost(folder);
  const second = await browser.newPage();
  try {
    const readSecret = async () => (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
    let secret = await readSecret();
    async function call(requestId: string, tool: string, args: object) {
      const response = await fetch(host.url + 'api/agent/call', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'X-Frames-Agent': 'Delayed planner' },
        body: JSON.stringify({ requestId, tool, arguments: args }),
      });
      return { status: response.status, body: await response.json() };
    }
    const seed = await call('seed', 'add_objects', { basedOn: 0, objects: [
      { ref: 'shared', type: 'note', text: 'Before', x: 40, y: 40 },
      { ref: 'removed', type: 'note', text: 'Remove me', x: 400, y: 40 },
      { ref: 'other', type: 'note', text: 'Other task', x: 740, y: 40 },
    ] });
    expect(seed.status).toBe(200);
    const { shared, removed, other } = seed.body.created;
    const read = await call('read', 'read_objects', { ids: [shared, removed] });
    const proposal = { basedOn: read.body.revision, taskId: 'delayed-task', objects: [
      { id: shared, text: 'Late draft', x: 160 }, { id: removed, text: 'Late deleted draft' },
    ] };
    const text = (page: typeof first, id: string) => node(page, id).getByRole('textbox', { name: 'Note text' });
    await Promise.all([first.goto(host.browserUrl), second.goto(host.browserUrl)]);
    await node(first, shared).dblclick();
    await text(first, shared).fill('Newer human text');
    await first.keyboard.press('Escape');
    await saved(first);
    await expect(text(second, shared)).toHaveValue('Newer human text');
    await menuItem(second, node(second, removed), 'Delete');
    await saved(second);
    await expect(node(first, removed)).toHaveCount(0);

    const late = await call('late', 'update_objects', proposal);
    expect(late.status).toBe(200);
    expect(late.body).toMatchObject({ outcome: 'partial', revision: 4, conflicts: [
      { id: shared, field: 'text', basedOn: 1, changedAt: 2, current: 'Newer human text', proposed: 'Late draft' },
      { id: removed, field: 'text', basedOn: 1, changedAt: 3, current: null, proposed: 'Late deleted draft' },
    ] });
    for (const page of [first, second]) {
      await expect(text(page, shared)).toHaveValue('Newer human text');
      await expect(node(page, shared)).toHaveCSS('transform', /, 160, /);
      await expect(node(page, removed)).toHaveCount(0);
    }
    const unrelated = await call('other-task', 'update_objects', {
      basedOn: proposal.basedOn, taskId: 'other-task', objects: [{ id: other, text: 'Other task continued' }],
    });
    expect(unrelated.status).toBe(200);
    await expect(text(second, other)).toHaveValue('Other task continued');
    await node(second, other).dblclick();
    await text(second, other).fill('Human work continued');
    await second.keyboard.press('Escape');
    await saved(second);
    await expect(text(first, other)).toHaveValue('Human work continued');
    const lastRevision = (await board(first, host.url)).revision;

    await host.stop();
    host = await startHost(folder);
    await Promise.all([first.goto(host.browserUrl), second.goto(host.browserUrl)]);
    // Each start has its own secret, so a caller from before the restart is refused until it reads the new one.
    expect(await call('late', 'update_objects', proposal)).toMatchObject({ status: 401, body: { error: { code: 'unauthorized' } } });
    secret = await readSecret();
    expect(await call('late', 'update_objects', proposal)).toEqual(late);
    for (const page of [first, second]) {
      await expect(text(page, shared)).toHaveValue('Newer human text');
      await expect(text(page, other)).toHaveValue('Human work continued');
      await expect(node(page, removed)).toHaveCount(0);
      const reopened = await board(page, host.url);
      expect(reopened.revision).toBe(lastRevision);
      const attempts = reopened.history.filter(entry => entry.id === 'late');
      expect(attempts).toHaveLength(1);
      expect(attempts[0]).toMatchObject({ taskId: 'delayed-task', revision: 4, basedOn: 1, conflicts: late.body.conflicts });
      expect(reopened.participants[must(attempts[0], 'attempts[0]').actorId]).toMatchObject({ name: 'Delayed planner', kind: 'agent' });
    }
  } finally {
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});

test('a standalone HTTP client publishes an attributed diagram and Markdown document', async ({ page }) => {
  const folder = await project('Standalone agent ');
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  try {
    host = await startHost(folder);
    await page.goto(host.browserUrl);
    const initial = await board(page, host.url);
    const { stdout } = await promisify(execFile)(process.execPath, [
      join(repository, 'scripts', 'agent-example.mjs'), folder,
    ], { timeout: 30_000 });
    const { boardId, participantId, taskId, requestIds, shipId, documentId, assetId, revision, rejected } = JSON.parse(stdout);
    expect(boardId).toBe(initial.id);
    expect(rejected).toMatchObject({ code: 'stale' });
    await expect(node(page, shipId)).toHaveText('Ready to ship');
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    await expect(node(page, documentId).getByRole('heading', { name: 'Delivery notes' })).toBeVisible();
    const asset = await page.request.get(host.url + 'api/assets/' + assetId);
    expect(asset.ok()).toBe(true);
    expect(await asset.text()).toBe('# Delivery notes\n\nReview the plan before shipping.\n');

    const saved = await board(page, host.url);
    expect(saved.revision).toBe(revision);
    expect(saved.participants[participantId]).toMatchObject({ name: 'HTTP example', kind: 'agent' });
    expect(saved.history.map(entry => [entry.id, entry.actorId, entry.taskId, entry.revision])).toEqual([
      [requestIds.diagram, participantId, taskId, initial.revision + 1],
      [requestIds.update, participantId, taskId, initial.revision + 2],
      [taskId + ':stale', participantId, taskId, initial.revision + 3],
      [requestIds.document, participantId, taskId, initial.revision + 4],
    ]);
  } finally {
    await host?.stop();
    await cleanup(folder);
  }
});

test('a browser watching the board receives an agent diagram and HTML attachment', async ({ page }) => {
  const folder = await project('Agent writes ');
  const host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    const secret = (await readFile(join(folder, '.frames', 'agent-secret'), 'utf8')).trim();
    async function call(tool: string, args: object) {
      const response = await fetch(host.url + 'api/agent/call', {
        method: 'POST',
        headers: { Authorization: `Bearer ${secret}`, 'X-Frames-Agent': 'Planner' },
        body: JSON.stringify({ requestId: tool, tool, arguments: args }),
      });
      const result = await response.json();
      expect(response.status, JSON.stringify(result)).toBe(200);
      return result;
    }
    const diagram = await call('create_diagram', {
      basedOn: 0, section: 'Delivery', at: { x: 40, y: 40 },
      nodes: [{ ref: 'plan', text: 'Plan' }, { ref: 'ship', text: 'Ship' }],
      edges: [{ from: 'plan', to: 'ship' }],
    });
    await expect(node(page, diagram.created.ship)).toHaveText('Ship');
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);

    await writeFile(join(folder, 'report.html'), '<h1>Delivery report</h1>');
    const card = await call('attach_asset', { basedOn: diagram.revision, path: 'report.html', x: 40, y: 450 });
    await expect(node(page, card.objectId).frameLocator('iframe').getByRole('heading', { name: 'Delivery report' })).toBeVisible();
  } finally {
    await host.stop();
    await cleanup(folder);
  }
});
