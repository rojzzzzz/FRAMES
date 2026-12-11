import { expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { callAgentTool } from '../src/server/agent';
import { ProjectStore } from '../src/server/store';
import { waitForVisualCleanup } from '../src/server/agent-visual';
import { cleanup, object, project } from './helpers';

const budget = vi.hoisted(() => ({ bytes: 0 }));
vi.mock('node:fs/promises', async importOriginal => {
  const original = await importOriginal<typeof import('node:fs/promises')>();
  return { ...original, async readFile(file: Parameters<typeof readFile>[0], options?: Parameters<typeof readFile>[1]) {
    const data = await original.readFile(file, options ?? null);
    if (/[/\\]dist[/\\]client[/\\].*\.js$/.test(String(file))) {
      budget.bytes += Buffer.byteLength(data);
      if (budget.bytes > 64 * 1024) throw new Error('Image rendering must not boot the interactive board application.');
    }
    return data;
  } };
});

it('renders an image with at most 64 KiB of client JavaScript, without a timing threshold', async () => {
  const folder = await project('Image render budget ');
  try {
    const store = await ProjectStore.open(folder);
    const asset = await store.addAsset(await readFile(new URL('../scripts/fixtures/heart.png', import.meta.url)), 'image/png', 'picture.png');
    await store.change({ id: 'seed', commands: [{ type: 'asset', asset },
      { type: 'create', object: { ...object('picture', 'image'), content: { text: 'picture.png', assetId: asset.id } } }] });
    const result = await callAgentTool(store, 'Probe', { requestId: 'look', tool: 'view_object', arguments: { id: 'picture' } });
    expect(budget.bytes).toBeLessThanOrEqual(64 * 1024);
    expect(result).toMatchObject({ status: 200 });
  } finally { await waitForVisualCleanup(); await cleanup(folder); }
}, 60_000);
