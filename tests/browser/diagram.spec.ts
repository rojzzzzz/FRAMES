import { test, expect } from './fixtures';
import { type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRequest, createBoard, serializeBoard, type Board } from '../../src/domain/board';
import { must, cleanup, object, project, repository, startHost  } from '../helpers';
import { menuItem, moveTo, resizeTo, rotateTo, zoomIn, zoomOut } from './canvas';

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
const evidence = join(repository, 'docs', 'evidence', 'F05');
// CRLF line endings: a text conversion anywhere on the way would change these bytes.
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200">\r\n<rect width="320" height="200" fill="#dce8f5"/>\r\n<path d="M40 100h240" stroke="#26382f" stroke-width="8"/>\r\n</svg>\r\n');
const sha = createHash('sha256').update(svg).digest('hex');
async function saved(page: Page) { await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved'); }
async function board(page: Page, url: string): Promise<Board> { return (await page.request.get(url + 'api/board')).json(); }
async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 14 }); await page.mouse.up(); }
const center = (box: { x: number; y: number; width: number; height: number }) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
async function add(page: Page, url: string, type: 'Note' | 'Shape', text: string, x: number, y: number) {
  await page.getByRole('button', { name: type, exact: true }).click();
  if (type === 'Shape') await page.getByRole('menuitem', { name: 'Rectangle', exact: true }).click();
  const selected = page.locator('.react-flow__node.selected'), id = (await selected.getAttribute('data-id'))!;
  await selected.getByRole('textbox', { name: `${type} text`, exact: true }).fill(text); await moveTo(page, url, id, { x, y }); return id;
}

test('an image, nested groups and bound connectors survive edits and a host restart', async ({ page }) => {
  const folder = await project('Diagram café '); let host = await startHost(folder); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(host.url); await saved(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles({ name: 'architecture.svg', mimeType: 'image/svg+xml', buffer: svg });
    const image = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await expect(node(page, image).getByRole('img')).toHaveJSProperty('complete', true); await saved(page);
    await moveTo(page, host.url, image, { x: 900, y: 80 });

    const a = await add(page, host.url, 'Note', 'Request', 120, 420), b = await add(page, host.url, 'Shape', 'Response', 520, 420); await saved(page);
    await drag(page, center((await node(page, a).locator('.react-flow__handle[data-handleid="right"]').boundingBox())!), center((await node(page, b).locator('.react-flow__handle[data-handleid="left"]').boundingBox())!));
    await saved(page);
    let current = await board(page, host.url);
    expect(current.connections.map(c => [c.ends.source.objectId, c.ends.source.handle, c.ends.target.objectId, c.ends.target.handle])).toEqual([[a, 'right', b, 'left']]);

    await node(page, a).click(); await node(page, b).click({ modifiers: ['Shift'] });
    await menuItem(page, node(page, b), 'Group'); await saved(page);
    await page.getByRole('button', { name: 'Section', exact: true }).click(); await saved(page);
    current = await board(page, host.url);
    const group = current.objects.find(o => o.type === 'group')!.id, section = current.objects.find(o => o.type === 'section')!.id;
    expect(Object.fromEntries(current.objects.map(o => [o.id, o.parent ?? null]))).toEqual({ [image]: null, [a]: group, [b]: group, [group]: section, [section]: null });

    await zoomOut(page, 3); await resizeTo(page, host.url, section, 1400, 760);
    const area = (await node(page, section).boundingBox())!, picture = (await node(page, image).boundingBox())!, body = center(picture);
    const target = { x: area.x + area.width - picture.width / 2 - 40, y: area.y + area.height - picture.height / 2 - 40 };
    await drag(page, body, target); await saved(page);
    expect((await board(page, host.url)).objects.find(o => o.id === image)!.parent).toBe(section);
    const picture2 = (await board(page, host.url)).objects.find(o => o.id === image)!.geometry;
    await resizeTo(page, host.url, image, 400, picture2.height); await rotateTo(page, image, 30);

    await zoomIn(page, 3);
    const path = () => page.locator('.react-flow__edge path.react-flow__edge-path').getAttribute('d'), beforeMove = await path();
    const before = (await node(page, a).boundingBox())!, header = center((await node(page, section).locator('.section-heading').boundingBox())!);
    await drag(page, header, { x: header.x + 60, y: header.y + 40 }); await saved(page);
    const after = (await node(page, a).boundingBox())!;
    expect(after.x - before.x).toBeCloseTo(60, -1); expect(after.y - before.y).toBeCloseTo(40, -1);
    expect(await path()).not.toBe(beforeMove);

    const confirmed = await board(page, host.url);
    expect(confirmed.assets[sha]).toMatchObject({ path: `assets/${sha}.svg`, mediaType: 'image/svg+xml', size: svg.length, name: 'architecture.svg' });
    expect(confirmed.objects.find(o => o.id === image)).toMatchObject({ content: { assetId: sha }, geometry: { rotation: 30 } });
    expect(confirmed.objects.find(o => o.id === image)!.geometry.width).toBeCloseTo(400, -1);
    expect(JSON.parse(await readFile(join(folder, '.frames', 'board.json'), 'utf8'))).toEqual(confirmed);

    await host.stop(); host = await startHost(folder); await page.goto(host.url); await saved(page);
    expect(await board(page, host.url)).toEqual(confirmed);
    expect(Buffer.from(await (await page.request.get(`${host.url}api/assets/${sha}`)).body()).equals(svg)).toBe(true);
    expect((await readFile(join(folder, '.frames', 'assets', `${sha}.svg`))).equals(svg)).toBe(true);
    await expect(node(page, image).getByRole('img')).toHaveJSProperty('naturalWidth', 320);
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    const view = () => page.locator('.react-flow__viewport').getAttribute('style');
    await expect.poll(async () => { const first = await view(); await page.waitForTimeout(250); return first === await view() && !first?.includes('scale(1)'); }).toBe(true);
    await mkdir(evidence, { recursive: true }); await page.screenshot({ path: join(evidence, 'diagram-desktop.png') });
    await writeFile(join(evidence, 'board-after-restart.json'), serializeBoard(confirmed));
    expect(errors).toEqual([]);
  } finally { await host.stop(); await cleanup(folder); }
});

