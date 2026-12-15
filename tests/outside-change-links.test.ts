import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { ObjectLinks } from '../src/client/object-links';
import type { Board } from '../src/domain/board';

const render = (text: string) => renderToStaticMarkup(createElement(ObjectLinks, { text, board: { objects: [] } as unknown as Board, onPreview() {}, onReveal() {} }));

test('a reply links an outside change to its address in a new tab', () => {
  const markup = render('Edited [Q3 plan](https://docs.google.com/document/d/abc/edit) · rewrote the intro');
  expect(markup).toContain('<a class="object-link" href="https://docs.google.com/document/d/abc/edit" title="https://docs.google.com/document/d/abc/edit" target="_blank" rel="noopener noreferrer">');
  expect(markup).toContain('<span>Q3 plan</span></a> · rewrote the intro');
});

test('only web addresses become links', () => {
  expect(render('[bad](javascript:alert(1)) [file](file:///C:/secret) [mail](mailto:a@b.c)')).not.toContain('<a ');
  expect(render('Use `[x](https://example.org)` as written')).not.toContain('<a ');
});
