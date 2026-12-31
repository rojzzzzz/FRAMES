import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BoardError } from '../src/domain/board';
import { agentId, callAgentTool } from '../src/server/agent';
import { AgentSessions, connectAgents, type AgentAdapter } from '../src/server/agent-sessions';
import { waitForVisualCleanup } from '../src/server/agent-visual';
import { mentionPayload } from '../src/server/mention-context';
import { ProjectStore } from '../src/server/store';
import { cleanup, object, project } from './helpers';

let folder: string, store: ProjectStore;
beforeEach(async () => {
  folder = await project('Peek ');
  store = await ProjectStore.open(folder);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await store.idle();
  await waitForVisualCleanup();
  await cleanup(folder);
}, 60_000);

/** Any write to a frozen object throws, so a path that runs on a frozen board changed nothing in it. */
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  for (const item of Object.values(value)) deepFreeze(item);
  return Object.freeze(value);
}

/** A board with something for every read tool: notes in a section, a Markdown card and a thread that circled and selected them. */
async function seed() {
  const codex = agentId(store.boardId, 'Codex');
  await store.changeAgent(codex, async () => ({ result: undefined, profile: { name: 'Codex', kind: 'agent' }, request: { id: 'join-codex', commands: [
    { type: 'create', object: { ...object('plan', 'section'), geometry: { x: 0, y: 0, width: 800, height: 600, rotation: 0 } } },
    { type: 'create', object: { ...object('ship', 'note'), parent: 'plan', content: { text: 'Ship the report' } } },
  ] } }));
  const attached = await callAgentTool(store, 'Codex', { requestId: 'notes', tool: 'attach_asset', arguments: { basedOn: store.revision, name: 'notes.md', text: '# Notes\n\nShip on Friday.' } });
  expect(attached.status).toBe(200);
  const documentId = store.read().objects.find(item => item.type === 'document')!.id;
  await store.change({ id: 'ask', commands: [{ type: 'discuss', discussion: { id: 'thread', objectId: 'plan', message: {
    id: 'question', text: 'What ships?', mentions: [codex], selection: [documentId],
    area: { points: [[0, 0], [500, 0], [500, 500]], objectIds: ['ship'] },
  } } }] });
  return documentId;
}

const reads = (documentId: string): [string, Record<string, unknown>][] => [
  ['board_info', {}],
  ['board_outline', {}],
  ['read_objects', { ids: ['plan', 'ship', documentId] }],
  ['search_board', { query: 'ship' }],
  ['read_document', { id: documentId }],
  ['search_document', { id: documentId, query: 'friday' }],
];

async function runReads(documentId: string) {
  for (const [tool, args] of reads(documentId)) {
    const reply = await callAgentTool(store, 'Codex', { requestId: tool, tool, arguments: args });
    expect(reply.status, `${tool}: ${JSON.stringify(reply.body)}`).toBe(200);
  }
}

it('answers every read tool and builds the mention context without copying the board', async () => {
  const documentId = await seed();
  const copies = vi.spyOn(store, 'read');

  await runReads(documentId);
  await mentionPayload(store, { discussionId: 'thread', messageId: 'question', agentName: 'Codex' });

  expect(copies).not.toHaveBeenCalled();
});

it('changes nothing in the shared board while reading it, looking at it and writing to it', async () => {
  const documentId = await seed();
  const shared = deepFreeze(store.peek()), before = JSON.stringify(shared);

  await runReads(documentId);
  // A note, a circled area and a document card: the last is drawn from its file.
  for (const id of ['ship', 'question', documentId]) {
    const seen = await callAgentTool(store, 'Codex', { requestId: 'look-' + id, tool: 'view_object', arguments: { id } });
    expect(seen.status, JSON.stringify(seen.body)).toBe(200);
  }
  const payload = await mentionPayload(store, { discussionId: 'thread', messageId: 'question', agentName: 'Codex' });
  expect(payload.request.text).toBe('What ships?');
  const written = await callAgentTool(store, 'Codex', { requestId: 'add', tool: 'add_objects', arguments: { basedOn: store.revision, objects: [{ type: 'note', text: 'Findings', x: 900, y: 0 }] } });
  expect(written.status, JSON.stringify(written.body)).toBe(200);

  // The write made a new board and left the one that was read as it was.
  expect(store.peek()).not.toBe(shared);
  expect(JSON.stringify(shared)).toBe(before);
  expect(store.peek().objects.map(item => item.content.text)).toContain('Findings');
}, 60_000);

it('tells an agent the newest revision when the board refuses its write as stale', async () => {
  await seed();
  const revision = store.revision;
  // The agent tools hold most stale writes as conflicts; this is the answer when the board itself refuses one.
  vi.spyOn(store, 'changeAgent').mockRejectedValue(new BoardError('This field has newer changes. Reload to keep them.', 409));

  const reply = await callAgentTool(store, 'Codex', { requestId: 'late', tool: 'update_objects', arguments: { basedOn: revision, objects: [{ id: 'ship', text: 'Ship tomorrow' }] } });

  expect(reply).toMatchObject({ status: 409, body: { error: { code: 'stale', message: 'This field has newer changes. Reload to keep them.', details: { revision } } } });
});

it('does not copy the board to say what a working agent is doing, and lets it start a debate on the shared board', async () => {
  let copies = -1, started: unknown;
  const adapter: AgentAdapter = { async open() { return { async run(payload, context) {
    if ('debate' in (payload as object)) return { status: 'completed', explanation: '' };
    const read = vi.spyOn(store, 'read');
    await context.call('read_objects', { ids: ['ship'] });
    copies = read.mock.calls.length;
    read.mockRestore();
    deepFreeze(store.peek());
    started = await context.call('start_debate', { taskId: context.taskId, question: 'Friday or Monday?', tone: 'joke' });
    return { status: 'completed', explanation: 'Started.' };
  } }; } };
  await seed();
  const sessions = new AgentSessions(store, connectAgents({ Codex: adapter }));
  await sessions.connect();

  const codex = agentId(store.boardId, 'Codex');
  const saved = await store.change({ id: 'mention', commands: [{ type: 'reply', discussionId: 'thread', message: { id: 'argue', text: '@Codex can you argue whether Friday or Monday is better?', mentions: [codex] } }] });
  await sessions.dispatchMentions(saved.createdMessages);
  await sessions.idle();

  expect(copies).toBe(0);
  expect(started).toMatchObject({ status: 200, body: { started: true } });
});
