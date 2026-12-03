import { test, expect } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { board, menuItem, node, saved } from './canvas';
test('renames from the menu and discussion header, clears names and reloads', async ({ page }) => {
 const folder = await project('Object names '); const host = await startHost(folder);
 try {
  await page.goto(host.url);
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await saved(page);
  const id = (await board(page, host.url)).objects[0].id;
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
