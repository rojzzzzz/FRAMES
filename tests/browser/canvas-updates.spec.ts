import { once } from 'node:events';
import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter, type AgentOutcome } from '../../src/server/agent-sessions';
import type { Command, Field, NewObject } from '../../src/domain/board';
import { cleanup, must, object, project } from '../helpers';
import { menuItem, node } from './canvas';

const at = (x: number, y: number, width = 240, height = 180) => ({ x, y, width, height, rotation: 0 });
const item = (id: string, type: NewObject['type'], more: Partial<NewObject> = {}): Command => ({ type: 'create', object: { ...object(id, type), ...more } });
const PICTURE = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="180"><rect width="240" height="180" fill="red"/></svg>');
const LOST = Buffer.from(PICTURE.toString().replace('red', 'green'));

/** Counts each time React draws a board object, by reading what every commit did. */
function countDraws() {
  type Fiber = { type: unknown; flags: number; alternate: Fiber | null; child: Fiber | null; sibling: Fiber | null;
    memoizedProps: { data?: { object?: { id: string } }; positionAbsoluteX?: number } | null };
  const drawn: string[] = [];
  Object.assign(window, { framesDrawn: drawn, __REACT_DEVTOOLS_GLOBAL_HOOK__: {
    supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    onCommitFiberRoot(_: unknown, root: { current: Fiber }) {
      const stack = [root.current];
      for (let fiber = stack.pop(); fiber; fiber = stack.pop()) {
        const before = fiber.alternate, props = fiber.memoizedProps, id = props?.data?.object?.id;
        // 1 is React's flag for a component that ran in this commit.
        if (id !== undefined && props?.positionAbsoluteX !== undefined && typeof fiber.type === 'function' && fiber.flags & 1) drawn.push(id);
        // A subtree React skipped keeps the child it had.
        if (!before || before.child !== fiber.child) for (let child = fiber.child; child; child = child.sibling) stack.push(child);
      }
    } } });
}
const drawn = (page: Page) => page.evaluate(() => { const { framesDrawn } = window as unknown as { framesDrawn: string[] }; return [...new Set(framesDrawn.splice(0))].sort(); });

/** A host with a fake agent and a board holding one of every kind of object. */
async function openBoard() {
  const folder = await project('Canvas updates '), store = await ProjectStore.open(folder);
  const runs: { read: (id: string) => Promise<unknown>; end: (outcome: AgentOutcome) => void }[] = [];
  const agent: AgentAdapter = { async open() { return { async run(_payload, { call }) {
    return new Promise<AgentOutcome>(end => runs.push({ read: id => call('read_objects', { ids: [id] }), end }));
  } }; } };
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ Codex: agent }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
  const upload = async (name: string, type: string, body: Buffer) => {
    const response = await fetch(url + 'api/assets', { method: 'POST', headers: { 'Content-Type': type, 'X-Frames-Asset-Name': name, Origin: url.slice(0, -1) }, body: new Uint8Array(body) });
    expect(response.ok).toBe(true);
    return await response.json() as { id: string; name: string; size: number; mediaType: string };
  };
  const picture = await upload('view.svg', 'image/svg+xml', PICTURE), source = await upload('plan.md', 'text/markdown', Buffer.from('# Plan'));
  await store.change({ id: 'seed', commands: [
    { type: 'asset', asset: picture }, { type: 'asset', asset: source },
    item('section', 'section', { geometry: at(0, 500, 500, 300) }), item('inside', 'note', { parent: 'section', geometry: at(40, 70) }),
    item('group', 'group', { geometry: at(300, 250) }), item('note', 'note', { geometry: at(0, 0) }), item('text', 'text', { geometry: at(300, 0) }), item('shape', 'shape', { geometry: at(600, 0), content: { text: 'Box', shape: 'diamond' } }),
    item('table', 'shape', { geometry: at(900, 0), content: { text: '| a | b |\n| --- | --- |\n| c | d |', shape: 'table' } }), item('sticker', 'sticker', { geometry: at(1200, 0), content: { text: '🎉' } }),
    item('stroke', 'stroke', { geometry: at(600, 250), content: { text: '', points: [[0, 0], [1, 1]] } }), item('image', 'image', { geometry: at(900, 250), content: { text: 'view.svg', assetId: picture.id } }),
    item('document', 'document', { geometry: at(600, 500), content: { text: 'plan.md', assetId: source.id, images: {} } }),
    item('link', 'link', { geometry: at(900, 500), content: { url: 'https://example.com/a', text: 'Page', preview: { status: 'ready', site: 'example.com' } } }),
    { type: 'connect', connection: { id: 'wire', ends: { source: { objectId: 'image', handle: 'left' }, target: { objectId: 'shape', handle: 'bottom' } }, label: '', style: { stroke: '#4f6357', arrow: 'end' } } },
  ] });
  let changes = 0;
  /** A change saved by someone else. */
  const set = (id: string, field: Field, value: unknown, by?: string) => {
    const target = must(store.read().objects.find(o => o.id === id), id);
    return store.change({ id: `remote-${++changes}`, commands: [{ type: 'set', objectId: id, field, value, expected: target.versions[field] ?? target.incarnation, incarnation: target.incarnation }] }, by);
  };
  return { url, store, set, runs, upload, stop: async () => { for (const run of runs) run.end({ status: 'completed', explanation: 'Done.' }); server.close(); server.closeAllConnections(); await store.idle(); await cleanup(folder); } };
}
async function ready(page: Page, url: string) {
  await page.addInitScript(countDraws);
  await page.goto(url);
  await expect(node(page, 'image').locator('img').first()).toBeVisible();
  const view = () => page.locator('.react-flow__viewport').getAttribute('style');
  await expect.poll(async () => { const first = await view(); await page.waitForTimeout(400); return first === await view() && (await drawn(page)).length === 0; }).toBe(true);
}

