import { afterEach, beforeEach, expect, test } from 'vitest';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { checkDiagram, diagramRequest, existingWork } from '../docs/reviews/rs-01/diagram-check.mjs';
import { cleanup, object, project } from './helpers';

/** The RS-01 scenario for a flowchart on a board that already has work, checked here against what the real write tools produce. */
let folder: string;
let store: ProjectStore;
beforeEach(async () => {
  folder = await project('Diagram check ');
  store = await ProjectStore.open(folder);
  await store.change({ id: 'seed', commands: existingWork.map(item => ({ type: 'create' as const,
    object: { ...object(item.id), content: { text: item.text }, geometry: { x: item.x, y: item.y, width: 240, height: 180, rotation: 0 } } })) });
});
afterEach(async () => { await store.idle(); await cleanup(folder); });

async function call(tool: string, args: object) {
  const reply = await callAgentTool(store, 'Planner', { requestId: 'r' + Math.random().toString(36).slice(2), tool, arguments: { basedOn: store.read().revision, ...args } });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body as { created: Record<string, string>; connectors: string[] };
}
const node = (ref: string, text: string, shape = 'rectangle') => ({ ref, text, shape });
const flowchart = (extra: { at?: { x: number; y: number }; section?: string } = {}) => call('create_diagram', {
  nodes: [node('start', 'Ticket arrives', 'pill'), node('triage', 'Triage'), node('urgent', 'Urgent?', 'diamond'), node('page', 'Page on-call'), node('queue', 'Add to queue'), node('done', 'Resolve and reply', 'pill')],
  edges: [{ from: 'start', to: 'triage' }, { from: 'triage', to: 'urgent' }, { from: 'urgent', to: 'page', label: 'Yes' }, { from: 'urgent', to: 'queue', label: 'No' }, { from: 'page', to: 'done' }, { from: 'queue', to: 'done' }],
  ...extra,
});

test('asks for a flowchart of about six steps with one decision, naming the mention the bench addresses', () => {
  expect(diagramRequest).toBe('@Claude Code draw a flowchart of this process on the board: a support ticket arrives, support triages it, and if it is urgent it pages the on-call engineer, otherwise it joins the queue; then it is resolved and the customer gets a reply.');
  expect(existingWork.map(item => item.id)).toEqual(['backlog', 'owners', 'sla', 'retro', 'links']);
});

test('passes a diagram the default placement put beside the existing work, joined and labelled', async () => {
  await flowchart();
  expect(checkDiagram(store.read())).toEqual({ ok: true, detail: '6 nodes, 6 connectors, decision "Urgent?", clear of 5 existing objects' });
});

test('passes the same diagram in a new section placed under the existing notes', async () => {
  await flowchart({ at: { x: 100, y: 600 }, section: 'Support tickets' });
  expect(checkDiagram(store.read()).ok).toBe(true);
});

test('fails a diagram placed on top of an existing note', async () => {
  await flowchart({ at: { x: 100, y: 100 } });
  expect(checkDiagram(store.read())).toMatchObject({ ok: false, detail: expect.stringContaining('"Ticket arrives" overlaps existing object "backlog"') });
});

test('fails an object that is not joined to the rest of the diagram', async () => {
  await flowchart();
  await call('add_objects', { objects: [{ type: 'shape', text: 'Orphan', x: 4000, y: 40 }] });
  expect(checkDiagram(store.read())).toEqual({ ok: false, detail: 'not connected to "Ticket arrives": "Orphan"' });
});

test('fails a decision whose edges carry no label', async () => {
  await call('create_diagram', {
    nodes: [node('a', 'Ticket arrives'), node('b', 'Triage'), node('c', 'Urgent?', 'diamond'), node('d', 'Page on-call'), node('e', 'Add to queue')],
    edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }, { from: 'c', to: 'e' }],
  });
  expect(checkDiagram(store.read())).toEqual({ ok: false, detail: 'the edges out of "Urgent?" need labels' });
});

test('fails a chain with no decision', async () => {
  await call('create_diagram', {
    nodes: ['A', 'B', 'C', 'D', 'E'].map(text => node(text, text)),
    edges: [{ from: 'A', to: 'B' }, { from: 'B', to: 'C' }, { from: 'C', to: 'D' }, { from: 'D', to: 'E' }],
  });
  expect(checkDiagram(store.read())).toEqual({ ok: false, detail: 'no node has two edges out, so there is no decision' });
});

test('fails a diagram with too few nodes and a node with no text', async () => {
  await call('create_diagram', { nodes: [node('a', 'Start'), node('b', '')], edges: [{ from: 'a', to: 'b' }] });
  expect(checkDiagram(store.read())).toEqual({ ok: false, detail: 'found 2 nodes, need at least 5; 1 node has no text; no node has two edges out, so there is no decision' });
});

test('fails two new nodes drawn over each other', async () => {
  await call('add_objects', {
    objects: [{ ref: 'a', type: 'shape', text: 'Ticket arrives', x: 3000, y: 40 }, { ref: 'b', type: 'shape', text: 'Triage', x: 3100, y: 80 }],
    connectors: [{ from: 'a', to: 'b' }],
  });
  expect(checkDiagram(store.read()).detail).toContain('"Ticket arrives" overlaps "Triage"');
});

test('fails when the agent moved or removed what was on the board', async () => {
  await flowchart();
  await call('update_objects', { objects: [{ id: 'backlog', x: 120 }], remove: ['links'] });
  expect(checkDiagram(store.read())).toMatchObject({ ok: false, detail: 'existing object "backlog" was changed or removed; existing object "links" was changed or removed' });
});

test('lays the six-step flowchart out in the 1,488 by 408 box the guide promises, 80 units right of the existing work', async () => {
  await flowchart();
  const added = store.read().objects.filter(item => !existingWork.some(old => old.id === item.id));
  const left = Math.min(...added.map(item => item.geometry.x)), top = Math.min(...added.map(item => item.geometry.y));
  expect({ left, top, width: Math.max(...added.map(item => item.geometry.x + item.geometry.width)) - left, height: Math.max(...added.map(item => item.geometry.y + item.geometry.height)) - top })
    .toEqual({ left: 1020, top: 40, width: 1488, height: 408 });
});
