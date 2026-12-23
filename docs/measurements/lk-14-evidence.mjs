// Tallies of the native tools agents called, from run records (`.frames/runs/*.json`) and the live runs checked in under docs/reviews.
// node docs/measurements/lk-14-evidence.mjs <folder of real run records> <folder of scratch-board run records> <docs/reviews> > lk-14-evidence.json
// Prints one row per run: source, agent, origin, date, status, tools, toolSearches, guides. Tool details are left out.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const [real, scratch, reviews] = process.argv.slice(2);
const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.json') ? [join(dir, e.name)] : []);
const rows = [];
const visit = (node, source) => {
  if (Array.isArray(node)) { node.forEach(n => visit(n, source)); return; }
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node.nativeTools) && (node.times || node.scenario)) {
    const agent = node.agent ?? node.product ?? 'Claude Code';
    rows.push({
      source, agent: agent === 'Claude' ? 'Claude Code' : agent, origin: node.request?.origin ?? (node.scenario ? 'bench:' + node.scenario : '?'),
      date: (node.times?.queued ?? '').slice(0, 10), status: node.outcome?.status ?? (node.ok === false ? 'failed' : 'completed'),
      tools: node.nativeTools.map(t => typeof t === 'string' ? t.split(' ')[0] : t.name), toolSearches: node.toolSearches ?? 0, guides: node.guides ?? [],
    });
    return;
  }
  for (const value of Object.values(node)) visit(value, source);
};
for (const [dir, source] of [[real, 'human-project'], [scratch, 'scratch-board'], [reviews, 'checked-in-live']]) {
  // A results.json repeats the per-scenario files beside it, and a chart summary repeats a run file.
  for (const file of files(dir)) if (!/results\.json$|summary\.json$/.test(file)) { try { visit(JSON.parse(readFileSync(file, 'utf8')), source); } catch { /* not a run file */ } }
}
console.log(JSON.stringify(rows, null, 1));
