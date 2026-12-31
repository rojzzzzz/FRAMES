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

test('the HTML apps guide teaches the shared store and a poll that keeps each vote in its voter\'s own value', async () => {
  const { content } = (await readGuide('html-apps'))!;
  for (const phrase of [
    '`shared.get(key)`',
    '`shared.get()` returns `{ keys, owned }`',
    '`shared.set(key, value)`',
    '`shared.mine.set(value)`',
    '`shared.onChange(listener)`',
    'the last write wins',
    '64 KiB',
    '10 writes a second',
    'or `null` for a guest who has not joined, whose writes reject',
    'one vote in each participant\'s own value',
  ]) expect(content).toContain(phrase);
});

test('the HTML apps guide shows a poll, a decision wheel and a scoreboard on the shared store, with a preview that says Run to vote, and how an agent reads the result', async () => {
  const { content } = (await readGuide('html-apps'))!;
  for (const phrase of [
    '## Group polls and games',
    '"Run to vote"',
    'one vote in each participant\'s own value',
    'shared.mine.set(option)',
    'Object.values(shared.get().owned)',
    'shared.people',
    'Decision wheel:',
    "shared.set('spin',",
    'Scoreboard:',
    'never keep a score in a shared key',
    '`read_objects`',
    '`shared` with `keys` and `owned`',
    'Agents never write the store',
  ]) expect(content, phrase).toContain(phrase);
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
  // 5,300 before group polls and games (IX-08) added a section with one example; 6,800 leaves room for a fix but not for three full apps.
  expect(guide.content.length).toBeLessThan(6800);
});

test('the images guide uses the current agent names and capabilities for photos and illustrations', async () => {
  const guide = (await readGuide('images'))!;
  expect(guide.description).toBe('Use when adding a picture or chart, or a diagram inside a document.');
  for (const phrase of [
    'Diagrams and charts',
    '<svg',
    'edit_document',
    '.frames/renders/',
    'matplotlib',
    'Mermaid',
    'Never install',
    'Photos and illustrations',
    'If your mention prompt says you can generate images, make the photo or illustration yourself.',
    'Otherwise, use the exact @Name from the prompt for an agent marked as able to generate images.',
    'If no image generator is listed, tell the person you could not make the photo or illustration.',
  ]) expect(guide.content, phrase).toContain(phrase);
  expect(guide.content).not.toContain('@Codex');
  expect(guide.content).not.toContain('ask Codex');
  // The guide is read in full for every image task: about 2,000 characters now, so 3,600 leaves room for a fix but not for sprawl.
  const GUIDE_BUDGET = 3600;
  expect(guide.content.length).toBeLessThan(GUIDE_BUDGET);
});

test('the diagrams guide picks the tool, finds free space, builds from the schema, styles from the palette, edits and checks the picture', async () => {
  expect((await listGuides()).map(guide => guide.name)).toContain('diagrams');
  const guide = (await readGuide('diagrams'))!;
  expect(guide.description).toBe('Use when drawing a flowchart or diagram on the board with create_diagram.');
  for (const phrase of [
    '`create_diagram`', '`add_objects`', '`update_objects`', '`board_outline`', '`read_objects`', '`view_object`',
    'basedOn', 'taskId', '`stale`',
    'no positions', 'relative to its `parent`', '80 units right of the rightmost object', '`at: { x, y }`', '240 × 180', '1,488 × 408',
    'rectangle, circle, pill, diamond, rounded, hexagon, parallelogram, cylinder, horizontal-cylinder, document, cloud, person, table',
    '`none`, `end` (default) or `both`', 'top, right, bottom or left', 'Edges take no stroke', '`direction`', '`down`', 'keep the order of `nodes`',
    '`section`', '32 units of padding', '640 × 420', '`created` maps each ref',
    '#ebe4ff', '#d9f8e5', '#fff0c4', '#16171a', '#70776e', '`#rrggbb`', 'no captions or helper text',
    '`remove`', 'repoint the old connector',
    'Before saying it is done, `view_object` on any node or on its section', 'the whole diagram as the canvas draws it',
    'crossing connectors', 'clipped labels', 'clashing colours', 'look again', 'every connector\'s ends',
  ]) expect(guide.content, phrase).toContain(phrase);
  expect(guide.content).not.toContain('cannot show a diagram');
  expect(guide.content.length).toBeLessThan(4200);
});

test('the images guide sends a flowchart of connected shapes to the diagrams guide', async () => {
  expect((await readGuide('images'))!.content).toContain('A flowchart of connected shapes on the board is not a picture: follow the `diagrams` guide.');
});

test('the guides teach winner-only celebrations and gentle commiseration', async () => {
  const html = (await readGuide('html-apps'))!.content;
  for (const phrase of ['frames.celebrate()', 'frames.rain()', 'only the action that decides the winner', 'Never fire effects from shared.onChange']) expect(html).toContain(phrase);
  const voice = (await readGuide('voice'))!.content;
  for (const phrase of ['`celebrate`', '`commiserate`', 'never rain on someone', 'offer help']) expect(voice).toContain(phrase);
});
