import { applyRequest } from '../src/domain/board';
import { viewObject } from '../src/server/agent-visual';
import { expect, it } from 'vitest';
import { chromium } from 'playwright-core';
import { userInfo } from 'node:os';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { waitForVisualCleanup } from '../src/server/agent-visual';
import { cleanup, object, project } from './helpers';

// The inspection browser also keeps its data in Playwright's temporary profile.
const edgeEnv = { ...process.env, USERPROFILE: userInfo().homedir };

it('shows the cropped image and maps thumbnail fractions onto a rotated card inside a section', async () => {
  const folder = await project('Visual read ');
  const browser = await chromium.launch({ channel: 'msedge', headless: true, env: edgeEnv });
  try {
    const store = await ProjectStore.open(folder);
    const asset = await store.addAsset(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><path fill="blue" d="M0 0h100v100H0z"/><path fill="red" d="M100 0h100v100H100z"/></svg>'), 'image/svg+xml', 'colors.svg');
    await store.change({ id: 'seed', commands: [
      { type: 'asset', asset },
      { type: 'create', object: { ...object('section', 'section'), geometry: { x: 100, y: 200, width: 800, height: 600, rotation: 0 } } },
      { type: 'create', object: { ...object('picture', 'image'), parent: 'section', content: { text: 'colors.svg', assetId: asset.id, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } }, geometry: { x: 20, y: 30, width: 2000, height: 1000, rotation: 90 } } },
    ] });
    const result = await callAgentTool(store, 'Planner', { requestId: 'look', tool: 'view_object', arguments: { id: 'picture' } });
    expect(result.status).toBe(200);
    const body = result.body as {
      image: { data: string; mimeType: string; width: number; height: number };
      mapping: { origin: { x: number; y: number }; xAxis: { x: number; y: number }; yAxis: { x: number; y: number } };
    };
    expect(body.image).toMatchObject({ mimeType: 'image/png', width: 1024, height: 512 });
    expect(body.mapping.origin.x).toBeCloseTo(1620);
    expect(body.mapping.origin.y).toBeCloseTo(-270);
    expect(body.mapping.xAxis.x).toBeCloseTo(0);
    expect(body.mapping.xAxis.y).toBeCloseTo(2000);
    expect(body.mapping.yAxis.x).toBeCloseTo(-1000);
    expect(body.mapping.yAxis.y).toBeCloseTo(0);
    const page = await browser.newPage();
    const pixel = await page.evaluate(async data => {
      const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
      return { center: [...context.getImageData(image.width / 2, image.height / 2, 1, 1).data], margin: [...context.getImageData(10, image.height / 2, 1, 1).data] };
    }, body.image.data);
    expect(pixel.center).toEqual([255, 0, 0, 255]);
    // The fixture's amber fill remains visible in the letterbox, as on the board.
    expect(pixel.margin).toEqual([246, 232, 166, 255]);
  } finally { await browser.close(); await waitForVisualCleanup(); await cleanup(folder); }
}, 60_000);

it('shows a diagram as the canvas draws it, framing the shapes its connectors join', async () => {
  const folder = await project('Visual diagram ');
  const browser = await chromium.launch({ channel: 'msedge', headless: true, env: edgeEnv });
  try {
    const store = await ProjectStore.open(folder);
    const shape = (id: string, x: number, fill: string) => ({ ...object(id, 'shape'), content: { text: '', shape: 'rectangle' },
      geometry: { x, y: 100, width: 240, height: 180, rotation: 0 }, style: { fill, stroke: '#000000', color: '#16171a' } });
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: shape('start', 100, '#ff0000') },
      { type: 'create', object: shape('end', 420, '#00ff00') },
      { type: 'create', object: { ...object('far'), geometry: { x: 3000, y: 3000, width: 240, height: 180, rotation: 0 } } },
      { type: 'connect', connection: { id: 'link', ends: { source: { objectId: 'start', handle: 'right' }, target: { objectId: 'end', handle: 'left' } }, label: '', style: { stroke: '#0000ff', arrow: 'none' } } },
    ] });
    for (const id of ['start', 'link']) {
      const result = await callAgentTool(store, 'Planner', { requestId: 'look-' + id, tool: 'view_object', arguments: { id } });
      expect(result.status).toBe(200);
      const body = result.body as { id: string; image: { data: string; mimeType: string; width: number; height: number };
        mapping: { origin: { x: number; y: number }; xAxis: { x: number; y: number }; yAxis: { x: number; y: number } } };
      // Both shapes, 40 board units of margin around them, and nothing of the far note: x 60 to 700, y 60 to 320, at 100%.
      expect(body).toMatchObject({ id, image: { mimeType: 'image/png', width: 640, height: 260 },
        mapping: { origin: { x: 60, y: 60 }, xAxis: { x: 640, y: 0 }, yAxis: { x: 0, y: 260 } } });
      const page = await browser.newPage();
      const pixels = await page.evaluate(async data => {
        const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
        const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
        const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
        const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data];
        return { start: at(160, 140), end: at(480, 140), connector: at(320, 130), margin: at(10, 10) };
      }, body.image.data);
      await page.close();
      expect(pixels.start).toEqual([255, 0, 0, 255]);
      expect(pixels.end).toEqual([0, 255, 0, 255]);
      expect(pixels.connector).toEqual([0, 0, 255, 255]);
      // The light canvas, so the colours read as the hex values the agent chose.
      expect(pixels.margin).toEqual([245, 246, 243, 255]);
    }
  } finally { await browser.close(); await waitForVisualCleanup(); await cleanup(folder); }
}, 60_000);

