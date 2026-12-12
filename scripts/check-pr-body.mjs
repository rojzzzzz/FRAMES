import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH || 0, 'utf8'));
const temp = mkdtempSync(join(tmpdir(), 'frames-pr-body-'));
try {
  const summary = join(temp, 'summary.md');
  writeFileSync(summary, event.pull_request?.body || '');
  const result = spawnSync('python', [fileURLToPath(new URL('../.agents/skills/kanvas/kanvas.py', import.meta.url)), 'check-summary', '--file', summary], { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally { rmSync(temp, { recursive: true, force: true }); }
