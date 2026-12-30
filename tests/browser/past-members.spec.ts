import { expect, test } from './fixtures';
import { type Browser, type Locator, type Page } from '@playwright/test';
import { cleanup, object, project } from '../helpers';
import { board, node, saved } from './canvas';
import { guestContext, joinGuest, startSharedHost } from './shared-host';

const preferences = async (page: Page) => {
  const button = page.getByRole('banner').getByRole('button', { name: 'Preferences', exact: true });
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click();
  return page.getByRole('dialog', { name: 'Preferences' });
};
const removeRow = async (page: Page) => (await preferences(page)).getByRole('button', { name: /^Remove past members/ });
const dialog = (page: Page) => page.getByRole('dialog', { name: /past members?\??$/i });
const holdsFocus = (dialog: Locator) => dialog.evaluate(element => element.contains(document.activeElement));
/** The names the @ list offers in the board chat. */
async function suggestions(page: Page) {
  const box = page.getByRole('combobox', { name: 'Message' });
  if (!await box.isVisible()) await page.getByRole('button', { name: 'Discussion', exact: true }).click();
  await box.fill('');
  await box.pressSequentially('@');
  const names = await page.getByRole('listbox').getByRole('option').allTextContents();
  await box.fill('');
  return names.map(name => name.trim()).sort();
}
async function join(browser: Browser, publicUrl: string, name: string) {
  const context = await guestContext(browser), page = await context.newPage();
  await joinGuest(page, publicUrl, name);
  await saved(page);
  const { id } = await page.evaluate(async () => (await fetch('/api/me')).json() as Promise<{ id: string }>);
  return { context, page, id };
}
/** How many the host is offered to remove, asked again each time until someone who left counts as past. */
const expectPast = (page: Page, count: number) => expect(async () => {
  await page.keyboard.press('Escape');
  await expect(await removeRow(page)).toHaveAccessibleName(`Remove past members, ${count}`, { timeout: 1000 });
}).toPass({ timeout: 40_000 });

