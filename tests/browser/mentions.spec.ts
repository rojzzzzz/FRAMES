import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents, type AgentAdapter } from '../../src/server/agent-sessions';
import type { MentionPayload } from '../../src/server/mention-context';
import { cleanup, object, project } from '../helpers';
import { menuItem, node } from './canvas';
import { guestPage, joinGuest } from './shared-host';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const request = (page: Page, text: string) => panel(page).getByRole('article').filter({ has: page.locator(':scope > p').filter({ hasText: text }) });
async function send(page: Page, text: string, agent?: string) {
  const field = panel(page).getByRole('combobox', { name: 'Message' });
  if (agent) {
    await field.pressSequentially('@' + agent.slice(0, 3));
    await panel(page).getByRole('option', { name: agent }).click();
  }
  await field.pressSequentially(text); await field.press('Enter');
  // Task badges are statuses too, so wait for the saved message rather than the save status.
  await expect(request(page, text.trim())).toBeVisible();
}

/** Opens a gate a fake agent waits on, so the test can see queued and active work. */
function gate() { let open!: () => void; const opened = new Promise<void>(resolve => { open = resolve; }); return { open, opened }; }

test('a guest mentions Claude Code and Codex and sees their attributed work on the board', async ({ browser }) => {
  const folder = await project('Mentions ');
  const store = await ProjectStore.open(folder);
  const payloads: MentionPayload[] = [];
  const research = gate(), rename = gate(), boardReview = gate();
  // Stand-ins for the real CLIs: they use only the task's board tools, as the adapters instruct the agents to.
  const claude: AgentAdapter = { async open() { return { async run(raw, { call }) {
    const payload = raw as MentionPayload, { request: ask, board } = payload;
    payloads.push(payload);
    const origin = payload.origin as { id: string; geometry: { x: number; y: number; width: number } };
    if (ask.text.includes('rename')) {
      await rename.opened;
      const reply = await call('update_objects', { basedOn: board.revision, objects: [{ id: origin.id, text: 'Renamed by Claude' }] });
      const error = (reply.body as { error?: { code: string; message: string } }).error;
      return error ? { status: 'failed', code: error.code, explanation: 'The note changed while I worked. Mention me again to retry.' } : { status: 'completed', explanation: 'Renamed.' };
    }
    await call('add_objects', { basedOn: board.revision, objects: [{ type: 'note', text: 'Rollout steps', x: origin.geometry.x + origin.geometry.width + 80, y: origin.geometry.y }] });
    return { status: 'completed', explanation: 'Added the rollout steps next to the plan.' };
  } }; } };
  const codex: AgentAdapter = { async open() { return { async run(raw, { call }) {
    const payload = raw as MentionPayload;
    payloads.push(payload);
    if (payload.origin === null) {
      await boardReview.opened;
      await call('add_objects', { basedOn: payload.board.revision, objects: [{ type: 'note', text: 'Board review', x: 700, y: 300 }] });
    }
    if (payload.request.text.includes('first')) await research.opened;
    return { status: 'completed', explanation: `Codex looked into: ${payload.request.text.replace('@Codex ', '')}` };
  } }; } };
  const sharing: { publicOrigin?: string } = {};
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret', connectAgents({ 'Claude Code': claude, Codex: codex }), sharing);
  const guest = await guestPage(browser);
  try {
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: { ...object('plan'), content: { text: 'Launch plan' } } },
      { type: 'create', object: { ...object('budget'), content: { text: 'Budget' }, geometry: { x: 100, y: 400, width: 240, height: 180, rotation: 0 } } },
    ] });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await server.agentsConnected();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture host address');
    sharing.publicOrigin = `http://localhost:${address.port}`;
    await joinGuest(guest, sharing.publicOrigin, 'Guest');
    await node(guest, 'budget').click();
    await node(guest, 'plan').click({ modifiers: ['Control'] });
    await menuItem(guest, node(guest, 'plan'), 'Discuss');
    await send(guest, ' diagram the rollout', 'Claude Code');
    const diagram = request(guest, 'diagram the rollout');
    await expect(diagram).toContainText('Completed');
    await expect(diagram).toContainText('Added the rollout steps next to the plan.');
    await expect(diagram.locator('.mention')).toHaveText('@Claude Code');
    expect(payloads[0]).toMatchObject({ request: { from: 'Guest', agent: 'Claude Code' }, origin: { id: 'plan' }, selection: { items: [{ id: 'budget' }] } });

    // The generated note sits next to the plan, attributed to Claude Code, with no per-object agent label.
    const saved1 = store.read(), steps = saved1.objects.find(item => item.content.text === 'Rollout steps')!;
    const claudeId = Object.values(saved1.participants).find(actor => actor.name === 'Claude Code')!.id;
    expect(steps.provenance).toMatchObject({ createdBy: claudeId });
    expect(steps.geometry.x).toBeGreaterThan(100 + 240);
    await panel(guest).getByRole('button', { name: 'Close discussion' }).click();
    await expect(node(guest, steps.id).getByRole('button', { name: 'Agent request' })).toHaveCount(0);
    await node(guest, 'plan').getByRole('button', { name: /^Discussion,/ }).click();

    // Codex queues its own requests while Claude Code keeps working in parallel.
    await send(guest, ' research first', 'Codex');
    await send(guest, ' research second', 'Codex');
    await expect(request(guest, 'research first').getByRole('status')).toHaveText('Working…');
    await expect(request(guest, 'research second').getByRole('status')).toHaveText('Queued');
    await send(guest, ' diagram again', 'Claude Code');
    await expect(request(guest, 'diagram again')).toContainText('Completed');
    await expect(request(guest, 'research first').getByRole('status')).toHaveText('Working…');
    research.open();
    await expect(request(guest, 'research second')).toContainText('Codex looked into: research second');
    // Only a Discuss on a selection sends that selection; a discussion opened from a link sends no leftover one.
    expect(payloads.find(payload => payload.request.text.includes('research first'))!.selection.items).toEqual([]);

    // A person edits the plan while Claude Code works on it: the stale edit is refused and the failure shows.
    await send(guest, ' rename the plan', 'Claude Code');
    await expect(request(guest, 'rename the plan').getByRole('status')).toHaveText('Working…');
    const plan = store.read().objects.find(item => item.id === 'plan')!;
    await store.change({ id: 'human-edit', commands: [{ type: 'set', objectId: 'plan', field: 'text', value: 'Launch plan v2', expected: plan.versions.text, incarnation: plan.incarnation }] });
    rename.open();
    await expect(request(guest, 'rename the plan')).toContainText('Failed');
    await expect(request(guest, 'rename the plan')).toContainText('The note changed while I worked.');
    expect(store.read().objects.find(item => item.id === 'plan')!.content.text).toBe('Launch plan v2');
    await guest.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await expect(panel(guest).getByRole('combobox', { name: 'Message' })).toBeFocused();
    await send(guest, ' review the board', 'Codex');
    const review = request(guest, 'review the board');
    await expect(review.getByRole('status')).toHaveText('Working…');
    boardReview.open();
    await expect(review).toContainText('Completed');
    await expect(review).toContainText('Codex looked into: review the board');
    await panel(guest).getByRole('button', { name: 'Close discussion' }).click();
    const reviewNote = store.read().objects.find(item => item.content.text === 'Board review')!;
    await expect(node(guest, reviewNote.id).getByRole('button', { name: 'Agent request' })).toHaveCount(0);
    await guest.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();

    const result = review.getByRole('region', { name: 'Codex' });
    await result.hover();
    await result.getByRole('button', { name: 'Add reaction' }).click();
    await result.getByRole('button', { name: '👍', exact: true }).click();
    await expect(result.getByRole('button', { name: 'Remove 👍 reaction' })).toBeVisible();
    await result.getByRole('button', { name: 'Reply', exact: true }).click();
    await send(guest, ' expand that answer', 'Codex');
    const followup = request(guest, 'expand that answer');
    await expect(followup.getByRole('button', { name: /Codex looked into: review the board/ })).toBeVisible();
    await expect(followup).toContainText('Codex looked into: expand that answer');
    await expect(followup).toBeInViewport();
    await expect(review.locator('details > summary')).toHaveText('1 reply');
    const followupResult = followup.getByRole('region', { name: 'Codex' });
    await followupResult.hover();
    await followupResult.getByRole('button', { name: 'Reply', exact: true }).click();
    await send(guest, 'Thanks for the detail');
    await expect(review.locator('details > summary').first()).toHaveText('2 replies');
    await review.locator('details > summary').first().click();
    await expect(followup).toBeHidden();

    const savedResult = store.read().discussions.flatMap(discussion => discussion.messages).find(message => message.text.includes('Codex looked into:  review the board'));
    expect(savedResult).toBeDefined();
    expect(payloads.at(-1)?.request.replyTo).toEqual({ id: savedResult!.id, from: 'Codex', text: savedResult!.text });
  } finally {
    research.open(); rename.open(); boardReview.open();
    try {
      await guest.context().close();
    } finally {
      const closed = server.listening ? once(server, 'close') : Promise.resolve();
      server.close();
      server.closeAllConnections();
      await closed;
      await server.idleAgentTasks();
      await store.idle();
      await cleanup(folder);
    }
  }
});

