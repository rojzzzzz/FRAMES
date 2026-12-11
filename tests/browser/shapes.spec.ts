import { test, expect } from './fixtures';
import { type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Board } from '../../src/domain/board';
import { SHAPE_PICKER as SHAPE_KINDS } from '../../src/client/shapes';
import { moveTo, resizeTo } from './canvas';
import { writeTable } from '../../src/client/table';
import { must, cleanup, project, repository, startHost  } from '../helpers';

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
async function saved(page: Page) { await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved'); }
async function board(page: Page, url: string): Promise<Board> { return (await page.request.get(url + 'api/board')).json(); }
const center = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

test('all thirteen shapes can be placed, resized, labelled, connected and reopened after a restart', async ({ page }) => {
  // Each shape is moved and resized by pointer and every change waits for its autosave: about a minute of work in all.
  test.setTimeout(120_000);
  const folder = await project('Shape library '); let host = await startHost(folder); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(host.url); await saved(page);
    const ids: string[] = []; await mkdir(join(repository, 'docs', 'evidence', 'WB-10'), { recursive: true });
    for (const [i, kind] of SHAPE_KINDS.entries()) {
      await page.getByRole('button', { name: 'Shape', exact: true }).click();
      if (i === 0) await page.getByRole('menu', { name: 'Shapes' }).screenshot({ path: join(repository, 'docs', 'evidence', 'WB-10', 'shape-menu.png') });
      await page.getByRole('menuitem', { name: kind.name, exact: true }).click();
      await expect(page.getByRole('menu')).toHaveCount(0);
      const selected = page.locator('.react-flow__node.selected'), id = (await selected.getAttribute('data-id'))!; ids.push(id);
      await selected.getByRole('textbox', { name: kind.id === 'table' ? 'Row 1, column 1' : 'Shape text', exact: true }).fill(kind.name);
      await moveTo(page, host.url, id, { x: 40 + i % 5 * 230, y: 120 + Math.floor(i / 5) * 220 }); await resizeTo(page, host.url, id, 180, 130);
      if (kind.id !== 'table') await expect(node(page, id).locator('svg.shape-outline')).toHaveAttribute('viewBox', '0 0 180 130');
    }
    await page.locator('.react-flow__pane').click({ position: { x: 1300, y: 820 } }); await saved(page);
    for (let i = 0; i + 1 < ids.length; i++) {
      const from = center((await node(page, must(ids[i], 'ids[i]')).locator('.react-flow__handle[data-handleid="right"]').boundingBox())!);
      const to = center((await node(page, must(ids[i + 1], 'ids[i + 1]')).locator('.react-flow__handle[data-handleid="left"]').boundingBox())!);
      await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 10 }); await page.mouse.up();
    }
    await page.locator('.react-flow__pane').click({ position: { x: 1300, y: 820 } }); await saved(page);
    const confirmed = await board(page, host.url), labelledTable = writeTable([['Table', '', ''], ['', '', ''], ['', '', '']]);
    expect(confirmed.connections.map(c => [c.ends.source.objectId, c.ends.target.objectId])).toEqual(ids.slice(1).map((id, i) => [ids[i], id]));
    expect(ids.map(id => confirmed.objects.find(o => o.id === id))).toEqual(SHAPE_KINDS.map(kind => expect.objectContaining({ type: 'shape', content: { text: kind.id === 'table' ? labelledTable : kind.name, shape: kind.id }, geometry: expect.objectContaining({ width: 180, height: 130 }) })));

    await host.stop(); host = await startHost(folder); await page.goto(host.url); await saved(page);
    expect(await board(page, host.url)).toEqual(confirmed);
    for (const [i, kind] of SHAPE_KINDS.entries()) {
      await expect(node(page, must(ids[i], 'ids[i]')).locator('.canvas-object')).toHaveAttribute('data-shape', kind.id);
      await expect(node(page, must(ids[i], 'ids[i]')).getByRole('textbox', { name: kind.id === 'table' ? 'Row 1, column 1' : 'Shape text', exact: true })).toHaveValue(kind.name);
    }
    await expect(page.locator('.react-flow__edge')).toHaveCount(12);
    await page.screenshot({ path: join(repository, 'docs', 'evidence', 'WB-10', 'shape-library.png') });
    expect(errors).toEqual([]);
  } finally { await host.stop(); await cleanup(folder); }
});

test('the shape menu works by keyboard and closes when you go elsewhere', async ({ page }) => {
  const folder = await project('Shape menu '); const host = await startHost(folder);
  try {
    await page.goto(host.url); await saved(page);
    const toggle = page.getByRole('button', { name: 'Shape', exact: true }), menu = page.getByRole('menu', { name: 'Shapes' });
    await toggle.click(); await expect(page.getByRole('menuitem', { name: 'Rectangle' })).toBeFocused();
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown'); await expect(page.getByRole('menuitem', { name: 'Parallelogram' })).toBeFocused();
    await page.keyboard.press('Escape'); await expect(menu).toHaveCount(0); await expect(toggle).toBeFocused();
    await toggle.click(); await page.getByRole('button', { name: 'Note', exact: true }).click(); await expect(menu).toHaveCount(0);
    await toggle.click(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
    await expect(page.locator('.react-flow__node.selected .canvas-object')).toHaveAttribute('data-shape', 'circle');
    await page.keyboard.press('Escape'); await saved(page);
    expect((await board(page, host.url)).objects.at(-1)!.geometry).toMatchObject({ width: 180, height: 180 });
  } finally { await host.stop(); await cleanup(folder); }
});
