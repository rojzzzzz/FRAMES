import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { must, cleanup, project, startHost  } from '../helpers';
import { board, menuItem, moveTo, node, saved } from './canvas';
import { guestPage, joinGuest, startSharedHost } from './shared-host';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const messages = (page: Page) => panel(page).getByRole('article');
async function send(page: Page, text: string) {
  const field = panel(page).getByRole('combobox', { name: 'Message' });
  await field.pressSequentially(text); await field.press('Enter'); await saved(page);
}

test('collaborators discuss an object live, address each other, and keep the discussion after restart and removal', async ({ page: first, browser }) => {
  const folder = await project('Discussions ');
  let host = await startSharedHost(folder);
  const second = await guestPage(browser);
  try {
    await first.goto(host.browserUrl);
    await first.getByRole('button', { name: 'Note', exact: true }).click();
    const selected = first.locator('.react-flow__node.selected');
    await selected.getByRole('textbox', { name: 'Note text' }).fill('Launch plan');
    const id = (await selected.getAttribute('data-id'))!;
    await moveTo(first, host.url, id, { x: 200 });

    await menuItem(first, node(first, id), 'Discuss');
    await send(first, 'Who owns this?');
    const firstName = Object.values((await board(first, host.url)).participants).find(p => p.name === 'Host')!.name;
    await expect(messages(first)).toHaveCount(1);
    await expect(messages(first).first()).toContainText(firstName);

    await joinGuest(second, host.publicUrl);
    await node(second, id).getByRole('button', { name: 'Discussion, 1 message' }).click();
    await expect(messages(second).first()).toContainText('Who owns this?');
    await expect(messages(second).first()).toContainText(firstName);
    const field = panel(second).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('@Hos');
    await panel(second).getByRole('option', { name: firstName }).click();
    await send(second, 'I do');

    await expect(messages(first)).toHaveCount(2);
    await expect(messages(first).nth(1).locator('.mention')).toHaveText(`@${firstName}`);
    const saved1 = await board(first, host.url), discussion = must(saved1.discussions[0], 'saved1.discussions[0]');
    expect(discussion.origin.objectId).toBe(id);
    const [opening, reply] = discussion.messages;
    expect(reply).toMatchObject({ text: `@${firstName} I do`, mentions: [must(opening, 'opening').authorId] });
    expect(must(reply, 'reply').authorId).not.toBe(must(opening, 'opening').authorId);
    const secondName = must(saved1.participants[must(reply, 'reply').authorId], 'saved1.participants[reply.authorId]').name;
    await expect(messages(first).nth(1)).toContainText(secondName);
    await send(first, 'Great');
    await expect(messages(second)).toHaveCount(3);

    const beforeRestart = (await board(first, host.url)).discussions;
    await host.stop();
    host = await startSharedHost(folder);
    await first.goto(host.browserUrl);
    expect((await board(first, host.url)).discussions).toEqual(beforeRestart);
    await moveTo(first, host.url, id, { x: 520 });
    await node(first, id).getByRole('button', { name: 'Discussion, 3 messages' }).click();
    await expect(messages(first).nth(1)).toContainText(`${secondName}`);
    await panel(first).getByRole('button', { name: 'Close discussion' }).click();

    await node(first, id).click();
    await first.keyboard.press('Delete');
    await saved(first);
    await expect(node(first, id)).toHaveCount(0);
    await first.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const discussions = first.getByRole('navigation', { name: 'Discussions' });
    await discussions.getByRole('group', { name: 'Archived' }).getByText('Archived').click();
    await discussions.getByRole('button', { name: /Launch plan/ }).click();
    await expect(panel(first)).toContainText(`Removed by ${firstName}`);
    await expect(messages(first)).toHaveCount(3);
    await send(first, 'Keeping this for the record');
    await expect(messages(first)).toHaveCount(4);
  } finally {
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});

test('the sidebar switches between board and object threads without closing', async ({ page }) => {
  const folder = await project('Discussion back ');
  const host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await page.keyboard.press('Escape');
    await menuItem(page, node(page, id), 'Discuss');
    await send(page, 'First thought');
    const list = page.getByRole('navigation', { name: 'Discussions' });
    await expect(list).toBeVisible();
    await expect(list.getByRole('button', { name: /Note 1/ })).toHaveAttribute('aria-current', 'page');
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.getByRole('listitem').first()).toContainText('Note 1');
    const draft = panel(page).getByRole('combobox', { name: 'Message' });
    await draft.fill('A private work in progress');
    await list.getByRole('button', { name: 'Board discussion' }).click();
    await expect(draft).toHaveValue('');
    await expect(panel(page).getByRole('combobox', { name: 'Message' })).toBeFocused();
    await expect(list.getByRole('button', { name: 'Board discussion' })).toHaveAttribute('aria-current', 'page');
    await list.getByRole('button', { name: /Note 1/ }).click();
    await expect(panel(page).getByRole('article')).toContainText('First thought');
    await expect(draft).toHaveValue('A private work in progress');
    const toolbarChat = page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion' });
    await draft.fill('Revised draft');
    await toolbarChat.click();
    await expect(draft).toHaveValue('');
    await list.getByRole('button', { name: /Note 1/ }).click();
    await expect(draft).toHaveValue('Revised draft');
    await draft.press('Enter'); await saved(page);
    await toolbarChat.click();
    await list.getByRole('button', { name: /Note 1/ }).click();
    await expect(draft).toHaveValue('');
    await expect(messages(page)).toHaveCount(2);
  } finally { await host.stop(); await cleanup(folder); }
});

