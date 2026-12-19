import { once } from 'node:events';
import { expect, test } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents } from '../../src/server/agent-sessions';
import { cleanup, object, project } from '../helpers';
import { node } from './canvas';

// A browser that has not joined the board is still choosing who it is, so it may not write: it gets no button.
test('a guest who has not joined gets no button, even pointing at an object', async ({ browser }) => {
  const folder = await project('Object actions guest '), store = await ProjectStore.open(folder);
  const agent = connectAgents({ Codex: { async open() { return { async run() { return { status: 'completed', explanation: 'Done.' }; } }; } } });
  const sharing: { publicOrigin?: string } = {}, server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', agent, sharing);
  await store.change({ id: 'seed', commands: [{ type: 'create', object: { ...object('plan'), content: { text: 'Launch plan for the week ahead' } } }] });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
  // The Share link: `localhost` stands in for the public address, and the proxy marks everything it forwards.
  sharing.publicOrigin = `http://localhost:${(server.address() as { port: number }).port}`;
  const page = await (await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7' } })).newPage();
  try {
    await page.goto(sharing.publicOrigin + '/');
    await expect(page.getByRole('dialog', { name: 'Join board' })).toBeVisible();
    await node(page, 'plan').dispatchEvent('pointerover');
    await expect(node(page, 'plan')).toBeVisible();
    await expect(page.locator('.object-corner')).toHaveCount(0);
  } finally { await page.close(); server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder); }
});
