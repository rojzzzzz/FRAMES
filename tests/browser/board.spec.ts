import { test, expect } from './fixtures';
import { type Page } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRequest, createBoard, serializeBoard, type Board } from '../../src/domain/board';
import { menuItem, moveTo, resizeTo } from './canvas';
import { must, cleanup, object, project, startHost  } from '../helpers';

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
async function saved(page: Page) { await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved'); }
async function board(page: Page, url: string): Promise<Board> { return (await page.request.get(url + 'api/board')).json(); }
async function drag(page: Page, x: number, y: number, dx: number, dy: number) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 12 }); await page.mouse.up(); }
async function add(page: Page, type: 'Note' | 'Text' | 'Shape', text: string) {
  await page.getByRole('button', { name: type, exact: true }).click();
  if (type === 'Shape') await page.getByRole('menuitem', { name: 'Rectangle', exact: true }).click();
  if (type === 'Text') await drag(page, 540, 260, 240, 120);
  const selected = page.locator('.react-flow__node.selected'), id = (await selected.getAttribute('data-id'))!;
  await selected.getByRole('textbox', { name: `${type} text`, exact: true }).fill(text); return id;
}
test('create, edit, move, resize, rotate and layer survive a full Windows host restart', async ({ page, browser }) => {
  const folder = await project('Product café '); let host = await startHost(folder); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(host.browserUrl); await saved(page); await page.screenshot({ path: test.info().outputPath('empty-desktop.png') });
    const note = await add(page, 'Note', 'Decisions stay with the project.\nCafé · 日本語'); await moveTo(page, host.url, note, { x: 100, y: 100 });
    const text = await add(page, 'Text', 'A shared place to think'); await moveTo(page, host.url, text, { x: 470, y: 110 }); await resizeTo(page, host.url, text, 410, 130);
    const shape = await add(page, 'Shape', 'Preserve content, layout and history'); await moveTo(page, host.url, shape, { x: 360, y: 390 }); await resizeTo(page, host.url, shape, 280, 180);
    const rotate = (await node(page, shape).getByRole('button', { name: 'Rotate object', exact: true }).boundingBox())!, rect = (await node(page, shape).boundingBox())!;
    const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }, start = { x: rotate.x + rotate.width / 2, y: rotate.y + rotate.height / 2 };
    const vx = start.x - center.x, vy = start.y - center.y, angle = Math.PI / 4;
    await drag(page, start.x, start.y, center.x + vx * Math.cos(angle) - vy * Math.sin(angle) - start.x, center.y + vx * Math.sin(angle) + vy * Math.cos(angle) - start.y);
    await saved(page); let current = await board(page, host.url); expect(current.objects.find(o => o.id === shape)!.geometry.rotation).toBeGreaterThan(40);
    const beforeSize = current.objects.find(o => o.id === shape)!.geometry;
    const resize = (await node(page, shape).getByRole('button', { name: 'Resize right bottom', exact: true }).boundingBox())!;
    const radians = beforeSize.rotation * Math.PI / 180;
    await drag(page, resize.x + resize.width / 2, resize.y + resize.height / 2, Math.cos(radians) * 50 - Math.sin(radians) * 30, Math.sin(radians) * 50 + Math.cos(radians) * 30);
    await saved(page); current = await board(page, host.url);
    expect(current.objects.find(o => o.id === shape)!.geometry.width).toBeGreaterThan(beforeSize.width + 40); expect(current.objects.find(o => o.id === shape)!.geometry.height).toBeGreaterThan(beforeSize.height + 20);
    const beforeMove = current.objects.find(o => o.id === shape)!.geometry, body = (await node(page, shape).boundingBox())!;
    await drag(page, body.x + body.width / 2, body.y + body.height / 2, 42, 24); await saved(page);
    current = await board(page, host.url); expect(current.objects.find(o => o.id === shape)!.geometry.x).toBeGreaterThan(beforeMove.x + 30);
    await menuItem(page, node(page, shape), 'Send backward'); await saved(page); expect((await board(page, host.url)).order).toEqual([note, shape, text]);
    await menuItem(page, node(page, shape), 'Bring forward'); await saved(page);
    await menuItem(page, node(page, note), 'Bring forward'); await saved(page);
    const confirmed = await board(page, host.url); expect(confirmed.order).toEqual([text, note, shape]);
    expect(JSON.parse(await readFile(join(folder, '.frames', 'board.json'), 'utf8'))).toEqual(confirmed);
    await host.stop(); host = await startHost(folder); await page.goto(host.browserUrl); await saved(page);
    expect(await board(page, host.url)).toEqual(confirmed);
    await expect(node(page, note).getByRole('textbox')).toHaveValue('Decisions stay with the project.\nCafé · 日本語');
    let previousLayer = -Infinity;
    for (const id of confirmed.order) {
      const layer = await node(page, id).evaluate(el => Number(getComputedStyle(el).zIndex));
      expect(layer).toBeGreaterThan(previousLayer);
      previousLayer = layer;
    }
    await node(page, shape).click(); await page.screenshot({ path: test.info().outputPath('board-desktop.png') });
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      await mobile.goto(host.browserUrl); await saved(mobile); await node(mobile, note).click();
      expect(await mobile.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      for (const name of ['Note', 'Text', 'Shape']) await expect(mobile.getByRole('button', { name, exact: true })).toBeVisible();
      await node(mobile, note).click({ button: 'right' });
      const menu = (await mobile.getByRole('menu').boundingBox())!;
      expect(menu.x).toBeGreaterThanOrEqual(0); expect(menu.x + menu.width).toBeLessThanOrEqual(390); expect(menu.y + menu.height).toBeLessThanOrEqual(844);
      await mobile.screenshot({ path: test.info().outputPath('board-mobile.png') });
    } finally { await mobile.close(); }
    expect(errors).toEqual([]);
    await writeFile(test.info().outputPath('board-after-restart.json'), serializeBoard(confirmed));
    await writeFile(test.info().outputPath('browser-result.json'), JSON.stringify({ verifiedAt: new Date().toISOString(), browser: browser.version(), platform: process.platform, restarted: true, stableIdentities: confirmed.objects.map(o => o.id), pageErrors: errors }, null, 2) + '\n');
  } finally { await host.stop(); await cleanup(folder); }
});
test('distinguishes unsaved, saving and confirmed state and retains local work through a failed save', async ({ page }) => {
  const folder = await project('Save state '), host = await startHost(folder); let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }); let held = true;
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.route('**/api/commands', async route => { if (held) { held = false; await gate; } await route.continue(); });
    const id = await add(page, 'Note', 'Waiting for confirmation'); await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'unsaved');
    await page.keyboard.press('Control+s'); await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saving');
    expect(JSON.parse(await readFile(join(folder, '.frames', 'board.json'), 'utf8')).objects).toHaveLength(0);
    release(); await saved(page); await page.unroute('**/api/commands');
    let fail = true;
    await page.route('**/api/commands', async route => { if (fail) { fail = false; await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Disk unavailable. Retry to save your changes.' }) }); } else await route.continue(); });
    await node(page, id).dblclick(); await node(page, id).getByRole('textbox').fill('Still local after failure'); await page.keyboard.press('Control+s');
    await expect(page.locator('.board-status')).toHaveText('Not saved'); await expect(node(page, id).getByRole('textbox')).toHaveValue('Still local after failure');
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').content.text).toBe('Waiting for confirmation');
    await page.getByRole('button', { name: 'Retry', exact: true }).click(); await saved(page);
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').content.text).toBe('Still local after failure');
  } finally { release(); await host.stop(); await cleanup(folder); }
});
test('preserves unfamiliar metadata through running-product edits and restart', async ({ page }) => {
  const folder = await project('Extensions '); await mkdir(join(folder, '.frames'));
  const actor = { id: 'host-fixture', name: 'Host', kind: 'human' as const, future: { retain: true } };
  const base = { ...createBoard('Extension board', actor), extensions: { 'unknown.vendor/v7': { values: [false, 0, null, 'ñ'] } }, unknownRoot: { retain: true } };
  const originalNote = object('extension-note');
  const note = { ...originalNote, content: { ...originalNote.content, future: { citation: 'source' } },
    geometry: { ...originalNote.geometry, future: { originalUnits: 'px' } }, style: { ...originalNote.style, future: [1, 2, 3] },
    provenance: { future: { authorTrail: ['x'] } } };
  const seed = applyRequest(base, { id: 'seed', commands: [{ type: 'create', object: note }] }, actor.id); await writeFile(join(folder, '.frames', 'board.json'), serializeBoard(seed));
  let host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page); await node(page, note.id).click();
    await node(page, note.id).dblclick(); await node(page, note.id).getByRole('textbox').fill('Updated without flattening'); await resizeTo(page, host.url, note.id, 330, 180);
    const confirmed = await board(page, host.url), result = must(confirmed.objects[0], 'confirmed.objects[0]');
    expect(confirmed.extensions).toEqual(seed.extensions); expect(confirmed).toHaveProperty('unknownRoot', base.unknownRoot); expect(confirmed.participants[actor.id]).toEqual({ ...seed.participants[actor.id], icon: 'stamps/star' });
    expect(result.content).toHaveProperty('future', note.content.future);
    expect(result.geometry).toHaveProperty('future', note.geometry.future); expect(result.style).toHaveProperty('future', note.style.future);
    expect(result.provenance).toHaveProperty('future', { authorTrail: ['x'] });
    await host.stop(); host = await startHost(folder); await page.goto(host.browserUrl); await saved(page); expect(await board(page, host.url)).toEqual(confirmed);
  } finally { await host.stop(); await cleanup(folder); }
});
