import { expect, test } from './fixtures';
import { type Locator, type Page } from '@playwright/test';
import { hostHeaders, cleanup, object, project, startHost } from '../helpers';
import { board, node, saved } from './canvas';
import { guestPage, joinGuest, startSharedHost } from './shared-host';

const titles = ['Homepage copy', 'Logo sketch', 'Pricing ideas'];
const openDiscussions = (page: Page) => page.getByRole('toolbar', { name: 'Board tools' }).getByRole('button', { name: 'Discussion', exact: true });
const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const list = (page: Page) => page.getByRole('navigation', { name: 'Discussions' });
const toggleOf = (page: Page, name: string) => list(page).getByRole('button', { name: new RegExp(`^${name} \\d+$`) });
const folderRow = (page: Page, name: string) => list(page).locator('.discussion-folder', { has: page.locator('.folder-main', { hasText: name }) });
const conversation = (page: Page, title: string) => list(page).getByRole('button', { name: new RegExp(title) });

/** A board with three notes, each with a conversation of one message, written by the Host. */
async function seed(page: Page, url: string, extra: unknown[] = []) {
  await page.goto(url); await saved(page);
  const { id } = await board(page, new URL('/', url).href);
  const notes = titles.map((text, i) => ({ type: 'create', object: { ...object('note' + i), content: { text }, geometry: { x: 100 + i * 300, y: 100, width: 240, height: 180, rotation: 0 } } }));
  const talk = titles.map((text, i) => ({ type: 'discuss', discussion: { id: 'talk' + i, objectId: 'note' + i, message: { id: 'm' + i, text: `About ${text}`, mentions: [] } } }));
  const response = await page.request.post(new URL('api/commands', url).href, { data: { id: crypto.randomUUID(), commands: [...notes, ...talk, ...extra] }, headers: { ...hostHeaders(url), 'X-Frames-Board': id } });
  expect(response.status()).toBe(200);
  await page.reload(); await saved(page);
}
async function newFolder(page: Page, name: string) {
  await list(page).getByRole('button', { name: 'New folder' }).click();
  const input = list(page).getByRole('textbox', { name: 'Folder name' });
  await expect(input).toBeFocused();
  await input.fill(name); await input.press('Enter');
  await saved(page);
}
const savedFolders = async (page: Page, url: string) => (await board(page, url)).folders.map(f => f.name);
const filed = async (page: Page, url: string) => Object.fromEntries((await board(page, url)).discussions.map(d => [d.id, d.folderId ?? null]));
async function dragTo(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!, b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 8, a.y + a.height / 2 + 8, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
}

test('a folder is named where it appears, renamed, and deleted without losing its conversations', async ({ page }) => {
  const folder = await project('Folders '), host = await startHost(folder);
  try {
    await seed(page, host.browserUrl);
    await openDiscussions(page).click();
    await list(page).getByRole('button', { name: 'New folder' }).click();
    const input = list(page).getByRole('textbox', { name: 'Folder name' });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('New folder');
    await input.press('Escape');
    await expect(input).toHaveCount(0);
    expect(await savedFolders(page, host.url)).toEqual([]);

    await newFolder(page, 'Website');
    expect(await savedFolders(page, host.url)).toEqual(['Website']);
    await expect(toggleOf(page, 'Website')).toBeFocused();

    await list(page).getByRole('button', { name: 'Website options' }).click();
    await page.getByRole('menuitem', { name: 'Rename' }).click();
    const rename = list(page).getByRole('textbox', { name: 'Folder name' });
    await expect(rename).toHaveValue('Website');
    await rename.fill('Launch'); await rename.press('Enter'); await saved(page);
    expect(await savedFolders(page, host.url)).toEqual(['Launch']);

    await conversation(page, 'Homepage copy').click();
    await panel(page).getByRole('button', { name: 'Move to folder' }).click();
    await page.getByRole('menuitemradio', { name: 'Launch' }).click(); await saved(page);
    expect((await filed(page, host.url))['talk0']).not.toBeNull();
    await expect(toggleOf(page, 'Launch')).toHaveAccessibleName('Launch 1');

    await list(page).getByRole('button', { name: 'Launch options' }).click();
    await page.getByRole('menuitem', { name: 'Delete folder' }).click(); await saved(page);
    expect(await savedFolders(page, host.url)).toEqual([]);
    expect(await filed(page, host.url)).toEqual({ talk0: null, talk1: null, talk2: null });
    await expect(conversation(page, 'Homepage copy')).toBeVisible();
    const saved1 = await board(page, host.url);
    expect(saved1.discussions.map(d => d.messages.map(m => m.text))).toEqual([['About Homepage copy'], ['About Logo sketch'], ['About Pricing ideas']]);
  } finally { await host.stop(); await cleanup(folder); }
});

