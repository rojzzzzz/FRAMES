// A stand-in for the `claude` CLI: prints a recorded stdout and exits with the recorded code.
// Usage: node claude-replay.mjs <fixture.json> [claude arguments...]
// It fails loudly (stderr and exit code 3) when FRAMES calls it other than as a headless JSON run with a prompt on stdin.
// The recorded session id is swapped for the one FRAMES asked for, as a real CLI answers for the session it was given.
import { readFileSync } from 'node:fs';

const [file, ...args] = process.argv.slice(2);
const { stdout, exitCode = 0, stderr = '' } = JSON.parse(readFileSync(file, 'utf8'));
const fail = message => { process.stderr.write(`claude-replay: ${message}\n`); process.exit(3); };
const after = flag => args[args.indexOf(flag) + 1];
if (!args.includes('--print')) fail('expected --print');
if (after('--output-format') !== 'stream-json') fail('expected --output-format stream-json');
const asked = after('--session-id') ?? after('--resume');
if (!asked) fail('expected --session-id or --resume with an id');
let prompt = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { prompt += chunk; });
process.stdin.on('end', () => {
  if (!prompt.trim()) fail('expected the prompt on stdin');
  let out = typeof stdout === 'string' ? stdout : JSON.stringify(stdout);
  if (typeof stdout === 'object' && stdout?.session_id) out = out.replace(stdout.session_id, asked);
  process.stdout.write(out);
  if (stderr) process.stderr.write(stderr);
  process.exit(exitCode);
});