it.each(['text/markdown', 'text/html'])('shows the rendered %s card, including pictures', async mediaType => {
  const folder = await project('Visual document ');
  const browser = await chromium.launch({ channel: 'msedge', headless: true, env: edgeEnv });
  try {
    const store = await ProjectStore.open(folder);
    const picture = await store.addAsset(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="red"/></svg>'), 'image/svg+xml', 'red.svg');
    const source = mediaType === 'text/html' ? '<body style="margin:0;background:red"><script>document.body.style.background="blue"</script></body>' : '![red square](red.svg)';
    const asset = await store.addAsset(Buffer.from(source), mediaType, mediaType === 'text/html' ? 'card.html' : 'card.md');
    await store.change({ id: 'seed', commands: [{ type: 'asset', asset: picture }, { type: 'asset', asset },
      { type: 'create', object: { ...object('doc', 'document'), content: { text: asset.name, assetId: asset.id, images: { 'red.svg': picture.id } } } }] });
    const result = await callAgentTool(store, 'Planner', { requestId: 'look', tool: 'view_object', arguments: { id: 'doc' } });
    expect(result.status).toBe(200);
    const { image } = result.body as { image: { data: string } };
    const page = await browser.newPage();
    const pixel = await page.evaluate(async data => {
      const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
      return [...context.getImageData(60, 90, 1, 1).data];
    }, image.data);
    expect(pixel).toEqual([255, 0, 0, 255]);
  } finally { await browser.close(); await waitForVisualCleanup(); await cleanup(folder); }
}, 60_000);

it('rejects invalid arguments and missing objects', async () => {
  const folder = await project('Visual errors ');
  try {
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'seed', commands: [{ type: 'create', object: object('note') }] });
    for (const [args, status, code] of [[{}, 400, 'invalid_arguments'], [{ id: 'absent' }, 404, 'not_found']] as const) {
      expect(await callAgentTool(store, 'Planner', { requestId: 'look', tool: 'view_object', arguments: args })).toMatchObject({ status, body: { error: { code } } });
    }
  } finally { await waitForVisualCleanup(); await cleanup(folder); }
});

it('shows an empty Markdown card without waiting forever for content', async () => {
  const folder = await project('Empty visual document ');
  try {
    const store = await ProjectStore.open(folder);
    const asset = await store.addAsset(Buffer.from(''), 'text/markdown', 'empty.md');
    await store.change({ id: 'seed', commands: [{ type: 'asset', asset },
      { type: 'create', object: { ...object('doc', 'document'), content: { text: 'empty.md', assetId: asset.id, images: {} } } }] });
    const result = await callAgentTool(store, 'Planner', { requestId: 'look', tool: 'view_object', arguments: { id: 'doc' } });
    expect(result).toMatchObject({ status: 200, body: { image: { mimeType: 'image/png', width: 240, height: 180 } } });
  } finally { await waitForVisualCleanup(); await cleanup(folder); }
}, 60_000);

it('reports a missing registration when a visual read holds an older board snapshot', async () => {
  const folder = await project('Visual missing registration ');
  try {
    const store = await ProjectStore.open(folder);
    const asset = await store.addAsset(Buffer.from('# Snapshot'), 'text/markdown', 'snapshot.md');
    const snapshot = applyRequest(store.read(), { id: 'snapshot', commands: [{ type: 'asset', asset },
      { type: 'create', object: { ...object('doc', 'document'), content: { text: '', assetId: asset.id, images: {} } } }] }, store.ownerId);
    const card = snapshot.objects.find(item => item.id === 'doc');
    if (!card) throw new Error('Missing fixture card.');
    await expect(viewObject(store, snapshot, card)).rejects.toMatchObject({ code: 'ENOENT', message: 'The card file is missing.' });
  } finally { await cleanup(folder); }
});