test('dragging a conversation onto a folder files it, and dragging it back to the list takes it out', async ({ page }) => {
  const folder = await project('Folder drag '), host = await startHost(folder);
  try {
    await seed(page, host.browserUrl, [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }]);
    await openDiscussions(page).click();
    const row = conversation(page, 'Logo sketch');
    await dragTo(page, row, toggleOf(page, 'Website'));
    await expect(folderRow(page, 'Website').locator('.discussion-folder-row')).toHaveAttribute('data-drop', 'true');
    await expect(page.locator('.discussion-ghost')).toHaveText('Logo sketch');
    await page.mouse.up(); await saved(page);
    await expect(page.locator('.discussion-ghost')).toHaveCount(0);
    expect(await filed(page, host.url)).toEqual({ talk0: null, talk1: 'work', talk2: null });
    await expect(panel(page)).toHaveCount(1);
    await expect(list(page).getByRole('button', { name: 'Board discussion' })).toHaveAttribute('aria-current', 'page');

    const inside = folderRow(page, 'Website').getByRole('button', { name: /Logo sketch/ });
    await dragTo(page, inside, conversation(page, 'Pricing ideas'));
    await page.mouse.up(); await saved(page);
    expect(await filed(page, host.url)).toEqual({ talk0: null, talk1: null, talk2: null });

    // A press that never moves far enough is a click, which opens the conversation.
    await conversation(page, 'Pricing ideas').click();
    await expect(panel(page).getByRole('heading', { name: 'Pricing ideas' })).toBeVisible();
    // Escape drops a drag without moving anything.
    await dragTo(page, conversation(page, 'Pricing ideas'), toggleOf(page, 'Website'));
    await page.keyboard.press('Escape'); await page.mouse.up();
    await expect(page.locator('.discussion-ghost')).toHaveCount(0);
    expect(await filed(page, host.url)).toEqual({ talk0: null, talk1: null, talk2: null });
  } finally { await host.stop(); await cleanup(folder); }
});

test('Move to folder works by keyboard alone, including making a folder from its menu', async ({ page }) => {
  const folder = await project('Folder keys '), host = await startHost(folder);
  try {
    await seed(page, host.browserUrl, [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }]);
    await openDiscussions(page).click();
    await conversation(page, 'Homepage copy').focus(); await page.keyboard.press('Enter');
    const move = panel(page).getByRole('button', { name: 'Move to folder' });
    await move.focus(); await page.keyboard.press('Enter');
    const menu = page.getByRole('menu', { name: 'Move to folder' });
    await expect(menu.getByRole('menuitem')).toHaveText(['New folder']);
    await expect(menu.getByRole('menuitemradio')).toHaveText(['Website']);
    await expect(menu.getByRole('menuitemradio', { name: 'Website' })).toBeFocused();
    await expect(menu.getByRole('menuitemradio', { name: 'Website' })).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Enter'); await saved(page);
    expect((await filed(page, host.url))['talk0']).toBe('work');
    await expect(move).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(menu.getByRole('menuitemradio', { name: 'Website' })).toHaveAttribute('aria-checked', 'true');
    await expect(menu.getByRole('menuitem')).toHaveText(['Take out of folder', 'New folder']);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter'); await saved(page);
    expect((await filed(page, host.url))['talk0']).toBeNull();

    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    const input = list(page).getByRole('textbox', { name: 'Folder name' });
    await expect(input).toBeFocused();
    await input.fill('Ideas'); await input.press('Enter'); await saved(page);
    const after = await board(page, host.url), ideas = after.folders.find(f => f.name === 'Ideas')!;
    expect(after.discussions.find(d => d.id === 'talk0')!.folderId).toBe(ideas.id);
    await expect(toggleOf(page, 'Ideas')).toBeFocused();

    // Escape closes the menu first, handing focus back to its button, and only then the panel.
    await move.focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0); await expect(move).toBeFocused(); await expect(panel(page)).toHaveCount(1);
  } finally { await host.stop(); await cleanup(folder); }
});

