import { once } from 'node:events';
import { expect, test } from './fixtures';
import { type Page } from '@playwright/test';
import { createBoardServer } from '../../src/server/http';
import { ProjectStore } from '../../src/server/store';
import { connectAgents } from '../../src/server/agent-sessions';
import { done, jokeScript, player, seriousScript, type Script, type Seen } from '../debate-fakes';
import { cleanup, must, object, project } from '../helpers';
import { center, menuItem, node } from './canvas';
import { hold, openPhone, rested } from './phone';
import { guestContext, joinGuest } from './shared-host';

const panel = (page: Page) => page.getByRole('complementary', { name: 'Discussion' });
const frame = (page: Page) => page.locator('.debate-frame');

async function start(page: Page, question: string) {
  await node(page, 'plan').click();
  await menuItem(page, node(page, 'plan'), 'Discuss');
  const field = panel(page).getByRole('combobox', { name: 'Message' });
  await field.pressSequentially('@Cla');
  await panel(page).getByRole('option', { name: 'Claude Code' }).click();
  await field.pressSequentially(' debate @Cod');
  await panel(page).getByRole('option', { name: 'Codex' }).click();
  await field.pressSequentially(` ${question}`);
  await field.press('Enter');
  await panel(page).getByRole('button', { name: 'Close discussion' }).click();
}

async function serve(script: Script) {
  const folder = await project('Debates ');
  const store = await ProjectStore.open(folder);
  const seen: Seen[] = [];
  // A Share-link guest is a second participant: the host's own page is always the Host.
  const sharing: { publicOrigin?: string } = {};
  const server = createBoardServer(store, 'fixture-host', undefined, 'fixture-secret',
    connectAgents({ 'Claude Code': player('Claude Code', seen, script), Codex: player('Codex', seen, script) }), sharing);
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: { ...object('plan'), content: { text: 'Launch plan' } } },
    { type: 'create', object: { ...object('requests'), content: { text: 'Customer requests' }, geometry: { x: 100, y: 500, width: 240, height: 120, rotation: 0 } } },
    { type: 'create', object: { ...object('tests'), content: { text: 'Test results' }, geometry: { x: 400, y: 500, width: 240, height: 120, rotation: 0 } } },
  ] });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  await server.agentsConnected();
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No fixture host address');
  const stop = async () => { server.close(); await store.idle(); await cleanup(folder); };
  sharing.publicOrigin = `http://localhost:${address.port}`;
  return { url: `http://127.0.0.1:${address.port}/`, publicUrl: sharing.publicOrigin + '/', store, stop };
}

/** No note outgrows its box and no two notes in the section cover each other. */
async function expectTidy(page: Page, store: ProjectStore) {
  // A sticker sits on the corner of the note it answers, so it is the one thing allowed to cover another.
  const stickers = new Set(store.read().objects.filter(item => item.type === 'sticker').map(item => item.id));
  const boxes = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.react-flow__node-boardObject')].map(item => {
    const rect = item.getBoundingClientRect(), field = item.querySelector('textarea');
    return { id: item.dataset['id'] ?? '', x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, spills: field && field.scrollHeight > field.clientHeight + 1 ? `${field.scrollHeight} in ${field.clientHeight}, ${getComputedStyle(field).fontSize}/${getComputedStyle(field).lineHeight}, ${field.clientWidth} wide` : '' };
  }));
  expect(boxes.filter(item => item.spills).map(item => `${item.id}: ${item.spills}`)).toEqual([]);
  const kids = boxes.filter(item => item.id.startsWith('debate-') && !item.id.endsWith('-section') && !stickers.has(item.id));
  for (const a of kids) for (const b of kids) {
    if (a.id >= b.id) continue;
    const across = Math.min(a.right, b.right) - Math.max(a.x, b.x), down = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
    expect(across > 1 && down > 1, `${a.id} covers ${b.id}`).toBe(false);
  }
}

