import { expect, test } from 'vitest';
import { MENTION_LIMITS, mentionPayload } from '../src/server/mention-context';
import { ProjectStore } from '../src/server/store';
import { agentId, callAgentTool } from '../src/server/agent';
import { listGuides, readGuide } from '../src/server/guides';
import { mentionPrompt, standingMentionRules } from '../src/server/mention-prompt';
import { boardActivity } from '../src/server/agent-activity';
import { must, cleanup, object, project  } from './helpers';

async function withBoard(run: (store: ProjectStore) => Promise<void>) {
  const folder = await project('Mentions ');
  const store = await ProjectStore.open(folder);
  try { await run(store); } finally { await store.idle(); await cleanup(folder); }
}

const note = (id: string, text: string, x = 100) => ({ ...object(id), content: { text }, geometry: { x, y: 100, width: 240, height: 180, rotation: 0 } });

test.each(['Claude Code', 'Codex', 'Other Agent'])('the %s mention teaches the voice and sticker exception in both prompt modes', async agentName => withBoard(async store => {
  await store.change({ id: 'seed', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'ask', text: 'Is this good?', mentions: [] } } }] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName });
  for (const instructions of [mentionPrompt(payload), standingMentionRules + '\n' + mentionPrompt(payload, [], 'system')]) {
    expect(instructions).toContain('Be warm and playful; follow the voice guide.');
    expect(instructions).toContain('For a simple verdict on an object, read the voice guide, place a sticker and reply only with its linked emoji.');
    expect(instructions).toContain('Create images only when asked or clearly the best answer.');
    expect(instructions).toContain('Read needed project files with native tools and project guidance; change them only on explicit request.');
  }
}));

test('agents are taught to link named board objects in replies in both prompt modes', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'ask', text: '@Codex find the plan', mentions: [] } } }] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' });
  for (const instructions of [mentionPrompt(payload), standingMentionRules + '\n' + mentionPrompt(payload, [], 'system')]) {
    expect(instructions).toContain('Link every board object you name in your reply as [label](frames:OBJECT_ID), using its actual ID');
    expect(instructions).toContain('[Launch plan](frames:object-plan)');
  }
}));

test('a follow-up carries current objects created earlier in its discussion, without selection or unrelated work', async () => withBoard(async store => {
  await store.change({ id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'first', text: '@Codex draw a body', mentions: [] } } }] });
  await callAgentTool(store, 'Codex', { requestId: 'draw', taskId: 'first', tool: 'add_objects', arguments: { basedOn: store.revision, objects: [{ type: 'shape', name: 'Body', x: 100, y: 200 }] } });
  await callAgentTool(store, 'Codex', { requestId: 'unrelated', taskId: 'elsewhere', tool: 'add_objects', arguments: { basedOn: store.revision, objects: [{ type: 'note', text: 'Unrelated work', x: 900, y: 200 }] } });
  await store.change({ id: 'follow', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'second', text: '@Codex point to the heart', mentions: [], selection: [] } }] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'second', agentName: 'Codex' });
  expect(payload).toMatchObject({ priorObjects: { items: [{ name: 'Body', geometry: { x: 100, y: 200 } }], omitted: [], truncated: false } });
  expect(JSON.stringify(payload)).not.toContain('Unrelated work');
  expect(payload.selection.items).toEqual([]);
}));

