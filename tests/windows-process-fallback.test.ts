import { it, expect, vi } from 'vitest';
import { windowsProcessStartedAt } from '../src/server/windows-process';

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('koffi', () => { throw new Error('Native binding unavailable'); });
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: run }) };
});

it.skipIf(process.platform !== 'win32')('reads the process creation time through PowerShell when native support cannot load', async () => {
  run.mockResolvedValueOnce({ stdout: '1700000000123\r\n' });
  expect(await windowsProcessStartedAt(123)).toBe(1700000000123);
});

it.skipIf(process.platform !== 'win32').each(['', 'not a timestamp'])('does not mistake invalid fallback output %j for a process creation time', async stdout => {
  run.mockResolvedValueOnce({ stdout });
  expect(await windowsProcessStartedAt(123)).toBeUndefined();
});

it.skipIf(process.platform !== 'win32').each([new Error('PowerShell missing'), { killed: true }])('leaves an unavailable fallback for the caller to explain', async error => {
  run.mockRejectedValueOnce(error);
  expect(await windowsProcessStartedAt(123)).toBeUndefined();
});
