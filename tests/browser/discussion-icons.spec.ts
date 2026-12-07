import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { menuItem, moveTo, node, saved } from './canvas';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const lists = (page: Page) => page.getByRole('complementary', { name: 'Discussions' });
const field = (page: Page) => panel(page).getByRole('combobox', { name: 'Message' });
async function send(page: Page, text: string) { await field(page).pressSequentially(text); await field(page).press('Enter'); await saved(page); }

for (const colorScheme of ['light', 'dark'] as const) test(`the participant icon shows by Archived by, Removed by, quoted replies and the mentions list in ${colorScheme} mode`, async ({ page }) => {
  const folder = await project('Discussion icons ');
  const host = await startHost(folder);
  const icon = (where: ReturnType<Page['locator']>) => where.locator('.participant-icon');
  async function addNote(x: number) {
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await page.keyboard.press('Escape');
    await moveTo(page, host.url, id, { x });
    await menuItem(page, node(page, id), 'Discuss');
    await send(page, `Note at ${x}`);
    return id;
  }
  async function openFromList(name: RegExp) {
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await panel(page).getByRole('button', { name: 'Object discussions' }).click();
    await lists(page).getByRole('group', { name: 'Archived' }).getByText('Archived').click();
    await lists(page).getByRole('button', { name }).click();
  }
  try {
    await page.emulateMedia({ colorScheme });
    await page.goto(host.url);
    const kept = await addNote(200);

    const first = panel(page).getByRole('article').filter({ hasText: 'Note at 200' });
    await first.hover();
    await first.getByRole('button', { name: 'Reply', exact: true }).click();
    await expect(icon(panel(page).locator('.composer-reply .message-quote'))).toHaveAttribute('data-icon', /^stamps\//);
    await send(page, 'Answer');
    await expect(icon(panel(page).getByRole('article').filter({ hasText: 'Answer' }).locator('.message-quote'))).toHaveAttribute('data-icon', /^stamps\//);

    await field(page).pressSequentially('@');
    const options = panel(page).getByRole('listbox', { name: 'Mention' }).getByRole('option');
    await expect(options.first()).toBeVisible();
    for (const option of await options.all()) await expect(icon(option)).toHaveAttribute('data-icon', /^stamps\//);
    await field(page).fill('');

    await panel(page).getByRole('button', { name: 'Archive discussion' }).click();
    await saved(page);
    await openFromList(/Note 1/);
    await expect(icon(panel(page).locator('.discussion-archived'))).toHaveAttribute('data-icon', /^stamps\//);
    await panel(page).getByRole('button', { name: 'Close discussion' }).click();

    const removed = await addNote(600);
    await panel(page).getByRole('button', { name: 'Close discussion' }).click();
    await node(page, removed).click();
    await page.keyboard.press('Delete');
    await saved(page);
    await expect(node(page, removed)).toHaveCount(0);
    await openFromList(/Note at 600|Note 2/);
    await expect(icon(panel(page).locator('.discussion-removed'))).toHaveAttribute('data-icon', /^stamps\//);
    expect(kept).not.toBe(removed);
  } finally {
    await host.stop();
    await cleanup(folder);
  }
});
