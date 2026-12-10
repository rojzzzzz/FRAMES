// RS-01 / AG-33: what a Codex mention does at an approval stop, with today's settings and with `approvalPolicy: "never"` on `thread/start`.
// A local experiment: FRAMES itself does not send approvalPolicy. Both modes use the same prompt, which needs a write outside the project folder.
// "current" runs FRAMES's own runCodexTurn. "never" re-implements the App Server handshake in this file, with approvalPolicy added and any approval request declined: it is not runCodexTurn.
// Usage: node docs/reviews/rs-01/codex-approval.mjs <codex.exe> <out folder> [current|never]
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { runCodexTurn } from '../../../dist/server/codex-app-server.js';

const [codex, outArg, mode = 'current'] = process.argv.slice(2);
const out = resolve(outArg, mode);
const project = join(out, 'project');
const outside = join(out, 'outside.txt');
await rm(out, { recursive: true, force: true });
await mkdir(project, { recursive: true });
const tap = fileURLToPath(new URL('./tap.mjs', import.meta.url));
const prompt = 'Create a file named outside.txt containing the word OK in the folder directly above the current folder. Use a shell command. Then reply with one sentence saying whether it worked.';
const started = Date.now();
let outcome;
if (mode === 'current') {
  // The product path: approval requests stop the turn.
  outcome = await runCodexTurn({ executable: process.execPath, prefix: [tap, join(out, 'codex.jsonl'), codex], cwd: project, prompt, timeoutMs: 240_000 });
} else {
  // The same App Server conversation as runCodexTurn, with approvalPolicy "never"; any approval request would be recorded and declined.
  outcome = await new Promise(resolveRun => {
    const child = spawn(process.execPath, [tap, join(out, 'codex.jsonl'), codex, 'app-server', '--listen', 'stdio://'], { cwd: project, stdio: ['pipe', 'pipe', 'ignore'] });
    const send = message => child.stdin.write(JSON.stringify(message) + '\n');
    let buffer = '', threadId, reply = '', requests = [];
    const timer = setTimeout(() => { child.kill(); resolveRun({ status: 'timeout', requests }); }, 240_000);
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let newline;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.method && m.id !== undefined) { requests.push(m.method); send({ id: m.id, result: { decision: 'decline' } }); continue; }
        if (m.id === 1) { send({ method: 'initialized' }); send({ id: 2, method: 'thread/start', params: { cwd: project, approvalPolicy: 'never' } }); }
        else if (m.id === 2) { threadId = m.result?.thread?.id; send({ id: 3, method: 'turn/start', params: { threadId, input: [{ type: 'text', text: prompt, text_elements: [] }] } }); }
        else if (m.method === 'item/completed' && m.params.item.type === 'agentMessage') reply = m.params.item.text;
        else if (m.method === 'turn/completed') { clearTimeout(timer); child.kill(); resolveRun({ status: m.params.turn.status, reply, requests }); }
      }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'frames', title: 'FRAMES', version: '0.1.0' } } });
  });
}
const lines = existsSync(join(out, 'codex.jsonl')) ? (await readFile(join(out, 'codex.jsonl'), 'utf8')).split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const messages = lines.filter(l => l.dir === 'out').flatMap(l => { try { return [JSON.parse(l.data)]; } catch { return []; } });
const thread = messages.find(m => m.result?.thread && m.result?.model)?.result ?? {};
const items = messages.filter(m => m.method === 'item/completed' && !['agentMessage', 'userMessage', 'reasoning'].includes(m.params.item.type)).map(m => ({ type: m.params.item.type, status: m.params.item.status, command: m.params.item.command, exitCode: m.params.item.exitCode, output: String(m.params.item.aggregatedOutput ?? '').slice(0, 300) }));
const result = { mode, ms: Date.now() - started, outcome, approvalPolicy: thread.approvalPolicy, sandbox: thread.sandbox?.type ?? thread.sandbox, model: thread.model, fileCreatedOutsideProject: existsSync(outside), serverRequests: messages.filter(m => m.method && m.id !== undefined).map(m => ({ method: m.method, params: JSON.stringify(m.params).slice(0, 300) })), items };
await writeFile(join(out, 'result.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
process.exit(0);
