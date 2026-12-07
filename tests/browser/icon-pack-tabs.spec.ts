// The icon packs follow the WAI-ARIA tabs pattern: one tab stop, arrow keys, and a panel named by its tab.
import { expect, test, type Page } from '@playwright/test';
import { cleanup, project } from '../helpers';
import { guestPage, startSharedHost } from './shared-host';

const menu = (page: Page) => page.getByRole('dialog', { name: 'Join board' });

test('the icon packs are tabs with roving focus, arrow, Home and End keys, and a panel named by its tab', async ({ browser }) => {
  const folder = await project('Icon tabs ');
  const host = await startSharedHost(folder);
  const page = await guestPage(browser);
  try {
    await page.goto(host.publicUrl);
    await menu(page).getByRole('button', { name: 'Change icon' }).click();
    const stamps = menu(page).getByRole('tab', { name: 'Stamps' }), faces = menu(page).getByRole('tab', { name: 'Faces' });
    await expect(stamps).toHaveAttribute('tabindex', '0');
    await expect(faces).toHaveAttribute('tabindex', '-1');
    await expect(menu(page).getByRole('tabpanel', { name: 'Stamps' })).toBeVisible();
    const panel = await menu(page).getByRole('tabpanel').getAttribute('id');
    expect(panel).toBeTruthy();
    await expect(stamps).toHaveAttribute('aria-controls', panel!);
    await expect(faces).toHaveAttribute('aria-controls', panel!);

    await stamps.focus();
    await page.keyboard.press('ArrowRight');
    await expect(faces).toBeFocused();
    await expect(faces).toHaveAttribute('aria-selected', 'true');
    await expect(faces).toHaveAttribute('tabindex', '0');
    await expect(stamps).toHaveAttribute('tabindex', '-1');
    await expect(menu(page).getByRole('tabpanel', { name: 'Faces' })).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(stamps).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(faces).toBeFocused();
    await page.keyboard.press('Home');
    await expect(stamps).toBeFocused();
    await expect(stamps).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(faces).toBeFocused();
    await expect(faces).toHaveAttribute('aria-selected', 'true');
  } finally {
    await page.context().close();
    await host.stop();
    await cleanup(folder);
  }
});
