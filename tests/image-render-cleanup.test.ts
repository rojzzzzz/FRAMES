import { expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { waitForVisualCleanup } from '../src/server/agent-visual';
import { cleanup, object, project } from './helpers';

const closing = vi.hoisted(() => {
  const gate = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { promise, resolve: () => resolve() };
  };
  return { started: gate(), release: gate(), done: gate() };
});
vi.mock('playwright-core', async importOriginal => {
  const original = await importOriginal<typeof import('playwright-core')>();
  return { ...original, chromium: { async launch(options: Parameters<typeof original.chromium.launch>[0]) {
    const browser = await original.chromium.launch(options);
    const close = browser.close.bind(browser);
    vi.spyOn(browser, 'close').mockImplementation(async () => {
      closing.started.resolve();
      await closing.release.promise;
      try { await close(); } finally { closing.done.resolve(); }
    });
    return browser;
  } } };
});

it('returns captured pixels while browser shutdown is pending', async () => {
  const folder = await project('Image cleanup ');
  const store = await ProjectStore.open(folder);
  const asset = await store.addAsset(await readFile(new URL('../scripts/fixtures/heart.png', import.meta.url)), 'image/png', 'picture.png');
  await store.change({ id: 'seed', commands: [{ type: 'asset', asset },
    { type: 'create', object: { ...object('picture', 'image'), content: { text: 'picture.png', assetId: asset.id } } }] });
  let status: number | undefined;
  const result = callAgentTool(store, 'Probe', { requestId: 'look', tool: 'view_object', arguments: { id: 'picture' } });
  const observed = result.then(reply => { status = reply.status; });
  try {
    await closing.started.promise;
    // Drain promise jobs without choosing a machine-dependent millisecond threshold.
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(status).toBe(200);
    let drained = false;
    const draining = waitForVisualCleanup().then(() => { drained = true; });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(drained).toBe(false);
    closing.release.resolve();
    await draining;
    expect(drained).toBe(true);
  } finally {
    closing.release.resolve();
    await closing.done.promise;
    await observed;
    await waitForVisualCleanup();
    await cleanup(folder);
  }
}, 60_000);
