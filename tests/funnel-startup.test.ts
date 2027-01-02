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

it('tells an open board the public link on its held poll as soon as sharing starts or stops', async () => {
  const folder = await project();
  let start!: (sharing: { publicOrigin?: string | undefined }) => void, ended: (() => void) | undefined;
  let calls = 0;
  // The host starts sharing again after it stops; this Funnel then stays unavailable.
  const funnel = (_target: string, sharing: { publicOrigin?: string | undefined }) => calls++ ? Promise.reject(new Error('Funnel is off.')) : new Promise<{ publicUrl: string; closed: Promise<void>; stop: () => Promise<void> }>(resolve => {
    start = () => {
      sharing.publicOrigin = 'https://board.example.ts.net';
      const closed = new Promise<void>(done => { ended = () => { sharing.publicOrigin = undefined; done(); }; });
      resolve({ publicUrl: sharing.publicOrigin + '/', closed, stop: async () => { ended?.(); } });
    };
  });
  const launching = launch(folder, { noOpen: true, share: true, funnel, warn: () => {} });
  await vi.waitFor(() => { expect(start).toBeTypeOf('function'); });
  const poll = async (news?: string) => {
    const board = await (await fetch(folderUrl + 'api/board')).json() as { id: string; revision: number };
    return fetch(folderUrl + `api/board?${new URLSearchParams({ board: board.id, after: String(board.revision), ...news ? { news } : {} })}`);
  };
  start({});
  const host = await launching, folderUrl = host.url;
  try {
    const first = await poll();
    expect(first.headers.get('X-Frames-Public')).toBe('https://board.example.ts.net/');
    const waiting = poll(first.headers.get('X-Frames-News')!);
    await new Promise(resolve => setTimeout(resolve, 200));
    const asked = performance.now();
    ended?.();
    const answer = await waiting;
    expect(performance.now() - asked).toBeLessThan(2000);
    expect(answer.headers.get('X-Frames-Public')).toBeNull();
  } finally { await host.stop(); await cleanup(folder); }
});
