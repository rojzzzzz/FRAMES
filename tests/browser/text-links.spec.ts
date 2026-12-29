// An address typed in a note, text box or shape is drawn as a link until someone edits that object.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { applyRequest, createBoard, serializeBoard } from '../../src/domain/board';
import { cleanup, object, project, startHost } from '../helpers';
import { expect, test } from './fixtures';
import { board, node, saved } from './canvas';
import { guestContext, startSharedHost } from './shared-host';

const at = (x: number, y: number) => ({ x, y, width: 300, height: 180, rotation: 0 });
async function seeded(name: string) {
  const folder = await project(name), actor = { id: 'host-fixture', name: 'Host', kind: 'human' as const };
  await mkdir(join(folder, '.frames'), { recursive: true });
  const seed = applyRequest(createBoard(name, actor), { id: 'seed', commands: [
    { type: 'create', object: { ...object('note'), content: { text: 'Plan at https://example.test/note.' }, geometry: at(0, 0) } },
    { type: 'create', object: { ...object('shape', 'shape'), content: { text: 'https://example.test/shape' }, geometry: at(400, 0) } },
    { type: 'create', object: { ...object('text', 'text'), content: { text: 'Docs: (https://example.test/text)' }, geometry: at(800, 0) } },
    { type: 'create', object: { ...object('plain'), content: { text: 'javascript:alert(1) and `https://example.test/code`' }, geometry: at(0, 300) } },
  ] }, actor.id);
  await writeFile(join(folder, '.frames', 'board.json'), serializeBoard(seed));
  return folder;
}
async function ready(page: Page) {
  const view = () => page.locator('.react-flow__viewport').getAttribute('style');
  await saved(page);
  await expect.poll(async () => { const first = await view(); await page.waitForTimeout(250); return first === await view() && !first?.includes('scale(1)'); }).toBe(true);
}
/** Pages that open instead of a real site, so no test needs the network. */
async function offline(context: BrowserContext) { await context.route('https://example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Opened</title>' })); }
const opened = (context: BrowserContext) => context.waitForEvent('page');

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a typed address opens in a new tab on one click and the object stays put (${colorScheme})`, async ({ page, context }) => {
    await page.emulateMedia({ colorScheme }); await offline(context);
    const folder = await seeded('Text links '), host = await startHost(folder);
    try {
      await page.goto(host.browserUrl); await ready(page);
      const before = (await board(page, host.url)).objects.map(o => o.geometry);
      for (const [id, name, href] of [['note', 'https://example.test/note', 'https://example.test/note'], ['shape', 'https://example.test/shape', 'https://example.test/shape'],
        ['text', 'https://example.test/text', 'https://example.test/text']] as const) {
        const link = node(page, id).getByRole('link', { name, exact: true });
        await expect(link).toHaveAttribute('href', href);
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        await expect(link).toHaveCSS('color', colorScheme === 'light' ? 'rgb(82, 51, 170)' : 'rgb(196, 181, 255)');
        await expect(link).toHaveCSS('text-decoration-line', 'underline');
        const tab = opened(context);
        // The pointer moves a little while pressed, as a hand does: that must not drag the object.
        const box = await link.evaluate(element => { const { x, y, width, height } = element.getClientRects()[0]!; return { x, y, width, height }; });
        await page.mouse.move(box.x + 6, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 14, box.y + box.height / 2 + 3, { steps: 4 }); await page.mouse.up();
        const next = await tab; await next.waitForLoadState(); expect(next.url()).toBe(href); await next.close();
        // A click does not leave the link focused, which would outline the object as if it were selected.
        await expect(link).not.toBeFocused();
      }
      await saved(page);
      expect((await board(page, host.url)).objects.map(o => o.geometry)).toEqual(before);
      // The note keeps its typed text, including the full stop after the address.
      await expect(node(page, 'note').getByRole('textbox', { name: 'Note text' })).toHaveValue('Plan at https://example.test/note.');
    } finally { await host.stop(); await cleanup(folder); }
  });
}

test('other schemes and code stay plain text', async ({ page }) => {
  const folder = await seeded('Text links plain '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await ready(page);
    await expect(node(page, 'plain').getByRole('link')).toHaveCount(0);
    await expect(node(page, 'plain').getByRole('textbox', { name: 'Note text' })).toHaveValue('javascript:alert(1) and `https://example.test/code`');
    await expect(node(page, 'note').getByRole('link')).toHaveCount(1);
  } finally { await host.stop(); await cleanup(folder); }
});

