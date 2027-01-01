import { describe, expect, it } from 'vitest';
import type { BoardObject, Geometry } from '../src/domain/board';
import { linkBox, resizeRule } from '../src/client/link-box';
import { keyDrag, resizeGeometry } from '../src/client/geometry';
import { edgesFor, nodesFor } from '../src/client/canvas-adapter';
import { createBoard } from '../src/domain/board';
import { applyRequest } from '../src/domain/board';
import { object } from './helpers';

const geometry = (width: number, height: number, rotation = 0): Geometry => ({ x: 100, y: 80, width, height, rotation });
const link = (url: string, g: Geometry): BoardObject => ({ ...object('link-1', 'link'), content: { url, text: 'Clip' }, geometry: g }) as unknown as BoardObject;
const YOUTUBE = 'https://youtu.be/Z2d9kRYwPqQ', VIMEO = 'https://vimeo.com/76979871', FIGMA = 'https://www.figma.com/design/abc123/Plan', PAGE = 'https://example.com/article';
const anchor = (g: Geometry, sx: number, sy: number) => {
  const a = g.rotation * Math.PI / 180;
  return { x: g.x + g.width / 2 - sx * g.width / 2 * Math.cos(a) + sy * g.height / 2 * Math.sin(a), y: g.y + g.height / 2 - sx * g.width / 2 * Math.sin(a) - sy * g.height / 2 * Math.cos(a) };
};

describe('the box a link shows', () => {
  it('is its saved geometry while it is not live', () => {
    expect(linkBox(link(YOUTUBE, geometry(332, 254)), false)).toEqual(geometry(332, 254));
    expect(linkBox(link(PAGE, geometry(240, 264)), true)).toEqual(geometry(240, 264));
  });
  it('plays a live YouTube card in place at 16:9 under its 67 tall info row', () => {
    expect(linkBox(link(YOUTUBE, geometry(332, 254)), true)).toEqual(geometry(332, 254));
    expect(linkBox(link(YOUTUBE, geometry(640, 300)), true)).toEqual(geometry(640, 427));
  });
  it('gives a live Vimeo card a 40 tall bar over a 16:9 player', () => {
    expect(linkBox(link(VIMEO, geometry(640, 300)), true)).toEqual(geometry(640, 400));
  });
  it('opens a live video narrower than 320 at 500 wide, keeping its corner and rotation', () => {
    expect(linkBox(link(YOUTUBE, geometry(240, 264, 30)), true)).toEqual({ x: 100, y: 80, width: 500, height: 348, rotation: 30 });
    expect(linkBox(link(VIMEO, geometry(200, 100)), true)).toEqual({ x: 100, y: 80, width: 500, height: 321, rotation: 0 });
  });
  it('shows another live embed at its geometry, or at 500 by 276 when that is under 320 wide or 200 tall', () => {
    expect(linkBox(link(FIGMA, geometry(640, 480)), true)).toEqual(geometry(640, 480));
    expect(linkBox(link(FIGMA, geometry(240, 480)), true)).toEqual(geometry(500, 276));
    expect(linkBox(link(FIGMA, geometry(640, 180)), true)).toEqual(geometry(500, 276));
  });
});

