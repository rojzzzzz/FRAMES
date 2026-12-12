// The S10-diagram scenario of the RS-01 bench (AN-05): a flowchart request on a board that already has work.
// Kept apart from bench.mjs, which runs a real agent as soon as it loads, so tests can check it against the real write tools.

/** What the board holds before the request: five notes in two rows of 240 x 180, that a careless placement would land on. */
export const existingWork = [
  { id: 'backlog', text: 'Backlog: login bug, slow search', x: 100, y: 100 },
  { id: 'owners', text: 'Owners: Priya on support, Sam on call', x: 400, y: 100 },
  { id: 'sla', text: 'SLA: urgent tickets within 1 hour', x: 700, y: 100 },
  { id: 'retro', text: 'Retro: triage takes too long', x: 100, y: 340 },
  { id: 'links', text: 'Links: runbook, status page', x: 400, y: 340 },
];

export const diagramRequest = '@Claude Code draw a flowchart of this process on the board: a support ticket arrives, support triages it, and if it is urgent it pages the on-call engineer, otherwise it joins the queue; then it is resolved and the customer gets a reply.';

const MIN_NODES = 5;
const FRAMES = ['shape', 'note', 'sticker'];

/** An object's box on the canvas: x and y inside a section or group are relative to its parent. */
function canvasBox(byId, object) {
  let { x, y } = object.geometry;
  for (let parent = object.parent; parent && byId.has(parent); parent = byId.get(parent).parent) {
    x += byId.get(parent).geometry.x; y += byId.get(parent).geometry.y;
  }
  return { x, y, width: object.geometry.width, height: object.geometry.height };
}
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const quoted = object => `"${object.content.text}"`;

/** Decides the scenario from the final board: the existing work is intact, and the new diagram is joined, labelled, and clear of it. */
export function checkDiagram(board) {
  const byId = new Map(board.objects.map(object => [object.id, object]));
  const problems = [];
  for (const item of existingWork) {
    const object = byId.get(item.id);
    if (!object || object.content.text !== item.text || object.geometry.x !== item.x || object.geometry.y !== item.y) problems.push(`existing object "${item.id}" was changed or removed`);
  }
  const existing = new Set(existingWork.map(item => item.id));
  const added = board.objects.filter(object => !existing.has(object.id));
  const nodes = added.filter(object => FRAMES.includes(object.type));
  const joins = board.connections.filter(connection => nodes.some(node => node.id === connection.ends.source.objectId) && nodes.some(node => node.id === connection.ends.target.objectId));
  const outgoing = node => joins.filter(connection => connection.ends.source.objectId === node.id);

  if (nodes.length < MIN_NODES) problems.push(`found ${nodes.length} nodes, need at least ${MIN_NODES}`);
  const blank = nodes.filter(node => !node.content.text.trim()).length;
  if (blank) problems.push(`${blank} node${blank > 1 ? 's have' : ' has'} no text`);

  // Everything new is one diagram: walk the connectors from the first node in either direction.
  const reached = new Set(nodes.slice(0, 1).map(node => node.id));
  for (let grew = true; grew;) {
    grew = false;
    for (const { ends } of joins) {
      const [from, to] = [ends.source.objectId, ends.target.objectId];
      if (reached.has(from) !== reached.has(to)) { reached.add(from); reached.add(to); grew = true; }
    }
  }
  const loose = nodes.filter(node => !reached.has(node.id) && node.content.text.trim());
  if (loose.length && nodes[0]) problems.push(`not connected to ${quoted(nodes[0])}: ${loose.map(quoted).join(', ')}`);

  const decision = nodes.find(node => outgoing(node).length >= 2);
  if (!decision) problems.push('no node has two edges out, so there is no decision');
  else if (outgoing(decision).some(connection => !connection.label.trim())) problems.push(`the edges out of ${quoted(decision)} need labels`);

  for (const object of added) {
    for (const item of existingWork) {
      const old = byId.get(item.id);
      if (old && overlap(canvasBox(byId, object), canvasBox(byId, old))) { problems.push(`${quoted(object)} overlaps existing object "${item.id}"`); break; }
    }
  }
  for (const [index, a] of nodes.entries()) for (const b of nodes.slice(index + 1)) {
    if (overlap(canvasBox(byId, a), canvasBox(byId, b))) problems.push(`${quoted(a)} overlaps ${quoted(b)}`);
  }

  return problems.length ? { ok: false, detail: problems.join('; ') }
    : { ok: true, detail: `${nodes.length} nodes, ${joins.length} connectors, decision ${quoted(decision)}, clear of ${existingWork.length} existing objects` };
}
