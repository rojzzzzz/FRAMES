// RS-01: what Codex reports back without spending a model turn.
// 1. Skills: does the App Server list the FRAMES guides after `skills/extraRoots/set`, as FRAMES sends it?
// 2. Settings: what model, reasoning effort and service tier does `thread/start` report for the config FRAMES sends?
// 3. A real FRAMES turn (`runCodexTurn`) through tap.mjs: what Codex sends when it cannot run, and what FRAMES tells the person.
// Usage: node docs/reviews/rs-01/codex-probe.mjs <codex.exe> <out folder>
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installGuides, guideLocations } from '../../../dist/server/guides.js';
import { runCodexTurn } from '../../../dist/server/codex-app-server.js';

const [codex, outArg] = process.argv.slice(2);
const out = resolve(outArg);
const project = join(out, 'project');
await mkdir(join(project, '.frames'), { recursive: true });
await installGuides(project);
const { skills } = guideLocations(project);
const tap = fileURLToPath(new URL('./tap.mjs', import.meta.url));

function rpc(messages, log) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [tap, log, codex, 'app-server', '--listen', 'stdio://'], { cwd: project, stdio: ['pipe', 'pipe', 'ignore'] });
    const answers = new Map();
    let buffer = '', next = 0;
    const send = () => {
      const message = messages[next++];
      if (!message) { child.kill(); return resolve(answers); }
      child.stdin.write(JSON.stringify(message) + '\n');
      if (message.id === undefined) send();
    };
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        try { const parsed = JSON.parse(line); if (parsed.id !== undefined && !parsed.method) { answers.set(parsed.id, parsed); send(); } } catch {}
      }
    });
    setTimeout(() => { child.kill(); resolve(answers); }, 30_000);
    send();
  });
}

const init = { id: 1, method: 'initialize', params: { clientInfo: { name: 'frames', title: 'FRAMES', version: '0.1.0' } } };
const result = {};

// 1. Skills
const listed = await rpc([init, { method: 'initialized' }, { id: 2, method: 'skills/extraRoots/set', params: { extraRoots: [skills] } },
  { id: 3, method: 'skills/list', params: { cwds: [project], forceReload: true } }], join(out, 'skills.jsonl'));
const entries = listed.get(3)?.result?.data ?? [];
result.extraRootsAnswer = listed.get(2)?.result ?? listed.get(2)?.error;
result.skillsListed = entries.flatMap(entry => (entry.skills ?? []).map(skill => ({ name: skill.name, path: skill.path, enabled: skill.enabled })))
  .filter(skill => String(skill.path).includes('.frames'));

// 2. Settings: the config FRAMES builds in src/server/codex.ts for effort "low" and speed "fast".
for (const [label, options] of Object.entries({ default: {}, lowFast: { model_reasoning_effort: 'low', service_tier: 'priority' }, xhigh: { model_reasoning_effort: 'xhigh' } })) {
  const config = { project_doc_max_bytes: 0, features: { image_generation: true }, ...options };
  const answers = await rpc([init, { method: 'initialized' }, { id: 2, method: 'thread/start', params: { cwd: project, ephemeral: true, config } }], join(out, `thread-${label}.jsonl`));
  const started = answers.get(2)?.result ?? answers.get(2)?.error;
  result[`thread_${label}`] = started && { model: started.model, reasoningEffort: started.reasoningEffort, serviceTier: started.serviceTier, approvalPolicy: started.approvalPolicy, sandbox: started.sandbox?.type ?? started.sandbox, error: started.message };
}

// 3. One real FRAMES turn through the tap.
const started = Date.now();
const turn = await runCodexTurn({ executable: process.execPath, prefix: [tap, join(out, 'turn.jsonl'), codex], cwd: project, prompt: 'Reply with only OK.',
  config: { project_doc_max_bytes: 0, model_reasoning_effort: 'low' }, timeoutMs: 120_000, skillRoots: [skills] });
result.turn = { ms: Date.now() - started, outcome: turn };

await writeFile(join(out, 'codex-probe.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
process.exit(0);
