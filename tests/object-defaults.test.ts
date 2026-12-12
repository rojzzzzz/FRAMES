import { expect, it } from 'vitest';
import { CONNECTOR_STYLE, createObject } from '../src/domain/object-defaults';

it.each([
  ['note', '#d9f8e5', 'transparent'],
  ['text', 'transparent', 'transparent'],
  ['shape', '#ebe4ff', '#70776e'],
  ['stroke', '#ebe4ff', '#70776e'],
  ['image', 'transparent', 'transparent'],
  ['sticker', 'transparent', 'transparent'],
  ['document', '#ffffff', '#70776e'],
  ['group', 'transparent', '#70776e'],
] as const)('places a new %s around its center with an automatic name', (type, fill, stroke) => {
  expect(createObject('item', type, { center: { x: 100, y: 200 } })).toStrictEqual({
    id: 'item', type, parent: null,
    content: type === 'shape' ? { text: '', shape: 'rectangle' } : { text: '' },
    geometry: { x: -20, y: 110, width: 240, height: 180, rotation: 0 },
    style: { fill, stroke, color: '#16171a' },
  });
});

it('starts a connector with one arrow at its destination', () => {
  expect(CONNECTOR_STYLE).toEqual({ stroke: '#70776e', arrow: 'end' });
});

it('creates the established section with explicit placement and independent defaults', () => {
  const section = createObject('s', 'section', { x: 12, y: 34 });
  expect(section).toEqual({ id: 's', type: 'section', parent: null, content: { text: 'Section' }, geometry: { x: 12, y: 34, width: 640, height: 420, rotation: 0 }, style: { fill: '#ffffff', stroke: '#70776e', color: '#16171a' } });
  section.style.fill = 'red';
  expect(createObject('next', 'section').style.fill).toBe('#ffffff');
});

it('preserves shape dimensions and caller overrides', () => {
  expect(createObject('c', 'shape', { shape: 'circle' }).geometry).toEqual({ x: 0, y: 0, width: 180, height: 180, rotation: 0 });
  expect(createObject('r', 'shape', { shape: 'rounded' }).geometry.width).toBe(180);
  const object = createObject('custom', 'shape', { shape: 'cloud', width: 300, text: 'Cloud', name: 'Named', parent: 's', style: { fill: 'red' } });
  expect(object).toEqual({ id: 'custom', type: 'shape', name: 'Named', parent: 's', content: { text: 'Cloud', shape: 'cloud' }, geometry: { x: 0, y: 0, width: 300, height: 180, rotation: 0 }, style: { fill: 'red', stroke: '#70776e', color: '#16171a' } });
});