test('prior objects are bounded, current, deduplicated and limited to earlier requests in the discussion', async () => withBoard(async store => {
  await store.change({ id: 'first-post', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'first', text: 'Create notes', mentions: [] } } }] });
  const created = await callAgentTool(store, 'Codex', { requestId: 'notes', taskId: 'first', tool: 'add_objects', arguments: {
    basedOn: store.revision, objects: [
      { type: 'note', ref: 'old', text: 'Older ' + 'x'.repeat(10000), x: 0, y: 0 },
      { type: 'note', ref: 'new', text: 'Newer ' + 'y'.repeat(10000), x: 300, y: 0 },
      { type: 'note', ref: 'removed', text: 'Removed note', x: 600, y: 0 },
    ],
  } });
  const ids = (created.body as { created: Record<string, string> }).created;
  await callAgentTool(store, 'Codex', { requestId: 'remove', tool: 'update_objects', arguments: { basedOn: store.revision, objects: [], remove: [ids['removed']] } });
  await store.change({ id: 'follow-post', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'follow', text: 'Annotate', mentions: [] } }] });
  await store.change({ id: 'future-post', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'future', text: 'Later request', mentions: [] } }] });
  await callAgentTool(store, 'Codex', { requestId: 'future-write', taskId: 'future', tool: 'add_objects', arguments: { basedOn: store.revision, objects: [{ type: 'note', text: 'Future work', x: 900, y: 0 }] } });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'follow', agentName: 'Codex' });
  expect(payload.priorObjects).toMatchObject({ items: [{ id: ids['new'] }], omitted: [{ id: ids['old'] }], truncated: true });
  expect(JSON.stringify(payload.priorObjects.items).length).toBeLessThanOrEqual(16000);
  expect(JSON.stringify(payload)).not.toContain('Removed note');
  expect(JSON.stringify(payload)).not.toContain('Future work');
  await store.change({ id: 'selected-post', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'selected', text: 'With selection', mentions: [], selection: [ids['new']!] } }] });
  const selected = await mentionPayload(store, { discussionId: 'thread', messageId: 'selected', agentName: 'Codex' });
  expect(selected.selection.items).toMatchObject([{ id: ids['new'] }]);
  expect(JSON.stringify(selected.priorObjects)).not.toContain(ids['new']);
}));

test('an object mention tells the agent to summarize in place and keep its reply about the board request', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: note('origin', 'Launch notes') },
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: '@Codex Resume esto', mentions: [] } } },
  ] });
  const prompt = mentionPrompt(await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' }));
  expect(prompt).toMatch(/update_objects with origin\.id.*summarize the origin in place/);
  expect(prompt).toContain('Only create a separate object when requested or when the requested output needs a distinct object');
  expect(prompt).toContain('Use only the board tools when board content is enough to complete the request');
  expect(prompt).toContain('Report a tool limitation only if it prevented part of the requested work');
  expect(prompt).toContain('follow `next` only as far as you need');
  expect(prompt).toContain('view_object shows images, documents and diagrams with a board coordinate mapping');
  expect(prompt).toContain('priorObjects created earlier in this discussion (newest first)');
}));

test('a mention on one note sends that note, the request and a one-line hint, and no other bodies', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: note('origin', 'Ship the beta') },
    { type: 'create', object: note('other', 'Unrelated secret plan', 600) },
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: 'Explain this', mentions: [] } } },
  ] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Claude Code' });
  expect(payload.request).toMatchObject({ id: 'ask', taskId: 'ask', text: 'Explain this', from: 'Host', agent: 'Claude Code' });
  expect(payload.origin).toMatchObject({ id: 'origin', content: { text: 'Ship the beta' } });
  expect(payload.selection).toEqual({ items: [], omitted: [], truncated: false });
  expect(payload.attachments).toEqual({ items: [], omitted: [], truncated: false });
  expect(payload.board.hint).toBe('rev 1 · 2 objects · 0 sections');
  expect(JSON.stringify(payload)).not.toContain('Unrelated secret plan');
}));

