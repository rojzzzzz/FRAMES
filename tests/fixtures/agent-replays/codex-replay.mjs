// A stand-in for `codex app-server`: checks each client message against the fixture's next step, then plays that step's recorded server lines.
// Usage: node codex-replay.mjs <fixture.json> [codex arguments...]
// A step is `{ expect, send }`. `expect` is a subset of the client message (method, id, params; "$any" matches any value).
// A message that is not the next expected one fails loudly (stderr and exit code 4) instead of leaving FRAMES waiting.
// A recorded line that is a string is written as is, so a fixture can hold a malformed line.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { script } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const matches = (expected, actual) => expected === '$any' ? actual !== undefined
  : expected !== null && typeof expected === 'object'
    ? actual !== null && typeof actual === 'object' && Object.entries(expected).every(([key, value]) => matches(value, actual[key]))
    : expected === actual;
let next = 0;
for await (const line of createInterface({ input: process.stdin })) {
  const message = JSON.parse(line);
  const step = script[next++];
  if (!step || !matches(step.expect, message)) {
    process.stderr.write(`codex-replay: unexpected message ${line}; expected ${JSON.stringify(step?.expect)}\n`);
    process.exit(4);
  }
  for (const reply of step.send ?? []) console.log(typeof reply === 'string' ? reply : JSON.stringify(reply));
}
