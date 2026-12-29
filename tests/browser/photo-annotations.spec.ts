import { test, expect } from './fixtures';
import { callAgentTool } from '../../src/server/agent';
import { ProjectStore } from '../../src/server/store';
import { cleanup, must, project, startHost } from '../helpers';
import { board, node, saved } from './canvas';

test('photo annotations keep their saved ink, fill and arrow colours across themes', async ({ page }) => {
  const folder = await project('Photo annotations ');
  const store = await ProjectStore.open(folder);
  const asset = await store.addAsset(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="300"><rect width="500" height="300" fill="#dddddd"/></svg>'), 'image/svg+xml', 'photo.svg');
  await store.change({ id: 'photo', commands: [
    { type: 'asset', asset },
    { type: 'create', object: { id: 'photo', type: 'image', content: { text: '', assetId: asset.id }, geometry: { x: 100, y: 100, width: 500, height: 300, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } },
  ] });
  const result = await callAgentTool(store, 'Annotator', { requestId: 'annotate', tool: 'add_objects', arguments: {
    basedOn: store.revision,
    objects: [
      { ref: 'label', type: 'text', text: 'Highest peak', x: 150, y: 140, width: 130, height: 48, style: { color: '#14243c', fill: '#ffffff', textSize: 18, textStyle: 'bold' } },
      { ref: 'circle', type: 'shape', shape: 'circle', text: '', x: 400, y: 200, width: 80, height: 80, style: { fill: 'transparent', stroke: '#14243c' } },
    ],
    arrows: [{ from: { x: 250, y: 250 }, to: { x: 430, y: 230 }, stroke: '#14243c' }],
  } });
  expect(result.status).toBe(200);
  const { created, arrows } = result.body as { created: Record<string, string>; arrows: string[] };
  await store.idle();
  const host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    const label = node(page, must(created['label'], 'label')).locator('.canvas-object');
    const circle = node(page, must(created['circle'], 'circle')).locator('.shape-outline');
    const arrow = node(page, must(arrows[0], 'arrow')).locator('.stroke-outline path');
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(label).toHaveCSS('color', 'rgb(20, 36, 60)');
      await expect(label).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(circle).toHaveCSS('stroke', 'rgb(20, 36, 60)');
      await expect(arrow).toHaveCSS('stroke', 'rgb(20, 36, 60)');
      const text = label.getByRole('textbox', { name: 'Text text' });
      await expect(text).toHaveValue('Highest peak');
      expect(await text.evaluate(field => field.scrollHeight <= field.clientHeight && field.scrollWidth <= field.clientWidth)).toBe(true);
    }
    const savedBoard = await board(page, host.url);
    expect(savedBoard.objects.find(item => item.id === created['label'])?.style).toMatchObject({ color: '#14243c', fill: '#ffffff' });
  } finally { await host.stop(); await cleanup(folder); }
});

test('text beside a rotated photo still uses the canvas theme, outside the actual image rectangle', async ({ page }) => {
  const folder = await project('Rotated photo ');
  const store = await ProjectStore.open(folder);
  const asset = await store.addAsset(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="100"><rect width="500" height="100" fill="#dddddd"/></svg>'), 'image/svg+xml', 'photo.svg');
  await store.change({ id: 'seed', commands: [
    { type: 'asset', asset },
    { type: 'create', object: { id: 'photo', type: 'image', content: { text: '', assetId: asset.id }, geometry: { x: 100, y: 100, width: 500, height: 100, rotation: 45 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } },
    { type: 'create', object: { id: 'beside', type: 'text', content: { text: 'Side' }, geometry: { x: 498, y: -60, width: 64, height: 48, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#14243c' } } },
  ] });
  await store.idle();
  const host = await startHost(folder);
  try {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(host.browserUrl); await saved(page);
    await expect(node(page, 'beside').locator('.canvas-object')).not.toHaveCSS('color', 'rgb(20, 36, 60)');
  } finally { await host.stop(); await cleanup(folder); }
});

test('empty margins inside an image card keep canvas contrast while text over its pixels keeps saved ink', async ({ page }) => {
  const folder = await project('Photo margins ');
  const store = await ProjectStore.open(folder);
  const asset = await store.addAsset(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="500" height="100"><rect width="500" height="100" fill="#dddddd"/></svg>'), 'image/svg+xml', 'wide.svg');
  await store.change({ id: 'seed', commands: [
    { type: 'asset', asset },
    { type: 'create', object: { id: 'photo', type: 'image', content: { text: '', assetId: asset.id }, geometry: { x: 100, y: 100, width: 500, height: 500, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } },
    ...[{ id: 'margin', y: 120 }, { id: 'pixels', y: 310 }].map(({ id, y }) => ({ type: 'create' as const, object: { id, type: 'text' as const, content: { text: id }, geometry: { x: 150, y, width: 130, height: 48, rotation: 0 }, style: { fill: 'transparent', stroke: 'transparent', color: '#16171a' } } })),
  ] });
  await store.idle();
  const host = await startHost(folder);
  try {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(host.browserUrl); await saved(page);
    await expect(node(page, 'pixels').locator('.canvas-object')).toHaveCSS('color', 'rgb(22, 23, 26)');
    await expect(node(page, 'margin').locator('.canvas-object')).toHaveCSS('color', 'rgb(244, 243, 247)');
  } finally { await host.stop(); await cleanup(folder); }
});
