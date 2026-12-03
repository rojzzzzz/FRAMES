import { expect, test } from '@playwright/test';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { cleanup, project, repository, startHost } from '../helpers';
import { board, node } from './canvas';

test('a standalone HTTP client publishes an attributed diagram and Markdown document', async ({ page }) => {
  const folder = await project('Standalone agent ');
  let host: Awaited<ReturnType<typeof startHost>> | undefined;
  try {
    host = await startHost(folder);
    await page.goto(host.url);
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
      [requestIds.document, participantId, taskId, initial.revision + 3],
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
    await page.goto(host.url);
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