describe('resizing a link by a corner', () => {
  const resize = (url: string, live: boolean, g: Geometry, dx: number, dy: number, sx: -1 | 1 = 1, sy: -1 | 1 = 1, snap = false) =>
    resizeGeometry(linkBox(link(url, g), live), dx, dy, sx, sy, snap, resizeRule(link(url, g), live));
  it.each([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const)('keeps a live video at 16:9 with the opposite corner fixed (%i, %i), rotated or not', (sx, sy) => {
    for (const rotation of [0, 30, 90, 200]) {
      // Pull the corner outward along the card's own axes, whatever its rotation.
      const turn = rotation * Math.PI / 180, local = { x: 120 * sx, y: 70 * sy };
      const start = geometry(640, 427, rotation), next = resize(YOUTUBE, true, start, local.x * Math.cos(turn) - local.y * Math.sin(turn), local.x * Math.sin(turn) + local.y * Math.cos(turn), sx, sy);
      expect(next.height).toBe(Math.round(67 + next.width * 9 / 16));
      expect(next.width).toBeGreaterThan(640);
      expect(anchor(next, sx, sy).x).toBeCloseTo(anchor(start, sx, sy).x, 6);
      expect(anchor(next, sx, sy).y).toBeCloseTo(anchor(start, sx, sy).y, 6);
    }
  });
  it.each([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const)('moves a locked corner (%i, %i) by the whole arrow-key step, rotated or not', (sx, sy) => {
    for (const rotation of [0, 90, 200]) {
      const start = geometry(640, 427, rotation), rule = resizeRule(link(YOUTUBE, start), true);
      const press = (x: number, y: number) => { const { dx, dy } = keyDrag(start, x, y, sx, sy, rule); return resizeGeometry(start, dx, dy, sx, sy, false, rule); };
      expect(press(20 * sx, 0).width).toBe(660);
      expect(press(-20 * sx, 0).width).toBe(620);
      expect(press(0, 20 * sy).height).toBe(447);
      expect(press(0, -20 * sy).height).toBe(407);
    }
  });
  it('follows the pointer on both axes: a purely vertical drag still grows it and a pull inward shrinks it', () => {
    expect(resize(VIMEO, true, geometry(640, 400), 0, 100).width).toBeGreaterThan(640);
    expect(resize(VIMEO, true, geometry(640, 400), -200, 0).width).toBeLessThan(500);
    expect(resize(VIMEO, true, geometry(640, 400), 100, -100).width).toBeLessThan(resize(VIMEO, true, geometry(640, 400), 100, 0).width);
  });
  it('stops a live video at 320 wide', () => {
    expect(resize(YOUTUBE, true, geometry(640, 427), -9000, -9000)).toMatchObject({ width: 320, height: 247 });
  });
  it('stops another live embed at 320 by 200 and leaves its ratio free', () => {
    expect(resize(FIGMA, true, geometry(640, 480), -9000, -9000)).toMatchObject({ width: 320, height: 200 });
    expect(resize(FIGMA, true, geometry(640, 480), 60, -40)).toMatchObject({ width: 700, height: 440 });
  });
  it('snaps the width to the grid and derives the height from it', () => {
    expect(resize(VIMEO, true, geometry(640, 400), 33, 0, 1, 1, true)).toMatchObject({ width: 660, height: 411 });
  });
  it('keeps a YouTube preview at 16:9 over its info row, and a compact one at its own proportions', () => {
    const wide = resize(YOUTUBE, false, geometry(332, 254), 100, 0);
    expect(wide.height).toBe(Math.round(67 + wide.width * 9 / 16));
    const compact = resize(YOUTUBE, false, geometry(312, 82), 100, 0);
    expect(compact.width / compact.height).toBeCloseTo(312 / 82, 1);
    expect(compact.width).toBeGreaterThan(312);
  });
  it('stops a compact YouTube card at 49 tall and an expanded one at 240 wide', () => {
    expect(resize(YOUTUBE, false, geometry(312, 82), -9000, 0)).toMatchObject({ height: 49 });
    expect(resize(YOUTUBE, false, geometry(332, 254), -9000, 0).width).toBe(240);
  });
  it('lets a page preview change both sides freely down to 220 by 180', () => {
    expect(resize(PAGE, false, geometry(300, 330), 40, -30)).toMatchObject({ width: 340, height: 300 });
    expect(resize(PAGE, false, geometry(300, 330), -9000, -9000)).toMatchObject({ width: 220, height: 180 });
  });
  it('does not make a card that is already smaller than the minimum jump while resizing', () => {
    expect(resize(PAGE, false, geometry(160, 120), 0, 0)).toMatchObject({ width: 160, height: 120 });
  });
  it('still stays within the domain limits', () => {
    expect(resize(YOUTUBE, true, geometry(640, 427), 99999, 99999).width).toBeLessThanOrEqual(8192);
    expect(resize(YOUTUBE, true, geometry(640, 427), 99999, 99999).height).toBeLessThanOrEqual(8192);
  });
});

it('lays a live link out at the box it shows, so its frame and connectors match', () => {
  let board = createBoard('Room', { id: 'host', kind: 'human', name: 'Host' }, '2026-01-01T00:00:00.000Z', 'room');
  const card = { ...object('video', 'link'), content: { url: YOUTUBE, text: 'Clip', preview: { status: 'unavailable', site: 'youtu.be' } }, geometry: geometry(240, 264) };
  board = applyRequest(board, { id: 's', commands: [{ type: 'create', object: card }] }, 'host');
  const shown = (live: string[]) => nodesFor(board, { selected: [], editing: null, me: 'host', cleared: new Set(), live: new Set(live) })[0]!;
  expect(shown([])).toMatchObject({ position: { x: 100, y: 80 }, width: 240, height: 264 });
  expect(shown(['video'])).toMatchObject({ position: { x: 100, y: 80 }, width: 500, height: 348 });
  expect(shown(['video']).data.live).toBe(true);
  expect(board.objects[0]!.geometry).toMatchObject({ width: 240, height: 264 });
});

describe('the node a live link sits in', () => {
  const room = () => createBoard('Room', { id: 'host', kind: 'human', name: 'Host' }, '2026-01-01T00:00:00.000Z', 'room');
  const card = (id: string, parent?: string) => ({ ...object(id, 'link'), ...(parent ? { parent } : {}), content: { url: VIMEO, text: 'Film', preview: { status: 'unavailable', site: 'vimeo.com' } }, geometry: geometry(332, 254) });
  const nodeOf = (board: ReturnType<typeof room>, id: string, live: boolean) => nodesFor(board, { selected: [], editing: null, me: 'host', cleared: new Set(), live: new Set(live ? [id] : []) }).find(node => node.id === id)!;

  it('is placed by its left and top, with no transform and no z-index of its own but its board order as the layer its card draws at (docs/validation/lk-18.md)', () => {
    const board = applyRequest(room(), { id: 's', commands: [{ type: 'create', object: card('film') }] }, 'host');
    expect(nodeOf(board, 'film', true).style).toEqual({ transform: 'none', left: 100, top: 80, zIndex: 'auto', '--layer': 0 });
  });
  it('is placed at its position on the board, not inside its section, when it is in one', () => {
    let board = applyRequest(room(), { id: 's', commands: [{ type: 'create', object: { ...object('plan', 'section'), geometry: { x: 1000, y: 500, width: 900, height: 700, rotation: 0 } } }] }, 'host');
    board = applyRequest(board, { id: 't', commands: [{ type: 'create', object: card('film', 'plan') }] }, 'host');
    expect(nodeOf(board, 'film', true).style).toMatchObject({ left: 1100, top: 580 });
  });
  it('layers every card at twice its board order, so the page of a live card, one level above, lies under the next card and a connector to it lies over the page', () => {
    const board = applyRequest(room(), { id: 's', commands: [{ type: 'create', object: card('film') }, { type: 'create', object: card('next') }] }, 'host');
    expect(nodeOf(board, 'film', true).style).toMatchObject({ '--layer': 0 });
    expect(nodeOf(board, 'next', true).style).toMatchObject({ '--layer': 2 });
    expect(nodeOf(board, 'next', false).zIndex).toBe(2);
    expect(edgesFor(applyRequest(board, { id: 'c', commands: [{ type: 'connect', connection: { id: 'c1', ends: { source: { objectId: 'film', handle: 'right' }, target: { objectId: 'next', handle: 'left' } }, label: '', style: { stroke: '#000000', arrow: 'end' } } }] }, 'host'), null)[0]!.zIndex).toBe(2);
  });
  it('keeps its transform and its own layer when it is rotated, so it stays above the cards behind it', () => {
    const board = applyRequest(room(), { id: 's', commands: [{ type: 'create', object: card('behind') }, { type: 'create', object: { ...card('film'), geometry: geometry(332, 254, 10) } }] }, 'host');
    expect(nodeOf(board, 'film', true).style).toEqual({ '--layer': 2 });
    expect(nodeOf(board, 'film', true).zIndex).toBe(2);
  });
  it('is an ordinary node while the link is not live', () => {
    const board = applyRequest(room(), { id: 's', commands: [{ type: 'create', object: card('film') }] }, 'host');
    expect(nodeOf(board, 'film', false).style).toBeUndefined();
  });
});