test('a change by someone else shows on every kind of object and redraws no other', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    const on = (id: string) => node(page, id), only = async (id: string) => expect(await drawn(page)).toEqual([id]);
    const texts: [string, unknown, () => Promise<void>][] = [
      ['section', 'New title', () => expect(on('section').getByLabel('Section title')).toHaveValue('New title')],
      ['inside', 'New inside', () => expect(on('inside').locator('textarea')).toHaveValue('New inside')],
      ['note', 'New note', () => expect(on('note').locator('textarea')).toHaveValue('New note')],
      ['text', 'New text', () => expect(on('text').locator('textarea')).toHaveValue('New text')],
      ['shape', 'New shape', () => expect(on('shape').locator('textarea')).toHaveValue('New shape')],
      ['table', '| new | b |\n| --- | --- |\n| c | d |', () => expect(on('table').getByLabel('Row 1, column 1')).toHaveValue('new')],
      ['sticker', '🚀', () => expect(on('sticker').locator('.sticker-glyph')).toHaveText('🚀')],
      ['image', 'new.svg', () => expect(on('image').getByAltText('new.svg')).toBeVisible()],
      ['document', 'new.md', () => expect(on('document').getByRole('article', { name: 'new.md' })).toBeVisible()],
      ['link', 'New page', () => expect(on('link').getByText('New page')).toBeVisible()],
    ];
    for (const [id, value, shows] of texts) { await host.set(id, 'text', value); await shows(); await only(id); }

    for (const id of ['section', 'group', 'note', 'text', 'table', 'image', 'document', 'link']) {
      await host.set(id, 'style', { fill: '#123456' });
      await expect.poll(() => on(id).locator('.canvas-object').evaluate(element => (element as HTMLElement).style.background)).toContain('#123456'); await only(id);
    }
    await host.set('shape', 'style', { fill: '#123456' }); await expect(on('shape').locator('.shape-outline')).toHaveAttribute('fill', /#123456/); await only('shape');
    await host.set('stroke', 'style', { stroke: '#a23c2c' }); await expect.poll(() => on('stroke').locator('path').first().evaluate(path => path.getAttribute('stroke'))).toBe('#a23c2c'); await only('stroke');
    for (const id of ['group', 'note', 'text', 'shape', 'table', 'sticker', 'stroke', 'image', 'document', 'link', 'inside']) {
      await host.set(id, 'geometry', { width: 200, rotation: 10 });
      await expect(on(id)).toHaveCSS('width', '200px'); await expect(on(id).locator('.canvas-object')).toHaveAttribute('style', /rotate\(10deg\)/); await only(id);
    }
  } finally { await host.stop(); }
});

test('selection, the theme, an agent and its name each show at once on an object nobody changed', async ({ page }) => {
  const host = await openBoard();
  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await ready(page, host.url);
    const handles = (id: string) => node(page, id).getByRole('button', { name: 'Resize right bottom', exact: true });
    await node(page, 'note').click(); await expect(handles('note')).toBeVisible();
    await node(page, 'text').click(); await expect(handles('text')).toBeVisible(); await expect(handles('note')).toHaveCount(0);

    const paint = () => node(page, 'text').locator('.canvas-object').evaluate(element => getComputedStyle(element).color), light = await paint();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect.poll(paint).not.toBe(light);

    const codex = must(Object.values(host.store.read().participants).find(actor => actor.name === 'Codex'), 'Codex');
    await fetch(host.url + 'api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: host.url.slice(0, -1) }, body: JSON.stringify({ id: 'ask', commands: [
      { type: 'discuss', discussion: { id: 'thread', objectId: 'note', message: { id: 'asked', text: '@Codex check this', mentions: [codex.id], selection: [] } } }] }) });
    await expect(node(page, 'note').getByRole('button', { name: 'Discussion, 1 message', exact: true })).toBeVisible();
    await expect.poll(() => host.runs.length).toBe(1);
    await must(host.runs[0], 'run').read('shape');
    await expect(node(page, 'shape').getByRole('img', { name: 'Codex is working on this', exact: true })).toBeVisible();
    await drawn(page);
    await host.store.change({ id: 'renamed', commands: [{ type: 'rename', participantId: codex.id, name: 'Codex Two' }] }, codex.id);
    await expect(node(page, 'shape').getByRole('img', { name: 'Codex Two is working on this', exact: true })).toBeVisible();
    expect(await drawn(page)).toEqual([]);
  } finally { await host.stop(); }
});