test('on a narrow board the discussion list replaces the thread and returns to its draft', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const folder = await project('Discussion path ');
  const host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await page.keyboard.press('Escape');
    await menuItem(page, node(page, id), 'Discuss');
    await send(page, 'First thought');
    const field = panel(page).getByRole('combobox', { name: 'Message' });
    await field.fill('Second thought');
    await panel(page).getByRole('button', { name: 'Object discussions' }).click();
    const list = page.getByRole('navigation', { name: 'Discussions' });
    await expect(field).toBeHidden();
    await list.getByRole('button', { name: /Note 1/ }).click();
    await expect(field).toHaveValue('Second thought');
    await expect(list).toBeHidden();
  } finally { await host.stop(); await cleanup(folder); }
});

test('the discussion panel widens by its edge and keeps that width when it opens again', async ({ page }) => {
  const folder = await project('Discussion width ');
  const host = await startHost(folder);
  try {
    await page.setViewportSize({ width: 1400, height: 900 });
    await page.goto(host.browserUrl);
    const open = () => page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    const width = async () => (await panel(page).boundingBox())!.width;
    await open();
    const start = await width();
    const edge = panel(page).getByRole('separator', { name: 'Resize discussion' });
    const box = (await edge.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(await width()).toBeCloseTo(start + 200, -1);
    await edge.focus();
    await page.keyboard.press('ArrowRight');
    const narrowed = await width();
    expect(narrowed).toBeLessThan(start + 200);
    await panel(page).getByRole('button', { name: 'Close discussion' }).click();
    await open();
    expect(await width()).toBe(narrowed);
  } finally { await host.stop(); await cleanup(folder); }
});

test('collaborators reply and react live in the board discussion and keep both after restart', async ({ page: first, browser }) => {
  const folder = await project('Board discussion ');
  let host = await startSharedHost(folder);
  const second = await guestPage(browser);
  const open = async (page: Page) => {
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await expect(panel(page).getByRole('heading', { name: 'Board discussion' })).toBeVisible();
    await expect(panel(page).getByRole('combobox', { name: 'Message' })).toBeFocused();
  };
  try {
    await first.goto(host.browserUrl);
    await joinGuest(second, host.publicUrl);
    await open(first);
    await open(second);
    await Promise.all([send(first, 'Ready to launch?'), send(second, 'Checking now')]);
    await expect(messages(first)).toHaveCount(2);
    await expect(messages(second)).toHaveCount(2);
    await expect(messages(first).filter({ hasText: 'Checking now' })).toBeVisible();
    const opening = messages(second).filter({ hasText: 'Ready to launch?' });
    await opening.hover();
    await opening.getByRole('button', { name: 'Reply', exact: true }).click();
    await expect(panel(second).getByRole('combobox', { name: 'Message' })).toBeFocused();
    await send(second, 'Yes, ship it');
    const reply = messages(first).filter({ hasText: 'Yes, ship it' });
    const quote = reply.getByRole('button', { name: /Ready to launch/ });
    await expect(quote).toBeVisible();
    await quote.click();
    await expect(messages(first).filter({ hasText: 'Ready to launch?' }).first()).toBeFocused();

    for (const page of [first, second]) {
      const message = messages(page).filter({ hasText: 'Yes, ship it' });
      await message.hover();
      await message.getByRole('button', { name: 'Add reaction', exact: true }).click();
      await message.getByRole('button', { name: '👍', exact: true }).click();
      await saved(page);
    }
    const count = reply.getByRole('button', { name: '2 reactions with 👍' });
    await count.click();
    const current = await board(first, host.url);
    expect(current.discussions).toHaveLength(1);
    for (const name of ['Host', 'Collaborator 1']) {
      await expect(reply.getByRole('group', { name: 'People who reacted' })).toContainText(name);
    }

    await reply.getByRole('button', { name: 'Remove 👍 reaction' }).click();
    await saved(first);
    await expect(messages(second).filter({ hasText: 'Yes, ship it' }).getByRole('button', { name: '1 reaction with 👍' })).toBeVisible();
    const beforeRestart = (await board(first, host.url)).discussions;

    await host.stop();
    host = await startSharedHost(folder);
    await first.goto(host.browserUrl);
    expect((await board(first, host.url)).discussions).toEqual(beforeRestart);
    await open(first);
    await expect(messages(first)).toHaveCount(3);
    const restored = messages(first).filter({ hasText: 'Yes, ship it' });
    await expect(restored.getByRole('button', { name: /Ready to launch/ })).toBeVisible();
    await expect(restored.getByRole('button', { name: '1 reaction with 👍' })).toBeVisible();
  } finally { await second.close(); await host.stop(); await cleanup(folder); }
});

test('reply branches collapse by keyboard and receive nested replies live', async ({ page: first, browser }) => {
  const folder = await project('Thread branches '), host = await startHost(folder);
  const second = await browser.newPage();
  try {
    await first.goto(host.browserUrl);
    await first.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await send(first, 'Opening message');
    await messages(first).filter({ hasText: 'Opening message' }).hover();
    await messages(first).filter({ hasText: 'Opening message' }).getByRole('button', { name: 'Reply', exact: true }).click();
    await send(first, 'First reply');
    const rootBranch = panel(first).locator('details').filter({ has: first.getByText('First reply', { exact: true }) }).first();
    await expect(rootBranch.locator(':scope > summary')).toHaveText('1 reply');
    await messages(first).filter({ hasText: 'First reply' }).hover();
    await messages(first).filter({ hasText: 'First reply' }).getByRole('button', { name: 'Reply', exact: true }).click();
    await send(first, 'Nested reply');
    await expect(rootBranch.locator(':scope > summary')).toHaveText('2 replies');
    await rootBranch.locator(':scope > summary').focus();
    await first.keyboard.press('Enter');
    await expect(first.locator('p').filter({ hasText: /^First reply$/ })).toBeHidden();
    await expect(first.locator('p').filter({ hasText: /^Opening message$/ })).toBeVisible();
    await second.goto(host.browserUrl);
    await second.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await messages(second).filter({ has: second.locator('p').filter({ hasText: /^First reply$/ }) }).hover();
    await messages(second).filter({ has: second.locator('p').filter({ hasText: /^First reply$/ }) }).getByRole('button', { name: 'Reply', exact: true }).click();
    await send(second, 'Live nested reply');
    await expect(rootBranch.locator(':scope > summary')).toHaveText('3 replies');
    await expect(first.getByText('Live nested reply', { exact: true })).toBeHidden();
    await rootBranch.locator(':scope > summary').press('Space');
    await expect(first.getByText('Live nested reply', { exact: true })).toBeVisible();
    await expect(rootBranch.locator('details > summary')).toHaveText('2 replies');
    const nested = messages(first).filter({ has: first.locator('p').filter({ hasText: /^Nested reply$/ }) });
    await nested.hover();
    await nested.getByRole('button', { name: 'Reply', exact: true }).click();
    await rootBranch.locator('details > summary').click();
    await rootBranch.locator(':scope > summary').click();
    await expect(nested).toBeHidden();
    await panel(first).locator('.composer-reply').getByRole('button', { name: /Nested reply/ }).click();
    await expect(nested).toBeFocused();
    await expect(rootBranch.locator('details')).toHaveAttribute('open', '');

  } finally { await second.close(); await host.stop(); await cleanup(folder); }
});

test('/clear empties a discussion for the person who confirms it and nobody else, live in their tabs and after restart', async ({ page: first, browser }) => {
  const folder = await project('Clear discussion ');
  let host = await startHost(folder);
  const second = await browser.newPage();
  const open = (page: Page) => page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
  const confirm = (page: Page) => page.getByRole('dialog', { name: 'Clear Board discussion for you?' });
  async function clear(page: Page) {
    const field = panel(page).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('/clear'); await field.press('Enter');
  }
  try {
    await first.goto(host.browserUrl);
    await second.goto(host.browserUrl);
    const tab = await first.context().newPage();
    await tab.goto(host.browserUrl);
    for (const page of [first, second, tab]) await open(page);
    await send(first, 'Ready to launch?');
    await send(second, 'Checking now');
    for (const page of [first, second, tab]) await expect(messages(page)).toHaveCount(2);

    await clear(first);
    await confirm(first).getByRole('button', { name: 'Cancel' }).click();
    await expect(confirm(first)).toHaveCount(0);
    await expect(messages(first)).toHaveCount(2);

    await clear(first);
    await confirm(first).getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(confirm(first)).toHaveCount(0);
    await expect(messages(first)).toHaveCount(0);
    await expect(messages(tab)).toHaveCount(0);
    await expect(panel(first).getByRole('combobox', { name: 'Message' })).toBeFocused();
    await expect(messages(second)).toHaveCount(2);
    expect(must((await board(first, host.url)).discussions[0], '(await board(first, host.url)).discussions[0]').messages.map(m => m.text)).toEqual(['Ready to launch?', 'Checking now']);

    // A later answer to a cleared message is new, and still quotes what it answers.
    const opening = messages(second).filter({ hasText: 'Ready to launch?' });
    await opening.hover();
    await opening.getByRole('button', { name: 'Reply', exact: true }).click();
    await send(second, 'Yes, ship it');
    await expect(messages(first)).toHaveCount(1);
    await expect(messages(first).getByRole('button', { name: /Ready to launch/ })).toBeVisible();

    await host.stop();
    host = await startHost(folder);
    await first.goto(host.browserUrl);
    await open(first);
    await expect(messages(first)).toHaveCount(1);
    await expect(messages(first)).toContainText('Yes, ship it');
  } finally { await second.close(); await host.stop(); await cleanup(folder); }
});

test('an object whose discussion someone cleared counts only the messages they still see', async ({ page: first, browser }) => {
  const folder = await project('Clear object '), host = await startHost(folder);
  const second = await browser.newPage();
  try {
    await first.goto(host.browserUrl);
    await first.getByRole('button', { name: 'Note', exact: true }).click();
    const selected = first.locator('.react-flow__node.selected');
    await selected.getByRole('textbox', { name: 'Note text' }).fill('Launch plan');
    const id = (await selected.getAttribute('data-id'))!;
    await moveTo(first, host.url, id, { x: 200 });
    await menuItem(first, node(first, id), 'Discuss');
    await send(first, 'Who owns this?');
    await second.goto(host.browserUrl);
    await expect(node(second, id).getByRole('button', { name: 'Discussion, 1 message' })).toBeVisible();

    const field = panel(first).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('/clear'); await field.press('Enter');
    const confirm = first.getByRole('dialog', { name: /^Clear .*Launch plan.* for you\?$/ });
    await confirm.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(messages(first)).toHaveCount(0);
    await expect(node(first, id).getByRole('button', { name: /^Discussion,/ })).toHaveCount(0);
    await expect(node(second, id).getByRole('button', { name: 'Discussion, 1 message' })).toBeVisible();
    await expect(confirm).toHaveCount(0);
    await expect(field).toBeFocused();
    await send(first, 'Starting over');
    await expect(node(first, id).getByRole('button', { name: 'Discussion, 1 message' })).toBeVisible();
    await expect(node(second, id).getByRole('button', { name: 'Discussion, 2 messages' })).toBeVisible();
  } finally { await second.close(); await host.stop(); await cleanup(folder); }
});

test('the board takes no keys while the /clear question saves or after it fails', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const folder = await project('Clear keys '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const selected = page.locator('.react-flow__node.selected');
    await selected.getByRole('textbox', { name: 'Note text' }).fill('Launch plan');
    const id = (await selected.getAttribute('data-id'))!;
    await moveTo(page, host.url, id, { x: 200 });
    // The note is copied, so a paste that reached the board would add another.
    await page.keyboard.press('Control+c');
    await menuItem(page, node(page, id), 'Discuss');
    await send(page, 'Who owns this?');
    const nodes = page.locator('.react-flow__node');
    async function pressBoardKeys() {
      for (const key of ['Delete', 'n', 'Control+v', 'Control+d']) {
        await page.keyboard.press(key);
        await expect(nodes, `after ${key}`).toHaveCount(1);
        await expect(node(page, id), `after ${key}`).toBeVisible();
      }
    }

    let answer = () => {};
    const held = new Promise<void>(resolve => { answer = resolve; });
    await page.route('**/api/cleared', async route => { await held; await route.fulfill({ status: 500 }); });
    const field = panel(page).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('/clear'); await field.press('Enter');
    const confirm = page.getByRole('dialog', { name: /^Clear .*Launch plan.* for you\?$/ });
    const clear = confirm.getByRole('button', { name: 'Clear', exact: true });
    await clear.click();
    await expect(clear).toBeDisabled();
    await pressBoardKeys();

    answer();
    await expect(confirm.getByRole('alert')).toHaveText('That did not work. Try again.');
    await pressBoardKeys();
    // Holding focus draws no ring around the whole dialog.
    await expect(confirm).toHaveCSS('outline-style', 'none');
    await page.evaluate(() => navigator.clipboard.writeText('From another app'));
    await page.keyboard.press('Control+c');
    expect(await page.evaluate(() => navigator.clipboard.readText()), 'after Control+c').toBe('From another app');
    await saved(page);
    expect((await board(page, host.url)).objects.map(object => object.id)).toEqual([id]);

    // Trying again works, and hands the keys back to the message box.
    await page.unroute('**/api/cleared');
    await clear.click();
    await expect(confirm).toHaveCount(0);
    await expect(messages(page)).toHaveCount(0);
    await expect(field).toBeFocused();
  } finally { await host.stop(); await cleanup(folder); }
});

