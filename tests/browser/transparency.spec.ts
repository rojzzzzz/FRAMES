import { expect, test } from './fixtures';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, node, saved } from './canvas';

/** The alpha of a computed background, 1 when it is fully solid. */
const alpha = (background: string) => { const m = background.match(/\/\s*([\d.]+)\)|rgba\([^)]*,\s*([\d.]+)\)/); return m ? Number(m[1] ?? m[2]) : 1; };

test('a slider in the right-click menu makes a section fill see-through for every browser, also after restart', async ({ page, browser }) => {
  const folder = await project('Transparency '); let host = await startHost(folder);
  const other = await (await browser.newContext()).newPage();
  try {
    await Promise.all([page.goto(host.browserUrl), other.goto(host.browserUrl)]); await Promise.all([saved(page), saved(other)]);
    await page.getByRole('button', { name: 'Section', exact: true }).click(); await saved(page);
    const id = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').id, area = (p: typeof page) => node(p, id).locator('.canvas-object');
    expect(alpha(await area(page).evaluate(e => getComputedStyle(e).backgroundColor))).toBe(1);

    await node(page, id).click({ button: 'right', position: { x: 40, y: 60 } });
    const slider = page.getByRole('menu').getByRole('slider', { name: 'Transparency' });
    await expect(slider).toHaveValue('0');
    await slider.fill('70');
    await page.keyboard.press('Escape'); await saved(page);

    expect(must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').style.fillTransparency).toBe(70);
    await expect.poll(async () => alpha(await area(other).evaluate(e => getComputedStyle(e).backgroundColor))).toBeCloseTo(0.3, 2);

    await host.stop(); host = await startHost(folder); await page.goto(host.browserUrl); await saved(page);
    expect(alpha(await area(page).evaluate(e => getComputedStyle(e).backgroundColor))).toBeCloseTo(0.3, 2);
    await node(page, id).click({ button: 'right', position: { x: 40, y: 60 } });
    await expect(page.getByRole('menu').getByRole('slider', { name: 'Transparency' })).toHaveValue('70');
  } finally { await other.context().close(); await host.stop(); await cleanup(folder); }
});
