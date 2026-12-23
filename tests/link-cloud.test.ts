import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const css = readFileSync(new URL('../src/client/style.css', import.meta.url), 'utf8');
const rule = css.slice(css.indexOf('.canvas-object.link {'), css.indexOf('}', css.indexOf('.canvas-object.link {')));
/** The light and dark value of `--name: light-dark(light, dark);`, without spaces so `rgba(82, 51, 170, .14)` reads as the picture spells it. */
const pair = (name: string) => {
  const text = new RegExp(`--${name}: light-dark\\((.+?)\\);`).exec(rule)![1]!.replaceAll(' ', '');
  let depth = 0;
  for (let i = 0; i < text.length; i++) { if (text[i] === '(') depth++; else if (text[i] === ')') depth--; else if (text[i] === ',' && !depth) return [text.slice(0, i), text.slice(i + 1)]; }
  throw Error(`no pair in ${text}`);
};
/** The picture of `--cloud-light` or `--cloud-dark`, decoded to SVG source. */
const picture = (name: string) => decodeURIComponent(new RegExp(`--${name}: url\\("data:image/svg\\+xml,([^"]+)"\\);`).exec(rule)![1]!);
const colors = (picture: string) => ({
  stops: [...picture.matchAll(/stop-color='([^']+)'/g)].map(match => match[1]), shadow: /flood-color='([^']+)'/.exec(picture)?.[1],
});

it('draws the cloud as one picture per theme, from the same colors the stylesheet names for the cloud', () => {
  const [puffLight, puffDark] = pair('puff'), [edgeLight, edgeDark] = pair('puff-edge'), [glowLight, glowDark] = pair('glow');
  expect(colors(picture('cloud-light'))).toEqual({ stops: [puffLight, puffLight, edgeLight], shadow: glowLight });
  expect(colors(picture('cloud-dark'))).toEqual({ stops: [puffDark, puffDark, edgeDark], shadow: glowDark });
});

it('shows the light picture in the light theme and the dark one in the dark theme, by the same rule as the colors', () => {
  expect(css).toContain('--cloud-art: var(--cloud-light);');
  expect(css).toContain('--cloud-art: light-dark(var(--cloud-light), var(--cloud-dark));');
});
