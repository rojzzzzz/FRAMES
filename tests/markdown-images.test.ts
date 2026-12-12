import { expect, it } from 'vitest';
import { imagePaths, markdownDefinitions } from '../src/domain/markdown-images';

it('keeps prose and code in order, resolving the first link definition and even empty footnotes', () => {
  const doc = markdownDefinitions([
    'Intro\rNext', '   [  My   Pic ]:  <a.png>   "A picture"  ', '[MY pic]: b.png',
    '[x]:x', "[Simple]: path.png 'Another title'", '[p]: icon.png (In parentheses)',
    '[^A note]:   A long note', '[^x]:', ' [^Y]: ![tag](pic)',
    '    [indented]: literal', 'text [link]: literal', 'text [^ref]: literal', '[bad]: url trailing',
    '   ~~~~ts', '[hidden]: secret', '````', '[^hidden]: no', '~~~', '[hidden]: also-secret', '~~~~', 'Last',
  ].join('\r\n'));
  expect([...doc.links]).toEqual([
    ['my pic', { href: 'a.png', title: 'A picture' }], ['x', { href: 'x' }],
    ['simple', { href: 'path.png', title: 'Another title' }], ['p', { href: 'icon.png', title: 'In parentheses' }],
  ]);
  expect([...doc.footnotes]).toEqual([['a note', 'A long note'], ['x', ''], ['y', '![tag](pic)']]);
  const plain = ['Intro', 'Next', '    [indented]: literal', 'text [link]: literal', 'text [^ref]: literal', '[bad]: url trailing'];
  expect(doc.prose).toEqual([...plain, 'Last']);
  expect(doc.kept).toEqual([...plain, '   ~~~~ts', '[hidden]: secret', '````', '[^hidden]: no', '~~~', '[hidden]: also-secret', '~~~~', 'Last']);
});

it('includes local inline, referenced and footnote images once, in reading order', () => {
  const doc = [
    '![long alt](  <img/a(bc).jpg> "Title") ![again](img/a(bc).jpg) ![](./x.png)',
    '![alias][My   label] ![short] ![collapsed][] ![missing] ![empty]() ![empty]( )',
    '[my label]: <ref.png>', '[SHORT]: short.gif', '[collapsed]: collapse.png',
    '![web](https://example.org/x) ![data](data:image/png) ![](V1+ext.app-2:remote) ![drive](c:local)',
    '![relative](dir/x:y) ![](1:a) ![](/local/z) ![unknown](file?x=y#z)',
    '[^source]: ![small](footnote.svg)',
  ].join('\n');
  expect(imagePaths(doc)).toEqual(['img/a(bc).jpg', './x.png', 'ref.png', 'short.gif', 'collapse.png',
    'dir/x:y', '1:a', '/local/z', 'file?x=y#z', 'footnote.svg']);
});

it('ignores escaped markers and code spans including multiline examples with embedded backticks', () => {
  expect(imagePaths([
    '\\![escaped](omit.png) `![code](skip.png)`',
    '``show ` ![first](one) and', '![second](two) ` here`` ![ok](show.png)',
    '```md', '![fenced](three)', '```', '![last](last.gif)',
  ].join('\n'))).toEqual(['show.png', 'last.gif']);
});

it('treats embedded fences and incomplete definitions as prose', () => {
  const lines = ['Example ~~~', '[^bad]: first\u2028second', '![visible](photo.png "A title")'];
  expect(markdownDefinitions(lines.join('\n')).prose).toEqual(lines);
  expect(imagePaths(lines.join('\n'))).toEqual(['photo.png']);
});

it('keeps text around a single code span and resolves the remaining image label', () => {
  expect(imagePaths('![Map `example`] `![](ignore.jpg)` ![last](end)\n[map]: city.png')).toEqual(['city.png', 'end']);
});
