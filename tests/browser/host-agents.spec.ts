// The host meets the join menu in two steps: their name and icon, then the agents collaborators can mention.
import { expect, test, type Page } from '@playwright/test';
import { launch } from '../../src/server/host';
import { cleanup, project } from '../helpers';
import { saved } from './canvas';

const menu = (page: Page, name = 'Join board') => page.getByRole('dialog', { name });
const settings = (page: Page) => page.evaluate(async () => (await (await fetch('/api/agent-settings')).json()).agents as { id: string; enabled: boolean; name: string; model: string }[]);
const tile = (page: Page, product: string) => page.getByRole('group', { name: product });

test('the host of a plain launch enables an agent in the join menu, and changes it later without a restart', async ({ browser }) => {
  const folder = await project('Host agents ');
  const host = await launch(folder, { noOpen: true, share: true, funnel: async (local, sharing) => {
    sharing.publicOrigin = new URL(local.replace('127.0.0.1', 'localhost')).origin;
    return { publicUrl: sharing.publicOrigin + '/', closed: new Promise<void>(() => {}), stop: async () => {} };
  } });
  const owner = await browser.newContext(), guestContext = await browser.newContext({ extraHTTPHeaders: { 'X-Forwarded-For': '203.0.113.7' } });
  try {
    const page = await owner.newPage();
    const edit = menu(page, 'Edit name and icon');
    await page.goto(host.url);
    // The host is already on the board as Host, and opens the same menu from their avatar.
    await expect(menu(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Host: edit name and icon' }).click();
    await edit.getByRole('textbox', { name: 'Your name' }).fill('Roberto');
    await edit.getByRole('button', { name: 'Next' }).click();

    await expect(edit.getByRole('heading', { name: 'Agents' })).toBeVisible();
    const claude = tile(page, 'Claude Code');
    await expect(claude.getByRole('switch', { name: 'Enable Claude Code' })).toHaveAttribute('aria-checked', 'false');
    await expect(claude.getByRole('combobox', { name: 'Model' })).toBeDisabled();
    await claude.getByRole('switch', { name: 'Enable Claude Code' }).click();
    await claude.getByRole('textbox', { name: 'Claude Code name' }).fill('Claude');
    await claude.getByRole('combobox', { name: 'Model' }).selectOption({ label: 'Opus' });
    await claude.getByRole('combobox', { name: 'Reasoning' }).selectOption({ label: 'High' });
    await claude.getByRole('combobox', { name: 'Speed' }).selectOption({ label: 'Fast' });
    await claude.getByRole('combobox', { name: 'Model' }).selectOption({ label: 'Haiku' });
    await expect(claude.getByRole('combobox', { name: 'Reasoning' })).toHaveCount(0);
    await expect(claude.getByRole('combobox', { name: 'Speed' })).toHaveCount(0);
    await claude.getByRole('combobox', { name: 'Model' }).selectOption({ label: 'Sonnet' });
    await claude.getByRole('combobox', { name: 'Reasoning' }).selectOption({ label: 'Medium' });
    await expect(claude.getByRole('combobox', { name: 'Speed' })).toHaveCount(0);
    await edit.getByRole('button', { name: 'Back' }).click();
    await expect(edit.getByRole('textbox', { name: 'Your name' })).toHaveValue('Roberto');
    await edit.getByRole('button', { name: 'Next' }).click();
    await expect(claude.getByRole('textbox', { name: 'Claude Code name' })).toHaveValue('Claude');
    await edit.getByRole('button', { name: 'Save' }).click();

    await expect(edit).toBeHidden();
    await saved(page);
    expect(await settings(page)).toMatchObject([{ id: 'claude-code', enabled: true, name: 'Claude', model: 'sonnet', effort: 'medium', speed: 'default' }, { id: 'codex', enabled: false }]);
    const participants = await page.evaluate(async () => Object.values((await (await fetch('/api/board')).json()).participants) as { name: string; kind: string }[]);
    expect(participants).toEqual(expect.arrayContaining([expect.objectContaining({ name: 'Claude', kind: 'agent' }), expect.objectContaining({ name: 'Roberto', kind: 'human' })]));

    const guest = await guestContext.newPage();
    await guest.goto(host.publicUrl!);
    await expect(menu(guest).getByRole('button', { name: 'Join board' })).toBeVisible();
    await expect(menu(guest).getByRole('button', { name: 'Next' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Roberto: edit name and icon' }).click();
    await edit.getByRole('button', { name: 'Next' }).click();
    await expect(tile(page, 'Claude Code').getByRole('switch', { name: 'Enable Claude Code' })).toHaveAttribute('aria-checked', 'true');
    await tile(page, 'Claude Code').getByRole('textbox', { name: 'Claude Code name' }).fill('');
    await expect(edit.getByText('Enter a name.')).toBeVisible();
    await expect(edit.getByRole('button', { name: 'Save' })).toBeDisabled();
    await tile(page, 'Claude Code').getByRole('textbox', { name: 'Claude Code name' }).fill('Claude');
    await tile(page, 'Claude Code').getByRole('switch', { name: 'Enable Claude Code' }).click();
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit).toBeHidden();
    expect(await settings(page)).toMatchObject([{ id: 'claude-code', enabled: false, name: 'Claude' }, { id: 'codex', enabled: false }]);
  } finally { await owner.close(); await guestContext.close(); await host.stop(); await cleanup(folder); }
});