test('folders open and close for one person only, and a folder is hidden from the list when closed', async ({ page }) => {
  const folder = await project('Folder state '), host = await startHost(folder);
  try {
    await seed(page, host.browserUrl, [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }, { type: 'move-discussion', discussionId: 'talk1', folderId: 'work' }]);
    await openDiscussions(page).click();
    const toggle = toggleOf(page, 'Website');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(conversation(page, 'Logo sketch')).toBeVisible();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(conversation(page, 'Logo sketch')).toHaveCount(0);
    await page.reload(); await openDiscussions(page).click();
    await expect(toggleOf(page, 'Website')).toHaveAttribute('aria-expanded', 'false');
    expect((await board(page, host.url)).folders).toMatchObject([{ id: 'work' }]);
  } finally { await host.stop(); await cleanup(folder); }
});

test('two people on one board see the same folders and files, and a folder deleted under a move leaves nothing broken', async ({ page: first, browser }) => {
  const folder = await project('Folders shared '), host = await startSharedHost(folder), second = await guestPage(browser);
  try {
    await seed(first, host.browserUrl);
    await joinGuest(second, host.publicUrl);
    await openDiscussions(first).click(); await openDiscussions(second).click();
    await newFolder(first, 'Website');
    await expect(toggleOf(second, 'Website')).toBeVisible();

    await conversation(second, 'Pricing ideas').click();
    await panel(second).getByRole('button', { name: 'Move to folder' }).click();
    await second.getByRole('menuitemradio', { name: 'Website' }).click(); await saved(second);
    await expect(toggleOf(first, 'Website')).toHaveAccessibleName('Website 1');
    await expect(folderRow(first, 'Website').getByRole('button', { name: /Pricing ideas/ })).toBeVisible();

    // One person renames while the other still shows the old name.
    await list(first).getByRole('button', { name: 'Website options' }).click();
    await first.getByRole('menuitem', { name: 'Rename' }).click();
    const rename = list(first).getByRole('textbox', { name: 'Folder name' });
    await rename.fill('Launch'); await rename.press('Enter'); await saved(first);
    await expect(toggleOf(second, 'Launch')).toHaveAccessibleName('Launch 1');

    // One person closes their copy of the folder; the other's stays open.
    await toggleOf(second, 'Launch').click();
    await expect(list(second).getByRole('button', { name: /Pricing ideas/ })).toHaveCount(0);
    await expect(list(first).getByRole('button', { name: /Pricing ideas/ })).toBeVisible();

    // Deleting the folder frees its conversation for both, with the messages in it.
    await list(first).getByRole('button', { name: 'Launch options' }).click();
    await first.getByRole('menuitem', { name: 'Delete folder' }).click(); await saved(first);
    await expect(toggleOf(second, 'Launch')).toHaveCount(0);
    await expect(conversation(second, 'Pricing ideas')).toBeVisible();
    await conversation(second, 'Pricing ideas').click();
    await expect(panel(second).getByText('About Pricing ideas')).toBeVisible();
    expect(await filed(first, host.url)).toEqual({ talk0: null, talk1: null, talk2: null });
  } finally { await second.context().close(); await host.stop(); await cleanup(folder); }
});