test('a selection over the budget sends bodies within it and lists the rest as outline entries', async () => withBoard(async store => {
  const ids = Array.from({ length: 40 }, (_, i) => `picked-${i}`);
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: note('origin', 'Origin') },
    ...ids.map((id, i) => ({ type: 'create' as const, object: note(id, `Picked ${i} ` + 'x'.repeat(1000)) })),
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: 'Compare these', mentions: [], selection: ids } } },
  ] });
  expect(must(must(store.read().discussions[0], 'store.read().discussions[0]').messages[0], 'nested array entry').selection).toEqual(ids);
  const { selection } = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' });
  expect(selection.truncated).toBe(true);
  expect(selection.items.length).toBeGreaterThan(0);
  expect(JSON.stringify(selection.items).length).toBeLessThanOrEqual(MENTION_LIMITS.selectionChars);
  expect([...selection.items.map(item => (item as { id: string }).id), ...selection.omitted.map(entry => entry.id)]).toEqual(ids);
  expect(selection.omitted[0]).toEqual({ id: ids[selection.items.length], type: 'note', title: expect.stringMatching(/^Picked/), parent: null });
}));

test('a selection can name only board objects, never host files', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [{ type: 'create', object: note('origin', 'Origin') }] });
  await expect(store.change({ id: 'bad', commands: [
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: 'Read this', mentions: [], selection: [String.raw`C:\Users\host\secret.txt`] } } },
  ] })).rejects.toThrow(/selection/i);
  await expect(store.change({ id: 'bad-relative', commands: [
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: 'Read this', mentions: [], selection: ['../secret.md'] } } },
  ] })).rejects.toThrow(/selection/i);
}));

async function attachMarkdown(store: ProjectStore, name: string, text: string) {
  const reply = await callAgentTool(store, 'Writer', { requestId: `attach-${name}`, tool: 'attach_asset', arguments: { basedOn: store.revision, name, text } });
  return (reply.body as { objectId: string }).objectId;
}

test('an attached Markdown artifact arrives with its source, capped and listed past the attachment limit', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [{ type: 'create', object: note('origin', 'Origin') }] });
  const docs: string[] = [];
  for (let i = 0; i <= MENTION_LIMITS.attachments; i++) docs.push(await attachMarkdown(store, `notes-${i}.md`, `# Notes ${i}\n` + 'y'.repeat(i === 0 ? MENTION_LIMITS.attachmentChars + 50 : 10)));
  await store.change({ id: 'ask', commands: [
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: 'Summarize', mentions: [], selection: docs } } },
  ] });
  const { attachments, selection } = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' });
  expect(selection.items).toEqual([]);
  const items = attachments.items as { id: string; source: string; truncated?: boolean }[];
  expect(items.map(item => item.id)).toEqual(docs.slice(0, MENTION_LIMITS.attachments));
  expect(items[0]).toMatchObject({ truncated: true });
  expect(must(items[0], 'items[0]').source).toHaveLength(MENTION_LIMITS.attachmentChars);
  expect(must(items[1], 'items[1]').source).toBe('# Notes 1\n' + 'y'.repeat(10));
  expect(attachments).toMatchObject({ truncated: true, omitted: [{ id: docs.at(-1), type: 'document' }] });
}));

test('on a large board the hint stays capped and every mention payload stays within its measured limit', async () => withBoard(async store => {
  const sections = Array.from({ length: 30 }, (_, i) => ({ ...object(`section-${i}`, 'section'), content: { text: `Section ${i} with a deliberately long title that overflows` } }));
  const notes = Array.from({ length: 570 }, (_, i) => note(`note-${i}`, `Note ${i} ` + 'z'.repeat(400)));
  const all = [...sections, ...notes].map(item => ({ type: 'create' as const, object: item }));
  await store.change({ id: 'seed-1', commands: all.slice(0, 300) });
  await store.change({ id: 'seed-2', commands: all.slice(300) });
  const sizes: number[] = [];
  for (let i = 0; i < 3; i++) {
    const selection = notes.slice(i * 100 + 1, i * 100 + 101).map(item => item.id);
    await store.change({ id: `ask-${i}`, commands: [i === 0
      ? { type: 'discuss', discussion: { id: 'thread', objectId: 'note-0', message: { id: `ask-${i}`, text: 'Group these', mentions: [], selection } } }
      : { type: 'reply', discussionId: 'thread', message: { id: `ask-${i}`, text: 'And these', mentions: [], selection } }] });
    const payload = await mentionPayload(store, { discussionId: 'thread', messageId: `ask-${i}`, agentName: 'Codex' });
    expect(payload.board.hint).toBe(`rev ${3 + i} · 600 objects · 30 sections: Section 0 with a deliberately lo, Section 1 with a deliberately lo, Section 2 with a deliberately lo, Section 3 with a deliberately lo, … +26 more`);
    expect(payload.board.hint.length).toBeLessThanOrEqual(240);
    expect(payload.selection.truncated).toBe(true);
    sizes.push(JSON.stringify(payload).length);
  }
  // Repeated mentions do not grow: each carries only its own origin, selection, attachments and hint.
  expect(Math.max(...sizes)).toBeLessThanOrEqual(MENTION_LIMITS.payloadChars);
  expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(200);
}));

