import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, menuItem, node, saved } from './canvas';
import { guestPage, joinGuest, startSharedHost } from './shared-host';

const bell = (page: Page) => page.getByRole('banner').getByRole('button', { name: /^Notifications/ });
const notifications = (page: Page) => page.getByRole('dialog', { name: 'Notifications' });
const items = (page: Page) => notifications(page).getByRole('listitem').getByRole('button');
const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const message = (page: Page, text: string) => panel(page).getByRole('article').filter({ hasText: text });
async function send(page: Page, text: string) {
  const field = panel(page).getByRole('combobox', { name: 'Message' });
  await field.fill(text); await field.press('Enter'); await saved(page);
}

test('the bell counts new mentions without a reload, lists them and opens each at its message', async ({ page: ana, browser }) => {
  const folder = await project('Notifications '), host = await startSharedHost(folder);
  const luis = await guestPage(browser);
  try {
    await ana.goto(host.browserUrl);
    await ana.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await ana.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await saved(ana);
    const anaName = Object.values((await board(ana, host.url)).participants).find(p => p.name === 'Host')!.name;
    await expect(bell(ana)).toHaveAccessibleName('Notifications');
    await bell(ana).click();
    await expect(notifications(ana)).toContainText('No mentions yet');
    await ana.keyboard.press('Escape');
    await expect(bell(ana)).toBeFocused();

    await joinGuest(luis, host.publicUrl);
    await menuItem(luis, node(luis, id), 'Discuss');
    await send(luis, `@${anaName} check this note`);
    await send(luis, 'and a message without a mention');
    await expect(bell(ana)).toHaveAccessibleName('Notifications, 1 unread');
    await panel(luis).getByRole('button', { name: 'Close discussion' }).click();
    await luis.getByRole('button', { name: 'Discussion', exact: true }).click();
    await send(luis, `@${anaName} and the board`);
    await expect(bell(ana)).toHaveAccessibleName('Notifications, 2 unread');
    await expect(bell(luis)).toHaveAccessibleName('Notifications');
    const messages = (await board(ana, host.url)).discussions.flatMap(d => d.messages);
    const luisName = must((await board(ana, host.url)).participants[must(messages[0], 'messages[0]').authorId], '(await board(ana, host.url)).participants[messages[0].authorId]').name;

    await bell(ana).click();
    await expect(items(ana)).toHaveCount(2);
    await expect(items(ana).nth(0)).toContainText(`@${anaName} and the board`);
    await expect(items(ana).nth(1)).toContainText(luisName);
    await expect(items(ana).nth(1)).toContainText(`@${anaName} check this note`);
    await expect(items(ana).nth(1).locator('time')).toHaveAttribute('datetime', messages.find(m => m.text.endsWith('check this note'))!.createdAt);

    await items(ana).nth(1).click();
    await expect(notifications(ana)).toBeHidden();
    await expect(message(ana, 'check this note')).toBeFocused();
    await expect(node(ana, id)).toHaveClass(/selected/);
    await expect(bell(ana)).toHaveAccessibleName('Notifications, 1 unread');
    // Reading the message never deletes the object it is about.
    await ana.keyboard.press('Delete');
    await ana.keyboard.press('Backspace');
    await saved(ana);
    expect((await board(ana, host.url)).objects.map(o => o.id)).toEqual([id]);

    // The board discussion replaces the object's, and what was read stays read after a reload.
    await bell(ana).click();
    await items(ana).nth(0).click();
    await expect(message(ana, 'and the board')).toBeFocused();
    await expect(bell(ana)).toHaveAccessibleName('Notifications');
    await ana.reload(); await saved(ana);
    await expect(bell(ana)).toHaveAccessibleName('Notifications');
    await bell(ana).click();
    await expect(items(ana)).toHaveCount(2);

    // Only one top-bar panel is open at a time, by keyboard too.
    await ana.getByRole('banner').getByRole('button', { name: 'Preferences', exact: true }).focus();
    await expect(notifications(ana)).toBeHidden();
  } finally { await luis.close(); await host.stop(); await cleanup(folder); }
});
