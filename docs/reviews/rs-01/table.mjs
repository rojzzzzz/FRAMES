// Prints a bench run's results.json as the Markdown table used in docs/reviews/RS-01.md.
// Usage: node docs/reviews/rs-01/table.mjs <results.json> [more results.json ...]   (later files replace earlier rows by scenario)
import { readFileSync } from 'node:fs';

const rows = new Map();
for (const file of process.argv.slice(2)) for (const row of JSON.parse(readFileSync(file, 'utf8'))) rows.set(row.scenario, row);
const k = n => n === undefined ? '' : n >= 1000 ? (n / 1000).toFixed(n >= 10_000 ? 0 : 1) + 'k' : String(n);
const s = ms => (ms / 1000).toFixed(0) + ' s';
console.log('| Scenario | OK | Time | Turns | Context tokens (cache read + write) | Output tokens | Cost | Prompt chars | Board calls (errors) | Chars read by tools | Guide opened | Native tools | Approval stops |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
let cost = 0, ms = 0;
for (const r of rows.values()) {
  cost += r.costUsd ?? 0; ms += r.ms ?? 0;
  const context = r.tokens ? r.tokens.cacheRead + r.tokens.cacheWrite + r.tokens.input : undefined;
  const guide = (r.guideOpened ?? []).map(g => { try { return JSON.parse(g).skill ?? JSON.parse(g).name; } catch { return g; } }).join(', ') || '–';
  const native = (r.nativeTools ?? []).map(t => t.split(' ')[0]).join(', ') || '–';
  console.log(`| ${r.scenario} | ${r.ok ? 'yes' : '**no**'} | ${s(r.ms)} | ${r.turns ?? ''} | ${k(context)} | ${k(r.tokens?.output)} | $${(r.costUsd ?? 0).toFixed(2)} | ${k(r.promptChars)} | ${r.boardCalls} (${r.boardCallErrors}) | ${k(r.charsRead)} | ${guide} | ${native} | ${(r.permissionDenials ?? []).length} |`);
}
console.log(`\nTotal: ${s(ms)}, $${cost.toFixed(2)} for ${rows.size} mentions; every run: model ${[...new Set([...rows.values()].flatMap(r => r.model ?? []))].join(' + ')}, effort ${[...new Set([...rows.values()].map(r => r.effortRecorded))].join('/')}, ToolSearch calls ${[...rows.values()].reduce((n, r) => n + (r.toolSearches ?? 0), 0)}.`);
