import { it, expect } from 'vitest';
import { SHAPE_KINDS, shapeKind } from '../src/domain/board';
import { SHAPE_PICKER, shapeOutline, shapeSize } from '../src/client/shapes';

/** Every point a path passes through or bends towards: line ends, curve controls and arc ends. */
function points(paths: string[]) {
  const found: [number, number][] = [];
  for (const d of paths) for (const [, command, args] of d.matchAll(/([MLCQAZ])([^MLCQAZ]*)/g)) {
    const n = args.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (command === 'A') for (let i = 0; i + 7 <= n.length; i += 7) found.push([n[i + 5], n[i + 6]]);
    else for (let i = 0; i + 2 <= n.length; i += 2) found.push([n[i], n[i + 1]]);
  }
  return found;
}
const extent = (paths: string[]) => {
  const p = points(paths), xs = p.map(([x]) => x), ys = p.map(([, y]) => y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
};

it('offers every kind the board knows, in picker order', () => {
  expect(SHAPE_PICKER.map(k => k.name)).toEqual(['Rectangle', 'Circle', 'Pill', 'Diamond', 'Rounded square', 'Hexagon', 'Parallelogram', 'Cylinder', 'Horizontal cylinder', 'Document', 'Cloud', 'Person', 'Table']);
  expect(SHAPE_PICKER.map(k => k.id)).toEqual([...SHAPE_KINDS]);
});
it('places circles and rounded squares square, and other shapes wide', () => {
  expect(shapeSize('circle')).toEqual({ width: 180, height: 180 }); expect(shapeSize('rounded')).toEqual({ width: 180, height: 180 });
  expect(shapeSize('cloud')).toEqual({ width: 240, height: 180 });
});
it.each([...SHAPE_KINDS])('%s fills its box and stretches with it', kind => {
  for (const [width, height] of [[240, 180], [480, 90], [64, 300]]) {
    const outline = shapeOutline(kind, width, height), paths = [outline.body, outline.details], box = extent(paths);
    expect(outline.body).toMatch(/^M/);
    for (const [x, y] of points(paths)) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(width); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(height); }
    // The outline reaches each side of the box, within the stroke inset.
    expect(box.left).toBeLessThan(3); expect(box.top).toBeLessThan(3);
    expect(box.right).toBeGreaterThan(width - 3); expect(box.bottom).toBeGreaterThan(height - 3);
  }
});
it('draws shapes saved before the library, or of an unknown kind, as rounded squares, as shapes always looked', () => {
  const base = { id: 's', type: 'shape', content: { text: '' } };
  expect(shapeKind(base)).toBe('rounded');
  expect(shapeKind({ ...base, content: { text: '', shape: 'teapot' } })).toBe('rounded');
  expect(shapeKind({ ...base, content: { text: '', shape: 'cloud' } })).toBe('cloud');
});
