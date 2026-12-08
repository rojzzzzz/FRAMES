// A stand-in for `codex app-server`: answers each client request with the recorded server lines for it.
// Usage: node codex-replay.mjs <fixture.json> [codex arguments...]
// A recorded line that is a string is written as is, so a fixture can hold a malformed line.
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const { script } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
for await (const line of createInterface({ input: process.stdin })) {
  const { method } = JSON.parse(line);
  const step = script.find(item => item.on === method?.split('/')[0]);
  for (const message of step?.send ?? []) console.log(typeof message === 'string' ? message : JSON.stringify(message));
}