test('a document origin is capped like an attachment', async () => withBoard(async store => {
  const doc = await attachMarkdown(store, 'long.md', 'w'.repeat(MENTION_LIMITS.attachmentChars * 3));
  await store.change({ id: 'ask', commands: [
    { type: 'discuss', discussion: { id: 'thread', objectId: doc, message: { id: 'ask', text: 'Summarize', mentions: [] } } },
  ] });
  const { origin } = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' });
  expect(origin).toMatchObject({ id: doc, truncated: true, source: 'w'.repeat(MENTION_LIMITS.attachmentChars) });
}));

test('a mention whose sources escape to more than the payload limit sheds attachments and caps the origin to fit', async () => withBoard(async store => {
  // Every "<" is sent as <, so markup-heavy sources grow sixfold in the prompt.
  const markup = '<'.repeat(MENTION_LIMITS.attachmentChars);
  const origin = await attachMarkdown(store, 'origin.md', markup);
  const docs: string[] = [];
  for (let i = 0; i < MENTION_LIMITS.attachments; i++) docs.push(await attachMarkdown(store, `markup-${i}.md`, markup));
  await store.change({ id: 'ask', commands: [
    { type: 'discuss', discussion: { id: 'thread', objectId: origin, message: { id: 'ask', text: 'Compare these', mentions: [], selection: docs } } },
  ] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' });
  const context = must(must(mentionPrompt(payload).split('<frames-context>\n')[1], 'mentionPrompt(payload).split(\'<frames-context>\\n\')[1]').split('\n</frames-context>')[0], 'mentionPrompt(payload).split(\'<frames-context>\\n\')[1].split(\'\\n</frames-context>\')[0]');
  expect(context.length).toBeLessThanOrEqual(MENTION_LIMITS.payloadChars);
  expect(payload.attachments).toMatchObject({ items: [], truncated: true });
  expect(payload.attachments.omitted.map(entry => entry.id)).toEqual(docs);
  expect(payload.origin).toMatchObject({ id: origin, truncated: true });
}));

test('mention instructions distinguish generating images from drawing charts or handing off photos', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: note('origin', 'Landing page') },
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: 'Add a hero image', mentions: [] } } },
  ] });
  const prompt = (agentName: string, imageGeneration: boolean, peerName: string) => mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName })
    .then(payload => mentionPrompt(payload, [], 'message', undefined, true, { imageGeneration, peers: [{ name: peerName, imageGeneration: !imageGeneration }] }));
  const codex = await prompt('Chatgpt', true, 'Claude'), claude = await prompt('Claude', false, 'Chatgpt');
  expect(codex).toContain('You can generate images');
  expect(codex).not.toContain('draw diagrams and charts');
  expect(claude).toContain('Draw a chart, or a diagram inside a document, as SVG or a rendered image (see the images guide)');
  expect(claude).toContain('For a photo or an illustration, hand off by mentioning @Chatgpt in your reply.');
  expect(claude).not.toContain('ask them to mention');
  expect(claude).not.toContain('cannot generate images');
  expect(claude).not.toContain('You can generate images');
}));



