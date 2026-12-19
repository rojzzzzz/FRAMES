import { expect, test } from 'vitest';
import { actionRequest, actionsFor, LANGUAGES, requestText, type ObjectAction } from '../src/domain/object-actions';
import { HTML_TYPE, MARKDOWN_TYPE, type BoardObject } from '../src/domain/board';

const LONG = 'Our team meets every Monday for a whole hour to plan the week, and most people say it could be much shorter.';
const make = (type: string, text = '', content: Record<string, unknown> = {}) => ({ type, content: { text, ...content } }) as Pick<BoardObject, 'type' | 'content'>;
const options = (object: Pick<BoardObject, 'type' | 'content'>, mediaType?: string): ObjectAction[] => actionsFor(object, mediaType);

test('a note, text or shape with words offers all five, and Shorten only when the text is long enough to shorten', () => {
  for (const type of ['note', 'text', 'shape']) {
    expect(options(make(type, LONG))).toEqual(['shorten', 'research', 'draw', 'translate', 'explain']);
    expect(options(make(type, 'Launch plan'))).toEqual(['research', 'draw', 'translate', 'explain']);
  }
});

test('an object with no words has nothing to act on, so it offers nothing', () => {
  for (const type of ['note', 'text', 'shape']) {
    expect(options(make(type, ''))).toEqual([]);
    expect(options(make(type, '  \n '))).toEqual([]);
    expect(options(make(type, '…'))).toEqual([]);
  }
});

test('a table is read, translated and explained but never shortened in place or drawn', () => {
  const table = make('shape', '| Name | Role |\n| --- | --- |\n| Ana | Design |', { shape: 'table' });
  expect(options(table)).toEqual(['research', 'translate', 'explain']);
  expect(options(make('shape', '|  |  |\n| --- | --- |\n|  |  |', { shape: 'table' }))).toEqual([]);
});

test('a picture has no Shorten, and can be researched, translated and explained', () => {
  expect(options(make('image', '', { assetId: 'photo' }), 'image/png')).toEqual(['research', 'translate', 'explain']);
});

test('a sticker can be drawn from and explained', () => {
  expect(options(make('sticker', '🚀'))).toEqual(['draw', 'explain']);
});

test('a drawing can be redrawn and explained', () => {
  expect(options(make('stroke'))).toEqual(['draw', 'explain']);
});

test('a section is researched by its title and explained by what it holds; a group is only explained', () => {
  expect(options(make('section', 'Launch'))).toEqual(['research', 'explain']);
  expect(options(make('section', ''))).toEqual(['explain']);
  expect(options(make('group'))).toEqual(['explain']);
});

test('a Markdown document can be shortened in place; an HTML card is translated and explained, never shortened', () => {
  expect(options(make('document'), MARKDOWN_TYPE)).toEqual(['shorten', 'research', 'translate', 'explain']);
  expect(options(make('document'), HTML_TYPE)).toEqual(['translate', 'explain']);
  expect(options(make('document'), undefined)).toEqual(['explain']);
});

test('a link can be researched and explained', () => {
  expect(options(make('link', 'Pricing page', { url: 'https://example.org/pricing' }))).toEqual(['research', 'explain']);
});

test('an object type this version does not know offers nothing', () => {
  expect(options(make('hologram', LONG))).toEqual([]);
});

test('the message reads as a person would write it to the agent, naming the agent as typed in the discussion', () => {
  expect(requestText('Claude Code', 'translate', 'Spanish')).toBe('@Claude Code Translate this to Spanish and add it as a note in free space beside it');
  expect(requestText('Codex', 'shorten')).toBe('@Codex Shorten this in place');
  expect(requestText('Codex', 'research')).toBe('@Codex Research this and add a note with what you find, in free space beside it');
  expect(requestText('Claude Code', 'draw')).toBe('@Claude Code Draw a picture of this and add it in free space beside it');
  expect(requestText('Claude Code', 'explain')).toBe('@Claude Code Explain this in plain words, in a short note in free space beside it');
});

test('Translate without a language is refused, and other options ignore a language', () => {
  expect(() => requestText('Codex', 'translate')).toThrow('Translate needs a language.');
  expect(requestText('Codex', 'explain', 'French')).toBe('@Codex Explain this in plain words, in a short note in free space beside it');
});

test('a message the button wrote is recognised for the agent it names; anything else is not', () => {
  expect(actionRequest('@Claude Code Translate this to Spanish and add it as a note in free space beside it', ['Claude Code', 'Codex'])).toEqual({ agent: 'Claude Code', action: 'translate', language: 'Spanish' });
  expect(actionRequest('@Codex Shorten this in place', ['Claude Code', 'Codex'])).toEqual({ agent: 'Codex', action: 'shorten' });
  expect(actionRequest('@Codex Shorten this in place', ['Claude Code'])).toBeUndefined();
  expect(actionRequest('@Codex Shorten this in place please', ['Codex'])).toBeUndefined();
  expect(actionRequest('Shorten this in place', ['Codex'])).toBeUndefined();
});

test('the language list is short, sensible and starts with Spanish', () => {
  expect(LANGUAGES).toEqual(['Spanish', 'French', 'Portuguese', 'German', 'Italian', 'English', 'Chinese', 'Japanese']);
});
