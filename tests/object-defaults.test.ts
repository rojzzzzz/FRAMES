import { expect, it } from 'vitest';
import { createObject } from '../src/domain/object-defaults';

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