test('collaborators archive, restore and delete object discussions live, and keep them after restart', async ({ page: first, browser }) => {
  const folder = await project('Archive discussions ');
  let host = await startHost(folder);
  const second = await browser.newPage();
  const list = (page: Page) => page.getByRole('navigation', { name: 'Discussions' });
  const archived = (page: Page) => list(page).getByRole('group', { name: 'Archived' });
  async function openList(page: Page) {
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true }).click();
    await expect(list(page)).toBeVisible();
  }
  async function addNote(text: string) {
    await first.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await first.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await first.keyboard.press('Escape');
    await moveTo(first, host.url, id, { x: text === 'Budget' ? 600 : 200 });
    await menuItem(first, node(first, id), 'Discuss');
    await send(first, text);
    await panel(first).getByRole('button', { name: 'Close discussion' }).click();
    return id;
  }
  try {
    await first.goto(host.browserUrl);
    const launch = await addNote('Launch plan'), budget = await addNote('Budget');
    await second.goto(host.browserUrl);
    await openList(second);
    await expect(list(second).getByRole('button', { name: /Note/ })).toHaveCount(2);
    await expect(archived(second)).toHaveCount(0);

    await node(first, launch).getByRole('button', { name: 'Discussion, 1 message' }).click();
    await panel(first).getByRole('button', { name: 'Archive discussion' }).click();
    await saved(first);
    await expect(list(first)).toBeVisible();
    await expect(archived(first)).not.toHaveAttribute('open');
    await expect(list(second).getByRole('button', { name: /Note 1/ })).toBeHidden();
    await archived(second).getByText('Archived').click();
    await list(second).getByRole('button', { name: /Note 1/ }).click();
    await expect(messages(second)).toContainText('Launch plan');
    await expect(panel(second)).toContainText('Archived by');
    await expect(archived(second).getByRole('button', { name: /Note 1/ })).toHaveAttribute('aria-current', 'page');

    await host.stop();
    host = await startHost(folder);
    for (const page of [first, second]) await page.goto(host.browserUrl);
    expect((await board(first, host.url)).discussions.find(d => d.origin.objectId === launch)?.archived).toBeDefined();
    await openList(first);
    await expect(list(first).getByRole('button', { name: /Note 1/ })).toBeHidden();

    await openList(second);
    await archived(second).getByText('Archived').click();
    await list(second).getByRole('button', { name: /Note 1/ }).click();
    await panel(second).getByRole('button', { name: 'Restore discussion' }).click();
    await saved(second);
    await expect(list(first).getByRole('button', { name: /Note 1/ })).toBeVisible();
    await expect(archived(first)).toHaveCount(0);

    await list(first).getByRole('button', { name: /Note 2/ }).click();
    await panel(first).getByRole('button', { name: 'Delete discussion' }).click();
    const confirm = first.getByRole('dialog', { name: 'Delete Note 2 discussion for everyone?' });
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(messages(first)).toContainText('Budget');
    await panel(first).getByRole('button', { name: 'Delete discussion' }).click();
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await saved(first);
    await expect(list(first).getByRole('button', { name: /Note/ })).toHaveCount(1);
    await expect(node(first, budget).getByRole('button', { name: /Discussion/ })).toHaveCount(0);
    await second.goto(host.browserUrl);
    await openList(second);
    await expect(list(second).getByRole('button', { name: /Note/ })).toHaveCount(1);

    await node(first, launch).click();
    await first.keyboard.press('Delete');
    await saved(first);
    await expect(list(first).getByRole('button', { name: /Note 1/ })).toBeHidden();
    await archived(first).getByText('Archived').click();
    await list(first).getByRole('button', { name: /Note 1/ }).click();
    await expect(panel(first).getByRole('button', { name: 'Restore discussion' })).toHaveCount(0);
    await expect(panel(first).getByRole('button', { name: 'Delete discussion' })).toBeVisible();
  } finally {
    await second.close();
    await host.stop();
    await cleanup(folder);
  }
});

