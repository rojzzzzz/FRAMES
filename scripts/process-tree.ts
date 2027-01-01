import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type Kill = {
  taskkill: () => Promise<unknown>;
  isAlive: () => boolean;
  forceKill: () => void;
  attempts?: number;
  exitTimeout?: number;
};

async function exited(isAlive: () => boolean, timeout: number) {
  for (const deadline = Date.now() + timeout; Date.now() < deadline; await sleep(25)) if (!isAlive()) return true;
  return !isAlive();
}

// Windows can refuse taskkill ("The operation attempted is not supported") while the tree is already exiting,
// so a refusal only matters if the process is still running afterwards.
export async function killProcessTree({ taskkill, isAlive, forceKill, attempts = 3, exitTimeout = 5_000 }: Kill) {
  for (let attempt = 0; attempt < attempts && isAlive(); attempt++) {
    await taskkill().catch(() => undefined);
    if (await exited(isAlive, 500)) return;
  }
  if (!isAlive()) return;
  forceKill();
  if (!await exited(isAlive, exitTimeout)) throw new Error('The process tree is still running after taskkill and a direct kill.');
}

export function killWindowsTree(child: { pid?: number | undefined; exitCode: number | null; signalCode: unknown; kill: () => boolean }) {
  return killProcessTree({
    taskkill: () => run('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, timeout: 5_000 }),
    isAlive: () => child.exitCode === null && child.signalCode === null,
    forceKill: () => { child.kill(); },
  });
}