test('an HTML card offers Run, and a link shows its picture, as soon as the board has saved their files', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    const held: (() => void)[] = [];
    await page.route('**/api/commands', async route => { await new Promise<void>(resolve => held.push(resolve)); await route.continue(); });
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles({ name: 'counter.html', mimeType: 'text/html', buffer: Buffer.from('<h1>Counter</h1>') });
    const card = page.locator('.react-flow__node', { hasText: 'counter.html' });
    await expect(card).toBeVisible();
    await expect.poll(() => held.length).toBe(1);
    await expect(card.getByRole('button', { name: 'Run', exact: true })).toHaveCount(0);
    must(held[0], 'save')();
    await expect(card.getByRole('button', { name: 'Run', exact: true })).toBeVisible();

    const cover = await host.upload('cover.svg', 'image/svg+xml', Buffer.from(PICTURE.toString().replace('red', 'blue')));
    await page.route('**/api/link-preview', route => route.fulfill({ json: { text: 'Page', status: 'ready', site: 'example.com', image: cover } }));
    await page.getByRole('button', { name: 'Fit board' }).click();
    await menuItem(page, node(page, 'link'), 'Refresh');
    const picture = node(page, 'link').locator(`img[src*="${cover.id}"]`);
    await expect.poll(() => held.length).toBe(2);
    await expect(picture).toHaveCount(0);
    must(held[1], 'save')();
    await expect(picture).toBeVisible();
  } finally { await host.stop(); }
});

test('a picture and a document that could not be read show once this browser adds their files again', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    const unreadable = (asset: string) => page.route(`**/api/assets/${asset}`, route => route.fulfill({ status: 500 }));
    const image = await host.upload('lost.svg', 'image/svg+xml', LOST), source = await host.upload('lost.md', 'text/markdown', Buffer.from('# Found'));
    const around = await host.upload('around.md', 'text/markdown', Buffer.from('![Lost](lost.svg)'));
    await unreadable(image.id); await unreadable(source.id);
    await host.store.change({ id: 'lost', commands: [{ type: 'asset', asset: image }, { type: 'asset', asset: source }, { type: 'asset', asset: around },
      item('around', 'document', { geometry: at(1200, 500), content: { text: 'around.md', assetId: around.id, images: { 'lost.svg': image.id } } }),
      item('lost-image', 'image', { geometry: at(0, 250), content: { text: 'lost.svg', assetId: image.id } }),
      item('lost-document', 'document', { geometry: at(1200, 250), content: { text: 'lost.md', assetId: source.id, images: {} } })] });
    const width = (id: string) => node(page, id).locator('img').first().evaluate(img => (img as HTMLImageElement).naturalWidth);
    await expect(node(page, 'lost-document').getByText('This document could not be read from the host. Reload to try again.')).toBeVisible();
    await expect(node(page, 'around').locator('img')).toHaveCount(1);
    await expect.poll(() => width('lost-image')).toBe(0); await expect.poll(() => width('around')).toBe(0);
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await (await chooser).setFiles([{ name: 'lost.svg', mimeType: 'image/svg+xml', buffer: LOST }, { name: 'lost.md', mimeType: 'text/markdown', buffer: Buffer.from('# Found') }]);
    await expect(node(page, 'lost-document').getByRole('heading', { name: 'Found' })).toBeVisible();
    await expect.poll(() => width('lost-image')).toBeGreaterThan(0); await expect.poll(() => width('around')).toBeGreaterThan(0);
  } finally { await host.stop(); }
});

test('a connector comes back to a picture that someone renamed while it was being cropped', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    const wire = page.locator('.react-flow__edge[data-id="wire"]');
    await expect(wire).toHaveCount(1);
    await node(page, 'image').dblclick();
    await expect(page.getByRole('button', { name: 'Crop right', exact: true })).toBeVisible();
    await host.set('image', 'text', 'renamed.svg');
    await expect(node(page, 'image').getByAltText('renamed.svg')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Crop right', exact: true })).toHaveCount(0);
    await expect(wire).toHaveCount(1);
  } finally { await host.stop(); }
});

test('the open agent bar follows an object whose section someone else moves', async ({ page }) => {
  const host = await openBoard();
  try {
    await ready(page, host.url);
    await node(page, 'inside').hover();
    await node(page, 'inside').getByRole('button', { name: 'Ask an agent', exact: true }).click();
    const bar = page.getByRole('dialog', { name: 'What should an agent do?' });
    await expect(bar).toBeVisible();
    // The bar grows as it opens, which shifts its measured edge.
    await bar.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
    const gap = async () => Math.round((await node(page, 'inside').boundingBox())!.x - (await bar.boundingBox())!.x), before = await gap(), from = (await bar.boundingBox())!.x;
    await host.set('section', 'geometry', { x: 200 });
    await expect.poll(async () => Math.round((await bar.boundingBox())!.x)).toBeGreaterThan(from + 20);
    expect(Math.abs(await gap() - before)).toBeLessThanOrEqual(1);
  } finally { await host.stop(); }
});
