import { describe, expect, test } from 'vitest';
import { inReadingOrder, objectView, openingView, sectionAt, sectionView, showsWell } from '../src/client/phone-view';
import { applyRequest, createBoard } from '../src/domain/board';
import { object } from './helpers';

const stage = { width: 390, height: 844 };
const box = (x: number, y: number, width = 100, height = 100) => ({ x, y, width, height, rotation: 0 });

describe('reading order', () => {
  test('goes along each row before the next, wherever the boxes come in the list', () => {
    const boxes = { below: box(0, 500), right: box(300, 10), left: box(0, 0) };
    expect(inReadingOrder(Object.entries(boxes), ([, at]) => at).map(([id]) => id)).toEqual(['left', 'right', 'below']);
  });
  test('keeps boxes that sit a little lower than their neighbours in the same row', () => {
    expect(inReadingOrder([box(300, 0), box(0, 40)], at => at)).toEqual([box(0, 40), box(300, 0)]);
  });
});

describe('a section on a phone', () => {
  test('wider than the screen, it shows at a readable zoom from its left edge, title under the top bar', () => {
    const view = sectionView(box(1000, 200, 700, 700), stage);
    expect(view).toMatchObject({ x: -588, zoom: 0.6 });
    expect(view.y).toBeCloseTo(-26.4);
  });
  test('narrower than the screen, it fills the width without growing past full size', () => {
    expect(sectionView(box(0, 0, 488, 400), stage)).toMatchObject({ x: 12, zoom: 0.75 });
    expect(sectionView(box(0, 0, 200, 200), stage)).toMatchObject({ zoom: 1 });
  });
});

describe('a board without sections', () => {
  test('shows whole when its text can be read that way', () => {
    expect(openingView([box(0, 0, 240, 180), box(248, 100, 240, 180)], stage)).toEqual({ x: 12, y: 311, zoom: 0.75 });
  });
  test('starts at its first object otherwise', () => {
    expect(openingView([box(6000, 40, 240, 180), box(500, 0, 240, 180)], stage)).toEqual({ x: -288, y: 84, zoom: 0.6 });
  });
});

describe('an object on a phone', () => {
  test('comes to full size in the middle of the room between the bars', () => {
    expect(objectView(box(40, 60, 240, 180), stage, 0.6)).toEqual({ x: 27, y: 258.5, zoom: 1.05 });
  });
  test('wider than the screen, it fits the width; taller than the room, it starts at its top', () => {
    expect(objectView(box(0, 0, 456, 2000), stage, 0.6)).toEqual({ x: 24, y: 84, zoom: 0.75 });
  });
  test('keeps a closer zoom the person chose, up to a limit', () => {
    expect(objectView(box(0, 0, 100, 100), stage, 1.4).zoom).toBe(1.4);
    expect(objectView(box(0, 0, 100, 100), stage, 2.5).zoom).toBe(1.6);
  });
  test('something wider than the screen stays readable and starts at its left edge', () => {
    expect(objectView(box(100, 0, 2000, 200), stage, 0.6)).toMatchObject({ x: -48, zoom: 0.6 });
  });
  test('typed in on a phone on its side, it starts at the very top', () => {
    expect(objectView(box(0, 0, 240, 180), { width: 740, height: 360, onSide: true }, 1, true)).toMatchObject({ y: 12, zoom: 1.05 });
    // Upright, a keyboard leaves as little height, but the pills stay.
    expect(objectView(box(0, 0, 240, 180), { width: 390, height: 480 }, 1, true)).toMatchObject({ y: 84, zoom: 1.05 });
  });
  test('being typed in, it sits under the top bar, clear of the keyboard', () => {
    expect(objectView(box(0, 0, 240, 180), stage, 0.6, true)).toMatchObject({ y: 84, zoom: 1.05 });
  });
});

describe('whether an object already shows well', () => {
  test('takes full size and the whole object between the bars', () => {
    expect(showsWell(box(0, 0, 240, 180), stage, { x: 27, y: 120, zoom: 1.05 })).toBe(true);
    expect(showsWell(box(0, 0, 240, 180), stage, { x: 27, y: 120, zoom: 0.6 })).toBe(false);
    expect(showsWell(box(0, 0, 240, 180), stage, { x: 27, y: 40, zoom: 1.05 })).toBe(false);
    expect(showsWell(box(0, 0, 240, 180), stage, { x: 200, y: 120, zoom: 1.05 })).toBe(false);
  });
  test('needs room above for the handle that turns the object, unless it is too tall to have any', () => {
    expect(showsWell(box(0, 0, 240, 180), stage, { x: 27, y: 84, zoom: 1.05 })).toBe(false);
    expect(showsWell(box(0, 0, 240, 620), stage, { x: 27, y: 91, zoom: 1.05 })).toBe(true);
  });
  test('something taller or wider than the screen shows well wherever it is being read', () => {
    expect(showsWell(box(0, 0, 240, 900), stage, { x: 27, y: -216, zoom: 1.05 })).toBe(true);
    expect(showsWell(box(0, 0, 240, 900), stage, { x: 27, y: 700, zoom: 1.05 })).toBe(false);
    expect(showsWell(box(0, 0, 2000, 200), stage, { x: -400, y: 200, zoom: 0.6 })).toBe(true);
    expect(showsWell(box(0, 0, 640, 200), stage, { x: 12, y: 300, zoom: 0.6 })).toBe(true);
    expect(showsWell(box(0, 0, 2000, 200), stage, { x: 380, y: 200, zoom: 0.6 })).toBe(false);
  });
});

describe('the section under a finger', () => {
  const at = (id: string, type: 'section' | 'note', parent: string | null, geometry: ReturnType<typeof box>) => ({ type: 'create' as const, object: { ...object(id, type), parent, geometry } });
  const board = applyRequest(createBoard('Sections', { id: 'me', name: 'Me', kind: 'human' }), { id: 'seed', commands: [
    at('outer', 'section', null, box(100, 100, 600, 600)), at('inner', 'section', 'outer', box(50, 50, 200, 200)), at('note', 'note', null, box(1000, 1000)),
  ] }, 'me');
  test('is the innermost one there, by its place on the board', () => {
    expect(sectionAt(board, { x: 200, y: 200 })).toBe('inner');
    expect(sectionAt(board, { x: 500, y: 500 })).toBe('outer');
  });
  test('is none on the empty board or over another kind of object', () => {
    expect(sectionAt(board, { x: 50, y: 50 })).toBeUndefined();
    expect(sectionAt(board, { x: 1050, y: 1050 })).toBeUndefined();
  });
});
