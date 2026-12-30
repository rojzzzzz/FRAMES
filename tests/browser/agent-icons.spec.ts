// Claude Code and Codex show their own logo wherever a participant icon shows, never a human icon.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launch } from '../../src/server/host';
import { must, cleanup, project  } from '../helpers';
import { menuItem, moveTo, node, saved } from './canvas';

const SHOTS = process.env['FRAMES_SHOTS'];

for (const colorScheme of ['light', 'dark'] as const) test(`agents show their logo in the mentions list in ${colorScheme} mode`, async ({ page }) => {
  const folder = await project('Agent icons ');
  await mkdir(join(folder, '.frames'), { recursive: true });
  const on = (name: string) => ({ enabled: true, name, model: 'default', effort: 'default', speed: 'default' });
  await writeFile(join(folder, '.frames', 'agents.json'), JSON.stringify({ version: 1, agents: { 'claude-code': on('Claude Code'), codex: on('Codex') } }));
  const host = await launch(folder, { noOpen: true });
  try {
    await page.emulateMedia({ colorScheme });
    await page.goto(host.hostLink());
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await page.keyboard.press('Escape');
    await moveTo(page, host.url, id, { x: 300 });
    await menuItem(page, node(page, id), 'Discuss');
    const panel = page.getByRole('complementary', { name: 'Discussion' });
    const field = panel.getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('@');
    const options = panel.getByRole('listbox', { name: 'Mention' }).getByRole('option');
    const logo = (name: string) => options.filter({ hasText: name }).locator('.participant-icon');
    await expect(logo('Claude Code')).toHaveAttribute('data-icon', 'agents/claude-code');
    await expect(logo('Codex')).toHaveAttribute('data-icon', 'agents/codex');
    for (const [name, file] of [['Claude Code', 'claude-code'], ['Codex', 'codex']]) {
      expect(await logo(must(name, 'name')).evaluate(el => getComputedStyle(el).backgroundImage)).toContain(`/assets/${file}-`);
    }
    // The host's own icon stays the first human one.
    await expect(options.filter({ hasText: 'Host' }).locator('.participant-icon')).toHaveAttribute('data-icon', 'stamps/star');
    if (SHOTS) await panel.screenshot({ path: join(SHOTS, `on-08-${colorScheme}.png`) });
    await field.fill('');
    await saved(page);
  } finally { await host.stop(); await cleanup(folder); }
});
