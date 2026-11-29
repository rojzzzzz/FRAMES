import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../src/client/markdown';

const images: Record<string, string> = { 'img/figure.png': '/api/assets/abc' };
const html = (source: string) => renderToStaticMarkup(createElement(Markdown, { source, image: (path: string) => images[path] }));

describe('Markdown documents render as static content', () => {
  it('renders a research document with headings, emphasis, lists, quotes, code and tables', () => {
    expect(html('# Findings\n\nSome *new* and **bold** `code`.\nSame paragraph.\n\n## Method\n\n- one\n- two\n  - nested\n\n1. first\n2. second\n\n> Quoted\n\n```ts\nconst a = 1 < 2;\n```\n\n---\n\n| Model | Score |\n| --- | ---: |\n| A | 9 |'))
      .toBe('<h1>Findings</h1><p>Some <em>new</em> and <strong>bold</strong> <code>code</code>. Same paragraph.</p><h2>Method</h2>' +
        '<ul><li>one</li><li>two<ul><li>nested</li></ul></li></ul><ol><li>first</li><li>second</li></ol><blockquote><p>Quoted</p></blockquote>' +
        '<pre><code>const a = 1 &lt; 2;</code></pre><hr/>' +
        '<table><thead><tr><th>Model</th><th style="text-align:right">Score</th></tr></thead><tbody><tr><td>A</td><td style="text-align:right">9</td></tr></tbody></table>');
  });
  it('links citations to web pages and lists footnotes at the end', () => {
    expect(html('See [the paper](https://example.org/p "Paper") and [source][1] and <https://w3.org>.[^a]\n\n[1]: https://example.org/s\n[^a]: Footnote *text*.'))
      .toBe('<p>See <a href="https://example.org/p" title="Paper" target="_blank" rel="noopener noreferrer">the paper</a> and ' +
        '<a href="https://example.org/s" target="_blank" rel="noopener noreferrer">source</a> and ' +
        '<a href="https://w3.org" target="_blank" rel="noopener noreferrer">https://w3.org</a>.<sup>1</sup></p>' +
        '<ol class="footnotes"><li>Footnote <em>text</em>.</li></ol>');
  });
  it('shows images only from the board and keeps other images as their description', () => {
    expect(html('![Figure 1](img/figure.png)\n\n![Remote](https://tracker.example/pixel.png)'))
      .toBe('<p><img src="/api/assets/abc" alt="Figure 1" loading="lazy" draggable="false"/></p><p>[Remote]</p>');
  });
  it('keeps scripts, HTML and unsafe links as text', () => {
    expect(html('<script>alert(1)</script>\n\n[click](javascript:alert(1)) <img src=x onerror=alert(1)> \\*not em\\*'))
      .toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p><p>click &lt;img src=x onerror=alert(1)&gt; *not em*</p>');
  });
});
