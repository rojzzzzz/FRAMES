import { test, expect } from './fixtures';
import { type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRequest, createBoard, serializeBoard, type Board } from '../../src/domain/board';
import { readTable } from '../../src/client/table';
import { cleanup, object, project, startHost } from '../helpers';

const node = (page: Page, id: string) => page.locator(`.react-flow__node[data-id="${id}"]`);
async function saved(page: Page) { await expect(page.locator('.board-status')).toHaveAttribute('data-state', 'saved'); }
async function board(page: Page, url: string): Promise<Board> { return (await page.request.get(url + 'api/board')).json(); }
const at = (x: number, y: number, width = 180, height = 120) => ({ x, y, width, height, rotation: 0 });
const menu = (page: Page) => page.getByRole('menu');
async function choose(page: Page, item: string) { await menu(page).getByRole('menuitem', { name: item, exact: true }).click(); await expect(menu(page)).toHaveCount(0); }

async function seeded(name: string) {
  const folder = await project(name), actor = { id: 'host-fixture', name: 'Host', kind: 'human' as const };
  const seed = applyRequest(createBoard(name, actor), { id: 'seed', commands: [
    { type: 'create', object: { ...object('a'), content: { text: 'A' }, geometry: at(60, 140) } },
    { type: 'create', object: { ...object('b'), content: { text: 'B' }, geometry: at(300, 140) } },
    { type: 'create', object: { ...object('c'), content: { text: 'C' }, geometry: at(540, 140) } },
    { type: 'create', object: { ...object('table', 'shape'), content: { text: 'Hello Bro. How are you', shape: 'table' }, style: { fill: '#e2eee6', stroke: '#8ba593', color: '#26382f' }, geometry: at(300, 420, 320, 200) } },
    { type: 'connect', connection: { id: 'link', ends: { source: { objectId: 'a', handle: 'right' }, target: { objectId: 'b', handle: 'left' } }, label: 'calls', style: { stroke: '#4f6357', arrow: 'end' } } }
  ] }, actor.id);
  await mkdir(join(folder, '.frames')); await writeFile(join(folder, '.frames', 'board.json'), serializeBoard(seed));
  return folder;
}

