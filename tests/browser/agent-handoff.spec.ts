import { once } from 'node:events';
import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter } from '../../src/server/agent-sessions';
import { cleanup, project } from '../helpers';

const panelOf = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });

/** An agent that answers every request with the same words. */
const says = (explanation: string, requests: string[]): AgentAdapter => ({ async open() { return { async run(payload) {
  requests.push((payload as { request: { text: string } }).request.text);
  return { status: 'completed', explanation };
} }; } });

test('agents hand a picture along two hops, and the third mention is shown as not started', async ({ page }) => {
  const folder = await project('Agent handoff '), store = await ProjectStore.open(folder), claude: string[] = [], codex: string[] = [];
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({
    'Claude Code': says('@Codex, illustrate this', claude), Codex: says('@Claude Code, add a caption', codex),
  }));
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
    await page.goto(server.browserUrl(`http://127.0.0.1:${address.port}/`));
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const panel = panelOf(page), field = panel.getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('@Claude'); await panel.getByRole('option', { name: 'Claude Code' }).click();
    await field.pressSequentially('draw a lighthouse'); await field.press('Enter');
    const notice = panel.getByRole('note');
    await expect(notice).toHaveText('No task started. Agents can pass work on at most twice in a row.');
    await expect(notice).toHaveCount(1);
    // Claude Code answered twice and Codex once: the third mention of Codex ran nothing.
    await expect(panel.getByRole('region', { name: 'Claude Code' })).toHaveCount(2);
    await expect(panel.getByRole('region', { name: 'Codex' })).toHaveCount(1);
    expect(claude).toEqual(['@Claude Code draw a lighthouse', '@Claude Code, add a caption']);
    expect(codex).toEqual(['@Codex, illustrate this']);
    await page.reload();
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await expect(panel.getByRole('note')).toHaveText('No task started. Agents can pass work on at most twice in a row.');
  } finally { server.close(); await store.idle(); await cleanup(folder); }
});