test('every agent is sent to create_diagram for a diagram on the board, and to SVG only for charts and diagrams inside a document', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: note('origin', 'Support process') },
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: 'Draw this as a flowchart', mentions: [] } } },
  ] });
  const guides = await listGuides();
  for (const agentName of ['Codex', 'Claude Code']) {
    const prompt = mentionPrompt(await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName }), guides);
    expect(prompt, agentName).toContain('- diagrams: Use when drawing a flowchart or diagram on the board with create_diagram.');
    expect(prompt, agentName).toContain('- images: Use when adding a picture or chart, or a diagram inside a document.');
    expect(prompt, agentName).not.toContain('as SVG written into the document');
  }
}));

test('system mention rules stay constant while all mention data stays in the user prompt', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [
    { type: 'create', object: note('unique-origin', 'Unique board body') },
    { type: 'discuss', discussion: { id: 'thread', objectId: 'unique-origin', message: { id: 'unique-task', text: 'Unique request text', mentions: [] } } },
  ] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'unique-task', agentName: 'Unique Agent' });
  const guide = { name: 'unique-guide', description: 'Unique guide description' };
  const prompt = mentionPrompt(payload, [guide], 'system');
  expect(standingMentionRules).toContain('taskId set to request.taskId on every call and basedOn set to the revision you last read (board.revision in this context)');
  expect(standingMentionRules).toContain('Respect tool denials and do not work around them.');
  expect(standingMentionRules).toContain('Answer directly in the requester\u2019s language');
  expect(prompt).not.toContain('Respect tool denials');
  for (const text of ['unique-task', 'Unique Agent', 'Unique board body', 'Unique request text', 'unique-guide', 'Unique guide description']) {
    expect(standingMentionRules).not.toContain(text);
    expect(prompt).toContain(text);
  }
  expect(prompt).toContain('"revision":1');
  expect(standingMentionRules).not.toContain(payload.board.title);
  expect(mentionPrompt(payload)).toContain('taskId "unique-task"');
}));

test('the voice guide teaches when to offer quick replies', async () => {
  const guide = await readGuide('voice');
  expect(guide?.content).toContain('When you ask the requester a question with a few clear answers, such as which direction to take, call `suggest_replies` with the mention’s `taskId` and up to 3 short options of a few words, for example Shorter, Punchier or More playful, and ask the question in your reply.');
  expect(guide?.content).toContain('Skip it for open questions and when you did the work.');
});

test('the payload tells an agent how many handoffs led to its request, only when agents handed it on', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'ask', text: '@Claude Code draw a lighthouse', mentions: [] } } }] });
  const answer = (id: string, taskId: string, by: string, text: string) => store.changeAgent(agentId(store.boardId, by), async () => ({ result: undefined, profile: { name: by, kind: 'agent' }, request: {
    id, taskId, commands: [{ type: 'reply', discussionId: 'thread', message: { id, text, mentions: [] } }],
  } }));
  await answer('one', 'ask', 'Claude Code', '@Codex, illustrate a lighthouse');
  await answer('two', 'one', 'Codex', '@Claude Code, caption it');
  const request = async (messageId: string, agentName: string) => (await mentionPayload(store, { discussionId: 'thread', messageId, agentName })).request;
  expect(await request('ask', 'Claude Code')).not.toHaveProperty('handoffs');
  expect(await request('one', 'Codex')).toMatchObject({ from: 'Claude Code', handoffs: 1 });
  expect(await request('two', 'Claude Code')).toMatchObject({ from: 'Codex', handoffs: 2 });
}));

