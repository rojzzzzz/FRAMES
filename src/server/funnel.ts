import { execFile, fork } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';

const run = promisify(execFile);
type FunnelConfig = { TCP?: Record<string, unknown>; Foreground?: Record<string, FunnelConfig> };
function usedPort(config: FunnelConfig, port: number): boolean {
  return Boolean(config.TCP?.[String(port)]) || Object.values(config.Foreground ?? {}).some(child => usedPort(child, port));
}
/** A foreground Funnel route belongs to this host, and is removed when its CLI exits. */
export async function startFunnel(target: string, sharing: { publicOrigin?: string | undefined }) {
  let state: { BackendState?: string; Self?: { DNSName?: string } }, config: FunnelConfig;
  try {
    state = JSON.parse((await run('tailscale', ['status', '--json'], { windowsHide: true, timeout: 5000 })).stdout);
    config = JSON.parse((await run('tailscale', ['funnel', 'status', '--json'], { windowsHide: true, timeout: 5000 })).stdout);
  } catch { throw new Error('Install Tailscale, sign in, and enable Funnel: https://tailscale.com/kb/1223/funnel'); }
  if (state.BackendState !== 'Running' || !state.Self?.DNSName) throw new Error('Sign in to Tailscale and connect this PC, then restart FRAMES.');
  const port = [443, 8443, 10000].find(value => !usedPort(config, value));
  if (!port) throw new Error('All Funnel ports are in use. Free port 443, 8443, or 10000, then restart FRAMES.');
  const name = state.Self.DNSName.replace(/\.$/, '');
  const publicUrl = `https://${name}${port === 443 ? '' : ':' + port}/`;
  const child = fork(new URL('../../bin/funnel-worker.mjs', import.meta.url), ['funnel', '--https=' + port, target], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const exited = once(child, 'exit').then(() => {}).catch(() => { /* A worker that fails to exit cleanly leaves nothing to do during shutdown. */ });
  const stop = async () => { if (child.connected) child.disconnect(); await exited; };
  try {
    await new Promise<void>((resolve, reject) => {
      let output = '';
      const timer = setTimeout(() => reject(new Error('Funnel did not become ready. Enable Funnel for this PC, then restart FRAMES.')), 8000);
      const finish = (error?: Error) => { clearTimeout(timer); error ? reject(error) : resolve(); };
      const read = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-8000); if (output.includes('Available on the internet:') && output.includes(publicUrl.replace(/\/$/, ''))) finish(); };
      child.stdout!.on('data', read); child.stderr!.on('data', read);
      child.once('error', () => finish(new Error('Could not start Tailscale Funnel. Check your Tailscale installation.')));
      child.once('exit', () => finish(new Error('Funnel stopped. Run tailscale funnel 3000 once to complete setup, then restart FRAMES.')));
    });
    sharing.publicOrigin = new URL(publicUrl).origin;
    child.once('exit', () => { sharing.publicOrigin = undefined; });
    return { publicUrl, stop, closed: exited };
  } catch (error) { sharing.publicOrigin = undefined; await stop(); throw error; }
}