test('right-click reaches everything the side panel did, and more', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const folder = await seeded('Context menu '); const host = await startHost(folder); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  try {
    await page.goto(host.browserUrl); await saved(page);
    await node(page, 'a').click();
    await expect(page.getByRole('complementary')).toHaveCount(0); await expect(page.getByRole('spinbutton')).toHaveCount(0);

    await node(page, 'a').click({ button: 'right' });
    const actions = menu(page).getByRole('group', { name: 'Quick actions' });
    await expect(actions.getByRole('menuitem')).toHaveCount(5);
    await expect(actions.getByRole('menuitem', { name: 'Paste' })).toBeDisabled();
    await expect(menu(page).getByText('Created by Host')).toHaveCount(0);
    await menu(page).getByRole('menuitem', { name: 'Info' }).click();
    await expect(menu(page).getByText('Created by Host')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu(page).getByRole('menuitem', { name: 'Info' })).toBeFocused();
    await expect(menu(page).getByRole('menuitem', { name: 'Bring to front' })).toHaveCount(0);
    await menu(page).getByRole('menuitem', { name: 'Arrange' }).click();
    await choose(page, 'Bring to front'); await saved(page);
    expect((await board(page, host.url)).order).toEqual(['b', 'c', 'table', 'a']);
    await node(page, 'a').click({ button: 'right' }); await menu(page).getByRole('menuitem', { name: 'Arrange' }).click(); await choose(page, 'Send to back'); await saved(page);
    expect((await board(page, host.url)).order).toEqual(['a', 'b', 'c', 'table']);
    await node(page, 'a').click({ button: 'right' }); await menu(page).getByRole('menuitem', { name: 'Arrange' }).click(); await choose(page, 'Bring forward'); await saved(page);
    await node(page, 'c').click({ button: 'right' }); await menu(page).getByRole('menuitem', { name: 'Arrange' }).click(); await choose(page, 'Send backward'); await saved(page);
    expect((await board(page, host.url)).order).toEqual(['b', 'c', 'a', 'table']);

    await node(page, 'b').click({ button: 'right' }); await menu(page).getByRole('menuitemradio', { name: 'Rose' }).click(); await saved(page);
    expect((await board(page, host.url)).objects.find(o => o.id === 'b')!.style.fill).toBe('#f5dcd6');

    await node(page, 'c').click({ button: 'right' }); await choose(page, 'Duplicate'); await saved(page);
    let current = await board(page, host.url);
    expect(current.objects.at(-1)).toMatchObject({ content: { text: 'C' }, geometry: { x: 564, y: 164 } });
    await page.keyboard.press('Escape');
    await node(page, 'b').click({ button: 'right' }); await choose(page, 'Copy');
    await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 1200, y: 800 } }); await choose(page, 'Paste'); await saved(page);
    current = await board(page, host.url);
    expect(current.objects.at(-1)).toMatchObject({ content: { text: 'B' }, geometry: { x: 324, y: 164 } });
    for (const extra of current.objects.slice(-2)) { await node(page, extra.id).click({ button: 'right' }); await choose(page, 'Delete'); }
    await saved(page); expect((await board(page, host.url)).objects).toHaveLength(4);

    await node(page, 'a').click(); await node(page, 'b').click({ modifiers: ['Shift'] });
    await node(page, 'b').click({ button: 'right' }); await choose(page, 'Group'); await saved(page);
    const group = (await board(page, host.url)).objects.find(o => o.type === 'group')!;
    await node(page, group.id).click({ button: 'right', position: { x: 8, y: 8 } }); await choose(page, 'Ungroup'); await saved(page);
    expect((await board(page, host.url)).objects.some(o => o.type === 'group')).toBe(false);

    await page.locator('.react-flow__edge-textbg').click({ button: 'right' });
    await expect(menu(page).getByRole('menuitemradio', { name: 'Moss', exact: true })).toHaveAttribute('aria-checked', 'true');
    await menu(page).getByRole('menuitemradio', { name: 'Both' }).click();
    await menu(page).getByRole('menuitemradio', { name: 'Red' }).click();
    await menu(page).getByRole('textbox', { name: 'Label' }).fill('depends on'); await page.keyboard.press('Enter'); await saved(page);
    expect((await board(page, host.url)).connections[0]).toMatchObject({ label: 'depends on', style: { arrow: 'both', stroke: '#a23c2c' } });
    await page.locator('.react-flow__edge-textbg').click({ button: 'right' }); await choose(page, 'Delete'); await saved(page);
    expect((await board(page, host.url)).connections).toEqual([]);

    // The keyboard opens the same menu on a focused object, and Escape closes it.
    await node(page, 'c').focus(); await page.keyboard.press('Shift+F10');
    await expect(menu(page).getByRole('menuitem', { name: 'Copy' })).toBeFocused();
    await menu(page).getByRole('menuitem', { name: 'Arrange' }).press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(menu(page).getByRole('menuitem', { name: 'Bring to front' })).toBeFocused();
    await page.keyboard.press('ArrowDown'); await expect(menu(page).getByRole('menuitem', { name: 'Bring forward' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu(page).getByRole('menuitem', { name: 'Arrange' })).toBeFocused();
    await page.keyboard.press('Escape'); await expect(menu(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { await host.stop(); await cleanup(folder); }
});

test('every table cell takes text, and rows and columns are added and removed by right-click', async ({ page }) => {
  const folder = await seeded('Table cells '); let host = await startHost(folder); const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const cell = (r: number, c: number) => node(page, 'table').locator(`[data-row="${r}"][data-column="${c}"]`);
  const cells = async () => readTable((await board(page, host.url)).objects.find(o => o.id === 'table')!.content.text);
  try {
    await page.goto(host.browserUrl); await saved(page);
    await expect(node(page, 'table').getByRole('textbox', { name: 'Row 1, column 1' })).toHaveValue('Hello Bro. How are you');
    await cell(1, 1).dblclick(); await page.keyboard.type('B2');
    await page.keyboard.press('Shift+Tab'); await page.keyboard.type('A2'); await page.keyboard.press('Escape'); await saved(page);
    expect(await cells()).toEqual([['Hello Bro. How are you', ''], ['A2', 'B2']]);

    await cell(1, 0).click({ button: 'right' }); await choose(page, 'Insert row below');
    await cell(0, 1).click({ button: 'right' }); await choose(page, 'Insert column right'); await saved(page);
    expect(await cells()).toEqual([['Hello Bro. How are you', '', ''], ['A2', 'B2', ''], ['', '', '']]);
    expect((await board(page, host.url)).objects.find(o => o.id === 'table')!.geometry).toMatchObject({ width: 480, height: 300 });
    await cell(2, 2).dblclick(); await page.keyboard.type('C3 | done'); await page.keyboard.press('Escape');
    await cell(0, 0).click({ button: 'right' }); await choose(page, 'Delete row'); await saved(page);
    expect(await cells()).toEqual([['A2', 'B2', ''], ['', '', 'C3 | done']]);
    expect((await board(page, host.url)).objects.find(o => o.id === 'table')!.content.text).toBe('| A2 | B2 |  |\n| --- | --- | --- |\n|  |  | C3 \\| done |');

    const confirmed = await board(page, host.url);
    await host.stop(); host = await startHost(folder); await page.goto(host.browserUrl); await saved(page);
    expect(await board(page, host.url)).toEqual(confirmed);
    await expect(node(page, 'table').getByRole('textbox', { name: 'Row 2, column 3' })).toHaveValue('C3 | done');
    expect(errors).toEqual([]);
  } finally { await host.stop(); await cleanup(folder); }
});
