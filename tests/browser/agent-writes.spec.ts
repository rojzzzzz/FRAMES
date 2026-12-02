import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanup, project, startHost } from '../helpers';
import { node } from './canvas';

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