it('reports an image registration missing from a visual read snapshot', async () => {
  const folder = await project('Visual missing image registration ');
  try {
    const store = await ProjectStore.open(folder);
    const source = await store.addAsset(Buffer.from('![Image](image.svg)'), 'text/markdown', 'snapshot.md');
    await store.change({ id: 'source', commands: [{ type: 'asset', asset: source }] });
    const image = await store.addAsset(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml', 'image.svg');
    const snapshot = applyRequest(store.read(), { id: 'snapshot', commands: [{ type: 'asset', asset: image },
      { type: 'create', object: { ...object('doc', 'document'), content: { text: '', assetId: source.id, images: { 'image.svg': image.id } } } }] }, store.ownerId);
    const card = snapshot.objects.find(item => item.id === 'doc');
    if (!card) throw new Error('Missing fixture card.');
    await expect(viewObject(store, snapshot, card)).rejects.toMatchObject({ code: 'ENOENT', message: `The card image file is missing: ${image.id}.` });
  } finally { await cleanup(folder); }
});

it('shows a circled area by its message, with the loop drawn around what was caught', async () => {
  const folder = await project('Visual area ');
  const browser = await chromium.launch({ channel: 'msedge', headless: true, env: edgeEnv });
  try {
    const store = await ProjectStore.open(folder);
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: { ...object('price', 'shape'), content: { text: '', shape: 'rectangle' }, style: { fill: '#ff0000', stroke: '#000000', color: '#16171a' } } },
      { type: 'create', object: { ...object('pen', 'stroke'), content: { text: '', points: [[0, 0], [1, 1]] }, geometry: { x: 360, y: 100, width: 120, height: 120, rotation: 0 }, style: { fill: 'transparent', stroke: '#0000ff', color: '#16171a', strokeWidth: 8 } } },
      { type: 'create', object: { ...object('far'), geometry: { x: 3000, y: 3000, width: 240, height: 180, rotation: 0 } } },
      { type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'ask', text: 'What is this?', mentions: [], area: { points: [[0, 0], [600, 0], [600, 400], [0, 400]], objectIds: ['price', 'pen'] } } } },
      { type: 'reply', discussionId: 'thread', message: { id: 'wide', text: 'And all of this?', mentions: [], area: { points: [[0, 0], [1968, 0], [1968, 1200], [0, 1200]], objectIds: ['price'] } } },
    ] });
    const result = await callAgentTool(store, 'Planner', { requestId: 'look', tool: 'view_object', arguments: { id: 'ask' } });
    expect(result.status).toBe(200);
    const body = result.body as { image: { data: string }; mapping: unknown };
    // The loop's own box with 40 board units around it, at 100%.
    expect(body).toMatchObject({ id: 'ask', image: { mimeType: 'image/png', width: 680, height: 480 },
      mapping: { origin: { x: -40, y: -40 }, xAxis: { x: 680, y: 0 }, yAxis: { x: 0, y: 480 } } });
    const page = await browser.newPage();
    const seen = await page.evaluate(async data => {
      const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
      const at = (x: number, y: number) => [...context.getImageData(x, y, 1, 1).data].slice(0, 3).join(',');
      return {
        // The top edge of the loop, dashed, lies 40 units down.
        loop: Array.from({ length: 30 }, (_, i) => at(200 + i, 40)),
        // Middles of the red shape and of the pen line, at their places on the board.
        shape: at(100 + 40 + 120, 100 + 40 + 90), pen: at(360 + 40 + 60, 100 + 40 + 60),
      };
    }, body.image.data);
    expect(seen.loop).toContain('82,51,170');
    expect(seen.shape).toBe('255,0,0');
    expect(seen.pen).toBe('0,0,255');
    // An area twice the size of the largest picture is drawn at half scale, its loop with it.
    const wide = (await callAgentTool(store, 'Planner', { requestId: 'wide', tool: 'view_object', arguments: { id: 'wide' } })).body as { image: { data: string } };
    expect(wide).toMatchObject({ image: { width: 1024, height: 640 }, mapping: { origin: { x: -40, y: -40 }, xAxis: { x: 2048, y: 0 } } });
    const edge = await page.evaluate(async data => {
      const image = new Image(); image.src = 'data:image/png;base64,' + data; await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
      // The top edge lies 40 board units down, so 20 pixels.
      return Array.from({ length: 60 }, (_, i) => [19, 20].map(y => [...context.getImageData(500 + i, y, 1, 1).data].slice(0, 3).join(','))).flat();
    }, wide.image.data);
    expect(edge).toContain('82,51,170');
  } finally { await browser.close(); await waitForVisualCleanup(); await cleanup(folder); }
}, 60_000);
