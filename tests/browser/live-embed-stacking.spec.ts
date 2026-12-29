import { expect, test } from './fixtures';
import { boardWithProviders, link, open } from './live-embed';
import { node } from './canvas';

// A live card keeps the place its board order gives it among sections, notes and connectors (docs/validation/lk-18.md): nothing that belongs to it drops behind another card.
const note = (id: string, type: string, x: number, y: number, width: number, height: number) => ({ type: 'create', object: { id, type, content: { text: id }, geometry: { x, y, width, height, rotation: 0 }, style: { fill: '#fff3a3', stroke: '#888888', color: '#16171a' } } });
const film = (rotation: number, parent?: string, x = 100) => {
  const made = link('film', 'https://vimeo.com/76979871', x) as { object: { geometry: object } };
  return { ...made, object: { ...made.object, geometry: { ...made.object.geometry, y: 100, width: 500, height: 321, rotation }, ...parent ? { parent } : {} } };
};
const spare = [0, 1, 2, 3, 4].map(i => note('spare' + i, 'note', 1200, i * 140, 100, 100));
const section = note('plan', 'section', 50, 0, 700, 600);
const post = (page: import('@playwright/test').Page, headers: Record<string, string>, id: string, command: unknown) => page.request.post(new URL(page.url()).origin + '/api/commands', { headers, data: { id, commands: [command] } });

/** Which card, by its id, is on top at the middle of each part of the live card. */
const topmost = (page: import('@playwright/test').Page) => page.evaluate(() => {
  const card = document.querySelector('.react-flow__node[data-id="film"]')!, frame = card.querySelector('iframe')!.getBoundingClientRect(), box = card.getBoundingClientRect();
  const owner = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('.react-flow__node')?.getAttribute('data-id') ?? 'none';
  const middle = (selector: string) => { const part = card.querySelector(selector); if (!part) return 'absent'; const at = part.getBoundingClientRect(); return owner(at.left + at.width / 2, at.top + at.height / 2); };
  return { video: owner(frame.left + frame.width / 2, frame.top + frame.height / 2), mat: owner(box.left + 2, box.top + box.height / 3),
    handle: middle('.connector-handle[data-handleid="left"]'), badge: middle('.discussion-badge'), rotate: middle('.rotate') };
});
const selected = async (page: import('@playwright/test').Page) => { await node(page, 'film').locator('.link-live-bar strong').click(); await page.waitForTimeout(500); };

test('a live card inside a section keeps its video, border, connector handles and rotate handle in front of the section', async ({ page }) => {
  const board = await boardWithProviders(page, [...spare, section, film(0, 'plan', 60)]);
  try { await open(page, 'film'); await selected(page); expect(await topmost(page)).toEqual({ video: 'film', mat: 'film', handle: 'film', badge: 'absent', rotate: 'film' }); } finally { await board.finish(); }
});

test('the discussion badge of a live card inside a section stays in front of the section and of its own handles', async ({ page }) => {
  const board = await boardWithProviders(page, [...spare, section, film(0, 'plan', 60)]);
  try {
    await open(page, 'film');
    expect((await post(page, board.host.headers, 'talk', { type: 'discuss', discussion: { id: 'd1', objectId: 'film', message: { id: 'm1', text: 'hello', mentions: [] } } })).ok()).toBe(true);
    await expect(node(page, 'film').locator('.discussion-badge')).toBeVisible();
    expect((await topmost(page)).badge).toBe('film');
    // Selecting the card shows its handles; the top right one must not cover the badge.
    await selected(page);
    expect(await page.evaluate(() => { const badge = document.querySelector('.react-flow__node[data-id="film"] .discussion-badge')!.getBoundingClientRect(); return !!document.elementFromPoint(badge.left + badge.width / 2, badge.top + badge.height / 2)?.closest('.discussion-badge'); })).toBe(true);
  } finally { await board.finish(); }
});

test('a rotated live card stays above the cards behind it, in a section or not', async ({ page }) => {
  const board = await boardWithProviders(page, [...spare, note('behind', 'note', 200, 150, 250, 200), film(10)]);
  try { await open(page, 'film'); expect((await topmost(page)).video).toBe('film'); } finally { await board.finish(); }
  const inSection = await boardWithProviders(page, [...spare, section, film(10, 'plan', 60)]);
  try { await open(page, 'film'); expect((await topmost(page)).video).toBe('film'); } finally { await inSection.finish(); }
});

test('a connector to the card stacked next in front of a live card is drawn over the live page', async ({ page }) => {
  const board = await boardWithProviders(page, [film(0), note('next', 'note', 800, 150, 160, 120)]);
  try {
    await open(page, 'film');
    const connect = { type: 'connect', connection: { id: 'c1', ends: { source: { objectId: 'film', handle: 'left' }, target: { objectId: 'next', handle: 'left' } }, label: '', style: { stroke: '#ff0000', arrow: 'end' } } };
    expect((await post(page, board.host.headers, 'link', connect)).ok()).toBe(true);
    await expect(page.locator('.react-flow__edge')).toHaveCount(1);
    const levels = await page.evaluate(() => {
      const level = (element: Element | null) => { for (let at = element; at; at = at.parentElement) { const z = getComputedStyle(at).zIndex; if (z !== 'auto') return Number(z); } return 0; };
      return { edge: level(document.querySelector('.react-flow__edge')), frame: level(document.querySelector('.react-flow__node[data-id="film"] iframe')) };
    });
    expect(levels.edge).toBeGreaterThan(levels.frame);
  } finally { await board.finish(); }
});
