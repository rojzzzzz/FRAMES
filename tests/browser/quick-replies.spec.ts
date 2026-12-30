import { once } from 'node:events';
import { expect, test as fixtureTest } from './fixtures';
import { expect as plainExpect, test as plainTest, type Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { agentId } from '../../src/server/agent';
import { connectAgents, type AgentAdapter, type AgentOutcome } from '../../src/server/agent-sessions';
import { cleanup, project } from '../helpers';
import { guestContext } from './shared-host';

const options = ['Shorter', 'Punchier', 'More playful'];
const openDiscussion = (page: Page) => page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true });
const panelOf = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });

/** An agent that asks which direction on a first request and carries on when a person picks one. */
function copywriter(requests: string[]): AgentAdapter {
  return { async open() { return { async run(payload, { call, taskId }): Promise<AgentOutcome> {
    const { text } = (payload as { request: { text: string } }).request;
    requests.push(text);
    if (!text.startsWith('Punchier')) {
      const offered = await call('suggest_replies', { taskId, options });
      if (offered.status !== 200) return { status: 'failed', code: 'runtime_error', explanation: JSON.stringify(offered.body) };
      return { status: 'completed', explanation: 'Which direction should the copy take?' };
    }
    return { status: 'completed', explanation: 'Sharper copy is ready.' };
  } }; } };
}

for (const colorScheme of ['light', 'dark'] as const) {
  fixtureTest(`one click answers an agent's question and the agent carries on (${colorScheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    const folder = await project('Quick replies '), store = await ProjectStore.open(folder), requests: string[] = [];
    const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ Codex: copywriter(requests) }));
    try {
      server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
      const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
      await page.goto(`http://127.0.0.1:${address.port}/`);
      await openDiscussion(page).click();
      const panel = panelOf(page), field = panel.getByRole('combobox', { name: 'Message' });
      await field.pressSequentially('@Cod'); await panel.getByRole('option', { name: 'Codex' }).click();
      await field.pressSequentially('improve the hero copy'); await field.press('Enter');
      await expect(panel.getByText('Which direction should the copy take?')).toBeVisible();
      const buttons = panel.getByRole('group', { name: 'Quick replies' }).getByRole('button');
      await expect(buttons).toHaveText(options);
      const first = buttons.first();
      await expect(first).toHaveCSS('border', `1px solid ${colorScheme === 'light' ? 'rgb(22, 23, 26)' : 'rgb(244, 243, 247)'}`);
      await expect(first).toHaveCSS('border-radius', '6px');
      await expect(first).toHaveCSS('font-weight', '600');
      await expect(first).toHaveCSS('background-color', colorScheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(34, 36, 43)');
      const punchier = buttons.nth(1);
      await punchier.hover();
      await expect(punchier).toHaveCSS('background-color', colorScheme === 'light' ? 'rgb(114, 232, 161)' : 'rgb(164, 248, 197)');
      await expect(punchier).toHaveCSS('color', 'rgb(10, 10, 10)');
      await punchier.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab');
      await expect(punchier).toHaveCSS('outline-style', 'solid');
      await punchier.click();
      await expect(field).toBeFocused();
      const reply = panel.locator('p').filter({ hasText: /^Punchier @Codex$/ });
      await expect(reply).toBeVisible();
      await expect(reply.locator('.mention')).toHaveText('@Codex');
      await expect(panel.getByText('Sharper copy is ready.')).toBeVisible();
      await expect(panel.getByRole('group', { name: 'Quick replies' })).toHaveCount(0);
      expect(requests).toEqual(['@Codex improve the hero copy', 'Punchier @Codex']);
      const messages = store.read().discussions[0]!.messages, answer = messages.find(message => message.text === 'Which direction should the copy take?')!;
      expect(messages.find(message => message.text === 'Punchier @Codex')).toMatchObject({ replyTo: answer.id, mentions: [agentId(store.boardId, 'Codex')] });
      await page.reload(); await openDiscussion(page).click();
      await expect(panel.getByText('Sharper copy is ready.')).toBeVisible();
      await expect(panel.getByRole('group', { name: 'Quick replies' })).toHaveCount(0);
    } finally { server.close(); await store.idle(); await cleanup(folder); }
  });
}

/** A saved question from an agent, with options, in the board discussion. Its buttons show only while that agent is connected. */
async function seedQuestion(store: ProjectStore) {
  await store.change({ id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'request', text: 'Improve the hero copy', mentions: [] } } }] });
  const agent = agentId(store.boardId, 'Codex');
  await store.changeAgent(agent, async () => ({ result: undefined, profile: { name: 'Codex', kind: 'agent' }, request: {
    id: 'answer', taskId: 'request', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'answer', text: 'Which direction?', mentions: [], suggestions: options } }],
  } }));
  return agent;
}

fixtureTest('the buttons go away once anyone replies to the answer, even without the click', async ({ page }) => {
  const folder = await project('Quick replies gone '), store = await ProjectStore.open(folder);
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ Codex: copywriter([]) }));
  try {
    await seedQuestion(store);
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
    await page.goto(`http://127.0.0.1:${address.port}/`);
    await openDiscussion(page).click();
    const panel = panelOf(page), group = panel.getByRole('group', { name: 'Quick replies' });
    await expect(group.getByRole('button')).toHaveCount(3);
    await store.change({ id: 'other', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'talk', text: 'Actually, keep it', mentions: [], replyTo: 'answer' } }] });
    await expect(panel.getByText('Actually, keep it')).toBeVisible();
    await expect(group).toHaveCount(0);
  } finally { server.close(); await store.idle(); await cleanup(folder); }
});

plainTest('a guest who has not joined sees the buttons disabled, and enabled again after joining', async ({ browser }) => {
  const folder = await project('Quick replies guest '), store = await ProjectStore.open(folder);
  const sharing: { publicOrigin?: string } = {};
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ Codex: copywriter([]) }), sharing);
  const context = await guestContext(browser), page = await context.newPage();
  try {
    await seedQuestion(store);
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); await server.agentsConnected();
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('No address');
    sharing.publicOrigin = `http://localhost:${address.port}`;
    await page.goto(sharing.publicOrigin);
    const menu = page.getByRole('dialog', { name: 'Join board' });
    await plainExpect(menu).toBeVisible();
    // The Join board menu covers the page, so open the discussion without a pointer.
    await openDiscussion(page).dispatchEvent('click');
    const buttons = page.locator('.quick-replies button');
    await plainExpect(buttons).toHaveCount(3);
    for (const button of await buttons.all()) await plainExpect(button).toBeDisabled();
    await menu.getByRole('textbox', { name: 'Your name' }).fill('Ana');
    const next = menu.getByRole('button', { name: 'Next' });
    if (await next.count()) await next.click();
    await menu.getByRole('button', { name: 'Join board' }).click();
    await plainExpect(menu).toBeHidden();
    for (const button of await buttons.all()) await plainExpect(button).toBeEnabled();
  } finally { await context.close(); server.close(); await store.idle(); await cleanup(folder); }
});
