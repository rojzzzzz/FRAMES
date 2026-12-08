// A stand-in for the `claude` CLI: prints a recorded stdout and exits with the recorded code.
// Usage: node claude-replay.mjs <fixture.json> [claude arguments...]
// The recorded session id is swapped for the one FRAMES asked for, as a real CLI answers for the session it was given.
import { readFileSync } from 'node:fs';

const [file, ...args] = process.argv.slice(2);
const { stdout, exitCode = 0, stderr = '' } = JSON.parse(readFileSync(file, 'utf8'));
const asked = args[args.findIndex(arg => arg === '--session-id' || arg === '--resume') + 1];
process.stdin.resume();
process.stdin.on('end', () => {
  let out = typeof stdout === 'string' ? stdout : JSON.stringify(stdout);
  if (typeof stdout === 'object' && stdout?.session_id && asked) out = out.replace(stdout.session_id, asked);
  process.stdout.write(out);
  if (stderr) process.stderr.write(stderr);
  process.exit(exitCode);
});
