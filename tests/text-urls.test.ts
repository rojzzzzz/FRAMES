import { expect, it } from 'vitest';
import { findUrls } from '../src/client/text-urls';

const found = (text: string) => findUrls(text).map(link => text.slice(link.start, link.end));

it('finds an http or https address in the middle of a sentence', () => {
  expect(found('Read https://example.com/docs now and http://example.org/a?b=1#c too')).toEqual(['https://example.com/docs', 'http://example.org/a?b=1#c']);
});
it('leaves the full stop out of the link', () => {
  expect(found('see https://example.com.')).toEqual(['https://example.com']);
});
it('leaves trailing commas, colons, question marks, exclamation marks and quotes out of the link', () => {
  expect(found('https://example.com/a, https://example.com/b: https://example.com/c? https://example.com/d! "https://example.com/e"'))
    .toEqual(['https://example.com/a', 'https://example.com/b', 'https://example.com/c', 'https://example.com/d', 'https://example.com/e']);
});
it('keeps an apostrophe inside the address and drops one that closes a quote', () => {
  expect(found("https://en.wikipedia.org/wiki/Rock_'n'_Roll and 'https://example.com/a'")).toEqual(["https://en.wikipedia.org/wiki/Rock_'n'_Roll", 'https://example.com/a']);
});
it('leaves a closing bracket out of the link unless the address opened it', () => {
  expect(found('(see https://example.com/a)')).toEqual(['https://example.com/a']);
  expect(found('https://en.wikipedia.org/wiki/Frame_(film) is long')).toEqual(['https://en.wikipedia.org/wiki/Frame_(film)']);
});
it('reports where each link is, so the text around it stays as typed', () => {
  expect(findUrls('go https://example.com.')).toEqual([{ start: 3, end: 22, url: 'https://example.com' }]);
});
it('links only http and https', () => {
  expect(found('javascript:alert(1) ftp://example.com data:text/html,hi file:///etc/passwd mailto:a@b.co')).toEqual([]);
  expect(found('[x](javascript:alert(1)) and xhttps://example.com')).toEqual([]);
});
it('needs a host after the scheme', () => {
  expect(found('https:// and http:/// and https://.')).toEqual([]);
});
it('keeps an address inside code as text', () => {
  expect(found('run `curl https://example.com` then https://example.org')).toEqual(['https://example.org']);
  expect(found('```\nhttps://example.com\n```\nhttps://example.org')).toEqual(['https://example.org']);
});
it('stops an address at a space or line break', () => {
  expect(found('https://example.com/a\nhttps://example.com/b https://example.com/c')).toEqual(['https://example.com/a', 'https://example.com/b', 'https://example.com/c']);
});
it('finds nothing in text without an address', () => {
  expect(findUrls('')).toEqual([]);
  expect(findUrls('example.com and www.example.com')).toEqual([]);
});
