import { expect, test, type Page } from '@playwright/test';
import { cleanup, project, startHost } from '../helpers';
import { board, menuItem, moveTo, node, saved } from './canvas';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const messages = (page: Page) => panel(page).getByRole('article');
async function send(page: Page, text: string) {
  const field = panel(page).getByRole('combobox', { name: 'Message' });
  await field.pressSequentially(text); await field.press('Enter'); await saved(page);
}

test('collaborators discuss an object live, address each other, and keep the discussion after restart and removal', async ({ page: first, browser }) => {
  const folder = await project('Discussions ');
  let host = await startHost(folder);
  const second = await browser.newPage();
  try {
    await first.goto(host.url);
    await first.getByRole('button', { name: 'Note', exact: true }).click();
    const selected = first.locator('.react-flow__node.selected');
    await selected.getByRole('textbox', { name: 'Note text' }).fill('Launch plan');
    const id = (await selected.getAttribute('data-id'))!;
    await moveTo(first, host.url, id, { x: 200 });

    await menuItem(first, node(first, id), 'Discuss');
    await send(first, 'Who owns this?');
    const firstName = Object.values((await board(first, host.url)).participants).find(p => p.name !== 'Host')!.name;
    await expect(messages(first)).toHaveCount(1);
    await expect(messages(first).first()).toContainText(firstName);

    await second.goto(host.url);
    await node(second, id).getByRole('button', { name: 'Discussion, 1 message' }).click();
    await expect(messages(second).first()).toContainText('Who owns this?');
    await expect(messages(second).first()).toContainText(firstName);
    const field = panel(second).getByRole('combobox', { name: 'Message' });
    await field.pressSequentially('@Coll');
    await panel(second).getByRole('option', { name: firstName }).click();
    await send(second, 'I do');

    await expect(messages(first)).toHaveCount(2);
    await expect(messages(first).nth(1).locator('.mention')).toHaveText(`@${firstName}`);
    const saved1 = await board(first, host.url), discussion = saved1.discussions[0];
    expect(discussion.origin.objectId).toBe(id);
    const [opening, reply] = discussion.messages;
    expect(reply).toMatchObject({ text: `@${firstName} I do`, mentions: [opening.authorId] });
    expect(reply.authorId).not.toBe(opening.authorId);
    const secondName = saved1.participants[reply.authorId].name;
    await expect(messages(first).nth(1)).toContainText(secondName);
    await send(first, 'Great');
    await expect(messages(second)).toHaveCount(3);

    const beforeRestart = (await board(first, host.url)).discussions;
    await host.stop();
    host = await startHost(folder);
    await first.goto(host.url);
    expect((await board(first, host.url)).discussions).toEqual(beforeRestart);
    await moveTo(first, host.url, id, { x: 520 });
    await node(first, id).getByRole('button', { name: 'Discussion, 3 messages' }).click();
    await expect(messages(first).nth(1)).toContainText(`${secondName}`);
    await panel(first).getByRole('button', { name: 'Close discussion' }).click();

    await node(first, id).click();
    await first.keyboard.press('Delete');
    await saved(first);
    await expect(node(first, id)).toHaveCount(0);
    await first.getByRole('button', { name: 'Discussions', exact: true }).click();
    await panel(first).getByRole('button', { name: 'Object discussions' }).click();
    await first.getByRole('complementary', { name: 'Discussions' }).getByRole('button', { name: /Launch plan/ }).click();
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

test('a discussion leads back to the list of all discussions without closing', async ({ page }) => {
  const folder = await project('Discussion back ');
  const host = await startHost(folder);
  try {
    await page.goto(host.url);
    await page.getByRole('button', { name: 'Note', exact: true }).click();
    const id = (await page.locator('.react-flow__node.selected').getAttribute('data-id'))!;
    await page.keyboard.press('Escape');
    await menuItem(page, node(page, id), 'Discuss');
    await send(page, 'First thought');
    await panel(page).getByRole('button', { name: 'Object discussions' }).click();
    const list = page.getByRole('complementary', { name: 'Discussions' });
    await expect(list).toBeVisible();
    await expect(list.getByRole('button', { name: 'Board discussion' })).toBeFocused();
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.getByRole('listitem').first()).toContainText('Note 1');
    await list.getByRole('button', { name: 'Board discussion' }).click();
    await expect(panel(page).getByRole('combobox', { name: 'Message' })).toBeFocused();
    await panel(page).getByRole('button', { name: 'Object discussions' }).click();
    await expect(page.getByRole('complementary', { name: 'Discussion', exact: true })).toBeHidden();
    await list.getByRole('button', { name: /Note 1/ }).click();
    await expect(panel(page).getByRole('article')).toContainText('First thought');
  } finally { await host.stop(); await cleanup(folder); }
});

test('collaborators reply and react live in the board discussion and keep both after restart', async ({ page: first, browser }) => {
  const folder = await project('Board discussion ');
  let host = await startHost(folder);
  const second = await browser.newPage();
  const open = async (page: Page) => {
    await page.getByRole('button', { name: 'Discussions', exact: true }).click();
    await expect(panel(page).getByRole('heading', { name: 'Board discussion' })).toBeVisible();
    await expect(panel(page).getByRole('combobox', { name: 'Message' })).toBeFocused();
  };
  try {
    await first.goto(host.url);
    await second.goto(host.url);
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
    for (const name of ['Collaborator 1', 'Collaborator 2']) {
      await expect(reply.getByRole('group', { name: 'People who reacted' })).toContainText(name);
    }

    await reply.getByRole('button', { name: 'Remove 👍 reaction' }).click();
    await saved(first);
    await expect(messages(second).filter({ hasText: 'Yes, ship it' }).getByRole('button', { name: '1 reaction with 👍' })).toBeVisible();
    const beforeRestart = (await board(first, host.url)).discussions;

    await host.stop();
    host = await startHost(folder);
    await first.goto(host.url);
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
    await first.goto(host.url);
    await first.getByRole('button', { name: 'Discussions', exact: true }).click();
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
    await second.goto(host.url);
    await second.getByRole('button', { name: 'Discussions', exact: true }).click();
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
