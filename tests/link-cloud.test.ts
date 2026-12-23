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
/** The two pictures of `--cloud-art`, decoded to SVG source. */
const pictures = () => [...rule.matchAll(/url\("data:image\/svg\+xml,([^"]+)"\)/g)].map(match => decodeURIComponent(match[1]!));
const colors = (picture: string) => ({
  stops: [...picture.matchAll(/stop-color='([^']+)'/g)].map(match => match[1]), shadow: /flood-color='([^']+)'/.exec(picture)?.[1],
});

it('draws the cloud as one picture per theme, from the same colors the stylesheet names for the cloud', () => {
  const [light, dark] = pictures();
  expect(pictures()).toHaveLength(2);
  const [puffLight, puffDark] = pair('puff'), [edgeLight, edgeDark] = pair('puff-edge'), [glowLight, glowDark] = pair('glow');
  expect(colors(light!)).toEqual({ stops: [puffLight, puffLight, edgeLight], shadow: glowLight });
  expect(colors(dark!)).toEqual({ stops: [puffDark, puffDark, edgeDark], shadow: glowDark });
});
