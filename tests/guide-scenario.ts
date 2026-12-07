import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { agentSecret } from '../src/server/agent-secret';
import { createBoardServer } from '../src/server/http';
import { ProjectStore } from '../src/server/store';
import { cleanup, project } from './helpers';

/**
 * Shared shape for guide scenarios: a real board server in a real project folder, and an agent client that counts every
 * character the tools hand back, so a guide can be held to "small reads, one change, no project files touched".
 */
export type ScenarioBoard = Awaited<ReturnType<typeof openScenarioBoard>>;

const stops: (() => Promise<void>)[] = [];
export async function closeScenarioBoards() { for (const stop of stops.splice(0)) await stop(); }

/** A board whose project folder holds a few files of its own, so a scenario can prove it left them alone. */
export async function openScenarioBoard(files: Record<string, string> = { 'index.html': '<h1>Project</h1>', 'AGENTS.md': 'project rules', 'src/app.ts': 'export {};' }) {
  const folder = await project('Guide scenario ');
  for (const [name, text] of Object.entries(files)) { await mkdir(join(folder, name, '..'), { recursive: true }); await writeFile(join(folder, name), text); }
  const secret = await agentSecret(folder);
  const server = createBoardServer(await ProjectStore.open(folder), 'guide-scenario-host', join(folder, 'client'), secret);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  stops.push(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; await cleanup(folder); });
  return { folder, url, secret };
}

/** The agent's view of the board tools. `charsRead` adds up the JSON of every successful read tool answer. */
export function scenarioAgent(board: ScenarioBoard, name = 'Claude Code') {
  const calls: { tool: string; arguments: unknown; status: number }[] = [];
  const reads = new Set(['board_info', 'board_outline', 'read_objects', 'search_board', 'read_document', 'search_document', 'read_guide']);
  const agent = {
    charsRead: 0,
    calls,
    async call(tool: string, args: object) {
      const response = await fetch(board.url + 'api/agent/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${board.secret}`, 'X-Frames-Agent': name },
        body: JSON.stringify({ requestId: crypto.randomUUID(), tool, arguments: args }),
      });
      const text = await response.text();
      calls.push({ tool, arguments: args, status: response.status });
      if (reads.has(tool) && response.status === 200) agent.charsRead += text.length;
      return { status: response.status, body: JSON.parse(text) };
    },
  };
  return agent;
}

/** The current text of a board document, from the asset store. */
export async function documentText(board: ScenarioBoard, id: string) {
  const saved = await (await fetch(board.url + 'api/board')).json();
  const card = saved.objects.find((item: { id: string }) => item.id === id);
  return (await fetch(board.url + 'api/assets/' + card.content.assetId)).text();
}

/** A hash of every file in the project folder outside `.frames`, to show a scenario changed none. */
export async function projectFiles(folder: string, base = folder): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (folder === base && entry.name === '.frames') continue;
    const path = join(folder, entry.name);
    if (entry.isDirectory()) Object.assign(result, await projectFiles(path, base));
    else result[path.slice(base.length)] = createHash('sha256').update(await readFile(path)).digest('hex');
  }
  return result;
}

/** A realistic HTML app of about 270 KB over 4,000 lines: styles, a header with a logo, 300 panels and a script. */
export function largeHtmlApp() {
  const lines = ['<!doctype html>', '<html lang="en">', '<head>', '<meta charset="utf-8">', '<title>Dashboard</title>', '<style>'];
  lines.push('.logo { height: 40px; }', '.nav { display: flex; gap: 16px; }');
  for (let i = 0; i < 300; i++) lines.push(`.panel-${i} { height: ${40 + (i % 7)}px; padding: ${8 + (i % 5)}px; color: #${(0x223344 + i * 997).toString(16).padStart(6, '0')}; }`);
  lines.push('</style>', '</head>', '<body>', '<header class="top">', '<img class="logo" src="logo.png" alt="Company logo">', '<nav class="nav"><a href="#panel-1">Overview</a></nav>', '</header>', '<main>');
  for (let i = 0; i < 300; i++) {
    lines.push(`<section id="panel-${i}" class="panel panel-${i}">`, `<h2>Panel ${i}</h2>`);
    for (let row = 0; row < 5; row++) lines.push(`<p class="row-${row}">Row ${row} of panel ${i}: quarterly figures, notes and a long sentence that keeps the page heavy enough to matter.</p>`);
    lines.push('</section>');
  }
  lines.push('</main>', '<script>');
  for (let i = 0; i < 500; i++) lines.push(`function handler${i}(event) { return event.target.dataset.panel === 'panel-${i % 300}' ? ${i} : null; }`);
  lines.push('</script>', '</body>', '</html>');
  return lines.join('\n');
}
