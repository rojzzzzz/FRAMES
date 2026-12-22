// Counts native tool calls in FRAMES run records and the live-run files checked into docs/reviews.
// Usage: node collect.mjs <folder-with-main-runs> <folder-with-ix09> <docs/reviews folder>
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
const [mainRuns, ix09, reviews] = process.argv.slice(2);
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.json') ? [join(dir, e.name)] : []);
const rows = []; // one per run
const visit = (node, source, file, ctx = {}) => {
  if (Array.isArray(node)) { node.forEach(n => visit(n, source, file, ctx)); return; }
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node.nativeTools) && (node.times || node.scenario || node.taskId !== undefined || node.boardCalls !== undefined)) {
    const agent = node.agent ?? node.product ?? (node.scenario ? 'Claude Code' : ctx.agent ?? '?');
    const origin = node.request?.origin ?? (node.scenario ? 'bench:' + node.scenario : ctx.origin ?? '?');
    const date = (node.times?.queued ?? ctx.date ?? '').slice(0, 10);
    const names = node.nativeTools.map(t => typeof t === 'string' ? t.split(' ')[0] : t.name);
    rows.push({ source, file, agent: String(agent).replace('Claude Code', 'Claude').replace('Claude', 'Claude Code'), origin, date, status: node.outcome?.status ?? (node.ok === false ? 'failed' : 'completed'), names, toolSearches: node.toolSearches ?? 0, guides: node.guides ?? [] });
    return;
  }
  for (const v of Object.values(node)) visit(v, source, file, ctx);
};
for (const [dir, source] of [[mainRuns, 'human-project'], [ix09, 'scratch-ix09'], [reviews, 'checked-in-live']]) {
  for (const f of files(dir)) { try { visit(JSON.parse(readFileSync(f, 'utf8')), source, f.replace(/\\/g, '/').split('/').slice(-3).join('/')); } catch { /* not a run file */ } }
}
console.log(JSON.stringify(rows, null, 1));
