import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

let lookup: Promise<(pid: number) => number | undefined> | undefined;
const run = promisify(execFile);

async function loadLookup() {
  const { default: koffi } = await import('koffi');
  const kernel = koffi.load('kernel32.dll');
  const openProcess = kernel.func('void * __stdcall OpenProcess(uint32_t access, int32_t inheritHandle, uint32_t processId)');
  const getProcessTimes = kernel.func('int32_t __stdcall GetProcessTimes(void *process, void *creation, void *exit, void *kernel, void *user)');
  const closeHandle = kernel.func('int32_t __stdcall CloseHandle(void *handle)');
  return (pid: number) => {
    // PROCESS_QUERY_LIMITED_INFORMATION is the least access needed to read creation time.
    const handle = openProcess(0x1000, 0, pid);
    if (handle === null) return;
    try {
      const creation = Buffer.alloc(8);
      if (!getProcessTimes(handle, creation, Buffer.alloc(8), Buffer.alloc(8), Buffer.alloc(8))) return;
      // FILETIME counts 100ns ticks since 1601-01-01 UTC; lock mtimes use Unix milliseconds.
      return Number((creation.readBigUInt64LE() - 116444736000000000n) / 10000n);
    } finally {
      closeHandle(handle);
    }
  };
}

/** Epoch milliseconds, or undefined if Windows cannot provide the process's creation time. */
export async function windowsProcessStartedAt(pid: number): Promise<number | undefined> {
  if (process.platform !== 'win32') return;
  try {
    return (await (lookup ??= loadLookup()))(pid);
  } catch {
    // A missing native binary must not prevent older installations from starting.
    return powershellProcessStartedAt(pid);
  }
}

async function powershellProcessStartedAt(pid: number) {
  const powershell = join(process.env['SystemRoot'] ?? 'C:/Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    const { stdout } = await run(powershell, [
      '-NoProfile', '-NonInteractive', '-Command',
      `([DateTimeOffset](Get-Process -Id ${pid} -ErrorAction Stop).StartTime).ToUnixTimeMilliseconds()`,
    ], { windowsHide: true, timeout: 30_000 });
    return /^\d+$/.test(stdout.trim()) ? Number(stdout) : undefined;
  } catch {
    // The caller preserves the lock and explains that it could not identify the older host.
    return undefined;
  }
}
