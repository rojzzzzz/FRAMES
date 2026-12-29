import { expect, test } from './fixtures';
import { center, node, saved } from './canvas';
import { boardWithProviders, link, open, press } from './live-embed';

// A window opens: headless browsers deliver these presses even when headed ones lose them.
test.use({ headless: false });

test('a mouse press reaches the page inside a live card, at the fit zoom and zoomed in, for Vimeo and YouTube', async ({ page }) => {
  const board = await boardWithProviders(page);
  try {
    await open(page, 'film'); await open(page, 'tube');
    await page.getByRole('button', { name: 'Fit board' }).click();
    for (const id of ['film', 'tube']) { await press(page, id); await press(page, id, { x: .2, y: .8 }); }
    await page.locator('.react-flow__controls-zoomin').click(); await page.locator('.react-flow__controls-zoomin').click();
    await node(page, 'film').locator('.link-live-bar strong').click();
    for (const id of ['film', 'tube']) await press(page, id, { x: .4, y: .6 });
  } finally { await board.finish(); }
});

test('a press still reaches the page after the zoom buttons move the board', async ({ page }) => {
  const board = await boardWithProviders(page);
  try {
    await open(page, 'film');
    const zoomIn = page.locator('.react-flow__controls-zoomin'), zoomOut = page.locator('.react-flow__controls-zoomout');
    for (let step = 0; step < 4; step++) { await zoomOut.click(); await press(page, 'film'); await zoomIn.click(); await press(page, 'film'); }
    while (await zoomIn.isEnabled()) { await zoomIn.click(); await page.waitForTimeout(400); }
    await press(page, 'film');
  } finally { await board.finish(); }
});

test('a press reaches the page of a live card inside a section, selected and with a discussion badge', async ({ page }) => {
  const plan = { type: 'create', object: { id: 'plan', type: 'section', content: { text: 'plan' }, geometry: { x: 50, y: 0, width: 700, height: 600, rotation: 0 }, style: { fill: '#fff3a3', stroke: '#888888', color: '#16171a' } } };
  const made = link('film', 'https://vimeo.com/76979871', 60) as { object: object };
  const board = await boardWithProviders(page, [plan, { ...made, object: { ...made.object, parent: 'plan' } }]);
  try {
    await open(page, 'film');
    expect((await page.request.post(new URL(page.url()).origin + '/api/commands', { headers: board.host.headers, data: { id: 'talk', commands: [{ type: 'discuss', discussion: { id: 'd1', objectId: 'film', message: { id: 'm1', text: 'hello', mentions: [] } } }] } })).ok()).toBe(true);
    await expect(node(page, 'film').locator('.discussion-badge')).toBeVisible();
    await node(page, 'film').locator('.link-live-bar strong').click();
    await press(page, 'film');
  } finally { await board.finish(); }
});

test('a live card still moves by its title bar, selects by its border and resizes by its corner', async ({ page }) => {
  const board = await boardWithProviders(page);
  try {
    await open(page, 'film');
    const film = node(page, 'film'), bar = center((await film.locator('.link-live-bar').boundingBox())!);
    const at = async () => (await film.boundingBox())!;
    const first = await at();
    await page.mouse.move(bar.x - 30, bar.y); await page.mouse.down(); await page.mouse.move(bar.x - 30, bar.y + 40, { steps: 10 }); await page.mouse.up();
    await expect.poll(async () => (await at()).y).toBeGreaterThan(first.y + 30);
    await expect(film.locator('.canvas-object')).toHaveClass(/is-selected/);
    await saved(page);
    await page.mouse.click(1, 1);
    await expect(film.locator('.canvas-object')).not.toHaveClass(/is-selected/);
    const card = await at();
    await page.mouse.click(card.x + card.width / 2, card.y + card.height + 1);
    await expect(film.locator('.canvas-object')).toHaveClass(/is-selected/);
    const corner = center((await film.getByRole('button', { name: 'Resize right bottom', exact: true }).boundingBox())!);
    await page.mouse.move(corner.x + 6, corner.y + 6); await page.mouse.down(); await page.mouse.move(corner.x + 66, corner.y + 46, { steps: 10 }); await page.mouse.up();
    await expect.poll(async () => (await at()).width).toBeGreaterThan(card.width + 40);
  } finally { await board.finish(); }
});