test('a joke debate plays out, two people vote and the asker ends it with a crown', async ({ browser }) => {
  const { url, publicUrl, store, stop } = await serve(jokeScript);
  const guest = await (await guestContext(browser)).newPage();
  const host = await (await browser.newContext()).newPage();
  try {
    await host.goto(url);
    await joinGuest(guest, publicUrl, 'Guest');
    await start(host, 'What came first, the egg or the chicken? for fun');
    await expect(frame(host).getByRole('button', { name: 'Vote egg' })).toBeVisible({ timeout: 30_000 });
    await guest.getByRole('button', { name: 'Fit board' }).click();
    await expect(frame(guest).getByRole('button', { name: 'Vote egg' })).toBeVisible();
    await expect(frame(guest).getByRole('button', { name: 'End vote' })).toHaveCount(0);
    await expectTidy(host, store);

    await frame(guest).getByRole('button', { name: 'Vote egg' }).click();
    await expect(frame(guest).getByRole('button', { name: 'Vote egg' })).toHaveAttribute('aria-pressed', 'true');
    // The vote you cast stays marked while the pointer is still over it.
    const fill = (name: string) => frame(guest).getByRole('button', { name }).evaluate(button => getComputedStyle(button).backgroundColor);
    expect(await fill('Vote egg')).not.toBe(await fill('Vote chicken'));
    await frame(host).getByRole('button', { name: 'Vote chicken' }).click();
    await expect(frame(host).getByRole('img', { name: /1.*1/ })).toBeVisible();
    await frame(guest).getByRole('button', { name: 'Vote chicken' }).click();
    await expect(frame(host).getByRole('img', { name: 'The egg 0, The chicken 2' })).toBeVisible();

    // Only the asker may end or stop it: a guest who sends the request by hand is refused by the host.
    const refused = await guest.evaluate(async () => {
      const { debates } = await (await fetch('/api/debates')).json() as { debates: { id: string }[] };
      return Promise.all(['end', 'stop'].map(async action => (await fetch(`/api/debates/${debates[0]!.id}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status));
    });
    expect(refused).toEqual([403, 403]);
    await expect(frame(host).getByRole('button', { name: 'End vote' })).toBeVisible();

    await frame(host).getByRole('button', { name: 'End vote' }).click();
    await expect(frame(guest).getByRole('img', { name: 'Winner' })).toBeVisible();
    await expect(frame(guest).getByRole('button', { name: /^Vote/ })).toHaveCount(0);
    expect(Object.values(store.read().objects).some(item => item.type === 'sticker')).toBe(true);

    await guest.reload();
    await expect(frame(guest).getByRole('img', { name: 'Winner' })).toBeVisible();
  } finally { await guest.context().close(); await host.context().close(); await stop(); }
});

test('a serious debate ends with a check mark and no crown, in a narrow dark window', async ({ browser }) => {
  // The debate opens in view while its first turns are still short, then grows past the window's edge before the vote opens.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow: Script = async (agent, d) => { if (d.turn === 2) await gate; return seriousScript(agent, d); };
  const { url, store, stop } = await serve(slow);
  const page = await (await browser.newContext({ colorScheme: 'dark', reducedMotion: 'reduce', viewport: { width: 390, height: 800 } })).newPage();
  try {
    await page.goto(url);
    await start(page, 'Launch in March or May? seriously');
    await expect(frame(page)).toBeAttached({ timeout: 20_000 });
    await expect(page.locator('.react-flow__node-boardObject').filter({ hasText: 'Nine people asked' })).toBeAttached({ timeout: 20_000 });
    await page.waitForTimeout(1500);
    release();
    await expect(frame(page).getByRole('button', { name: /^Vote/ }).first()).toBeAttached({ timeout: 40_000 });
    await page.waitForTimeout(1200);
    await expectTidy(page, store);
    // When the vote opens the debate comes into view with its vote row clear of the toolbars, so a real press reaches it even on a phone.
    await frame(page).getByRole('button', { name: /^Vote/ }).first().click();
    await frame(page).getByRole('button', { name: 'End vote' }).click();
    await expect(frame(page).getByRole('img', { name: 'Winner' })).toBeVisible();
    await expect(frame(page).locator('.debate-mark')).not.toContainText('👑');
  } finally { release(); await page.context().close(); await stop(); }
});

test('on a phone a debate lets a finger reach its notes, and a hold on its vote is for the section', async ({ browser }) => {
  const { url, store, stop } = await serve(jokeScript);
  const page = await (await browser.newContext({ reducedMotion: 'reduce' })).newPage();
  try {
    await page.goto(url);
    await start(page, 'What came first, the egg or the chicken? for fun');
    await expect(frame(page).getByRole('button', { name: 'Vote egg' })).toBeVisible({ timeout: 30_000 });
    const phone = await openPhone(browser, url), menu = phone.getByRole('menu', { name: 'Objects' });
    await phone.getByRole('button', { name: 'All', exact: true }).tap();
    await rested(phone);
    const debate = must(store.read().objects.find(item => item.type === 'section'), 'the debate'), note = must(store.read().objects.find(item => item.parent === debate.id && item.type === 'note'), 'a debate note');
    for (const [held, target] of [[note.id, node(phone, note.id)], [debate.id, frame(phone).getByRole('button', { name: 'Vote egg' })]] as const) {
      await hold(phone, center(must(await target.boundingBox() ?? undefined, held)), 750);
      await expect(menu).toBeVisible();
      await expect(phone.locator('.react-flow__node.selected')).toHaveAttribute('data-id', held);
      await phone.keyboard.press('Escape');
    }
    await expect(frame(phone).getByRole('button', { name: 'Vote egg' })).toHaveAttribute('aria-pressed', 'false');
    await phone.context().close();
  } finally { await page.context().close(); await stop(); }
});

test('the asker can stop a debate that is still running', async ({ browser }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const slow: Script = async (agent, d) => { if (d.turn === 1) await gate; return d.turn === 1 ? done({ say: ['a', 'b'] }) : jokeScript(agent, d); };
  const { url, stop } = await serve(slow);
  const page = await (await browser.newContext()).newPage();
  try {
    await page.goto(url);
    await start(page, 'Egg or chicken? for fun');
    await frame(page).getByRole('button', { name: 'Stop' }).click();
    await expect(frame(page).getByRole('status')).toContainText('stopped the debate');
    release();
  } finally { release(); await page.context().close(); await stop(); }
});