test('the Hand tool pans over a link instead of opening it', async ({ page, context }) => {
  const folder = await seeded('Text links hand '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await ready(page);
    let tabs = 0; context.on('page', () => { tabs++; });
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Hand', exact: true }).click();
    // The link no longer takes the pointer, so Playwright's own click would wait for it; press where it is.
    const box = await node(page, 'note').getByRole('link').evaluate(element => { const { x, y, width, height } = element.getClientRects()[0]!; return { x, y, width, height }; });
    await page.mouse.click(box.x + 6, box.y + box.height / 2);
    await page.waitForTimeout(700); expect(tabs).toBe(0);
  } finally { await host.stop(); await cleanup(folder); }
});

test('a double-click on a link edits the note and opens nothing', async ({ page, context }) => {
  await offline(context);
  const folder = await seeded('Text links edit '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await ready(page);
    let tabs = 0; context.on('page', () => { tabs++; });
    const field = node(page, 'note').getByRole('textbox', { name: 'Note text' }), link = node(page, 'note').getByRole('link');
    await link.dblclick();
    await expect(field).toBeEditable(); await expect(field).toBeFocused();
    await expect(node(page, 'note').getByRole('link')).toHaveCount(0);
    await page.waitForTimeout(700); expect(tabs).toBe(0);
    await page.keyboard.type(' more'); await page.keyboard.press('Escape');
    await expect(field).not.toBeEditable(); await expect(field).toHaveValue('Plan at https://example.test/note. more');
    await expect(link).toHaveText('https://example.test/note');
    // Enter on the focused object edits, with the links in it.
    await node(page, 'note').focus(); await page.keyboard.press('Enter');
    await expect(field).toBeEditable(); await expect(field).toBeFocused();
    await page.keyboard.press('Escape'); await saved(page);
    expect(tabs).toBe(0);
  } finally { await host.stop(); await cleanup(folder); }
});

test('a link is reached by keyboard from its object and opens with Enter', async ({ page, context }) => {
  await offline(context);
  const folder = await seeded('Text links keys '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await ready(page);
    await node(page, 'note').focus();
    await page.keyboard.press('Tab');
    const link = node(page, 'note').getByRole('link'); await expect(link).toBeFocused();
    await expect(link).toHaveCSS('outline-style', 'solid');
    const tab = opened(context); await page.keyboard.press('Enter');
    const next = await tab; await next.waitForLoadState(); expect(next.url()).toBe('https://example.test/note');
  } finally { await host.stop(); await cleanup(folder); }
});

// The real Join board menu is a modal dialog, which makes the whole board inert until the guest joins; so the guest here is one whom
// the fixtures show on the board without a saved participant, which is what "not joined" means to the board itself.
test('a guest who has not saved as a participant can open a link', async ({ browser }) => {
  const folder = await seeded('Text links guest '), host = await startSharedHost(folder);
  const context = await guestContext(browser), page = await context.newPage();
  try {
    await offline(context);
    await page.goto(host.publicUrl); await ready(page);
    const tab = opened(context);
    await node(page, 'note').getByRole('link').click();
    const next = await tab; await next.waitForLoadState(); expect(next.url()).toBe('https://example.test/note');
  } finally { await context.close(); await host.stop(); await cleanup(folder); }
});
