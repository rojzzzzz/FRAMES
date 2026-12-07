import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { node, saved } from './canvas';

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
  const text = await page.locator('.object-attribution').innerText();
  await page.keyboard.press('Escape');
  return text;
}

test('a collaborator renames themselves and everyone sees the new name on their objects, messages and mentions, also after restart', async ({ page: first, browser }) => {
  const folder = await project('Display names ');
  let host = await startHost(folder);
  const second = await browser.newPage();
  try {
    await first.goto(host.url);
    await first.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await first.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await node(first, id).click({ button: 'right' });
    await first.getByRole('menuitem', { name: 'Discuss' }).click();
    await send(first, 'Who owns this?');
    const oldName = (await avatar(first).getAttribute('aria-label'))!.replace(/: edit name and icon$/, '');
    expect(oldName).toMatch(/^Collaborator \d+$/);

    await second.goto(host.url);
    await node(second, id).getByRole('button', { name: 'Discussion, 1 message' }).click();
    await panel(second).getByRole('combobox', { name: 'Message' }).pressSequentially('@Coll');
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
    host = await startHost(folder);
    await first.goto(host.url); await second.goto(host.url);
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

test('a name someone else already has is refused without losing the current name', async ({ page }) => {
  const folder = await project('Display names taken ');
  const host = await startHost(folder);
  try {
    await page.goto(host.url);
    await avatar(page).click();
    const field = card(page).getByRole('textbox', { name: 'Your name' });
    await field.fill('host'); await field.press('Enter');
    await expect(card(page)).toContainText('already has that name');
    await expect(field).toBeVisible();
    await field.press('Escape');
    await expect(card(page)).toBeHidden();
    await expect(avatar(page)).not.toHaveAccessibleName('host: edit name and icon');
  } finally {
    await host.stop();
    await cleanup(folder);
  }
});
