import { test, expect } from './fixtures';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, menuItem, node, saved } from './canvas';
test('renames from the menu and discussion header, clears names and reloads', async ({ page }) => {
 const folder = await project('Object names '); const host = await startHost(folder);
 try {
  await page.goto(host.browserUrl);
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await saved(page);
  const id = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').id;
  await menuItem(page, node(page, id), 'Rename');
  await page.getByRole('textbox', { name: 'Object name', exact: true }).fill('Launch');
  await page.getByRole('textbox', { name: 'Object name', exact: true }).press('Enter'); await saved(page);
  await expect(node(page, id)).toHaveAttribute('aria-label', 'Launch');
  await menuItem(page, node(page, id), 'Discuss');
  await page.getByRole('button', { name: 'Rename Launch', exact: true }).click();
  await page.getByRole('textbox', { name: 'Object name', exact: true }).fill('Release');
  await page.getByRole('textbox', { name: 'Object name', exact: true }).press('Enter'); await saved(page);
  await page.reload(); await menuItem(page, node(page, id), 'Discuss');
  await page.getByRole('button', { name: 'Rename Release', exact: true }).click();
  await page.getByRole('textbox', { name: 'Object name', exact: true }).fill('');
  await page.getByRole('textbox', { name: 'Object name', exact: true }).press('Enter'); await saved(page);
  await expect(page.getByRole('button', { name: 'Rename Note 1', exact: true })).toBeVisible();
 } finally { await host.stop(); await cleanup(folder); }
});

test('the rename dialog closes with Save and with Cancel, from the menu and the discussion header', async ({ page }) => {
 const folder = await project('Rename buttons '); const host = await startHost(folder);
 try {
  await page.goto(host.browserUrl);
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await saved(page);
  const id = must((await board(page, host.url)).objects[0], '(await board(page, host.url)).objects[0]').id;
  const dialog = page.getByRole('dialog', { name: 'Rename object' });
  await menuItem(page, node(page, id), 'Rename');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await menuItem(page, node(page, id), 'Rename');
  await dialog.getByRole('textbox', { name: 'Object name' }).fill('Launch');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden(); await saved(page);
  await menuItem(page, node(page, id), 'Discuss');
  await page.getByRole('button', { name: 'Rename Launch', exact: true }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Rename Launch', exact: true }).click();
  await dialog.getByRole('textbox', { name: 'Object name' }).fill('Release');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden(); await saved(page);
  await expect(page.getByRole('button', { name: 'Rename Release', exact: true })).toBeVisible();
 } finally { await host.stop(); await cleanup(folder); }
});

test('board shortcuts wait until Rename object closes', async ({ page }) => {
 const folder = await project('Rename keys '); const host = await startHost(folder);
 try {
  await page.goto(host.browserUrl);
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  const notes = page.locator('.react-flow__node');
  await menuItem(page, notes.first(), 'Rename');
  const dialog = page.getByRole('dialog', { name: 'Rename object' });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  await cancel.focus(); await expect(cancel).toBeFocused();
  await page.keyboard.press('n');
  await expect(notes).toHaveCount(1);
  await page.keyboard.press('Delete');
  await expect(notes).toHaveCount(1);
  await cancel.press('Enter');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('n');
  await expect(notes).toHaveCount(2);
 } finally { await host.stop(); await cleanup(folder); }
});
