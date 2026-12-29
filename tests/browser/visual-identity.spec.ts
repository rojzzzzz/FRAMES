import { expect, test } from './fixtures';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, saved } from './canvas';

for (const theme of [
  { scheme: 'light', surface: 'rgb(255, 255, 255)', toolbar: 'rgb(255, 255, 255)', ink: 'rgb(22, 23, 26)' },
  { scheme: 'dark', surface: 'rgb(34, 36, 43)', toolbar: 'rgb(38, 40, 48)', ink: 'rgb(244, 243, 247)' },
] as const) {
  test(`the board applies the FRAMES identity in ${theme.scheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme.scheme, reducedMotion: 'reduce' });
    const folder = await project('Visual identity ');
    const host = await startHost(folder);
    try {
      await page.goto(host.browserUrl);
      await saved(page);
      await expect(page.locator('.react-flow__attribution')).toHaveCount(0);
      const header = page.getByRole('banner');
      await expect(header.getByText('FRAMES', { exact: true })).toBeVisible();
      await expect(header.locator('.island').first()).toHaveCSS('background-color', theme.surface);
      if (theme.scheme === 'dark') {
        const pixels = await header.locator('img').evaluate(async (logo: HTMLImageElement) => {
          await logo.decode();
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 32;
          const context = canvas.getContext('2d')!;
          context.drawImage(logo, 0, 0, 32, 32);
          return {
            cornerAlpha: context.getImageData(0, 0, 1, 1).data[3],
            frame: [...context.getImageData(20, 3, 1, 1).data].slice(0, 3),
          };
        });
        expect(pixels).toEqual({ cornerAlpha: 0, frame: [244, 243, 247] });
      }
      const toolbar = page.getByRole('toolbar', { name: 'Board tools' });
      await expect(toolbar).toHaveCSS('background-color', theme.toolbar);
      await expect(page.getByRole('toolbar', { name: 'Edit actions' })).toHaveCSS('background-color', theme.scheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(38, 40, 48)');
      const iconAspect = (name: string) => toolbar.getByRole('button', { name, exact: true }).locator('svg').evaluate(svg => {
        const { width, height } = (svg as SVGSVGElement).getBBox();
        return width / height;
      });
      expect(await iconAspect('Note')).toBe(1);
      expect(await iconAspect('File')).toBeLessThan(1);
      const select = toolbar.getByRole('button', { name: 'Select', exact: true });
      const hand = toolbar.getByRole('button', { name: 'Hand', exact: true });
      await expect(hand).toHaveCSS('color', theme.ink);
      await expect(select).toHaveCSS('height', '44px');
      await expect(toolbar).toHaveCSS('border-radius', '14px');
      await expect(select).toHaveCSS('background-color', theme.ink);
      await expect(select).toHaveCSS('color', theme.toolbar);
      const text = toolbar.getByRole('button', { name: 'Text', exact: true });
      const link = toolbar.getByRole('button', { name: 'Link', exact: true });
      const discussion = toolbar.getByRole('button', { name: 'Discussion', exact: true });
      const gapBefore = async (previous: typeof link, next: typeof link) => {
        const left = (await previous.boundingBox())!;
        return (await next.boundingBox())!.x - left.x - left.width;
      };
      expect(await gapBefore(hand, text)).toBeGreaterThan(await gapBefore(select, hand));
      expect(await gapBefore(link, discussion)).toBeGreaterThan(await gapBefore(select, hand));
      await select.focus();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowLeft');
      await expect(select).toBeFocused();
      await expect(select).toHaveCSS('outline-offset', '0px');
      await expect(select).toHaveCSS('outline-color', theme.scheme === 'light' ? 'rgb(82, 51, 170)' : 'rgb(196, 181, 255)');
      await hand.click();
      await expect(hand).toHaveAttribute('aria-pressed', 'true');
      await expect(hand).toHaveCSS('background-color', theme.ink);
      await expect(hand).toHaveCSS('color', theme.toolbar);
      await expect(select).toHaveAttribute('aria-pressed', 'false');
      await page.mouse.move(1, 1);
      await page.keyboard.press('r');
      await expect(toolbar.getByRole('button', { name: 'Shape', exact: true })).toHaveCSS('background-color', theme.ink);
      await expect(hand).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    } finally { await host.stop(); await cleanup(folder); }
  });
}

test('new notes are mint, select in lilac, and keep their stored color across themes', async ({ page }) => {
  const folder = await project('Board appearance ');
  const host = await startHost(folder);
  try {
    await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
    await page.goto(host.browserUrl);
    await saved(page);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const note = page.locator('.canvas-object.note');
    await expect(note).toHaveCSS('background-color', 'rgb(217, 248, 229)');
    await note.click();
    await expect(note).toHaveCSS('outline-color', 'rgb(82, 51, 170)');
    await expect(note).toHaveCSS('outline-width', '2px');
    await saved(page);
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await expect(note).toHaveCSS('background-color', 'rgb(37, 61, 50)');
    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').style.fill).toBe('#d9f8e5');
  } finally { await host.stop(); await cleanup(folder); }
});

test('note and section colors can be changed above the dock', async ({ page }) => {
  const folder = await project('Tool options '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await saved(page);
    const toolbar = page.getByRole('toolbar', { name: 'Board tools' });
    await toolbar.getByRole('button', { name: 'Note', exact: true }).click();
    const fills = page.getByRole('group', { name: 'Fill' });
    const note = page.getByRole('textbox', { name: 'Note text' });
    await fills.getByRole('button', { name: 'Lilac' }).click();
    await expect(fills.getByRole('button', { name: 'Lilac' })).toHaveAttribute('aria-pressed', 'true');
    await expect(note).toBeEditable();
    await toolbar.getByRole('button', { name: 'Section', exact: true }).click();
    await expect(note).not.toBeEditable();
    await fills.getByRole('button', { name: 'Amber' }).click();
    await saved(page);
    const { objects } = await board(page, host.url);
    expect(objects.find(object => object.type === 'note')?.style.fill).toBe('#ebe4ff');
    expect(objects.find(object => object.type === 'section')?.style.fill).toBe('#fff0c4');
  } finally { await host.stop(); await cleanup(folder); }
});

test('compact boards keep the canvas, name edit, tools and discussion reachable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const folder = await project('Quarterly launch ');
  const host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await saved(page);
    const header = page.getByRole('banner');
    const islands = await Promise.all((await header.locator('.island').all()).map(island => island.boundingBox()));
    expect(islands.every(box => box && box.x >= 0 && box.x + box.width <= 320)).toBe(true);
    await header.getByRole('button', { name: /: edit name and icon$/ }).click();
    const name = page.getByRole('dialog', { name: 'Edit name and icon' }).getByRole('textbox', { name: 'Your name' });
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport();
    await name.press('Escape');
    await page.getByRole('button', { name: 'Fit board' }).click();
    const toolbar = page.getByRole('toolbar', { name: 'Board tools' });
    const zoomDock = (await page.getByRole('button', { name: 'Fit board' }).boundingBox())!;
    expect(zoomDock.y + zoomDock.height).toBeLessThan((await toolbar.boundingBox())!.y);
    const boxes = await Promise.all((await toolbar.getByRole('button').all()).map(button => button.boundingBox()));
    expect(boxes).toHaveLength(11);
    expect(boxes.every(box => box && box.x >= 0 && box.x + box.width <= 320)).toBe(true);
    expect(new Set(boxes.map(box => box?.y)).size).toBe(2);
    expect(boxes.every(box => box && box.width >= 40)).toBe(true);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const discussion = page.getByRole('complementary', { name: 'Discussion', exact: true });
    await expect(discussion.getByRole('combobox', { name: 'Message' })).toBeInViewport();
    await discussion.getByRole('button', { name: 'Close discussion', exact: true }).click();
    await expect(discussion).toHaveCount(0);
  } finally { await host.stop(); await cleanup(folder); }
});

test('the discussion composer remains usable in a short mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 540, height: 300 });
  const folder = await project('Landscape board ');
  const host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await saved(page);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const discussion = page.getByRole('complementary', { name: 'Discussion', exact: true });
    await discussion.getByRole('combobox', { name: 'Message' }).fill('Ready for review');
    await discussion.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(discussion.getByText('Ready for review', { exact: true })).toBeVisible();
  } finally { await host.stop(); await cleanup(folder); }
});

test('discussion drafts stay open without covering drawing options', async ({ page }) => {
  const folder = await project('Discussion and drawing '), host = await startHost(folder);
  try {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto(host.browserUrl); await saved(page);
    const tools = page.getByRole('toolbar', { name: 'Board tools' });
    await tools.getByRole('button', { name: 'Discussion' }).click();
    const chat = page.getByRole('complementary', { name: 'Discussion' });
    const draft = chat.getByRole('combobox', { name: 'Message' });
    await draft.fill('Keep this draft');
    for (const tool of ['Text', 'Pen']) {
      await tools.getByRole('button', { name: tool, exact: true }).click();
      await expect(draft).toHaveValue('Keep this draft');
      const options = page.getByRole('group', { name: tool + ' formatting', exact: true });
      await expect(options).toBeVisible();
      await expect.poll(async () => {
        const a = (await chat.boundingBox())!, b = (await options.boundingBox())!;
        return a.y + a.height <= b.y || b.x + b.width <= a.x;
      }).toBe(true);
    }
  } finally { await host.stop(); await cleanup(folder); }
});
