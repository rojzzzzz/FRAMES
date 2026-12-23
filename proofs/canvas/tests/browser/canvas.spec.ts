import { test, expect, type Page } from '@playwright/test';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Board } from '../../src/document';

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
async function save(page: Page): Promise<Board> {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const download = await pending;
  return JSON.parse(await readFile((await download.path())!, 'utf8'));
}
async function drag(page: Page, x: number, y: number, dx: number, dy: number) {
  await page.mouse.move(x, y); await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 12 }); await page.mouse.up();
}
test('canvas edits, group transforms, bindings, Markdown and originals survive download and reopen', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A board with memory' })).toBeVisible();
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Architecture' })).toBeVisible();
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  const before = await save(page);
  const connectorPath = await page.locator('.react-flow__edge-path').getAttribute('d');
  await mkdir('evidence', { recursive: true });
  await page.screenshot({ path: test.info().outputPath('canvas-initial.png'), fullPage: true });
  // Move and resize every object through its visible handles, not a test-only API.
  for (const id of ['note-question', 'shape-answer', 'image-architecture', 'document-findings', 'section-research']) {
    const header = node(page, id).locator('.object-header');
    const rect = (await header.boundingBox())!;
    const child = id === 'section-research' ? await node(page, 'note-question').boundingBox() : null;
    await drag(page, rect.x + 60, rect.y + 18, 12, 12);
    if (child) {
      const movedChild = (await node(page, 'note-question').boundingBox())!;
      const movedHeader = (await header.boundingBox())!;
      expect(movedHeader.x - rect.x).toBeGreaterThan(8);
      expect(movedChild.x - child.x).toBeCloseTo(movedHeader.x - rect.x, 2);
      expect(movedChild.y - child.y).toBeCloseTo(movedHeader.y - rect.y, 2);
    }
    await header.click({ position: { x: 70, y: 20 } });
    const handle = node(page, id).locator('.react-flow__resize-control.handle.bottom.right');
    await expect(handle).toBeVisible();
    const resize = (await handle.boundingBox())!;
    await drag(page, resize.x + resize.width / 2, resize.y + resize.height / 2, 18, 14);
  }
  await node(page, 'note-question').getByRole('textbox').fill('Edited note · ñ');
  await node(page, 'shape-answer').getByRole('textbox').fill('Edited shape');
  await node(page, 'document-findings').getByRole('button', { name: 'Edit', exact: true }).click();
  const markdown = '# Edited findings\n\n**Preserved** source · 日本語\n\n- one\n- two\n';
  await page.getByRole('textbox', { name: 'Markdown source' }).fill(markdown);
  await node(page, 'document-findings').getByRole('button', { name: 'Read', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Edited findings' })).toBeVisible();
  const edited = await save(page);
  await writeFile('evidence/edited-board.json', JSON.stringify(edited, null, 2) + '\n');
  expect(edited.nodes.map(n => n.id)).toEqual(before.nodes.map(n => n.id));
  for (let i = 0; i < edited.nodes.length; i++) {
    expect(edited.nodes[i].position).not.toEqual(before.nodes[i].position);
    expect(edited.nodes[i].width).toBeGreaterThan(Number(before.nodes[i].style?.width));
  }
  expect(edited.edges).toEqual(before.edges);
  expect(await page.locator('.react-flow__edge-path').getAttribute('d')).not.toBe(connectorPath);
  expect(edited.extensions).toEqual(before.extensions);
  expect(edited.assets).toEqual(before.assets);
  expect(edited.nodes[4].data.text).toBe(markdown);
  expect(Buffer.from(edited.assets['asset-architecture'].base64, 'base64'))
    .toEqual(await readFile(resolve('public/fixtures/architecture.svg')));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'A board with memory' })).toBeVisible();
  await page.getByLabel('Open board', { exact: true }).setInputFiles({ name: 'edited.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(edited)) });
  await expect(page.getByRole('heading', { name: 'Edited findings' })).toBeVisible();
  const reopened = await save(page);
  // Selection/measurement flags are view state; all durable fields must be identical.
  const durable = (board: Board) => ({ ...board, nodes: board.nodes.map(({ selected, dragging, resizing, measured, ...n }) => n) });
  expect(durable(reopened)).toEqual(durable(edited));
  await page.screenshot({ path: test.info().outputPath('canvas-edited.png'), fullPage: true });
  expect(errors).toEqual([]);
});
test('a rejected import leaves the current board intact', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A board with memory' })).toBeVisible();
  const before = await save(page);
  await page.getByLabel('Open board', { exact: true }).setInputFiles({ name: 'future.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...before, version: 99 })) });
  await expect(page.getByRole('alert')).toContainText('Unsupported board format or version');
  expect(await save(page)).toEqual(before);
});