test('the sidebar gives space back to the canvas without losing a draft', async ({ page }) => {
  const folder = await project('Discussion sidebar '), host = await startHost(folder);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion' }).click();
    const chat = panel(page), sidebar = chat.getByRole('navigation', { name: 'Discussions' });
    await expect(sidebar.getByRole('button', { name: 'Board discussion' })).toHaveAttribute('aria-current', 'page');
    const draft = chat.getByRole('combobox', { name: 'Message' });
    await chat.getByRole('button', { name: 'Mention', exact: true }).click();
    await expect(draft).toHaveValue('@');
    await expect(chat.getByRole('listbox', { name: 'Mention' })).toBeVisible();
    await expect(draft).toHaveAttribute('placeholder', 'Write a message…');
    await draft.fill('Keep this draft');
    const expanded = (await chat.boundingBox())!.width;
    await chat.getByRole('button', { name: 'Collapse discussions' }).click();
    await expect(sidebar).toBeHidden();
    expect((await chat.boundingBox())!.width).toBeLessThan(expanded);
    await chat.getByRole('button', { name: 'Expand discussions' }).click();
    await expect(sidebar).toBeVisible();
    await expect(draft).toHaveValue('Keep this draft');
    await expect(chat.getByRole('button', { name: 'Delete discussion' })).toHaveCount(0);
  } finally { await host.stop(); await cleanup(folder); }
});
