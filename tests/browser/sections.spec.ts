import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { board, center, drag, node, saved } from './canvas';

async function wrapNote(page: Page) {
  await saved(page);
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await page.getByRole('textbox', { name: 'Note text' }).fill('First milestone');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Section', exact: true }).click();
  await saved(page);
}

for (const [layout, viewport] of Object.entries({ desktop: { width: 1440, height: 1000 }, phone: { width: 390, height: 844 } })) {
  test(`a section has a title just above its frame on ${layout}`, async ({ page }) => {
    const folder = await project('Titled section '), host = await startHost(folder);
    try {
      await page.setViewportSize(viewport);
      await page.goto(host.browserUrl);
      await saved(page);
      await page.getByRole('button', { name: 'Section', exact: true }).click();
      await saved(page);

      const section = (await board(page, host.url)).objects.find(o => o.type === 'section')!;
      const frame = node(page, section.id);
      const title = frame.getByRole('textbox', { name: 'Section title' });
      const area = frame.locator('.canvas-object');
      await expect(title).toHaveValue('Section');
      await expect(area).toHaveCSS('border-top-width', '1px');
      await expect(area).toHaveCSS('border-top-left-radius', '4px');
      await expect(area).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      const box = (await area.boundingBox())!;
      const label = (await title.boundingBox())!;
      const gap = box.y - (label.y + label.height);
      const inset = label.x - box.x;
      expect(gap).toBeGreaterThanOrEqual(0);
      expect(gap).toBeLessThan(12);
      expect(inset).toBeGreaterThanOrEqual(0);
      expect(inset).toBeLessThan(24);
      expect(label.y).toBeGreaterThan(0);
      expect(label.x).toBeGreaterThan(0);
      expect(label.x + label.width).toBeLessThan(viewport.width);
    } finally { await host.stop(); await cleanup(folder); }
  });
}

test('renaming and moving a titled section keeps its contents after reopening', async ({ page }) => {
  const folder = await project('Reopen titled section ');
  let host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await wrapNote(page);

    const initial = await board(page, host.url);
    const section = initial.objects.find(o => o.type === 'section')!;
    const member = initial.objects.find(o => o.type === 'note')!;
    expect(member.parent).toBe(section.id);
    const frame = node(page, section.id);
    const child = node(page, member.id);
    const title = frame.getByRole('textbox', { name: 'Section title' });
    const emptyInterior = async () => {
      const box = (await frame.boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + 16 };
    };
    const empty = await emptyInterior();
    await page.mouse.dblclick(empty.x, empty.y);
    await expect(title).not.toBeEditable();

    const titlePoint = center((await title.boundingBox())!);
    await page.mouse.dblclick(titlePoint.x, titlePoint.y);
    await expect(title).toBeFocused();
    await title.fill('Roadmap');
    await page.keyboard.press('Escape');
    await saved(page);

    for (const grab of [async () => center((await title.boundingBox())!), emptyInterior]) {
      const point = await grab();
      const before = (await child.boundingBox())!;
      await drag(page, point, { x: point.x + 42, y: point.y + 28 });
      await saved(page);
      const after = (await child.boundingBox())!;
      expect(after.x - before.x).toBeCloseTo(42, -1);
      expect(after.y - before.y).toBeCloseTo(28, -1);
    }
    const confirmed = await board(page, host.url);
    expect(confirmed.objects.find(o => o.id === member.id)).toMatchObject({ parent: section.id, geometry: member.geometry });
    const moved = confirmed.objects.find(o => o.id === section.id)!;
    expect(moved.geometry.x).toBeGreaterThan(section.geometry.x);
    expect(moved.geometry.y).toBeGreaterThan(section.geometry.y);

    await host.stop();
    host = await startHost(folder);
    await page.goto(host.browserUrl);
    await saved(page);
    await expect(title).toHaveValue('Roadmap');
    await expect(child.getByRole('textbox', { name: 'Note text' })).toHaveValue('First milestone');
    expect(await board(page, host.url)).toEqual(confirmed);
  } finally { await host.stop(); await cleanup(folder); }
});