test('a Share-link guest downloads the Markdown document made for their mention', async ({ page }) => {
  const folder = await project('Mention document ');
  const store = await ProjectStore.open(folder);
  const markdown = '# Launch checklist\r\n\r\n- Confirm the rollout window.\r\n';
  const codex: AgentAdapter = { async open() { return { async run(raw, { call }) {
    const { board } = raw as MentionPayload;
    const result = await call('attach_asset', {
      basedOn: board.revision, name: 'launch-checklist.md', text: markdown, x: 420, y: 100,
    });
    expect(result.status, JSON.stringify(result.body)).toBeLessThan(300);
    return { status: 'completed', explanation: 'Added the launch checklist.' };
  } }; } };
  const sharing: { publicOrigin?: string } = {};
  const server = createBoardServer(store, 'mention-document', undefined, 'fixture-secret', connectAgents({ Codex: codex }), sharing);

  try {
    await store.change({ id: 'seed', commands: [{ type: 'create', object: object('plan') }] });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await server.agentsConnected();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture host address');
    // A separate hostname exercises the host's public Share-link routing locally.
    sharing.publicOrigin = `http://localhost:${address.port}`;
    await joinGuest(page, sharing.publicOrigin);
    await menuItem(page, node(page, 'plan'), 'Discuss');
    await send(page, ' write the launch checklist', 'Codex');
    const mention = request(page, 'write the launch checklist');
    await expect(mention).toContainText('Completed');
    await expect(mention).toContainText('Added the launch checklist.');
    await panel(page).getByRole('button', { name: 'Close discussion' }).click();

    const heading = page.getByRole('heading', { name: 'Launch checklist', exact: true });
    const document = page.locator('.react-flow__node').filter({ has: heading });
    await expect(heading).toBeVisible();
    await expect(document.getByRole('listitem')).toHaveText('Confirm the rollout window.');
    const downloading = page.waitForEvent('download');
    await menuItem(page, document, 'Download');
    const download = await downloading;
    expect(download.suggestedFilename()).toBe('launch-checklist.md');
    expect(await readFile(await download.path())).toEqual(Buffer.from(markdown));
  } finally {
    const closed = server.listening ? once(server, 'close') : Promise.resolve();
    server.close();
    server.closeAllConnections();
    await closed;
    await server.idleAgentTasks();
    await store.idle();
    await cleanup(folder);
  }
});