for (const [name, size] of [['narrow', { width: 520, height: 820 }], ['phone', { width: 390, height: 780 }]] as const) {
  test(`on a ${name} screen the list and the conversation take turns, and Move to folder reaches a new folder in the list`, async ({ page }) => {
    const folder = await project('Folders narrow '), host = await startHost(folder);
    try {
      await page.setViewportSize(size);
      await seed(page, host.browserUrl, [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }]);
      await openDiscussions(page).click();
      await expect(list(page)).toBeHidden();
      await panel(page).getByRole('button', { name: 'Object discussions' }).click();
      await expect(list(page)).toBeVisible();
      await expect(list(page).getByRole('button', { name: 'Website options' })).toBeVisible();
      await conversation(page, 'Homepage copy').click();
      await expect(list(page)).toBeHidden();
      await expect(panel(page).getByRole('heading', { name: 'Homepage copy' })).toBeVisible();

      await panel(page).getByRole('button', { name: 'Move to folder' }).click();
      await page.getByRole('menuitem', { name: 'New folder' }).click();
      await expect(list(page)).toBeVisible();
      const input = list(page).getByRole('textbox', { name: 'Folder name' });
      await expect(input).toBeFocused();
      await input.fill('Ideas'); await input.press('Enter'); await saved(page);
      const after = await board(page, host.url);
      expect(after.discussions.find(d => d.id === 'talk0')!.folderId).toBe(after.folders.find(f => f.name === 'Ideas')!.id);
      await expect(folderRow(page, 'Ideas').getByRole('button', { name: /Homepage copy/ })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBe(0);
    } finally { await host.stop(); await cleanup(folder); }
  });
}

test('renaming keeps focus on the folder, a pasted tab becomes a space, and leaving the name field keeps what was typed', async ({ page }) => {
  const folder = await project('Folder naming '), host = await startHost(folder);
  try {
    await seed(page, host.browserUrl, [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }]);
    await openDiscussions(page).click();
    const rename = async (finish: 'Enter' | 'Escape', name: string) => {
      await list(page).getByRole('button', { name: /options$/ }).click();
      await page.getByRole('menuitem', { name: 'Rename' }).click();
      const input = list(page).getByRole('textbox', { name: 'Folder name' });
      await input.fill(name); await input.press(finish);
    };
    await rename('Enter', 'Launch'); await saved(page);
    await expect(toggleOf(page, 'Launch')).toBeFocused();
    await rename('Escape', 'Ignored');
    await expect(toggleOf(page, 'Launch')).toBeFocused();
    expect(await savedFolders(page, host.url)).toEqual(['Launch']);

    await rename('Enter', 'Two\twords'); await saved(page);
    expect(await savedFolders(page, host.url)).toEqual(['Two words']);

    await list(page).getByRole('button', { name: 'New folder' }).click();
    await list(page).getByRole('textbox', { name: 'Folder name' }).fill('Ideas');
    await list(page).getByRole('heading', { name: 'Discussions' }).click(); await saved(page);
    expect(await savedFolders(page, host.url)).toEqual(['Two words', 'Ideas']);
  } finally { await host.stop(); await cleanup(folder); }
});

test('a conversation in a closed folder shows when it is opened from the board', async ({ page }) => {
  const folder = await project('Folder current '), host = await startHost(folder);
  try {
    await seed(page, host.browserUrl, [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }, { type: 'move-discussion', discussionId: 'talk1', folderId: 'work' }]);
    await openDiscussions(page).click();
    await toggleOf(page, 'Website').click();
    await expect(conversation(page, 'Logo sketch')).toHaveCount(0);
    await node(page, 'note1').getByRole('button', { name: 'Discussion, 1 message' }).click();
    await expect(toggleOf(page, 'Website')).toHaveAttribute('aria-expanded', 'true');
    await expect(conversation(page, 'Logo sketch')).toHaveAttribute('aria-current', 'page');
  } finally { await host.stop(); await cleanup(folder); }
});

