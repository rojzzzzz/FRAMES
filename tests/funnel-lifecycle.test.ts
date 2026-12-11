import { expect, it } from 'vitest';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { join } from 'node:path';
import { cleanup, project, repository, waitForHost } from './helpers';

it.skipIf(!process.env['FRAMES_TEST_FUNNEL'])('removes its public route after forced launcher termination', async () => {
  const folder = await project('Funnel lifetime ');
  const child = spawn(process.execPath, [join(repository, 'bin/frames.mjs'), '--no-open'], { cwd: folder, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const host = await waitForHost(child, () => { child.kill(); });
  const config = async () => (await promisify(execFile)('tailscale', ['funnel', 'status', '--json'], { windowsHide: true })).stdout;
  try {
    expect((await (await fetch(host.url + 'api/host')).json()).publicUrl).toBeTruthy();
    expect(await config()).toContain(host.url);
    const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited;
    await expect.poll(config, { timeout: 10000 }).not.toContain(host.url);
  } finally { await host.stop(); await cleanup(folder); }
}, 30000);
