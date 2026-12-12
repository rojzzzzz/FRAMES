import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

it('stores grid choices in this browser and reads them after reloading', async () => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
  const first = await import('../src/client/preferences');
  expect(first.preferences()).toMatchObject({ showGrid: true, snapToGrid: false });
  first.setPreference('showGrid', false); first.setPreference('snapToGrid', true);
  vi.resetModules();
  expect((await import('../src/client/preferences')).preferences()).toMatchObject({ showGrid: false, snapToGrid: true });
  values.set('frames.preferences', '{"showGrid":"false","snapToGrid":1,"commentCounts":false}');
  vi.resetModules();
  expect((await import('../src/client/preferences')).preferences()).toMatchObject({ showGrid: true, snapToGrid: false, commentCounts: false });
});