test('rich objects keep unfamiliar fields and attribution through browser edits', async ({ page }) => {
  const folder = await project('Rich extensions '); await mkdir(join(folder, '.frames', 'assets'), { recursive: true });
  await writeFile(join(folder, '.frames', 'assets', `${sha}.svg`), svg);
  const actor = { id: 'host-fixture', name: 'Host', kind: 'human' as const };
  const seed = applyRequest(createBoard('Rich board', actor), { id: 'seed', commands: [
    { type: 'asset', asset: { id: sha, mediaType: 'image/svg+xml', size: svg.length, name: 'architecture.svg', ...{ future: { colorProfile: 'srgb' } } } },
    { type: 'create', object: { ...object('section', 'section'), geometry: { x: 0, y: 0, width: 900, height: 600, rotation: 0 }, ...{ vendor: { lane: 2 } } } },
    { type: 'create', object: { ...object('image', 'image'), parent: 'section', content: { text: 'architecture.svg', assetId: sha, ...{ citation: 'figure 1' } } } },
    { type: 'create', object: { ...object('note'), geometry: { x: 500, y: 100, width: 240, height: 180, rotation: 0 }, parent: 'section' } },
    { type: 'connect', connection: { id: 'link', ends: { source: { objectId: 'image', handle: 'right' }, target: { objectId: 'note', handle: 'left' }, ...{ routing: 'future' } }, label: 'shows', style: { stroke: '#26382f', arrow: 'end', ...{ dash: [4, 2] } }, ...{ future: { weight: 3 } } } }
  ] }, actor.id);
  await writeFile(join(folder, '.frames', 'board.json'), serializeBoard(seed));
  const host = await startHost(folder);
  try {
    await page.goto(host.url); await saved(page);
    await moveTo(page, host.url, 'section', { x: 140 });
    await page.locator('.react-flow__edge-textbg').click({ button: 'right' });
    await page.getByRole('menu').getByRole('menuitemradio', { name: 'Both' }).click(); await page.keyboard.press('Escape'); await saved(page);
    const confirmed = await board(page, host.url), at = (id: string) => confirmed.objects.find(o => o.id === id)!;
    expect(must(confirmed.assets[sha], 'confirmed.assets[sha]')).toHaveProperty('future', { colorProfile: 'srgb' });
    expect(at('section').geometry.x).toBeCloseTo(140, -1);
    expect(at('section')).toMatchObject({ vendor: { lane: 2 }, provenance: { createdBy: actor.id, createdAt: seed.updatedAt } });
    expect(at('image').content).toHaveProperty('citation', 'figure 1');
    expect(confirmed.connections[0]).toMatchObject({ future: { weight: 3 }, ends: { routing: 'future' }, style: { arrow: 'both', dash: [4, 2] }, label: 'shows', provenance: { createdAt: seed.updatedAt } });
    expect(must(confirmed.connections[0], 'confirmed.connections[0]').provenance.updatedAt).not.toBe(seed.updatedAt);
  } finally { await host.stop(); await cleanup(folder); }
});
