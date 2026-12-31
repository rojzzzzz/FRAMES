import { describe, expect, it, vi } from 'vitest';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openBrowser } from '../src/server/host';

const profile = process.env['FRAMES_TEST_PROFILE'] ?? '';
const inside = (path: string | undefined) => Boolean(profile) && Boolean(path) && path!.startsWith(profile);

describe('test isolation', () => {
  it('points every user folder at the throwaway profile', () => {
    expect(profile).not.toBe('');
    for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CODEX_HOME', 'XDG_CONFIG_HOME']) expect(inside(process.env[name]), name).toBe(true);
    expect(inside(homedir())).toBe(true);
  });
  it('blocks a Codex executable in a Node child before starting it', async () => {
    const report = join(profile, 'guard-self-test.log');
    const executable = join(profile, 'missing-bin', process.platform === 'win32' ? 'codex.exe' : 'codex');
    const child = `
      const { spawn, spawnSync } = require('node:child_process');
      for (const start of [spawn, spawnSync]) {
        require('node:assert/strict').throws(() => start(process.argv[1]), /Blocked Codex CLI launch/);
      }
    `;
    execFileSync(process.execPath, ['-e', child, executable], {
      env: { ...process.env, FRAMES_TEST_CODEX_REPORT: report },
    });
    expect((await readFile(report, 'utf8')).trim().split('\n')).toEqual([
      'Blocked Codex CLI launch. Inject a test executable.',
      'Blocked Codex CLI launch. Inject a test executable.',
    ]);
  });
  it('never opens the real browser unless asked', async () => {
    const spawnProcess = vi.fn();
    expect(process.env['FRAMES_OPEN_BROWSER']).toBe('0');
    await openBrowser('http://127.0.0.1:1/', spawnProcess as never);
    expect(spawnProcess).not.toHaveBeenCalled();
  });
  it('still opens it for a normal run', async () => {
    const previous = process.env['FRAMES_OPEN_BROWSER'];
    try {
      for (const value of [undefined, '1']) {
        if (value === undefined) delete process.env['FRAMES_OPEN_BROWSER']; else process.env['FRAMES_OPEN_BROWSER'] = value;
        const child = { once: (event: string, run: () => void) => { if (event === 'spawn') run(); return child; }, unref: vi.fn() };
        const spawnProcess = vi.fn(() => child);
        await openBrowser('http://127.0.0.1:1/', spawnProcess as never);
        expect(spawnProcess).toHaveBeenCalledOnce();
      }
    } finally { process.env['FRAMES_OPEN_BROWSER'] = previous; }
  });
});
