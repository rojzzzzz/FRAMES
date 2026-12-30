import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { guestPage, startSharedHost } from './shared-host';
import { board, saved } from './canvas';

const avatar = (page: Page) => page.getByRole('banner').getByRole('button', { name: /: edit name and icon$/ });
const card = (page: Page) => page.getByRole('dialog', { name: 'Edit name and icon' });

test('the board reaches the top edge under the islands, which show a save only when it fails', async ({ page }) => {
  const folder = await project('Top bar '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    expect((await page.getByRole('region', { name: 'Board canvas' }).boundingBox())!.y).toBe(0);
    const bar = page.getByRole('banner');
    await expect(bar.getByRole('heading', { level: 1 })).toHaveText((await board(page, host.url)).title);
    for (const name of ['Save', 'Discussions']) await expect(bar.getByRole('button', { name, exact: true })).toHaveCount(0);
    await expect(bar.getByRole('status')).toHaveText('');
    await expect(bar.getByRole('button', { name: 'Share', exact: true })).toBeDisabled();
    await expect(bar.getByRole('button', { name: 'Share', exact: true })).toHaveAttribute('aria-disabled', 'true');
    await expect(bar.getByRole('button', { name: 'Notifications', exact: true })).toBeEnabled();

    let fail = true;
    await page.route('**/api/commands', async route => { if (fail) { fail = false; await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Disk unavailable.' }) }); } else await route.continue(); });
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    await page.keyboard.press('Control+s');
    await expect(bar.locator('.board-status')).toHaveText('Not saved');
    await bar.getByRole('button', { name: 'Retry', exact: true }).click();
    await saved(page);
    await expect(bar.getByRole('status')).toHaveText('');
    expect((await board(page, host.url)).objects).toHaveLength(1);
  } finally { await host.stop(); await cleanup(folder); }
});

test('your avatar edits your name and icon in one save and refuses a name someone has', async ({ page, browser }) => {
  const folder = await project('Top bar avatar '), host = await startSharedHost(folder);
  const guest = await guestPage(browser);
  try {
    // Luis is another person, so his name is not free.
    await guest.goto(host.publicUrl);
    await guest.evaluate(async () => { const me = (await (await fetch('/api/me')).json()).id; await fetch('/api/commands', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'luis', commands: [{ type: 'rename', participantId: me, name: 'Luis' }] }) }); });
    await page.goto(host.browserUrl); await saved(page);
    const before = (await avatar(page).getAttribute('aria-label'))!.replace(/: edit name and icon$/, '');
    expect(before).toBe('Host');

    await avatar(page).click();
    const upload = card(page).getByRole('button', { name: 'Upload image' });
    await expect(upload).toBeVisible();
    await expect.poll(() => upload.evaluate(button => {
      const control = button.getBoundingClientRect();
      const dialog = button.closest('dialog')!;
      const preview = dialog.querySelector('[aria-label="Change icon"]')!.getBoundingClientRect();
      const divider = dialog.querySelector('.join-drawer')!.getBoundingClientRect();
      return {
        centerOffset: Math.round(control.x + control.width / 2 - preview.x - preview.width / 2),
        above: Math.round(control.top - preview.bottom),
        below: Math.round(divider.top - control.bottom),
      };
    })).toEqual({ centerOffset: 0, above: 24, below: 24 });
    const name = card(page).getByRole('textbox', { name: 'Your name' });
    await expect(name).toHaveValue(before);
    await name.fill('luis');
    await expect(card(page).getByText('Someone on this board already has that name.')).toBeVisible();
    // The host's edit card continues to the agents step, so its submit button reads Next.
    await expect(card(page).getByRole('button', { name: 'Next', exact: true })).toBeDisabled();
    await page.keyboard.press('Escape');
    await expect(card(page)).toBeHidden();
    await expect(avatar(page)).toHaveAccessibleName(`${before}: edit name and icon`);

    await avatar(page).click();
    await card(page).getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(card(page)).toBeHidden();

    let requests = 0;
    page.on('request', request => { if (request.url().endsWith('/api/commands')) requests++; });
    await avatar(page).click();
    await name.fill('Ana');
    await card(page).getByRole('button', { name: 'Change icon' }).click();
    await card(page).getByRole('tab', { name: 'Faces' }).click();
    await card(page).getByRole('button', { name: 'Shy', exact: true }).click();
    await card(page).getByRole('button', { name: 'Next', exact: true }).click();
    await card(page).getByRole('button', { name: 'Save', exact: true }).click();
    await expect(card(page)).toBeHidden();
    await saved(page);
    await expect(avatar(page)).toHaveAccessibleName('Ana: edit name and icon');
    const me = (await (await page.request.get(host.url + 'api/me', { headers: host.headers })).json()).id as string;
    expect((await board(page, host.url)).participants[me]).toMatchObject({ name: 'Ana', icon: 'faces/shy' });
    expect(requests).toBe(1);
  } finally { await guest.context().close(); await host.stop(); await cleanup(folder); }
});
