import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createBoardServer } from '../src/server/http';
import { basename, join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ProjectStore } from '../src/server/store';
import { exportBoard, exportProject, importArchive } from '../src/server/archive';
import { acquireHostLock } from '../src/server/host-lock';
import { createBoard, type Board } from '../src/domain/board';
import { hostHeaders, cleanup, must, object, project, repository } from './helpers';
import { collect, entriesOf, lying, rebuilt, zipOf } from './archive-helpers';

vi.mock('../src/server/host-lock', async original => {
  const real = await original<typeof import('../src/server/host-lock')>();
  return { ...real, acquireHostLock: vi.fn(real.acquireHostLock) };
});
const run = promisify(execFile);
const frames = (cwd: string, ...args: string[]) => run(process.execPath, [join(repository, 'bin', 'frames.mjs'), ...args], { cwd }).catch((error: { stderr: string }) => { throw new Error(error.stderr); });
const folders: string[] = [];
const fresh = async (prefix: string) => { const folder = await project(prefix); folders.push(folder); return folder; };
afterEach(async () => { for (const folder of folders.splice(0)) await cleanup(folder); });

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
/** Where the host keeps the shared data of one card, as docs/board-format.md describes it: a hash of the board, object and incarnation. */
const sharedStateName = (boardId: string, card: { objectId: string; incarnation: number }) => sha(Buffer.from(JSON.stringify([boardId, card.objectId, card.incarnation])));
const fileNames = async (folder: string): Promise<string[]> => (await readdir(folder, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(folder.length + 1).replaceAll('\\', '/')).sort();

/** A board with every kind of content, a collaborator, an agent task and fields this version of FRAMES does not know. */
async function richBoard(folder: string) {
  const store = await ProjectStore.open(folder);
  const upload = async (bytes: Buffer | string, mediaType: string, name: string) => store.addAsset(Buffer.from(bytes), mediaType, name);
  const picture = await upload(png, 'image/png', 'C:\\Users\\ana\\Pictures\\figure.png');
  const findings = await upload('# Findings\n\n![chart](figures/chart.png)\n', 'text/markdown', 'findings.md');
  const revised = await upload('# Findings\n\nRevised.\n', 'text/markdown', 'findings.md');
  const page = await upload('<h1>Page</h1><script>1</script>', 'text/html', 'page.html');
  await upload('never registered', 'text/markdown', 'orphan.md');
  const host = store.ownerId, collaborator = 'browser-1', agent = 'agent-1';
  const save = (id: string, commands: object[], by?: string, profile?: object) => store.change({ id, commands } as never, by, profile as never);
  await save('first', [
    { type: 'asset', asset: picture }, { type: 'asset', asset: findings }, { type: 'asset', asset: revised }, { type: 'asset', asset: page },
    { type: 'create', object: object('group', 'group') },
    { type: 'create', object: { ...object('note'), parent: 'group', content: { text: 'Note with **Markdown** and ünïcödé 日本語' } } },
    { type: 'create', object: { ...object('shape', 'shape'), content: { text: 'Shape', shape: 'cloud' } } },
    { type: 'create', object: { ...object('picture', 'image'), content: { text: '', assetId: picture.id } } },
    { type: 'create', object: { ...object('report', 'document'), content: { text: 'findings.md', assetId: findings.id, images: { 'figures/chart.png': picture.id } } } },
    { type: 'create', object: { ...object('app', 'document'), content: { text: 'page.html', assetId: page.id } } },
    { type: 'create', object: { ...object('pen', 'stroke'), content: { text: '', points: [[0, 0], [0.5, 1], [1, 0]] } } },
    { type: 'connect', connection: { id: 'link', ends: { source: { objectId: 'note', handle: 'right' }, target: { objectId: 'shape', handle: 'left' } }, label: 'depends on', style: { stroke: '#4f6357', arrow: 'end' } } },
    { type: 'set-title', title: 'Research board', expected: 0 },
  ]);
  const report = must(store.read().objects.find(o => o.id === 'report'), 'report');
  await save('revise', [{ type: 'set', objectId: 'report', field: 'assetId', value: revised.id, expected: must(report.versions['assetId'], 'assetId version'), incarnation: report.incarnation }]);
  await save('talk', [{ type: 'discuss', discussion: { id: 'talk', objectId: 'note', message: { id: 'hello', text: 'Can @Collaborator 2 check this?', mentions: [collaborator],
    area: { points: [[80, 80], [400, 80], [400, 320]], objectIds: ['note', 'pen'] } } } }], collaborator, { name: 'Collaborator 2', kind: 'human' });
  await save('react', [{ type: 'react', messageId: 'hello', emoji: '👍', participantId: collaborator, active: true }], collaborator);
  await store.changeAgent(agent, async () => ({ result: undefined, profile: { name: 'Codex', kind: 'agent' as const },
    request: { id: 'agent-edit', taskId: 'task-7', commands: [{ type: 'reply' as const, discussionId: 'talk', message: { id: 'answer', text: 'Checked.', mentions: [host] } }] } }));
  await store.idle();
  // What a newer FRAMES, or an integration, saved beside the fields this version knows.
  const file = join(folder, '.frames', 'board.json');
  const saved = JSON.parse(await readFile(file, 'utf8')) as Record<string, any>;
  saved['futureRoot'] = { nested: [1, { two: 2 }] };
  saved['extensions'] = { 'acme.sync': { cursor: 'abc', tags: ['x', 'y'] } };
  saved['objects'].find((o: { id: string }) => o.id === 'note').futureObject = { pinned: true };
  saved['objects'].find((o: { id: string }) => o.id === 'note').content.futureContent = 'kept';
  saved['participants'][collaborator].futureActor = 'kept';
  saved['history'][0].futureHistory = 7;
  await writeFile(file, JSON.stringify(saved, null, 2) + '\n');
  return { saved, picture, findings, revised, page };
}

describe('a board exported to a .frames archive and imported in another project', () => {
  it('is the same board with the same files, including fields this version does not know', async () => {
    const source = await fresh('Archive source '), target = await fresh('Archive target ');
    const { saved, picture, findings, revised, page } = await richBoard(source);
    const archive = await collect(await exportProject(source));

    const imported = await importArchive(archive, target);

    expect(imported).toEqual({ title: 'Research board', objects: 7, files: 4 });
    const board = JSON.parse(await readFile(join(target, '.frames', 'board.json'), 'utf8')) as Board;
    expect(board).toEqual(saved);
    expect(board['futureRoot' as keyof Board]).toEqual({ nested: [1, { two: 2 }] });
    expect(board.extensions).toEqual({ 'acme.sync': { cursor: 'abc', tags: ['x', 'y'] } });
    expect(board.discussions[0]?.messages[0]?.area).toEqual({ points: [[80, 80], [400, 80], [400, 320]], objectIds: ['note', 'pen'] });
    expect(board.history.map(entry => entry.actorId)).toContain('agent-1');
    expect(board.history.find(entry => entry.taskId === 'task-7')).toBeDefined();
    // Both Markdown revisions stay: history names the old file, and nothing is dropped silently.
    expect(Object.keys(board.assets).sort()).toEqual([findings.id, page.id, picture.id, revised.id].sort());
    for (const [id, bytes] of [[picture.id, png], [page.id, Buffer.from('<h1>Page</h1><script>1</script>')]] as const) {
      const asset = must(board.assets[id], 'asset');
      expect(sha(await readFile(join(target, '.frames', asset.path)))).toBe(sha(bytes));
    }
    // `server.guard` is the empty lock file every start of FRAMES leaves.
    expect(await fileNames(join(target, '.frames'))).toEqual(
      ['board.json', 'server.guard', ...Object.values(board.assets).map(asset => asset.path)].sort());
    // The imported project opens as a working board.
    const store = await ProjectStore.open(target);
    expect(store.read()).toEqual(saved);
    const moved = await store.change({ id: 'after-import', commands: [{ type: 'create', object: object('after') }] });
    expect(moved.board.revision).toBe(saved['revision'] + 1);
  });

  it('holds exactly the manifest, the board and the registered files, with no host paths, secrets or sessions', async () => {
    const source = await fresh('Archive contents ');
    await richBoard(source);
    await writeFile(join(source, '.frames', 'agent-secret'), 'top-secret');
    await writeFile(join(source, '.frames', 'agents.json'), '{"version":1}');
    await writeFile(join(source, '.frames', 'server.lock'), '{"pid":1}');
    await mkdir(join(source, '.frames', 'app-storage', 'someone'), { recursive: true });
    await writeFile(join(source, '.frames', 'app-storage', 'someone', 'card.json'), '{}');

    const entries = await entriesOf(await collect(await exportProject(source)));

    const board = JSON.parse(must(entries.get('board.json'), 'board.json').toString('utf8')) as Board;
    expect([...entries.keys()].sort()).toEqual(['board.json', 'manifest.json', ...Object.values(board.assets).map(asset => asset.path)].sort());
    expect(entries.has('assets/' + sha(Buffer.from('never registered')) + '.md')).toBe(false);
    const manifest = JSON.parse(must(entries.get('manifest.json'), 'manifest').toString('utf8'));
    expect(manifest).toMatchObject({ format: 'frames-archive', version: 1, boardId: board.id, title: 'Research board', revision: board.revision });
    expect(manifest.exportedAt).toMatch(/^\d{4}-\d\d-\d\dT/);
    for (const [name, bytes] of entries) {
      if (name.startsWith('assets/')) continue;
      expect(bytes.toString('utf8')).not.toContain(source);
      expect(bytes.toString('utf8')).not.toContain('top-secret');
    }
  });
});

/** The shared data two people left in the HTML card `app` of a rich board; returns where its file is and the card's identity. */
async function shareData(folder: string) {
  const store = await ProjectStore.open(folder);
  const app = must(store.read().objects.find(o => o.id === 'app'), 'app');
  const card = { objectId: 'app', incarnation: app.incarnation };
  await store.shared.write(card, store.ownerId, { key: 'question', value: 'Which colour? ünïcödé 日本語' });
  await store.shared.write(card, 'browser-1', { mine: true, value: { vote: 'green' } });
  const file = join(folder, '.frames', 'shared-state', sharedStateName(store.boardId, card) + '.json');
  return { store, card, file, boardId: store.boardId };
}

describe('the shared data of HTML cards in an archive', () => {
  it('moves with the board, and what is private to one person or left from a removed card stays behind', async () => {
    const source = await fresh('Archive shared source '), target = await fresh('Archive shared target ');
    await richBoard(source);
    const { card, file, boardId } = await shareData(source);
    const entry = 'shared-state/' + sharedStateName(boardId, card) + '.json';
    const stray = sharedStateName(boardId, { objectId: 'removed-card', incarnation: 1 }) + '.json';
    await writeFile(join(source, '.frames', 'shared-state', stray), JSON.stringify({ objectId: 'removed-card', incarnation: 1, revision: 1, keys: [['gone', 1]], owned: [] }));
    await mkdir(join(source, '.frames', 'app-storage', 'browser-1'), { recursive: true });
    await writeFile(join(source, '.frames', 'app-storage', 'browser-1', 'card.json'), '{"private":true}');
    const archive = await collect(await exportProject(source));

    const entries = await entriesOf(archive);
    expect([...entries.keys()].filter(name => name.startsWith('shared-state/'))).toEqual([entry]);
    expect(must(entries.get(entry), 'shared data')).toEqual(await readFile(file));
    expect(JSON.parse(must(entries.get('manifest.json'), 'manifest').toString())).toMatchObject({ version: 2, sharedState: [entry] });

    await importArchive(archive, target);

    expect(await fileNames(join(target, '.frames', 'shared-state'))).toEqual([sharedStateName(boardId, card) + '.json']);
    expect(await readFile(join(target, '.frames', 'shared-state', sharedStateName(boardId, card) + '.json'))).toEqual(await readFile(file));
    expect(await fileNames(join(target, '.frames'))).not.toContain('app-storage/browser-1/card.json');
    const imported = await ProjectStore.open(target);
    expect(await imported.shared.read(card)).toEqual({ revision: 2, keys: { question: 'Which colour? ünïcödé 日本語' }, owned: { 'browser-1': { vote: 'green' } } });
  });
});

describe('importing shared data that cannot be trusted', () => {
  let valid: Buffer, target: string, before: string[], entry: string, shared: string, boardId: string, card: { objectId: string; incarnation: number };
  const setup = async () => {
    const source = await fresh('Archive shared refused source ');
    await richBoard(source);
    ({ boardId, card } = await shareData(source));
    entry = 'shared-state/' + sharedStateName(boardId, card) + '.json';
    valid = await collect(await exportProject(source));
    shared = must((await entriesOf(valid)).get(entry), 'shared data').toString('utf8');
    target = await fresh('Archive shared refused target ');
    await writeFile(join(target, 'notes.txt'), 'my notes');
    before = await fileNames(target);
  };
  const manifestWith = (files: Map<string, Buffer>, change: object) => files.set('manifest.json', Buffer.from(JSON.stringify({ ...JSON.parse(must(files.get('manifest.json'), 'manifest').toString()), ...change })));
  /** The archive holds `bytes` as its only shared data, under `name`, which its manifest lists. */
  const holding = (name: string, bytes: string) => rebuilt(valid, files => { files.delete(entry); files.set(name, Buffer.from(bytes)); manifestWith(files, { sharedState: [name] }); });
  const refused = async (archive: Buffer, message: string) => {
    await expect(importArchive(archive, target)).rejects.toThrow(message);
    expect(await fileNames(target)).toEqual(before);
  };

  it('refuses data of a card that is not on the board, or filed under another card\'s name', async () => {
    await setup();
    const other = { objectId: 'removed-card', incarnation: 1 }, otherName = 'shared-state/' + sharedStateName(boardId, other) + '.json';
    const data = JSON.stringify({ ...other, revision: 1, keys: [['a', 1]], owned: [] });
    await refused(await holding(otherName, data), `The archive's ${otherName} holds shared data of a card that is not on the board. Nothing was imported.`);
    const renamed = 'shared-state/' + 'a'.repeat(64) + '.json';
    await refused(await holding(renamed, shared), `The archive's ${renamed} is not the file of the card it names. Nothing was imported.`);
    const elsewhere = 'shared-state/' + sharedStateName('another-board', card) + '.json';
    await refused(await holding(elsewhere, shared), `The archive's ${elsewhere} is not the file of the card it names. Nothing was imported.`);
  });

  it('refuses a file that is not the shared data FRAMES keeps', async () => {
    await setup();
    for (const bytes of ['not json', '[]', JSON.stringify({ ...JSON.parse(shared), keys: [['a']] }), JSON.stringify({ ...JSON.parse(shared), owned: {} }),
      JSON.stringify({ ...JSON.parse(shared), revision: -1 }), JSON.stringify({ ...JSON.parse(shared), objectId: '' })]) {
      await refused(await holding(entry, bytes), `The archive's ${entry} is not shared data FRAMES can read. Nothing was imported.`);
    }
  });

  it('refuses a manifest and package that disagree about which shared data there is', async () => {
    await setup();
    await refused(await rebuilt(valid, files => files.delete(entry)), `The archive is incomplete: ${entry} is missing. Nothing was imported.`);
    await refused(await rebuilt(valid, files => manifestWith(files, { sharedState: [] })), `The archive holds ${JSON.stringify(entry)}, which no board object uses. Nothing was imported.`);
    await refused(await rebuilt(valid, files => manifestWith(files, { version: 1 })), `The archive holds ${JSON.stringify(entry)}, which no board object uses. Nothing was imported.`);
    for (const sharedState of [undefined, 'x', [5], ['shared-state/../x.json'], [entry, entry]]) {
      await refused(await rebuilt(valid, files => manifestWith(files, { sharedState })), 'This is not a FRAMES archive: its manifest.json is incomplete.');
    }
  });

  it('refuses shared data that is too large, or named like a place outside the archive', async () => {
    await setup();
    await refused(lying(valid, entry, 'size', 300_000), `${entry} is larger than a FRAMES archive may hold. Nothing was imported.`);
    const name = 'shared-state/../../escape.json';
    await refused(await holding(name, shared), `The archive holds a file with an unsafe name, ${JSON.stringify(name)}. Nothing was imported.`);
  });

  it('never replaces shared data already in the project, but accepts the same data', async () => {
    await setup();
    const folder = join(target, '.frames', 'shared-state');
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, entry.slice('shared-state/'.length)), 'someone else');
    before = await fileNames(target);
    await refused(valid, `${join(target, '.frames', entry)} already exists and holds different data. Nothing was imported.`);
    expect(await readFile(join(folder, entry.slice('shared-state/'.length)), 'utf8')).toBe('someone else');

    await writeFile(join(folder, entry.slice('shared-state/'.length)), shared);
    await importArchive(valid, target);
    expect(await readFile(join(folder, entry.slice('shared-state/'.length)), 'utf8')).toBe(shared);
  });

  it('keeps what a newer FRAMES saved beside the fields this one knows', async () => {
    await setup();
    const richer = JSON.stringify({ ...JSON.parse(shared), futureField: { nested: [1, 2] } });
    await importArchive(await holding(entry, richer), target);
    expect(await readFile(join(target, '.frames', entry), 'utf8')).toBe(richer);
  });

  it('refuses to export shared data it could not import, saying which card', async () => {
    const source = await fresh('Archive shared broken source ');
    await richBoard(source);
    const { file } = await shareData(source);
    await writeFile(file, 'not json');
    await expect(exportProject(source)).rejects.toThrow(`Cannot export: the shared data of the card app (shared-state/${basename(file)}) is damaged or too large. Restore or delete it, then export again.`);
    await writeFile(file, JSON.stringify({ objectId: 'app', incarnation: 1, revision: 1, keys: [['big', 'x'.repeat(300_000)]], owned: [] }));
    await expect(exportProject(source)).rejects.toThrow('is damaged or too large.');
  });

  it('refuses to export more files and shared data together than an archive holds', async () => {
    const folder = await fresh('Archive shared crowded ');
    const board = createBoard('Crowded', { id: 'host', name: 'Host', kind: 'human' });
    for (let index = 0; index < 20_000; index++) {
      const id = index.toString(16).padStart(64, '0');
      board.assets[id] = { id, mediaType: 'image/png', size: 1, name: 'a.png', path: `assets/${id}.png`, provenance: { createdBy: 'host', createdAt: board.createdAt } };
    }
    board.objects.push({ ...object('app', 'document'), incarnation: 1 } as never);
    const shared = join(folder, '.frames', 'shared-state');
    await mkdir(shared, { recursive: true });
    await writeFile(join(shared, sharedStateName(board.id, { objectId: 'app', incarnation: 1 }) + '.json'), JSON.stringify({ objectId: 'app', incarnation: 1, revision: 1, keys: [], owned: [] }));
    await expect(exportBoard(board, asset => asset.path, folder)).rejects.toThrow('Cannot export: the board\'s files and the shared data of its cards add up to more than 20000, more than an archive holds.');
  });
});

