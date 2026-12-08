import { afterEach, expect, it } from 'vitest';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { closeScenarioBoards, documentText, openScenarioBoard, projectFiles, scenarioAgent } from './guide-scenario';

afterEach(closeScenarioBoards);

const page = '<!doctype html><html><body><h1>Quarterly sales</h1><p>Revenue grew every quarter.</p></body></html>';
const numbers = [12, 19, 8, 24];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/** The bar chart an agent writes by hand when the host has no plotting library: one rect and one label per bar. */
const barChart = () => `<svg viewBox="0 0 400 240" role="img" aria-label="Sales by quarter">`
  + `<line x1="30" y1="210" x2="390" y2="210" stroke="#333"/>`
  + numbers.map((value, i) => `<rect x="${50 + i * 85}" y="${210 - value * 7}" width="60" height="${value * 7}" fill="#3b6fd4"/><text x="${80 + i * 85}" y="228" text-anchor="middle">Q${i + 1}</text>`).join('')
  + `</svg>`;

async function setup() {
  const board = await openScenarioBoard({ 'index.html': '<h1>Project</h1>', 'AGENTS.md': 'project rules' });
  const agent = scenarioAgent(board);
  const attached = await agent.call('attach_asset', { basedOn: 0, name: 'sales.html', text: page });
  agent.calls.length = 0;
  return { board, agent, id: attached.body.objectId as string, revision: attached.body.revision as number };
}
const preview = async (board: { url: string }, id: string) => {
  const saved = await (await fetch(board.url + 'api/board')).json();
  const card = saved.objects.find((item: { id: string }) => item.id === id);
  return (await fetch(`${board.url}api/assets/${card.content.assetId}/preview?card=${id}`)).text();
};

it('"add a bar chart of these numbers to this page" puts an inline SVG chart in the page with no new project files and no renderer', async () => {
  const { board, agent, id, revision } = await setup();
  const before = await projectFiles(board.folder);

  const edited = await agent.call('edit_document', { id, basedOn: revision, edits: [{ old: '<p>Revenue grew every quarter.</p>', new: '<p>Revenue grew every quarter.</p>' + barChart() }] });
  expect(edited.status).toBe(200);

  expect(await documentText(board, id)).toBe(page.replace('<p>Revenue grew every quarter.</p>', '<p>Revenue grew every quarter.</p>' + barChart()));
  const shown = await preview(board, id);
  expect(shown.match(/<rect /g)).toHaveLength(4);
  expect(shown).toContain('aria-label="Sales by quarter"');
  expect(shown).toContain('>Q4</text>');
  expect(agent.calls.map(call => call.tool)).toEqual(['edit_document']);
  expect(await projectFiles(board.folder)).toEqual(before);
});

it('does not let a script or an external image ride along in the SVG a page shows', async () => {
  const { board, agent, id, revision } = await setup();
  const hostile = '<svg viewBox="0 0 10 10"><script>alert(1)</script><rect width="5" height="5" onclick="alert(2)"/><image href="https://example.test/x.png"/><a href="https://example.test"><text>x</text></a></svg>';
  await agent.call('edit_document', { id, basedOn: revision, edits: [{ old: '<h1>Quarterly sales</h1>', new: '<h1>Quarterly sales</h1>' + hostile }] });
  const shown = await preview(board, id);
  expect(shown).toContain('<rect');
  for (const bad of ['<script', 'alert', 'onclick', '<image', 'example.test']) expect(shown, bad).not.toContain(bad);
});

it('shows a PNG chart rendered into .frames/renders in the page, leaving the project folder as it was', async () => {
  const { board, agent, id, revision } = await setup();
  const before = await projectFiles(board.folder);
  await mkdir(join(board.folder, '.frames', 'renders'), { recursive: true });
  await writeFile(join(board.folder, '.frames', 'renders', 'sales.png'), png);

  const attached = await agent.call('attach_asset', { basedOn: revision, objectId: id, path: '.frames/renders/sales.png', as: 'sales.png' });
  expect(attached).toMatchObject({ status: 200, body: { reference: 'sales.png' } });
  const edited = await agent.call('edit_document', { id, basedOn: attached.body.revision, edits: [{ old: '<p>Revenue grew every quarter.</p>', new: '<p>Revenue grew every quarter.</p><img src="sales.png" alt="Sales by quarter">' }] });
  expect(edited.status).toBe(200);

  expect(await preview(board, id)).toContain('src="data:image/png;base64,' + png.toString('base64') + '"');
  expect(await projectFiles(board.folder)).toEqual(before);
});

it('serves a page with an SVG style that names an outside address under a policy that loads nothing from outside', async () => {
  const { board, agent, id, revision } = await setup();
  const style = '<svg viewBox="0 0 10 10"><style>@import url(https://example.test/a.css); rect { fill: url(https://example.test/p.svg#x); }</style><rect width="5" height="5"/></svg>';
  await agent.call('edit_document', { id, basedOn: revision, edits: [{ old: '<h1>Quarterly sales</h1>', new: '<h1>Quarterly sales</h1>' + style }] });
  const saved = await (await fetch(board.url + 'api/board')).json();
  const card = saved.objects.find((item: { id: string }) => item.id === id);
  const response = await fetch(`${board.url}api/assets/${card.content.assetId}/preview?card=${id}`);
  expect(response.headers.get('content-security-policy')).toBe("sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'");
});
