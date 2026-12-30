import { expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanup, object, project, startHost } from './helpers';

// Bytes that line-ending or text conversion would change.
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x0a, 0x0d, 0x0a, 0xff, 0xfe, 0x7f]);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

type Host = Awaited<ReturnType<typeof startHost>>;
const save = (host: Host, id: string, commands: unknown[]) =>
  fetch(host.url + 'api/commands', { method: 'POST', headers: { ...host.headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ id, commands }) });
const upload = (host: Host, bytes: Uint8Array<ArrayBuffer>, name: string) =>
  fetch(host.url + 'api/assets', { method: 'POST', headers: { ...host.headers, 'Content-Type': 'image/png', 'X-Frames-Asset-Name': encodeURIComponent(name) }, body: new Blob([bytes]) });
async function leftovers(folder: string) {
  const names = [...await readdir(join(folder, '.frames')), ...(await readdir(join(folder, '.frames', 'assets')).catch(() => []))];
  return names.filter(name => name.endsWith('.tmp'));
}

it('removes what interrupted writes left behind and reopens the last confirmed revision with its assets', async () => {
  const folder = await project('Recovery café ');
  let host: Host | undefined;
  try {
    host = await startHost(folder);
    const asset = await (await upload(host, png, 'diagram.png')).json();
    const saved = await (await save(host, 'confirmed', [{ type: 'asset', asset }, { type: 'create', object: { ...object('image', 'image'), content: { text: '', assetId: asset.id } } }])).json();
    await host.stop();
    // A host killed in the middle of a write leaves half-written files beside the real ones, never in place of them.
    const planted = [
      join(folder, '.frames', '.board.json-5b0f5a52-0f6d-4a52-8d3c-9a1c2a1b7d10.tmp'),
      join(folder, '.frames', 'assets', `.${asset.id}.png-8e2c9a71-3b64-4e0e-b0f2-1d5a7c9e4f33.tmp`),
      join(folder, '.frames', '.agents.json-0c1d2e3f-4a5b-4c6d-8e7f-0123456789ab.tmp'),
    ];
    await writeFile(planted[0]!, '{"format":"frames-board","revision":999,"objects":[{"id":"half');
    await writeFile(planted[1]!, png.subarray(0, 4));
    await writeFile(planted[2]!, '{"version":1,"agents":{"codex":{"enab');
    host = await startHost(folder);
    expect(await (await fetch(host.url + 'api/board')).json()).toEqual(saved);
    expect(await leftovers(folder)).toEqual([]);
    expect(new Uint8Array(await (await fetch(`${host.url}api/assets/${asset.id}`)).arrayBuffer())).toEqual(png);
  } finally { await host?.stop(); await cleanup(folder); }
});

it('keeps every acknowledged save when the host is killed during a burst of saves and uploads', async () => {
  const folder = await project('Killed during writes ');
  let host: Host | undefined;
  try {
    host = await startHost(folder);
    const acknowledged: { id: string; revision: number }[] = [];
    const burst = Array.from({ length: 40 }, async (_, index) => {
      const bytes = new Uint8Array([...png, index, index + 1]);
      try {
        const asset = await (await upload(host!, bytes, `picture-${index}.png`)).json();
        const id = `save-${index}`;
        const response = await save(host!, id, [{ type: 'asset', asset }, { type: 'create', object: { ...object(`image-${index}`, 'image'), content: { text: '', assetId: asset.id } } }]);
        if (response.status === 200) acknowledged.push({ id, revision: (await response.json()).revision });
      } catch { /* The host was killed while this request was open. */ }
    });
    await expect.poll(() => acknowledged.length, { timeout: 15000 }).toBeGreaterThan(2);
    host.child.kill('SIGKILL');
    await Promise.all(burst);
    await host.stop();
    host = await startHost(folder);
    const board = await (await fetch(host.url + 'api/board')).json();
    expect(board.revision).toBeGreaterThanOrEqual(Math.max(...acknowledged.map(item => item.revision)));
    const saved = new Set(board.history.map((entry: { id: string }) => entry.id));
    for (const { id } of acknowledged) expect(saved.has(id), `${id} was acknowledged`).toBe(true);
    // Every asset the board holds is whole: it is served byte for byte under the hash it is named by.
    for (const id of Object.keys(board.assets)) {
      const bytes = new Uint8Array(await (await fetch(`${host.url}api/assets/${id}`)).arrayBuffer());
      expect(sha(bytes)).toBe(id);
    }
    expect(await leftovers(folder)).toEqual([]);
  } finally { await host?.stop(); await cleanup(folder); }
});

it('does not trust an asset file whose bytes changed under the same size', async () => {
  const folder = await project('Damaged asset ');
  let host: Host | undefined;
  try {
    host = await startHost(folder);
    const asset = await (await upload(host, png, 'diagram.png')).json();
    await host.stop();
    const file = join(folder, '.frames', 'assets', `${asset.id}.png`);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, new Uint8Array(png.length).fill(7));
    host = await startHost(folder);
    expect((await upload(host, png, 'diagram.png')).status).toBe(201);
    expect(new Uint8Array(await readFile(file))).toEqual(png);
  } finally { await host?.stop(); await cleanup(folder); }
});
