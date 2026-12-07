import { expect, it } from 'vitest';
import { outline } from '../src/server/document-outline';

const html = ['<!doctype html>', '<html>', '<head>', '<style>', 'body{margin:0}', '</style>', '</head>', '<body>', '<header id="top"><h1>Task <b>board</b></h1></header>',
  '<main>', '<section id="list"><h2>Tasks</h2>', '<div id="rows">', '</div>', '</section>', '</main>', '<script src="app.js"></script>', '<script>', 'let a = 1;', '</script>', '</body>', '</html>'].join('\n');

it('maps an HTML document: landmarks, headings, ids, scripts and styles with their lines', () => {
  const found = outline(html, 'text/html');
  expect(found.entries).toEqual([
    { tag: 'style', line: 4, endLine: 6, chars: 16 },
    { tag: 'header', id: 'top', line: 9, endLine: 9 },
    { tag: 'h1', line: 9, endLine: 9, text: 'Task board' },
    { tag: 'main', line: 10, endLine: 15 },
    { tag: 'section', id: 'list', line: 11, endLine: 14 },
    { tag: 'h2', line: 11, endLine: 11, text: 'Tasks' },
    { tag: 'div', id: 'rows', line: 12, endLine: 13 },
    { tag: 'script', src: 'app.js', line: 16, endLine: 16 },
    { tag: 'script', line: 17, endLine: 19, chars: 12 },
  ]);
  expect(found.truncated).toBeUndefined();
});

it('maps Markdown headings with the lines of their section, ignoring code fences', () => {
  const found = outline('# Title\ntext\n```\n# not a heading\n```\n## One\na\n### Deep\nb\n## Two\n', 'text/markdown');
  expect(found.entries).toEqual([
    { tag: 'h1', line: 1, endLine: 10, text: 'Title' },
    { tag: 'h2', line: 6, endLine: 9, text: 'One' },
    { tag: 'h3', line: 8, endLine: 9, text: 'Deep' },
    { tag: 'h2', line: 10, endLine: 10, text: 'Two' },
  ]);
});

it('drops plain id elements before landmarks and headings when the outline is too large, and says so', () => {
  const many = '<body><h1>T</h1>' + Array.from({ length: 500 }, (_, i) => `<div id="d${i}">x</div>\n`).join('') + '<script>1</script></body>';
  const found = outline(many, 'text/html');
  expect(found.truncated).toBe(true);
  expect(found.total).toBeGreaterThan(500);
  expect(found.entries.map(entry => entry.tag)).toEqual(['h1', 'script']);
});
