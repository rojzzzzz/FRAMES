import { expect, it, vi } from 'vitest';
import { launch } from '../src/server/host';
import { cleanup, project } from './helpers';

it('keeps the local board usable and reports the prerequisite when public sharing fails', async () => {
  const folder = await project(); const warnings: string[] = [];
  const host = await launch(folder, { noOpen: true, share: true, warn: message => warnings.push(message), funnel: async () => { throw new Error('Sign in to Tailscale.'); } });
  try {
    expect(host.publicUrl).toBeUndefined();
    expect(warnings.join(' ')).toContain('Sign in to Tailscale.');
    expect((await fetch(host.url + 'api/board')).status).toBe(200);
  } finally { await host.stop(); await cleanup(folder); }
});

it('restores public sharing after the external Funnel process exits and reports the link on reopen', async () => {
  const folder = await project();
  let ended: (() => void) | undefined;
  const funnel = async (_target: string, sharing: { publicOrigin?: string | undefined }) => {
    sharing.publicOrigin = 'https://board.example.ts.net';
    const closed = new Promise<void>(resolve => { ended = () => { sharing.publicOrigin = undefined; resolve(); }; });
    return { publicUrl: sharing.publicOrigin + '/', closed, stop: async () => { ended?.(); } };
  };
  const host = await launch(folder, { noOpen: true, share: true, funnel, warn: () => {} });
  try {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    ended?.(); await Promise.resolve();
    await vi.advanceTimersByTimeAsync(3000);
    vi.useRealTimers();
    expect((await (await fetch(host.url + 'api/host')).json()).publicUrl).toBe('https://board.example.ts.net/');
    const reopened = await launch(folder, { noOpen: true });
    expect(reopened.publicUrl).toBe('https://board.example.ts.net/');
  } finally { vi.useRealTimers(); await host.stop(); await cleanup(folder); }
});
