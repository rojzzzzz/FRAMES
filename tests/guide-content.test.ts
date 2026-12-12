import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { AGENT_TOOLS } from '../src/server/agent';
import { guidesSource, listGuides, readGuide } from '../src/server/guides';
import { must, repository  } from './helpers';

const toolNames = new Set(AGENT_TOOLS.map(tool => tool.name));

/** Every error code the server can answer with, found in its source, so a guide cannot name one that does not exist. */
async function serverErrorCodes() {
  const folder = join(repository, 'src', 'server');
  const codes = new Set<string>();
  for (const file of await readdir(folder)) {
    if (!file.endsWith('.ts')) continue;
    for (const match of (await readFile(join(folder, file), 'utf8')).matchAll(/'([a-z]+(?:_[a-z]+)+)'/g)) codes.add(must(match[1], 'match[1]'));
  }
  return codes;
}

test('every guide has valid frontmatter and a short description that says when to open it', async () => {
  const guides = await listGuides();
  expect(guides.length).toBeGreaterThan(0);
  for (const guide of guides) {
    expect(guide.description, guide.name).toMatch(/^Use when /);
    expect(guide.description.length, guide.name).toBeLessThanOrEqual(300);
    expect(await readFile(join(guidesSource, guide.name, 'SKILL.md'), 'utf8'), guide.name).toMatch(/^---\r?\nname: [a-z0-9-]+\r?\ndescription: [^\n]+\r?\n---\r?\n/);
  }
});

test('every snake_case name a guide puts in backticks is a real tool or a real server error code', async () => {
  const codes = await serverErrorCodes();
  for (const guide of await listGuides()) {
    const content = (await readGuide(guide.name))!.content;
    for (const [, name] of content.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) expect(toolNames.has(must(name, 'name')) || codes.has(must(name, 'name')), `${guide.name} names ${name}`).toBe(true);
  }
});

test('the large-documents guide names the whole loop, every recovery and stays short', async () => {
  const guide = (await readGuide('large-documents'))!;
  for (const tool of ['read_document', 'search_document', 'edit_document']) expect(guide.content).toContain('`' + tool + '`');
  for (const word of ['outline', 'basedOn', 'revision', 'edit_failed', 'stale', 'search_timeout', 'invalid_arguments', 'all-or-nothing', 'attach_asset', 'images']) expect(guide.content, word).toContain(word);
  expect(guide.content).toMatch(/Markdown/);
  expect(guide.content).toMatch(/HTML/);
  expect(guide.content).toMatch(/logo/);
  expect(guide.content.length).toBeLessThan(4200);
});

test('the guides that need each other name each other', async () => {
  const names = (await listGuides()).map(guide => guide.name);
  expect(names).toEqual(expect.arrayContaining(['images', 'large-documents']));
  expect((await readGuide('large-documents'))!.content).toContain('`images` guide');
});

test('the HTML apps guide gives the inline workflow, runtime limits and a static preview check', async () => {
  const guide = (await readGuide('html-apps'))!;
  expect(guide.description).toBe('Use when building an interactive HTML app on the board.');
  for (const phrase of [
    'Never write project or scratch files',
    'name: "timer.html"',
    'no `path`',
    '1,000,000 UTF-16 code units',
    '2,000,000 bytes',
    '25,000,000 bytes',
    '560 × 720',
    '64–8192',
    '48–8192',
    'Run',
    'Stop',
    'opaque origin',
    'WebRTC',
    'workers',
    'localStorage',
    '48 KiB',
    'source version',
    '#88F4B3',
    'Segoe UI',
    'Cut taglines',
    '<!doctype html>',
    '<script>',
    'edit_document',
    'basedOn',
    'view_object',
    'does not run JavaScript',
    'never claim a live interaction check',
  ]) expect(guide.content, phrase).toContain(phrase);
  expect(guide.content.length).toBeLessThan(4200);
});

test('the images guide sends diagrams and charts to code, photos to Codex, and never to an install', async () => {
  const guide = (await readGuide('images'))!;
  expect(guide.description).toBe('Use when adding a picture, chart or diagram to the board or a document.');
  for (const phrase of [
    'Diagrams and charts',
    '<svg',
    'edit_document',
    '.frames/renders/',
    'matplotlib',
    'Mermaid',
    'Never install',
    'Photos and illustrations',
    '@Codex',
  ]) expect(guide.content, phrase).toContain(phrase);
  expect(guide.content).not.toContain('Only Codex can generate images');
  // The guide is read in full for every image task: about 2,000 characters now, so 3,600 leaves room for a fix but not for sprawl.
  const GUIDE_BUDGET = 3600;
  expect(guide.content.length).toBeLessThan(GUIDE_BUDGET);
});
