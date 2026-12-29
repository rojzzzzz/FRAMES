import { test, expect } from './fixtures';
import { type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRequest, createBoard, serializeBoard, type Board } from '../../src/domain/board';
import { must, cleanup, object, project, startHost  } from '../helpers';

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
async function saved(page: Page) { await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved'); }
/** Opening a board fits it to the window; wait until that view stops moving. */
async function settled(page: Page) {
  const view = () => page.locator('.react-flow__viewport').getAttribute('style');
  await expect.poll(async () => { const first = await view(); await page.waitForTimeout(250); return first === await view() && !first?.includes('scale(1)'); }).toBe(true);
}
async function board(page: Page, url: string): Promise<Board> { return (await page.request.get(url + 'api/board')).json(); }
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + dx, from.y + dy, { steps: 14 }); await page.mouse.up(); }
const center = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="#dce8f5"/></svg>');
const sha = createHash('sha256').update(svg).digest('hex');

async function seeded(name: string) {
  const folder = await project(name), actor = { id: 'host-fixture', name: 'Host', kind: 'human' as const };
  await mkdir(join(folder, '.frames', 'assets'), { recursive: true }); await writeFile(join(folder, '.frames', 'assets', `${sha}.svg`), svg);
  const at = (x: number, y: number, width: number, height: number) => ({ x, y, width, height, rotation: 0 });
  const seed = applyRequest(createBoard(name, actor), { id: 'seed', commands: [
    { type: 'asset', asset: { id: sha, mediaType: 'image/svg+xml', size: svg.length, name: 'pic.svg' } },
    { type: 'create', object: { ...object('section', 'section'), content: { text: 'Plan' }, geometry: at(0, 0, 700, 500) } },
    { type: 'create', object: { ...object('image', 'image'), parent: 'section', content: { text: 'pic.svg', assetId: sha }, geometry: at(60, 120, 240, 160) } },
    { type: 'create', object: { ...object('note'), content: { text: 'Note body' }, geometry: at(800, 0, 240, 180) } },
    { type: 'create', object: { ...object('shape', 'shape'), content: { text: 'Shape body' }, geometry: at(800, 260, 240, 180) } },
    { type: 'create', object: { ...object('text', 'text'), content: { text: 'Text body' }, geometry: at(1100, 0, 240, 120) } },
    { type: 'create', object: { ...object('group', 'group'), content: { text: '' }, geometry: at(1100, 260, 300, 240) } },
    { type: 'create', object: { ...object('member'), parent: 'group', content: { text: 'In group' }, geometry: at(150, 120, 120, 90) } }
  ] }, actor.id);
  await writeFile(join(folder, '.frames', 'board.json'), serializeBoard(seed));
  return folder;
}

test('every object moves by dragging its body, and images leave and rejoin a section', async ({ page }) => {
  const folder = await seeded('Move by body '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page); await settled(page);
    await expect(page.locator('.object-grip')).toHaveCount(0);
    // Group and section bodies are pressed away from the objects they hold.
    const grab: Record<string, (box: { x: number; y: number; width: number; height: number }) => { x: number; y: number }> = {
      note: center, shape: center, text: center, image: center,
      group: b => ({ x: b.x + b.width * 0.2, y: b.y + b.height * 0.2 }), section: b => ({ x: b.x + b.width * 0.8, y: b.y + b.height * 0.8 })
    };
    for (const [id, point] of Object.entries(grab)) {
      const before = (await node(page, id).boundingBox())!, geometry = (await board(page, host.url)).objects.find(o => o.id === id)!.geometry;
      await drag(page, point(before), 30, 20); await saved(page);
      const after = (await node(page, id).boundingBox())!;
      expect(Math.abs(after.x - before.x - 30), id).toBeLessThan(4); expect(Math.abs(after.y - before.y - 20), id).toBeLessThan(4);
      expect((await board(page, host.url)).objects.find(o => o.id === id)!.geometry.x, id).toBeGreaterThan(geometry.x);
    }

    const area = (await node(page, 'section').boundingBox())!;
    let picture = (await node(page, 'image').boundingBox())!;
    await drag(page, center(picture), area.x + area.width + picture.width - picture.x, 0); await saved(page);
    expect((await board(page, host.url)).objects.find(o => o.id === 'image')!.parent ?? null).toBeNull();
    picture = (await node(page, 'image').boundingBox())!;
    await drag(page, center(picture), center(area).x - center(picture).x, center(area).y - center(picture).y); await saved(page);
    expect((await board(page, host.url)).objects.find(o => o.id === 'image')!.parent).toBe('section');
  } finally { await host.stop(); await cleanup(folder); }
});

test('text is edited only after a double-click, and Escape or clicking away ends editing', async ({ page }) => {
  const folder = await seeded('Edit on double-click '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page); await settled(page);
    for (const [id, name] of [['note', 'Note text'], ['shape', 'Shape text'], ['text', 'Text text']] satisfies [string, string][]) {
      const box = node(page, must(id, 'id')).getByRole('textbox', { name, exact: true });
      await node(page, must(id, 'id')).click(); await page.keyboard.type('ignored');
      await expect(box).not.toBeEditable(); await expect(box).toHaveValue(/ body$/);
      await node(page, must(id, 'id')).dblclick(); await expect(box).toBeEditable(); await expect(box).toBeFocused();
      await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(`Edited ${id}`);
      if (id === 'text') await page.locator('.react-flow__pane').click({ position: { x: 20, y: 400 } }); else await page.keyboard.press('Escape');
      await expect(box).not.toBeEditable(); await expect(box).toHaveValue(`Edited ${id}`);
    }
    const title = node(page, 'section').getByRole('textbox', { name: 'Section title' });
    const area = (await node(page, 'section').boundingBox())!;
    await page.mouse.click(area.x + area.width * 0.8, area.y + area.height * 0.8); await expect(title).not.toBeEditable();
    await node(page, 'section').locator('.section-heading').dblclick(); await expect(title).toBeEditable(); await expect(title).toBeFocused();
    await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('Roadmap'); await page.keyboard.press('Escape');
    await expect(title).not.toBeEditable(); await saved(page);
    const text = Object.fromEntries((await board(page, host.url)).objects.map(o => [o.id, o.content.text]));
    expect(text).toMatchObject({ note: 'Edited note', shape: 'Edited shape', text: 'Edited text', section: 'Roadmap' });
  } finally { await host.stop(); await cleanup(folder); }
});
