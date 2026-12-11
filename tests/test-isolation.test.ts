import { describe, expect, it, vi } from 'vitest';
import { homedir } from 'node:os';
import { openBrowser } from '../src/server/host';

const profile = process.env['FRAMES_TEST_PROFILE'] ?? '';
const inside = (path: string | undefined) => Boolean(profile) && Boolean(path) && path!.startsWith(profile);

describe('test isolation', () => {
  it('points every user folder at the throwaway profile', () => {
    expect(profile).not.toBe('');
    for (const name of ['HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'CODEX_HOME', 'XDG_CONFIG_HOME']) expect(inside(process.env[name]), name).toBe(true);
    expect(inside(homedir())).toBe(true);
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
