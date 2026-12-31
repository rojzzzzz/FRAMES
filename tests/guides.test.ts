import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { callAgentTool } from '../src/server/agent';
import { guideLocations, installGuides, listGuides, readGuide } from '../src/server/guides';
import { mentionPayload } from '../src/server/mention-context';
import { mentionPrompt } from '../src/server/mention-prompt';
import { ProjectStore } from '../src/server/store';
import { must, cleanup, object, project  } from './helpers';

/** The instruction part of a mention prompt on a board discussion was this long before guides existed. */
const INSTRUCTIONS_BEFORE_GUIDES = 2166;

const sample = (name: string, description: string, body = 'Body.') => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`;

test('read_guide teaches agents to annotate photos with readable colours and text boxes', async () => {
  const folder = await project('Photo guide ');
  const store = await ProjectStore.open(folder);
  try {
    const result = await callAgentTool(store, 'Annotator', { requestId: 'images-guide', tool: 'read_guide', arguments: { name: 'images' } });
    expect(result.status).toBe(200);
    const content = (result.body as { content: string }).content;
    for (const phrase of ['view_object', 'bright colour', 'opaque backdrop', 'light and dark', 'grow vertically', 'read_objects']) expect(content, phrase).toContain(phrase);
  } finally { await store.idle(); await cleanup(folder); }
});

test('the voice guide example creates a linked verdict that survives an emoji replacement and reopening', async () => {
  const folder = await project('Voice verdict ');
  let store = await ProjectStore.open(folder);
  try {
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: { ...object('square', 'shape'), geometry: { x: 100, y: 100, width: 180, height: 180, rotation: 0 } } },
      { type: 'create', object: { ...object('human-sticker', 'sticker'), content: { text: '❤️' } } },
    ] });
    const human = store.read().objects.find(item => item.id === 'human-sticker');
    const call = (requestId: string, tool: string, args: Record<string, unknown>) => callAgentTool(store, 'Claude Code', { requestId, taskId: 'ask', tool, arguments: args });
    const guide = await call('guide', 'read_guide', { name: 'voice' });
    const example = /```json\r?\n([\s\S]*?)\r?\n```/.exec((guide.body as { content: string }).content)?.[1];
    const created = await call('verdict', 'apply_changes', { basedOn: store.revision, commands: [JSON.parse(must(example, 'voice example'))] });
    expect(created.status).toBe(200);
    const identity = await call('identity', 'board_info', {});
    const participantId = (identity.body as { you: { participantId: string } }).you.participantId;
    const first = await call('read', 'read_objects', { ids: ['verdict-UNIQUE_ID'] });
    expect(first.body).toMatchObject({ items: [{ type: 'sticker', content: { text: '👍', verdictFor: 'square' }, geometry: { x: 248, y: 68, width: 64, height: 64, rotation: 0 }, provenance: { createdBy: participantId } }] });
    expect((await call('replace', 'update_objects', { basedOn: store.revision, objects: [{ id: 'verdict-UNIQUE_ID', text: '🎉' }] })).status).toBe(200);
    await store.idle();
    store = await ProjectStore.open(folder);
    const reread = await call('reread', 'read_objects', { ids: ['verdict-UNIQUE_ID', 'human-sticker'] });
    expect(reread.body).toMatchObject({ items: [
      { id: 'verdict-UNIQUE_ID', content: { text: '🎉', verdictFor: 'square' }, provenance: { createdBy: participantId, updatedBy: participantId } },
      human,
    ] });
    expect(store.read().objects.filter(item => item.type === 'sticker')).toHaveLength(2);
  } finally { await store.idle(); await cleanup(folder); }
});

test('read_guide supplies the voice and safe sticker-verdict workflow to every agent', async () => {
  const folder = await project('Voice guide ');
  const store = await ProjectStore.open(folder);
  try {
    const result = await callAgentTool(store, 'Other Agent', { requestId: 'voice', tool: 'read_guide', arguments: { name: 'voice' } });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ name: 'voice', description: 'Use when answering a discussion or giving a simple verdict with a sticker.' });
    const content = (result.body as { content: string }).content;
    for (const phrase of [
      'warm and playful', 'running jokes', "Never joke at the expense of someone's work",
      'something failed', 'project files', 'requester is serious', "requester's language",
      'only when asked or clearly the best answer', 'read_objects', 'board_info',
      'provenance.createdBy', 'you.participantId', 'content.verdictFor', 'Never change a human sticker',
      '64 × 64', 'x + width - 32', 'y - 32', 'rotation', 'parent',
      'update_objects', 'apply_changes', 'basedOn', 'taskId', '[👍](frames:STICKER_ID)',
      'No sentence, caption or confirmation',
    ]) expect(content, phrase).toContain(phrase);
  } finally { await store.idle(); await cleanup(folder); }
});
async function source(folder: string, guides: Record<string, string>) {
  const root = join(folder, 'source');
  for (const [name, text] of Object.entries(guides)) { await mkdir(join(root, name), { recursive: true }); await writeFile(join(root, name, 'SKILL.md'), text); }
  return root;
}

test('FRAMES ships a large-documents guide with a name and one-line description', async () => {
  const guides = await listGuides();
  expect(guides.map(guide => guide.name)).toContain('large-documents');
  for (const guide of guides) expect(guide.description).toMatch(/^[^\n]+$/);
  const guide = await readGuide('large-documents');
  expect(guide?.content).toContain('search_document');
  expect(guide?.content).toContain('read_document');
  expect(guide?.content).toContain('edit_document');
  expect(guide?.content).not.toContain('description:');
});

test('a guide whose frontmatter name differs from its folder is not listed', async () => {
  const folder = await project('Guides bad ');
  try {
    const root = await source(folder, { good: sample('good', 'A good one.'), bad: sample('other', 'Wrong name.'), nofront: 'Just text.' });
    expect(await listGuides(root)).toEqual([{ name: 'good', description: 'A good one.' }]);
    expect(await readGuide('bad', root)).toBeUndefined();
    expect(await readGuide('../good', root)).toBeUndefined();
  } finally { await cleanup(folder); }
});

test('guides are copied into .frames as skills with a plugin manifest and an AGENTS.md, replacing stale copies and leaving the project files alone', async () => {
  const folder = await project('Guides install ');
  try {
    const root = await source(folder, { alpha: sample('alpha', 'Open for alpha work.') });
    await writeFile(join(folder, 'AGENTS.md'), 'mine');
    await writeFile(join(folder, 'CLAUDE.md'), 'mine too');
    await mkdir(join(folder, '.frames', 'guides', 'skills', 'stale'), { recursive: true });
    await writeFile(join(folder, '.frames', 'guides', 'skills', 'stale', 'SKILL.md'), 'old');
    await installGuides(folder, root);
    await installGuides(folder, root);
    const { plugin, skills } = guideLocations(folder);
    expect(await readdir(skills)).toEqual(['alpha']);
    expect(await readFile(join(skills, 'alpha', 'SKILL.md'), 'utf8')).toBe(sample('alpha', 'Open for alpha work.'));
    expect(JSON.parse(await readFile(join(plugin, '.claude-plugin', 'plugin.json'), 'utf8'))).toMatchObject({ name: 'frames-guides' });
    const instructions = await readFile(join(folder, '.frames', 'AGENTS.md'), 'utf8');
    expect(instructions).toContain('read_guide');
    expect(instructions).toContain('alpha');
    expect(instructions).toContain('Open for alpha work.');
    expect(await readFile(join(folder, 'AGENTS.md'), 'utf8')).toBe('mine');
    expect(await readFile(join(folder, 'CLAUDE.md'), 'utf8')).toBe('mine too');
    expect((await readdir(folder)).sort()).toEqual(['.frames', 'AGENTS.md', 'CLAUDE.md', 'source']);
    expect(await readFile(join(folder, '.frames', '.gitignore'), 'utf8').then(text => text.split(/\r?\n/))).toEqual(expect.arrayContaining(['guides/', 'AGENTS.md']));
  } finally { await cleanup(folder); }
});

test('read_guide lists the guides without a name, opens one by name and names the choices for an unknown one', async () => {
  const folder = await project('Guides tool ');
  const store = await ProjectStore.open(folder);
  try {
    const call = (args: unknown) => callAgentTool(store, 'Planner', { requestId: 'r' + Math.random().toString(36).slice(2), tool: 'read_guide', arguments: args });
    const listed = await call({});
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({ guides: expect.arrayContaining([{ name: 'large-documents', description: expect.any(String) }]) });
    const opened = await call({ name: 'large-documents' });
    expect(opened.body).toMatchObject({ name: 'large-documents', content: expect.stringContaining('search_document') });
    expect(listed.body).toMatchObject({ guides: expect.arrayContaining([
      { name: 'html-apps', description: 'Use when building an interactive HTML app on the board.' },
    ]) });
    const appGuide = await call({ name: 'html-apps' });
    expect(appGuide.status).toBe(200);
    expect(appGuide.body).toMatchObject({ name: 'html-apps', content: expect.stringContaining('name: "timer.html"') });
    const missing = await call({ name: 'nope' });
    expect(missing.status).toBe(404);
    expect(missing.body).toMatchObject({ error: { code: 'not_found', details: { guides: expect.arrayContaining(['large-documents']) } } });
    expect((await call({ name: 5 })).status).toBe(400);
    expect((await call({ other: 1 })).status).toBe(400);
  } finally { await store.idle(); await cleanup(folder); }
});

test('the mention prompt lists each guide by name and one line, and is shorter than before guides', async () => {
  const folder = await project('Guides prompt ');
  const store = await ProjectStore.open(folder);
  try {
    await store.change({ id: 'seed', commands: [
      { type: 'create', object: object('origin') },
      { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: 'Hello', mentions: [] } } },
    ] });
    const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Chatgpt' });
    const guides = await listGuides();
    const prompt = mentionPrompt({ ...payload, origin: null }, guides, 'message', undefined, true, { imageGeneration: true, peers: [{ name: 'Claude', imageGeneration: false }] });
    for (const guide of guides) expect(prompt).toContain(`${guide.name}: ${guide.description}`);
    expect(prompt).toContain('read_guide');
    expect(must(prompt.split('<frames-context>')[0], 'prompt.split(\'<frames-context>\')[0]').length).toBeLessThan(INSTRUCTIONS_BEFORE_GUIDES);
    // The workflow itself lives in the guide.
    expect(prompt).not.toContain('read_document to read just that range');
    for (const word of ['search_document', 'read_document', 'nextOffset']) expect(prompt).not.toContain(word);
    expect(prompt).toContain('basedOn');
  } finally { await store.idle(); await cleanup(folder); }
});

test('FRAMES ships an images guide that says how to attach a picture to a document', async () => {
  expect((await listGuides()).map(guide => guide.name)).toContain('images');
  const guide = await readGuide('images');
  expect(guide?.content).toMatch(/attach_asset[\s\S]*objectId[\s\S]*edit_document/);
  // Agents must not promise a handoff the limit will stop.
  expect(guide?.content).toContain('When `request.handoffs` is 2, do what you can and tell the person which agent to ask and what to request.');
});

test('read_guide lists the diagrams guide with its one line and opens it by name', async () => {
  const folder = await project('Guides diagrams ');
  const store = await ProjectStore.open(folder);
  try {
    const call = (args: unknown) => callAgentTool(store, 'Planner', { requestId: 'r' + Math.random().toString(36).slice(2), tool: 'read_guide', arguments: args });
    expect((await call({})).body).toMatchObject({ guides: expect.arrayContaining([
      { name: 'diagrams', description: 'Use when drawing a flowchart or diagram on the board with create_diagram.' },
    ]) });
    const opened = await call({ name: 'diagrams' });
    expect(opened.status).toBe(200);
    expect(opened.body).toMatchObject({ name: 'diagrams', content: expect.stringContaining('## Find free space') });
  } finally { await store.idle(); await cleanup(folder); }
});
