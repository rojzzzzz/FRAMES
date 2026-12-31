import { expect, test } from './fixtures';
import { cleanup, object, project, startHost } from '../helpers';
import { board } from './canvas';

test('a change made elsewhere during a drag is asked for once and appears on release', async ({ page }) => {
  const folder = await project('Drag '), host = await startHost(folder);
  try {
    await page.goto(host.url);
    await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved');
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    await page.keyboard.type('Mine'); await page.keyboard.press('Escape');
    await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved');
    const answers: number[] = [];
    page.on('response', response => { if (response.url().includes('/api/board?')) answers.push(response.status()); });

    const mine = page.locator('.react-flow__node').first(), before = await mine.getAttribute('style');
    const box = (await mine.boundingBox())!, x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 80, y + 60, { steps: 5 });
    await expect(mine).not.toHaveAttribute('style', before!);
    answers.length = 0;
    const id = (await board(page, host.url)).id;
    const saved = await page.request.post(host.url + 'api/commands', { headers: { 'X-Frames-Board': id }, data: { id: 'elsewhere', commands: [{ type: 'create', object: object('theirs') }] } });
    expect(saved.status()).toBe(200);
    await expect.poll(() => answers.slice(answers.indexOf(200)).length, { timeout: 15_000 }).toBeGreaterThan(4);
    expect(answers.filter(status => status === 200)).toHaveLength(1);
    await expect(page.locator('.react-flow__node')).toHaveCount(1);

    await page.mouse.up();
    await expect(page.locator('.react-flow__node[data-id="theirs"]')).toBeVisible();
    await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved');
  } finally { await host.stop(); await cleanup(folder); }
});
