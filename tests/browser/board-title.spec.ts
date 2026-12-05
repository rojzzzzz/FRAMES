import { test, expect } from './fixtures';
import { cleanup, project, startHost } from '../helpers';
import { board, saved } from './canvas';

test('board title saves with attribution, reaches other participants and survives restart; Escape cancels', async ({ page, browser }) => {
  const folder = await project('Board title ');
  let host = await startHost(folder);
  const other = await browser.newPage();
  try {
    await page.goto(host.url); await saved(page);
    await other.goto(host.url); await saved(other);
    const original = (await board(page, host.url)).title;
    await page.getByRole('button', { name: 'Rename board', exact: true }).click();
    const title = page.getByRole('textbox', { name: 'Board name', exact: true });
    await title.fill('Cancelled title'); await title.press('Escape');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(original);
    expect((await board(page, host.url)).title).toBe(original);
    await page.getByRole('button', { name: 'Rename board', exact: true }).click();
    await title.fill('Design review'); await title.press('Enter'); await saved(page);
    await expect(other.getByRole('heading', { level: 1 })).toHaveText('Design review');
    const result = await board(page, host.url);
    const me = await page.evaluate(async () => (await (await fetch('/api/me')).json()).id as string);
    expect(result.history.at(-1)).toMatchObject({ actorId: me, effects: [{ target: 'title', before: { value: original }, after: { value: 'Design review' } }] });
    await host.stop(); host = await startHost(folder);
    await page.goto(host.url); await saved(page);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Design review');
  } finally { await other.close(); await host.stop(); await cleanup(folder); }
});

test('board naming rejects stale and invalid writes and supports undo', async ({ page }) => {
  const folder = await project('Board title commands '), host = await startHost(folder);
  try {
    await page.goto(host.url); await saved(page);
    const original = await board(page, host.url);
    const post = (commands: unknown[], extra = {}) => page.request.post(host.url + 'api/commands', {
      data: { id: crypto.randomUUID(), commands, ...extra }, headers: { 'X-Frames-Board': original.id },
    });
    const renamed = await post([{ type: 'set-title', title: 'Planning', expected: 0 }]);
    expect(renamed.status()).toBe(200);
    const confirmed = await renamed.json();
    const stale = await post([{ type: 'set-title', title: 'Outdated', expected: 0 }]);
    expect(stale.status()).toBe(409);
    for (const title of ['', ' ', 'A\nB', 'x'.repeat(121)]) {
      expect((await post([{ type: 'set-title', title, expected: confirmed.revision }])).status()).toBe(400);
    }
    expect((await board(page, host.url)).title).toBe('Planning');
    const undone = await post([], { revert: confirmed.revision, expectedRevision: confirmed.revision });
    expect(undone.status()).toBe(200);
    expect((await undone.json()).title).toBe(original.title);
    expect((await post([{ type: 'set-title', title: 'Still outdated', expected: 0 }])).status()).toBe(409);
  } finally { await host.stop(); await cleanup(folder); }
});

test('a title drafted before someone else renames the board cannot overwrite their name', async ({ page, browser }) => {
  const folder = await project('Concurrent board names '), host = await startHost(folder);
  const other = await browser.newPage();
  try {
    await page.goto(host.url); await saved(page);
    await other.goto(host.url); await saved(other);
    await page.getByRole('button', { name: 'Rename board', exact: true }).click();
    const title = page.getByRole('textbox', { name: 'Board name', exact: true });
    await title.fill('Old draft');
    await other.getByRole('button', { name: 'Rename board', exact: true }).click();
    await other.getByRole('textbox', { name: 'Board name', exact: true }).fill('New shared name');
    await other.keyboard.press('Enter'); await saved(other);
    await expect.poll(async () => (await page.getByRole('heading', { level: 1 }).getAttribute('title'))).toBe('New shared name');
    await title.press('Enter');
    await expect(page.getByRole('alert')).toContainText('The board name changed');
    expect((await board(page, host.url)).title).toBe('New shared name');
  } finally { await other.close(); await host.stop(); await cleanup(folder); }
});