describe('importing an archive that cannot be trusted', () => {
  const pictureId = sha(png), pictureFile = `assets/${pictureId}.png`;
  let valid: Buffer, target: string, before: string[];
  const setup = async () => {
    const source = await fresh('Archive refused source ');
    await richBoard(source);
    valid = await collect(await exportProject(source));
    target = await fresh('Archive refused target ');
    await writeFile(join(target, 'notes.txt'), 'my notes');
    before = await fileNames(target);
  };
  /** The import is refused with `message`, and the project folder is exactly as it was. */
  const refused = async (archive: Buffer, message: string) => {
    await expect(importArchive(archive, target)).rejects.toThrow(message);
    expect(await fileNames(target)).toEqual(before);
    expect(await readFile(join(target, 'notes.txt'), 'utf8')).toBe('my notes');
  };

  it('refuses files that are not ZIP packages or were cut short', async () => {
    await setup();
    await refused(Buffer.from('hello'), 'This file is not a FRAMES archive: it is not a ZIP package.');
    await refused(Buffer.alloc(500, 7), 'This file is not a FRAMES archive: it is not a ZIP package, or it was cut short.');
    await refused(valid.subarray(0, valid.length - 400), 'This file is not a FRAMES archive: it is not a ZIP package, or it was cut short.');
  });

  it('refuses a version or format it does not know, and reports the version', async () => {
    await setup();
    const manifest = (change: object) => rebuilt(valid, files => files.set('manifest.json', Buffer.from(JSON.stringify({ ...JSON.parse(must(files.get('manifest.json'), 'manifest').toString()), ...change }))));
    await refused(await manifest({ version: 4 }), 'This archive uses format version 4, which this FRAMES cannot import. Update FRAMES, then import it again. Nothing was imported.');
    await refused(await manifest({ format: 'something-else' }), 'This is not a FRAMES archive: its manifest.json does not say so.');
    await refused(await manifest({ boardId: 'another-board' }), 'The archive is inconsistent: its manifest describes a different board than board.json. Nothing was imported.');
    await refused(await rebuilt(valid, files => files.delete('manifest.json')), 'The archive is incomplete: manifest.json is missing. Nothing was imported.');
    await refused(await rebuilt(valid, files => files.set('board.json', Buffer.from(must(files.get('board.json'), 'board').toString().replace('"version": 1', '"version": 2')))),
      "The archive's board.json cannot be opened: Unsupported board format or version. Use a compatible FRAMES version. Nothing was imported.");
  });

  it('refuses files that name a place outside the archive, or that the format does not hold', async () => {
    await setup();
    for (const name of ['../evil.txt', '/absolute.txt', 'C:/windows.txt', 'assets/../../escape.txt', 'assets\\..\\escape.txt']) {
      await refused(await rebuilt(valid, files => files.set(name, Buffer.from('x'))), `The archive holds a file with an unsafe name, ${JSON.stringify(name)}. Nothing was imported.`);
    }
    await refused(await rebuilt(valid, files => files.set('.frames/agent-secret', Buffer.from('x'))), 'The archive holds ".frames/agent-secret", which is not part of the format. Nothing was imported.');
    const extra = `assets/${'c'.repeat(64)}.png`;
    await refused(await rebuilt(valid, files => files.set(extra, Buffer.from('x'))), `The archive holds "${extra}", which no board object uses. Nothing was imported.`);
    const board = must((await entriesOf(valid)).get('board.json'), 'board');
    await refused(await zipOf([['board.json', board], ['board.json', board]]), 'The archive lists board.json twice. Nothing was imported.');
  });

  it('refuses an archive with a missing or altered file', async () => {
    await setup();
    await refused(await rebuilt(valid, files => files.delete(pictureFile)), `The archive is incomplete: ${pictureFile} is missing. Nothing was imported.`);
    await refused(await rebuilt(valid, files => files.set(pictureFile, Buffer.from('not the picture'))),
      `The archive is damaged: ${pictureFile} is not the file figure.png the board saved. Nothing was imported.`);
    await refused(lying(valid, pictureFile, 'size', 1), `${pictureFile} has inconsistent sizes. Nothing was imported.`);
  });

  it('refuses files that unpack to more than they declare, or that are encrypted or too large', async () => {
    await setup();
    const bigName = 'assets/' + sha(Buffer.from('<h1>Page</h1><script>1</script>')) + '.html';
    const bomb = await rebuilt(valid, files => files.set(bigName, Buffer.alloc(5_000_000)));
    await refused(lying(bomb, bigName, 'size', 4500), `${bigName} is damaged or unpacks to more than it declares. Nothing was imported.`);
    await refused(lying(valid, pictureFile, 'size', 26_000_000), `${pictureFile} is larger than a FRAMES archive may hold. Nothing was imported.`);
    await refused(lying(valid, 'board.json', 'flags', 0x0801), 'board.json is encrypted. FRAMES archives are not encrypted. Nothing was imported.');
    await refused(lying(valid, 'board.json', 'method', 14), 'board.json uses a compression this FRAMES does not support. Nothing was imported.');
  });

  it('never replaces a board or a different file already in the project', async () => {
    await setup();
    await importArchive(valid, target);
    const board = await readFile(join(target, '.frames', 'board.json'), 'utf8');
    await expect(importArchive(valid, target)).rejects.toThrow('already holds a FRAMES board. Import into a project folder that has none. Nothing was imported.');
    expect(await readFile(join(target, '.frames', 'board.json'), 'utf8')).toBe(board);

    const elsewhere = await fresh('Archive elsewhere ');
    await mkdir(join(elsewhere, '.frames', 'assets'), { recursive: true });
    await writeFile(join(elsewhere, '.frames', 'assets', `${pictureId}.png`), 'someone else');
    await expect(importArchive(valid, elsewhere)).rejects.toThrow('already exists and holds a different file. Nothing was imported.');
    expect(await readFile(join(elsewhere, '.frames', 'assets', `${pictureId}.png`), 'utf8')).toBe('someone else');
    expect(await fileNames(join(elsewhere, '.frames'))).toEqual([`assets/${pictureId}.png`]);
  });

  it('never replaces the board of a FRAMES that starts in the folder while the import runs', async () => {
    await setup();
    const starting = await acquireHostLock(target);
    if (starting.reused) throw new Error('Nothing else runs in this folder.');
    const importing = importArchive(valid, target).then(() => 'imported', (error: Error) => error.message);
    await new Promise(resolve => setTimeout(resolve, 400));
    const theirs = await ProjectStore.open(target);
    await theirs.change({ id: 'note', commands: [{ type: 'create', object: object('theirs') }] });
    await starting.release();
    expect(await importing).toBe(`${target} already holds a FRAMES board. Import into a project folder that has none. Nothing was imported.`);
    expect((await ProjectStore.open(target)).read().objects.map(item => item.id)).toEqual(['theirs']);
  });
  it('is still an import when another program holds the lock file at the end', async () => {
    await setup();
    vi.mocked(acquireHostLock).mockImplementationOnce(async folder => {
      const { acquireHostLock: acquire } = await vi.importActual<typeof import('../src/server/host-lock')>('../src/server/host-lock');
      const lock = await acquire(folder);
      if (lock.reused) throw new Error('Nothing else runs in this folder.');
      return { ...lock, release: async () => { await lock.release(); throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); } };
    });
    await expect(importArchive(valid, target)).resolves.toMatchObject({ title: 'Research board' });
    expect((await ProjectStore.open(target)).read().title).toBe('Research board');
  });
  it('refuses to export a board with more files than an archive holds, instead of making one that cannot be imported', async () => {
    const board = createBoard('Crowded', { id: 'host', name: 'Host', kind: 'human' });
    for (let index = 0; index < 20_001; index++) {
      const id = index.toString(16).padStart(64, '0');
      board.assets[id] = { id, mediaType: 'image/png', size: 1, name: 'a.png', path: `assets/${id}.png`, provenance: { createdBy: 'host', createdAt: board.createdAt } };
    }
    await expect(exportBoard(board, asset => asset.path, 'unused')).rejects.toThrow('Cannot export: the board registers more than 20000 files, more than an archive holds.');
  });

  it('refuses to export a board whose file is gone, saying which', async () => {
    const source = await fresh('Archive broken source ');
    await richBoard(source);
    await writeFile(join(source, '.frames', pictureFile), 'x');
    await expect(exportProject(source)).rejects.toThrow(`Cannot export: the file figure.png (${pictureFile}) is not the file the board saved. Restore it, then export again.`);
  });
});

