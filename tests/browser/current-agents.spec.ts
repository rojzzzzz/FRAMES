import { once } from 'node:events';
import type { Page } from '@playwright/test';
import { openAgentSettings, type AgentKind } from '../../src/server/agent-settings';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { cleanup, project } from '../helpers';
import { expect, test } from './fixtures';
import { guestPage, joinGuest } from './shared-host';

const panelOf = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const openDiscussion = (page: Page) => page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();

/** A stand-in agent that answers and offers a quick reply. */
const kind = (product: string): AgentKind => ({ product, name: product, models: () => [], adapter: () => ({
  async open() { return { async run(_payload, { call, taskId }) {
    await call('suggest_replies', { taskId, options: ['Shorter'] });
    return { status: 'completed', explanation: 'Done.' };
  } }; },
}) });

test('renamed and turned-off agents leave the @ list, keep their old messages and are said not to answer', async ({ page, browser }) => {
  const folder = await project('Current agents '), store = await ProjectStore.open(folder);
  const sharing: { publicOrigin?: string } = {};
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', await openAgentSettings(folder, { 'claude-code': kind('Claude Code'), codex: kind('Codex') }), sharing);
  const guest = await guestPage(browser);
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
    const url = `http://127.0.0.1:${address.port}`;
    sharing.publicOrigin = `http://localhost:${address.port}`;
    const change = async (claude: string, codex: string, codexOn: boolean) => {
      const response = await fetch(url + '/api/agent-settings', { method: 'PUT', headers: { Origin: url, 'X-Frames-Board': store.boardId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ agents: [{ id: 'claude-code', enabled: true, name: claude, model: 'default' }, { id: 'codex', enabled: codexOn, name: codex, model: 'default' }] }) });
      expect(response.status).toBe(200);
    };
    await change('Claude Code', 'Codex', true);
    await page.goto(url);
    await openDiscussion(page);
    const panel = panelOf(page), field = panel.getByRole('combobox', { name: 'Message' }), options = panel.getByRole('option');
    await field.pressSequentially('@');
    await expect(options).toHaveText(['Claude Code', 'Codex', 'Host']);
    await panel.getByRole('option', { name: 'Codex' }).click();
    await field.pressSequentially('improve the hero copy'); await field.press('Enter');
    const answer = panel.getByRole('region', { name: 'Codex' }), quick = panel.getByRole('group', { name: 'Quick replies' });
    await expect(answer).toContainText('Done.');
    await expect(quick).toBeVisible();

    await change('Claude', 'Chatgpt', true);
    await change('Claude', 'Chatgpt', false);
    await field.pressSequentially('@');
    await expect(options).toHaveText(['Claude', 'Host']);
    // The old request and answer stay as they were, and offer no reply nobody would get.
    await expect(answer).toContainText('Codex');
    await expect(answer.locator('header .participant-icon')).toHaveAttribute('data-icon', 'agents/codex');
    await expect(panel.locator('.mention')).toHaveText('@Codex');
    await expect(quick).toHaveCount(0);

    const notice = panel.getByText(/^No agent will answer/);
    await field.fill('@Codex are you there');
    await expect(notice).toHaveText('No agent will answer @Codex.');
    await field.fill('@Claude Code and you');
    await expect(notice).toHaveText('No agent will answer @Claude Code.');
    await field.fill('@Claude over to you');
    await expect(notice).toHaveCount(0);
    // The longest names wrap inside the box, so who will not answer can always be read.
    const long = 'Unbroken'.repeat(5);
    await change('Claude', long, true);
    await change('Claude', long, false);
    await field.fill(`@Claude Code, @Codex, @Chatgpt and @${long}`);
    await expect(notice).toHaveText(`No agent will answer @Claude Code, @Codex, @Chatgpt or @${long}.`);
    expect(await notice.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);
    expect(await notice.evaluate(element => element.getBoundingClientRect().right <= element.closest('form')!.getBoundingClientRect().right)).toBe(true);

    await joinGuest(guest, sharing.publicOrigin, 'Guest');
    await openDiscussion(guest);
    const theirs = panelOf(guest).getByRole('combobox', { name: 'Message' });
    await theirs.pressSequentially('@Cl');
    await expect(panelOf(guest).getByRole('option')).toHaveText(['Claude']);
    await theirs.fill('@Chatgpt and @Codex hello');
    await expect(panelOf(guest).getByText(/^No agent will answer/)).toHaveText('No agent will answer @Chatgpt or @Codex.');
  } finally { await guest.context().close(); server.close(); await store.idle(); await cleanup(folder); }
});
