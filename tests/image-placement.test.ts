import { expect, it } from 'vitest';
import { imagePlacement } from '../src/domain/image-placement';

it.each([
  { natural: { width: 200, height: 160 }, crop: { x: 0, y: 0, width: 1, height: 1 }, expected: { shownWidth: 400, shownHeight: 320, fullWidth: 400, fullHeight: 320, insetX: 0, insetY: 0 } },
  { natural: { width: 200, height: 160 }, crop: { x: 0.25, y: 0, width: 0.5, height: 1 }, expected: { shownWidth: 200, shownHeight: 320, fullWidth: 400, fullHeight: 320, insetX: 100, insetY: 0 } },
  { natural: { width: 200, height: 160 }, crop: { x: 0, y: 0.25, width: 1, height: 0.5 }, expected: { shownWidth: 400, shownHeight: 160, fullWidth: 400, fullHeight: 320, insetX: 0, insetY: 80 } },
  { natural: { width: 0, height: 0 }, crop: { x: 0, y: 0, width: 1, height: 1 }, expected: { shownWidth: 400, shownHeight: 320, fullWidth: 400, fullHeight: 320, insetX: 0, insetY: 0 } },
  { natural: { width: 0, height: 160 }, crop: { x: 0, y: 0, width: 1, height: 1 }, expected: { shownWidth: 400, shownHeight: 160, fullWidth: 400, fullHeight: 160, insetX: 0, insetY: 80 } },
  { natural: { width: 200, height: 0 }, crop: { x: 0, y: 0, width: 1, height: 1 }, expected: { shownWidth: 200, shownHeight: 320, fullWidth: 200, fullHeight: 320, insetX: 100, insetY: 0 } },
])('contains and centers the crop, including an image whose dimensions are not loaded: %j', ({ natural, crop, expected }) => {
  expect(imagePlacement(400, 320, natural, crop)).toEqual(expected);
});