test('a drop on the Board row, a cancelled drag, and a stray release take nothing out of a folder or open nothing', async ({ page }) => {
  const folder = await project('Folder drops '), host = await startHost(folder);
  try {
    await seed(page, host.browserUrl, [{ type: 'create-folder', folder: { id: 'work', name: 'Website' } }, { type: 'move-discussion', discussionId: 'talk1', folderId: 'work' }]);
    await openDiscussions(page).click();
    const inside = folderRow(page, 'Website').getByRole('button', { name: /Logo sketch/ });
    await dragTo(page, inside, list(page).getByRole('button', { name: 'Board discussion' }));
    await page.mouse.up();
    await expect(page.locator('.discussion-ghost')).toHaveCount(0);
    expect(await filed(page, host.url)).toEqual({ talk0: null, talk1: 'work', talk2: null });

    await dragTo(page, inside, inside);
    const ghost = page.locator('.discussion-ghost');
    await expect(ghost).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(ghost).toHaveCount(0);
    // The pointer can stay down for a while after Escape cancels the drag.
    await page.waitForTimeout(100);
    await inside.evaluate(button => {
      const row = button.getBoundingClientRect();
      button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 42, pointerType: 'touch' }));
      const pen = { bubbles: true, pointerId: 43, pointerType: 'pen', buttons: 1, clientX: row.x + 20, clientY: row.y + 14 };
      button.dispatchEvent(new PointerEvent('pointerdown', pen));
      button.dispatchEvent(new PointerEvent('pointermove', { ...pen, clientX: pen.clientX + 12 }));
    });
    await expect(ghost).toHaveCount(1);
    await page.mouse.up();
    await expect(page.getByRole('heading', { name: 'Board discussion' })).toBeVisible();
    await expect(inside).not.toHaveAttribute('aria-current', 'page');
    await inside.evaluate(button => button.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: 43, pointerType: 'pen' })));
    await expect(ghost).toHaveCount(0);

    await inside.press('Enter');
    await expect(inside).toHaveAttribute('aria-current', 'page');
    await list(page).getByRole('button', { name: 'Board discussion' }).click();

    // With another button still down, letting go of the left one clicks without a pointerup.
    await dragTo(page, inside, inside);
    await page.keyboard.press('Escape');
    await page.mouse.down({ button: 'right' });
    await page.mouse.up();
    await expect(page.getByRole('heading', { name: 'Board discussion' })).toBeVisible();
    await expect(inside).not.toHaveAttribute('aria-current', 'page');
    await page.mouse.up({ button: 'right' });

    // A pen drag let go away from the rows gets no click, and must not cost the next one.
    await inside.evaluate(button => {
      const row = button.getBoundingClientRect();
      const pen = { bubbles: true, pointerId: 44, pointerType: 'pen', buttons: 1, clientX: row.x + 20, clientY: row.y + 14 };
      button.dispatchEvent(new PointerEvent('pointerdown', pen));
      button.dispatchEvent(new PointerEvent('pointermove', { ...pen, clientX: pen.clientX + 12 }));
      button.dispatchEvent(new PointerEvent('pointerup', { ...pen, buttons: 0, clientX: -1, clientY: -1 }));
      const mouse = { bubbles: true, pointerId: 1, pointerType: 'mouse' };
      button.dispatchEvent(new PointerEvent('pointerdown', mouse));
      button.dispatchEvent(new PointerEvent('pointerup', mouse));
      // Some browsers send a plain MouseEvent for a click, which names no pointer.
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    });
    await expect(inside).toHaveAttribute('aria-current', 'page');
    await list(page).getByRole('button', { name: 'Board discussion' }).click();

    // A button released outside the page mid-drag ends the drag at the next move.
    await dragTo(page, inside, list(page).getByRole('button', { name: /Pricing ideas/ }));
    await expect(page.locator('.discussion-ghost')).toHaveCount(1);
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(page.locator('.discussion-ghost')).toHaveCount(0);
    await page.mouse.up();
    expect(await filed(page, host.url)).toEqual({ talk0: null, talk1: 'work', talk2: null });
    await inside.click();
    await expect(inside).toHaveAttribute('aria-current', 'page');
  } finally { await host.stop(); await cleanup(folder); }
});