test('the Host removes past members, who keep their work and come back as themselves', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const folder = await project('Past members '), host = await startSharedHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    const ana = await join(browser, host.publicUrl, 'Ana');
    const bruno = await join(browser, host.publicUrl, 'Bruno');
    const carla = await join(browser, host.publicUrl, 'Carla');
    const note = object('bruno-note');
    await bruno.page.evaluate(async note => {
      const { id } = await (await fetch('/api/board')).json() as { id: string };
      await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Frames-Board': id }, body: JSON.stringify({ id: 'bruno-note', commands: [{ type: 'create', object: note }] }) });
    }, note);

    // With everyone online there is nobody to remove.
    await expect(await removeRow(page)).toBeDisabled();
    await expect(await removeRow(page)).toHaveAccessibleName('Remove past members');
    // A guest is not offered it at all.
    await expect((await preferences(ana.page)).getByRole('button', { name: 'Keyboard shortcuts' })).toBeVisible();
    await expect(await removeRow(ana.page)).toHaveCount(0);
    await ana.page.keyboard.press('Escape');

    await bruno.page.close();
    await carla.page.close();
    await expectPast(page, 2);
    // With the note selected, a Delete that reached the board would remove it.
    await page.keyboard.press('Escape');
    await node(page, note.id).click();
    await (await removeRow(page)).click();

    const members = dialog(page);
    await expect(members.getByRole('heading', { name: 'Past members', exact: true })).toBeVisible();
    await expect(members.getByRole('listitem').filter({ hasText: 'Ana' })).toContainText('Online');
    await expect(members.getByRole('checkbox', { name: /^Ana/ })).toHaveCount(0);
    await expect(members.getByRole('listitem').filter({ hasText: 'Host' })).toHaveCount(0);
    await expect(members.getByRole('checkbox', { name: /^Bruno (just now|1 minute ago)$/ })).not.toBeChecked();
    await expect(members.getByRole('button', { name: 'Remove', exact: true })).toBeDisabled();
    await members.getByRole('heading', { name: 'Past members', exact: true }).click();
    expect(await holdsFocus(members)).toBe(true);
    await page.keyboard.press('Delete');
    await members.getByRole('checkbox', { name: 'Select all' }).check();
    await expect(members.getByRole('button', { name: 'Remove 2', exact: true })).toBeEnabled();

    // Going to the confirmation and back keeps the choice, and no key reaches the board behind the dialog.
    await members.getByRole('button', { name: 'Remove 2', exact: true }).click();
    await page.keyboard.press('n');
    await members.getByRole('button', { name: 'Back', exact: true }).click();
    await page.keyboard.press('n');
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    await expect(members.getByRole('button', { name: 'Remove 2', exact: true })).toBeEnabled();

    // A removal that fails says so, and the dialog keeps the keys.
    await members.getByRole('button', { name: 'Remove 2', exact: true }).click();
    await page.route('**/api/members/remove', route => route.fulfill({ status: 500, json: { error: 'Could not save the member list. Check folder permissions and available disk space, then retry.' } }));
    await members.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(members.getByRole('alert')).toHaveText('Could not save the member list. Check folder permissions and available disk space, then retry.');
    // The board's keys skip events from inside a dialog, so focus must not fall out of it.
    expect(await holdsFocus(members)).toBe(true);
    await page.keyboard.press('Delete');
    await page.keyboard.press('n');
    await page.unroute('**/api/members/remove');
    await members.getByRole('button', { name: 'Back', exact: true }).click();

    // Carla comes back after being chosen.
    const carlaAgain = await carla.context.newPage();
    await carlaAgain.goto(host.publicUrl); await saved(carlaAgain);
    await members.getByRole('button', { name: 'Remove 2', exact: true }).click();

    await expect(members.getByRole('heading', { name: 'Remove 2 past members?', exact: true })).toBeVisible();
    await expect(members.getByText('They leave the member list and @ suggestions. Their notes, drawings and messages stay, with their name.', { exact: true })).toBeVisible();
    await expect(members.getByText('If they open the Share link again, they come back as themselves.', { exact: true })).toBeVisible();
    await expect(members.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
    await members.getByRole('button', { name: 'Remove', exact: true }).click();

    const toast = page.getByRole('status').filter({ hasText: 'Removed 1 past member' });
    await expect(toast).toBeVisible();
    // The dialog is still open here: the message is in front of its backdrop, not dimmed behind it.
    expect(await toast.evaluate(element => {
      const box = element.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
    })).toBe(true);
    await expect(members.getByText('Carla came back online and was kept', { exact: true })).toBeVisible();
    await expect(members.getByRole('listitem').filter({ hasText: 'Carla' })).toContainText('Online');
    await page.keyboard.press('Escape');
    await expect(members).toBeHidden();
    await expect(await removeRow(page)).toBeDisabled();
    await page.keyboard.press('Escape');

    // Nothing pressed in the dialog reached the board: the note is still there, alone.
    expect((await board(page, host.url)).objects.map(object => object.id)).toEqual([note.id]);

    // Gone from the @ list for the Host and for another guest; the note still says who made it.
    await expect.poll(() => suggestions(page)).toEqual(['Ana', 'Carla', 'Host']);
    await expect.poll(() => suggestions(ana.page)).toEqual(['Ana', 'Carla', 'Host']);
    await node(page, note.id).click({ button: 'right' });
    await page.getByRole('button', { name: 'Info', exact: true }).or(page.getByRole('menuitem', { name: 'Info', exact: true })).click();
    await expect(page.getByRole('menu')).toContainText('Created by Bruno');
    await page.keyboard.press('Escape');

    const brunoAgain = await bruno.context.newPage();
    await brunoAgain.goto(host.publicUrl); await saved(brunoAgain);
    await expect(brunoAgain.getByRole('dialog', { name: 'Join board' })).toHaveCount(0);
    await expect.poll(() => suggestions(page)).toEqual(['Ana', 'Bruno', 'Carla', 'Host']);
    const bruni = Object.values((await board(page, host.url)).participants).filter(participant => participant.name === 'Bruno');
    expect(bruni.map(participant => participant.id)).toEqual([bruno.id]);
  } finally { await host.stop(); await cleanup(folder); }
});