describe('the Export board address of a running host', () => {
  it('sends the archive of the saved board as a download that imports elsewhere', async () => {
    const source = await fresh('Archive host source '), target = await fresh('Archive host target ');
    const { saved } = await richBoard(source);
    const { card } = await shareData(source);
    const store = await ProjectStore.open(source);
    const server = createBoardServer(store, 'archive-host', source);
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/export`;
      const answer = await fetch(url, { headers: hostHeaders(server) });
      expect(answer.status).toBe(200);
      expect(answer.headers.get('content-type')).toBe('application/zip');
      expect(answer.headers.get('content-disposition')).toBe('attachment; filename="Research board.frames"; filename*=UTF-8\'\'Research%20board.frames');
      await importArchive(Buffer.from(await answer.arrayBuffer()), target);
      expect((await ProjectStore.open(target)).read()).toEqual(saved);
      expect((await (await ProjectStore.open(target)).shared.read(card)).keys).toEqual({ question: 'Which colour? ünïcödé 日本語' });
      const guest = await fetch(url, { headers: { 'X-Forwarded-For': '203.0.113.7' } });
      expect(guest.status).toBe(403);
    } finally { server.close(); server.closeAllConnections(); await once(server, 'close'); await store.idle(); }
  });
});

describe('the frames export and frames import commands', () => {
  it('move a board to another project folder', async () => {
    const source = await fresh('Archive cli source '), target = await fresh('Archive cli target ');
    const { saved } = await richBoard(source);

    const exported = await frames(source, 'export');
    expect(exported.stdout).toBe(`Exported ${join(source, 'Research board.frames')}\n`);
    const archive = join(source, 'Research board.frames');
    await expect(frames(source, 'export')).rejects.toThrow('already exists. Choose another name with --out.');
    const named = join(source, 'copy.frames');
    expect((await frames(target, 'export', source, '--out', named)).stdout).toBe(`Exported ${named}\n`);

    const imported = await frames(target, 'import', archive);
    expect(imported.stdout).toBe(`Imported "Research board" (7 objects, 4 files) into ${target}. Open it with: frames\n`);
    expect((await ProjectStore.open(target)).read()).toEqual(saved);
    await expect(frames(target, 'import', archive)).rejects.toThrow('already holds a FRAMES board. Import into a project folder that has none. Nothing was imported.');

    const folder = join(target, 'nested', 'second');
    expect((await frames(source, 'import', archive, folder)).stdout).toBe(`Imported "Research board" (7 objects, 4 files) into ${folder}. Open it with: frames "${folder}"\n`);
  });

  it('count one object and one file in the singular', async () => {
    const source = await fresh('Archive cli one '), target = await fresh('Archive cli one target ');
    const store = await ProjectStore.open(source);
    await store.change({ id: 'one', commands: [{ type: 'create', object: object('note') }] });
    await frames(source, 'export', '--out', join(target, 'one.frames'));
    expect((await frames(target, 'import', 'one.frames')).stdout).toBe(`Imported "${store.read().title}" (1 object, 0 files) into ${target}. Open it with: frames\n`);
  });

  it('say what is missing', async () => {
    const folder = await fresh('Archive cli empty ');
    await expect(frames(folder, 'export')).rejects.toThrow(`There is no FRAMES board in ${folder}.`);
    await expect(frames(folder, 'import')).rejects.toThrow('Name the .frames archive to import: frames import <archive> [project-folder]');
    await expect(frames(folder, 'import', join(folder, 'missing.frames'))).rejects.toThrow('Cannot read');
  });
});