test('typing immediately after choosing a mention preserves the whole message', async ({ page }) => {
  const folder = await project('Mention caret ');
  const store = await ProjectStore.open(folder);
  const codex: AgentAdapter = { async open() { return { async run() { return { status: 'completed', explanation: 'Received.' }; } }; } };
  const server = createBoardServer(store, 'mention-caret', undefined, 'fixture-secret', connectAgents({ Codex: codex }));
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    await server.agentsConnected();
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No fixture host address');
    await page.goto(server.browserUrl(`http://127.0.0.1:${address.port}/`));
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const field = panel(page).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('@Cod');
    await expect(panel(page).getByRole('option', { name: 'Codex' })).toBeVisible();
    // Type across a frame boundary: delayed caret placement must not split the message.
    await page.clock.install();
    await page.clock.pauseAt(new Date());
    await field.press('Enter');
    await field.pressSequentially('diagram ');
    await page.clock.runFor(32);
    await field.pressSequentially('the rollout');
    await expect(field).toHaveValue('@Codex diagram the rollout');
    await field.press('Enter');
    await page.clock.resume();
    await expect(request(page, 'diagram the rollout')).toBeVisible();
  } finally {
    await page.clock.resume();
    const closed = server.listening ? once(server, 'close') : Promise.resolve();
    server.close(); server.closeAllConnections(); await closed;
    await server.idleAgentTasks(); await store.idle(); await cleanup(folder);
  }
});
