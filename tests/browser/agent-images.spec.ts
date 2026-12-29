import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from './fixtures';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter } from '../../src/server/agent-sessions';
import type { MentionPayload } from '../../src/server/mention-context';
import { createObject } from '../../src/domain/object-defaults';
import { cleanup, project } from '../helpers';
import { menuItem, node } from './canvas';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

test('@Codex adds a hero image to an HTML page and the card shows it', async ({ page }) => {
  const folder = await project('Agent images ');
  const home = await project('Codex home ');
  const previous = process.env['CODEX_HOME'];
  process.env['CODEX_HOME'] = home;
  const store = await ProjectStore.open(folder);
  // Stands in for Codex: it "generates" a file where Codex saves images, then uses only the board tools.
  const codex: AgentAdapter = { async open() { return { async run(raw, { call }) {
    const { request, origin, board } = raw as MentionPayload & { origin: { id: string } };
    await mkdir(join(folder, '.frames', 'codex-threads'), { recursive: true });
    await writeFile(join(folder, '.frames', 'codex-threads', 'thread-1'), store.boardId);
    const saved = join(home, 'generated_images', 'thread-1');
    await mkdir(saved, { recursive: true });
    await writeFile(join(saved, 'image-1.png'), png);
    const attached = await call('attach_asset', { basedOn: board.revision, objectId: origin.id, path: join(saved, 'image-1.png'), as: 'hero.png' });
    const result = attached.body as { revision: number; reference: string };
    expect(attached.status, JSON.stringify(attached.body)).toBe(200);
    const edited = await call('edit_document', { basedOn: result.revision, id: origin.id, edits: [{ old: '<h1>Launch</h1>', new: `<img src="${result.reference}" alt="Hero"><h1>Launch</h1>` }] });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    return { status: 'completed', explanation: `Added a hero image: ${request.text.length}` };
  } }; } };
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ Codex: codex }));
  try {
    const seeded = await store.addAsset(Buffer.from('<h1>Launch</h1>'), 'text/html', 'page.html');
    const card = createObject('page', 'document', { x: 100, y: 100, width: 480, height: 360, text: seeded.name });
    card.content.assetId = seeded.id;
    card.content.images = {};
    await store.change({ id: 'seed', commands: [
      { type: 'asset', asset: seeded },
      { type: 'create', object: card },
    ] });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await server.agentsConnected();
    await page.goto(server.browserUrl(`http://127.0.0.1:${(server.address() as { port: number }).port}/`));
    const htmlCard = node(page, 'page');
    // The file name opens the card menu. The HTML preview handles clicks inside its own frame.
    await menuItem(page, htmlCard.getByText('page.html', { exact: true }), 'Discuss');
    const field = page.getByRole('complementary', { name: 'Discussion' }).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('@Cod');
    await page.getByRole('option', { name: 'Codex' }).click();
    await field.pressSequentially(' add a hero image to this page');
    await field.press('Enter');
    const image = htmlCard.frameLocator('iframe').getByRole('img', { name: 'Hero', exact: true });
    await expect(image).toBeVisible();
    await expect(image).toHaveJSProperty('naturalWidth', 1);
  } finally {
    if (previous === undefined) delete process.env['CODEX_HOME']; else process.env['CODEX_HOME'] = previous;
    server.closeAllConnections();
    server.close();
    await store.idle();
    await cleanup(folder);
    await cleanup(home);
  }
});