test('a mention on a link card carries its address, title and kind of page', async () => withBoard(async store => {
  const link = { ...object('origin', 'link'), content: { text: 'Q3 plan', url: 'https://docs.google.com/spreadsheets/d/abc/edit', preview: { status: 'sign-in' as const, site: 'docs.google.com' } } };
  await store.change({ id: 'seed', commands: [{ type: 'create', object: link },
    { type: 'discuss', discussion: { id: 'thread', objectId: 'origin', message: { id: 'ask', text: '@Claude Code read this', mentions: [] } } }] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Claude Code' });

  expect(payload.origin).toMatchObject({ id: 'origin', type: 'link', url: 'https://docs.google.com/spreadsheets/d/abc/edit', title: 'Q3 plan', kind: 'Google Sheet' });
}));

const loop: [number, number][] = [[0, 0], [1000, 0], [1000, 600], [0, 600]];
const ask = (store: ProjectStore, objectIds: string[]) => store.change({ id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null,
  message: { id: 'ask', text: '@Codex what fits together?', mentions: [], area: { points: loop, objectIds } } } }] });

test('a mention with a circled area names what was inside and says how to see it, and nothing more about it', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [{ type: 'create', object: note('price', 'Price list') }, { type: 'create', object: note('wish', 'Monthly, please\nfrom a customer', 400) }] });
  await ask(store, ['price', 'wish', 'since-removed']);
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' });
  expect(payload.area).toEqual({ objects: [
    { id: 'price', type: 'note', title: 'Price list', parent: null }, { id: 'wish', type: 'note', title: 'Monthly, please', parent: null },
  ] });
  expect(payload.selection.items).toEqual([]);
  for (const instructions of [mentionPrompt(payload), standingMentionRules + '\n' + mentionPrompt(payload, [], 'system')]) {
    expect(instructions).toContain('The person circled part of the board: area.objects lists what is inside. Before answering, look at it with view_object and id "ask".');
  }
}));

test('a mention without a circled area says nothing about one', async () => withBoard(async store => {
  await store.change({ id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: null, message: { id: 'ask', text: '@Codex hello', mentions: [] } } }] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' });
  expect(payload).not.toHaveProperty('area');
  expect(mentionPrompt(payload)).not.toContain('circled');
}));

test('a circled area of hundreds of objects lists the first 100 and counts the rest', async () => withBoard(async store => {
  const ids = Array.from({ length: 103 }, (_, i) => `n${i}`);
  await store.change({ id: 'seed', commands: ids.map((id, i) => ({ type: 'create' as const, object: note(id, `Idea ${i}`) })) });
  await ask(store, ids);
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'ask', agentName: 'Codex' });
  expect(payload.area?.objects).toHaveLength(100);
  expect(payload.area?.more).toBe(3);
}));

test('an agent looking at a circled area says so on its request', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [{ type: 'create', object: note('price', 'Price list') }] });
  await ask(store, ['price']);
  expect(boardActivity(store.read(), { tool: 'view_object', arguments: { id: 'ask' } })).toBe('Looking at the circled area…');
  expect(boardActivity(store.read(), { tool: 'view_object', arguments: { id: 'price' } })).toBe('Looking at Price list…');
}));

test('a reply about a circled message carries its area, so the agent can still look', async () => withBoard(async store => {
  await store.change({ id: 'seed', commands: [{ type: 'create', object: note('price', 'Price list') }] });
  await ask(store, ['price']);
  await store.change({ id: 'replies', commands: [
    { type: 'reply', discussionId: 'thread', message: { id: 'first', text: 'Good question', mentions: [], replyTo: 'ask' } },
    { type: 'reply', discussionId: 'thread', message: { id: 'follow', text: '@Codex and now?', mentions: [], replyTo: 'first' } },
  ] });
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'follow', agentName: 'Codex' });
  expect(payload.area).toEqual({ message: 'ask', objects: [{ id: 'price', type: 'note', title: 'Price list', parent: null }] });
  for (const instructions of [mentionPrompt(payload), standingMentionRules + '\n' + mentionPrompt(payload, [], 'system')]) {
    expect(instructions).toContain('Earlier in this reply chain, someone circled part of the board: area.objects lists what is inside, and view_object with id "ask" shows it.');
    expect(instructions).not.toContain('The person circled part of the board');
  }
}));
