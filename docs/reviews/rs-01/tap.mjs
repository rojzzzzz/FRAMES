// Runs a command and copies its stdin, stdout and stderr, line by line, to a JSON-lines log.
// Usage: node tap.mjs <log file> <command> [args...]
// The RS-01 bench puts it in front of Claude Code, Codex and `frames mcp`, so every run leaves a full record.
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';

const [log, command, ...args] = process.argv.slice(2);
const start = Date.now();
const write = (dir, data) => appendFileSync(log, JSON.stringify({ ms: Date.now() - start, dir, data }) + '\n');
write('argv', [command, ...args]);
const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });

function lines(dir) {
  let buffer = '';
  return chunk => {
    buffer += chunk.toString('utf8');
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) { write(dir, buffer.slice(0, newline)); buffer = buffer.slice(newline + 1); }
  };
}
const fromParent = lines('in'), fromChild = lines('out'), errors = lines('err');
process.stdin.on('data', chunk => { fromParent(chunk); child.stdin.write(chunk); });
process.stdin.on('end', () => child.stdin.end());
child.stdin.on('error', () => {});
child.stdout.on('data', chunk => { fromChild(chunk); process.stdout.write(chunk); });
child.stderr.on('data', chunk => { errors(chunk); process.stderr.write(chunk); });
child.on('close', code => { write('exit', code); process.exit(code ?? 1); });
process.on('SIGTERM', () => child.kill());
