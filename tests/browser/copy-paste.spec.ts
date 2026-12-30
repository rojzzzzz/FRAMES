import { test, expect } from './fixtures';
import { type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRequest, createBoard, serializeBoard, type Board } from '../../src/domain/board';
import { must, cleanup, object, project, startHost  } from '../helpers';

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
async function saved(page: Page) { await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved'); }
async function board(page: Page, url: string): Promise<Board> { return (await page.request.get(url + 'api/board')).json(); }
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120"><rect width="200" height="120" fill="#dce8f5"/></svg>');
const sha = createHash('sha256').update(svg).digest('hex');
const at = (x: number, y: number, width = 160, height = 100) => ({ x, y, width, height, rotation: 0 });
/** A picture another app left on the clipboard: a 1×1 PNG. */
async function clipboardPicture(page: Page) {
  await page.evaluate(async () => {
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), c => c.charCodeAt(0));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })]);
  });
}

test('copy, paste and duplicate keep contents, connectors and the same picture through a restart', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const folder = await project('Copy paste '); await mkdir(join(folder, '.frames', 'assets'), { recursive: true });
  await writeFile(join(folder, '.frames', 'assets', `${sha}.svg`), svg);
  const actor = { id: 'host-fixture', name: 'Host', kind: 'human' as const };
  const seed = applyRequest(createBoard('Copy paste', actor), { id: 'seed', commands: [
    { type: 'asset', asset: { id: sha, mediaType: 'image/svg+xml', size: svg.length, name: 'plan.svg' } },
    { type: 'create', object: { ...object('section', 'section'), content: { text: 'Flow' }, geometry: at(40, 40, 520, 300) } },
    { type: 'create', object: { ...object('group', 'group'), content: { text: '' }, parent: 'section', geometry: at(20, 70, 460, 160) } },
    { type: 'create', object: { ...object('a'), content: { text: 'Request' }, parent: 'group', geometry: at(20, 30) } },
    { type: 'create', object: { ...object('b', 'shape'), content: { text: 'Response', shape: 'cloud' }, parent: 'group', geometry: at(280, 30) } },
    { type: 'create', object: { ...object('c'), content: { text: 'Later' }, geometry: at(700, 400) } },
    { type: 'create', object: { ...object('image', 'image'), content: { text: 'plan.svg', assetId: sha }, geometry: at(700, 60, 200, 120) } },
    { type: 'connect', connection: { id: 'link', ends: { source: { objectId: 'a', handle: 'right' }, target: { objectId: 'b', handle: 'left' } }, label: 'asks', style: { stroke: '#26382f', arrow: 'end' } } }
  ] }, actor.id);
  await writeFile(join(folder, '.frames', 'board.json'), serializeBoard(seed));
  let host = await startHost(folder); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(host.browserUrl); await saved(page);

    await node(page, 'section').locator('.section-heading').click();
    await page.keyboard.press('Control+C'); await page.keyboard.press('Control+V'); await saved(page);
    let current = await board(page, host.url);
    const copies = current.objects.filter(o => !seed.objects.some(s => s.id === o.id));
    expect(copies.map(o => [o.type, o.content.text])).toEqual([['section', 'Flow'], ['group', ''], ['note', 'Request'], ['shape', 'Response']]);
    const [section, group, a, b] = copies;
    expect(must(section, 'section').geometry).toMatchObject({ x: 64, y: 64 }); expect([must(group, 'group').parent, must(a, 'a').parent, must(b, 'b').parent]).toEqual([must(section, 'section').id, must(group, 'group').id, must(group, 'group').id]);
    expect(must(b, 'b').content.shape).toBe('cloud');
    expect(current.connections.map(c => [c.ends.source.objectId, c.ends.target.objectId, c.label])).toEqual([['a', 'b', 'asks'], [must(a, 'a').id, must(b, 'b').id, 'asks']]);
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(1);
    await expect(page.locator('.react-flow__node.selected')).toHaveAttribute('data-id', must(section, 'section').id);

    // A picture left on the clipboard by another app never replaces a FRAMES copy of an image.
    await clipboardPicture(page);
    await node(page, 'image').click(); await page.keyboard.press('Control+C'); await page.keyboard.press('Control+V'); await saved(page);
    current = await board(page, host.url);
    expect(current.objects.filter(o => o.type === 'image').map(o => o.content.assetId)).toEqual([sha, sha]);
    expect(Object.keys(current.assets)).toEqual([sha]);

    // Ctrl+D duplicates without touching the clipboard; pasting again still gives the copied picture, one step further on.
    await node(page, 'c').click(); await page.keyboard.press('Control+D'); await saved(page);
    current = await board(page, host.url);
    const duplicate = current.objects.at(-1)!;
    expect(duplicate).toMatchObject({ type: 'note', parent: null, content: { text: 'Later' }, geometry: { x: 724, y: 424 } });
    await page.keyboard.press('Control+V'); await saved(page);
    current = await board(page, host.url);
    expect(current.objects.at(-1)).toMatchObject({ type: 'image', content: { assetId: sha }, geometry: { x: 748, y: 108 } });

    // A picture copied in another app still pastes as a new image.
    await clipboardPicture(page); await page.keyboard.press('Control+V');
    await expect.poll(async () => Object.keys((await board(page, host.url)).assets).length).toBe(2); await saved(page);

    const confirmed = await board(page, host.url);
    await host.stop(); host = await startHost(folder); await page.goto(host.browserUrl); await saved(page);
    expect(await board(page, host.url)).toEqual(confirmed);
    await expect(page.locator('.react-flow__edge')).toHaveCount(2);
    expect(errors).toEqual([]);
  } finally { await host.stop(); await cleanup(folder); }
});
