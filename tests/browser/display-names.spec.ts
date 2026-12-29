import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { node, saved } from './canvas';
import { guestPage, joinGuest, startSharedHost } from './shared-host';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const messages = (page: Page) => panel(page).getByRole('article');
const avatar = (page: Page) => page.getByRole('banner').getByRole('button', { name: /: edit name and icon$/ });
const card = (page: Page) => page.getByRole('dialog', { name: 'Edit name and icon' });
async function send(page: Page, text: string) {
  const field = panel(page).getByRole('combobox', { name: 'Message' });
  await field.pressSequentially(text); await field.press('Enter'); await saved(page);
}
async function attribution(page: Page, id: string) {
  await node(page, id).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Info' }).click();
  const text = await page.locator('.object-attribution').innerText();
  await page.getByRole('menuitem', { name: 'Back', exact: true }).click();
  await page.keyboard.press('Escape');
  return text;
}

test('a collaborator renames themselves and everyone sees the new name on their objects, messages and mentions, also after restart', async ({ page: first, browser }) => {
  const folder = await project('Display names ');
  let host = await startSharedHost(folder);
  const second = await guestPage(browser);
  try {
    await first.goto(host.browserUrl);
    await first.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await first.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await node(first, id).click({ button: 'right' });
    await first.getByRole('menuitem', { name: 'Discuss' }).click();
    await send(first, 'Who owns this?');
    const oldName = (await avatar(first).getAttribute('aria-label'))!.replace(/: edit name and icon$/, '');
    expect(oldName).toBe('Host');

    await joinGuest(second, host.publicUrl);
    await node(second, id).getByRole('button', { name: 'Discussion, 1 message' }).click();
    await panel(second).getByRole('combobox', { name: 'Message' }).pressSequentially('@Hos');
    await panel(second).getByRole('option', { name: oldName }).click();
    await send(second, 'you do');
    await expect(messages(first)).toHaveCount(2);

    await avatar(first).click();
    const field = card(first).getByRole('textbox', { name: 'Your name' });
    await field.fill('Ana Ruiz'); await field.press('Enter');
    // The host passes the Agents step unchanged.
    await card(first).getByRole('button', { name: 'Save' }).click();
    await expect(avatar(first)).toHaveAccessibleName('Ana Ruiz: edit name and icon');
    await saved(first);

    await expect(messages(second).first()).toContainText('Ana Ruiz');
    await expect(messages(second).nth(1).locator('.mention')).toHaveText('@Ana Ruiz');
    expect(await attribution(second, id)).toContain('Created by Ana Ruiz');
    const composer = panel(second).getByRole('combobox', { name: 'Message' });
    await composer.pressSequentially('@Ana');
    await expect(panel(second).getByRole('option', { name: 'Ana Ruiz' })).toBeVisible();
    await composer.fill('');

    await host.stop();
    host = await startSharedHost(folder);
    await first.goto(host.browserUrl); await joinGuest(second, host.publicUrl);
    await expect(avatar(first)).toHaveAccessibleName('Ana Ruiz: edit name and icon');
    await node(second, id).getByRole('button', { name: 'Discussion, 2 messages' }).click();
    await expect(messages(second).first()).toContainText('Ana Ruiz');
    await expect(messages(second).nth(1).locator('.mention')).toHaveText('@Ana Ruiz');
  } finally {
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});

test('a name someone else already has is refused without losing the current name', async ({ page, browser }) => {
  const folder = await project('Display names taken ');
  const host = await startSharedHost(folder);
  const guest = await guestPage(browser);
  try {
    await guest.goto(host.publicUrl);
    await guest.evaluate(async () => { const me = (await (await fetch('/api/me')).json()).id; await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'luis', commands: [{ type: 'rename', participantId: me, name: 'Luis' }] }) }); });
    await page.goto(host.browserUrl);
    await avatar(page).click();
    const field = card(page).getByRole('textbox', { name: 'Your name' });
    await field.fill('luis'); await field.press('Enter');
    await expect(card(page)).toContainText('already has that name');
    await expect(field).toBeVisible();
    await field.press('Escape');
    await expect(card(page)).toBeHidden();
    await expect(avatar(page)).toHaveAccessibleName('Host: edit name and icon');
  } finally {
    await guest.context().close();
    await host.stop();
    await cleanup(folder);
  }
});

test('Edit name and icon keeps board shortcuts off through a failed save', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const folder = await project('Edit name keys '), host = await startHost(folder);
  let refuse = () => {};
  const held = new Promise<void>(resolve => { refuse = resolve; });
  try {
    await page.goto(host.browserUrl);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    await page.keyboard.press('Escape');
    await saved(page);
    const notes = page.locator('.react-flow__node');
    const id = (await notes.first().getAttribute('data-id'))!;
    await page.keyboard.press('Control+c');

    async function pressBoardKeys(phase: string) {
      for (const key of ['Delete', 'n', 'Control+d', 'Control+v']) {
        await page.keyboard.press(key);
        await expect(notes, `${phase} after ${key}`).toHaveCount(1);
        await expect(node(page, id)).toBeVisible();
      }
    }

    await avatar(page).click();
    const dialog = card(page), cancel = dialog.getByRole('button', { name: 'Cancel' });
    await cancel.focus(); await expect(cancel).toBeFocused();
    await pressBoardKeys('before saving');

    await dialog.getByRole('textbox', { name: 'Your name' }).fill('River');
    await dialog.getByRole('button', { name: 'Next' }).click();
    await page.route('**/api/commands', async route => {
      await held;
      await route.fulfill({ status: 409 });
    });
    const save = dialog.getByRole('button', { name: 'Save' });
    await Promise.all([page.waitForRequest('**/api/commands'), save.click()]);
    await expect(save).toBeDisabled();
    await pressBoardKeys('while saving');

    refuse();
    await expect(save).toBeEnabled();
    await pressBoardKeys('after the failure');
    await page.unroute('**/api/commands');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.keyboard.press('Control+v');
    await expect(notes).toHaveCount(2);
    await page.keyboard.press('n');
    await expect(notes).toHaveCount(3);
  } finally { refuse(); await host.stop(); await cleanup(folder); }
});

test('Escape in Edit name and icon leaves circling active when Save loses focus', async ({ page }) => {
  const folder = await project('Edit name and circle '), host = await startHost(folder);
  let refuse = () => {};
  const held = new Promise<void>(resolve => { refuse = resolve; });
  try {
    await page.goto(host.browserUrl);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const circle = panel(page).getByRole('button', { name: 'Circle part of the board' });
    await circle.click();
    await expect(circle).toHaveAttribute('aria-pressed', 'true');

    await avatar(page).click();
    const dialog = card(page), save = dialog.getByRole('button', { name: 'Save' });
    await dialog.getByRole('textbox', { name: 'Your name' }).fill('River');
    await dialog.getByRole('button', { name: 'Next' }).click();
    await page.route('**/api/commands', async route => { await held; await route.fulfill({ status: 409 }); });
    await Promise.all([page.waitForRequest('**/api/commands'), save.click()]);
    await expect(save).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();

    refuse();
    await expect(save).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(circle).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(circle).toHaveAttribute('aria-pressed', 'false');
  } finally { refuse(); await host.stop(); await cleanup(folder); }
});
