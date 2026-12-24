import { afterEach, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { ProjectStore } from '../src/server/store';
import { AgentSessions, connectAgents, type AgentAdapter } from '../src/server/agent-sessions';
import type { MentionPayload } from '../src/server/mention-context';
import type { BoardObject, StrokePoint } from '../src/domain/board';
import { waitForVisualCleanup } from '../src/server/agent-visual';
import { callAgentTool } from '../src/server/agent';
import { cleanup, project } from './helpers';

// Waits for Edge to close and delete its profile: 0.7 s as a rule, up to 25 s on a PC out of memory (docs/measurements/wr-10.md).
afterEach(waitForVisualCleanup, 60_000);

it.each([
  { name: 'body.svg', text: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="320"><rect x="260" y="76" width="40" height="40" fill="red"/></svg>', fraction: [0.7, 0.3], region: [360, 276, 400, 316] },
  { name: 'price.html', text: '<div style="position:absolute;left:260px;top:40px;width:80px;height:40px">$49</div>', fraction: [0.75, 0.3], region: [370, 280, 440, 320] },
  { name: 'price.md', text: '# $49', fraction: [0.125, 0.1], region: [115, 216, 185, 254] },
])('a follow-up annotates $name at the pictured target without changing the file', async ({ name, text, fraction, region }) => {
  const folder = await project('Annotation scenario ');
  const store = await ProjectStore.open(folder);
  let original!: BoardObject;
  const fake: AgentAdapter = { async open() { return { async run(raw, { call }) {
    const payload = raw as MentionPayload;
    if (payload.request.id === 'first') {
      const result = await call('attach_asset', { basedOn: payload.board.revision, taskId: 'first', name, text, x: 100, y: 200, width: 400, height: 320 });
      expect(result.status).toBe(200);
      original = structuredClone(store.read().objects[0]!);
    } else {
      expect(payload.selection.items).toEqual([]);
      expect(payload.priorObjects.items).toMatchObject([{ id: original.id }]);
      const viewed = await call('view_object', { id: original.id });
      expect(viewed.status).toBe(200);
      const { mapping: m, revision } = viewed.body as { revision: number; mapping: { origin: { x: number; y: number }; xAxis: { x: number; y: number }; yAxis: { x: number; y: number } } };
      // The fake knows the target's thumbnail position, just as a seeing agent would.
      const [u, v] = fraction as [number, number];
      const to = { x: m.origin.x + u * m.xAxis.x + v * m.yAxis.x, y: m.origin.y + u * m.xAxis.y + v * m.yAxis.y };
      expect(await call('add_objects', { basedOn: revision, taskId: 'second', objects: [], arrows: [{ from: { x: 50, y: 180 }, to }] })).toMatchObject({ status: 200 });
    }
    return { status: 'completed', explanation: 'Done.' };
  } }; } };
  const sessions = new AgentSessions(store, connectAgents({ Claudio: fake }));
  try {
    await sessions.connect();
    const agent = Object.values(store.read().participants).find(item => item.name === 'Claudio')!;
    for (const id of ['first', 'second']) {
      const message = { id, text: id === 'first' ? '@Claudio create this image or page' : '@Claudio add an arrow pointing to the target', mentions: [agent.id], selection: [] };
      const saved = await store.change({ id: 'save-' + id, commands: [id === 'first'
        ? { type: 'discuss', discussion: { id: 'thread', objectId: null, message } }
        : { type: 'reply', discussionId: 'thread', message }] });
      await sessions.dispatchMentions(saved.createdMessages);
      await sessions.idle();
    }
    expect(sessions.progress(null).map(task => task.status)).toEqual(['completed', 'completed']);
    const board = store.read();
    expect(board.objects.find(item => item.id === original.id)).toEqual(original);
    expect(await readFile(store.registeredAsset(String(original.content.assetId))!.file, 'utf8')).toBe(text);
    const arrow = board.objects.find(item => item.type === 'stroke')!;
    expect(arrow).toBeDefined();
    const tip = (arrow.content.points as StrokePoint[])[1]!;
    const x = arrow.geometry.x + tip[0] * arrow.geometry.width;
    const y = arrow.geometry.y + tip[1] * arrow.geometry.height;
    expect(x).toBeGreaterThanOrEqual(region[0]!); expect(x).toBeLessThanOrEqual(region[2]!);
    expect(y).toBeGreaterThanOrEqual(region[1]!); expect(y).toBeLessThanOrEqual(region[3]!);
    expect(board.order.indexOf(arrow.id)).toBeGreaterThan(board.order.indexOf(original.id));
    expect(await callAgentTool(store, 'Claudio', { requestId: 'move-arrow', tool: 'update_objects', arguments: {
      basedOn: board.revision, objects: [{ id: arrow.id, x: arrow.geometry.x + 10, style: { stroke: '#ff0000' } }],
    } })).toMatchObject({ status: 200 });
    expect(store.read().objects.find(item => item.id === arrow.id)).toMatchObject({ geometry: { x: arrow.geometry.x + 10 }, style: { stroke: '#ff0000' } });
    expect(store.read().objects.find(item => item.id === original.id)).toEqual(original);
  } finally { await sessions.idle(); await store.idle(); await cleanup(folder); }
});

it.each([
  { from: { x: 1, y: 1 }, to: { x: 1, y: 1 }, message: 'An arrow needs different from and to points.' },
  { from: { x: 0, y: 0 }, to: { x: 9000, y: 0 }, message: 'The arrow must fit within an 8192 by 8192 board area and the board coordinate limits.' },
])('rejects an arrow that cannot be drawn without committing the other objects', async ({ from, to, message }) => {
  const folder = await project('Invalid annotation ');
  const store = await ProjectStore.open(folder);
  try {
    expect(await callAgentTool(store, 'Claudio', { requestId: 'bad-arrow', tool: 'add_objects', arguments: {
      basedOn: store.revision, objects: [{ type: 'text', text: 'Heart', x: 0, y: 0 }], arrows: [{ from, to }],
    } })).toMatchObject({ status: 400, body: { error: { code: 'invalid_arguments', message: `arguments/arrows/0: ${message}`, details: { path: 'arguments/arrows/0' } } } });
    expect(store.read().objects).toEqual([]);
  } finally { await store.idle(); await cleanup(folder); }
});
