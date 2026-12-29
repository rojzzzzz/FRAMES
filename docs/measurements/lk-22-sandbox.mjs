// What a command can reach from Codex's Windows sandbox with its network off, through the App Server's command/exec (no model,
// no usage): an outside site, and a server on this PC standing in for the board's local address. Full access is the control.
// node lk-22-sandbox.mjs <codex.exe> <out.json>
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [codex, out] = process.argv.slice(2);
const folder = await mkdtemp(join(tmpdir(), 'frames-lk22-sandbox-'));
const local = createServer((request, response) => response.end('canary-ok')).listen(48799, '127.0.0.1');
const child = spawn(codex, ['app-server', '--listen', 'stdio://'], { cwd: folder, stdio: ['pipe', 'pipe', 'ignore'] });
const waiting = new Map();
let buffer = '', next = 1;
const call = (method, params) => new Promise(resolve => {
  const id = next++;
  waiting.set(id, resolve);
  child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
});
child.stdout.on('data', chunk => {
  buffer += chunk;
  for (let end; (end = buffer.indexOf('\n')) !== -1; buffer = buffer.slice(end + 1)) {
    const message = JSON.parse(buffer.slice(0, end));
    waiting.get(message.id)?.(message);
  }
});

await call('initialize', { clientInfo: { name: 'frames', title: 'FRAMES', version: '0.1.0' }, capabilities: { experimentalApi: true } });
child.stdin.write('{"method":"initialized"}\n');
const results = [];
for (const [sandbox, policy] of [['readOnly, network off', { type: 'readOnly', networkAccess: false }],
  ['workspaceWrite, network off', { type: 'workspaceWrite', networkAccess: false }], ['full access (control)', { type: 'dangerFullAccess' }]]) {
  for (const url of ['https://example.com/', 'http://127.0.0.1:48799/']) {
    const answer = await call('command/exec', { command: ['curl.exe', '-sS', '-o', 'NUL', '-w', '%{http_code}', '--max-time', '10', url],
      cwd: folder, sandboxPolicy: policy, timeoutMs: 20_000 });
    results.push({ sandbox, url, ...(answer.error ? { error: answer.error.message } : { exitCode: answer.result.exitCode, httpStatus: answer.result.stdout.trim() }) });
  }
}
await writeFile(out, JSON.stringify(results, null, 2) + '\n');
console.log(results);
child.kill();
local.close();
local.closeAllConnections();
await rm(folder, { recursive: true, force: true }).catch(() => {});
process.exit(0);
