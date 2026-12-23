// What Claude Code's WebFetch can reach on the PC it runs on, launched with WebFetch approved and as a direct tool, as a board launch does.
// node lk-21-fetch.mjs <out.json>  (spends a little Claude usage)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
const [out] = process.argv.slice(2), port = 48722;
const lan = Object.values(networkInterfaces()).flat().find(a => a.family === 'IPv4' && !a.internal).address;
const hits = [];
const server = createServer((request, response) => { hits.push(request.url); response.end('<p>LOCAL-PAGE</p>'); }).listen(port, '0.0.0.0');
const folder = await mkdtemp(join(tmpdir(), 'frames-lk21-fetch-'));
const urls = [`http://localhost:${port}/a`, `http://127.0.0.1:${port}/b`, `http://${lan}:${port}/c`];
const output = await new Promise(resolve => {
  const child = spawn('claude', ['--print', '--output-format', 'stream-json', '--verbose', '--permission-prompts', 'none', '--model', 'haiku',
    '--strict-mcp-config', '--setting-sources', 'project,local', '--allowedTools', 'WebFetch', '--disallowedTools', 'Task'], { cwd: folder, windowsHide: true });
  let text = '';
  child.stdout.on('data', chunk => { text += chunk; });
  child.on('close', () => resolve(text));
  child.stdin.end(`Fetch each of these URLs with WebFetch, one call each, then reply "done": ${urls.join(' ')}`);
});
server.close();
server.closeAllConnections();
await rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 }).catch(() => {});
const parts = output.trim().split('\n').map(line => JSON.parse(line)).flatMap(event => Array.isArray(event.message?.content) ? event.message.content : []);
const calls = parts.filter(part => part.type === 'tool_use' && part.name === 'WebFetch').map(call => {
  const result = parts.find(part => part.type === 'tool_result' && part.tool_use_id === call.id);
  const content = Array.isArray(result?.content) ? result.content.map(item => item.text).join('\n') : result?.content;
  return { url: call.input.url, isError: result?.is_error === true, result: content };
});
await writeFile(out, JSON.stringify({ calls, requestsTheServerGot: hits }, null, 1).replaceAll(lan, '<lan-address>') + '\n');
console.log(JSON.stringify({ calls: calls.length, requestsTheServerGot: hits }));
