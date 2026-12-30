import { afterEach, describe, expect, it } from 'vitest';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { applyRequest, createBoard, parseBoard, serializeBoard, type Board } from '../src/domain/board';
import { adoptBrowser } from '../src/domain/host-identity';
import { namesOf } from '../src/domain/participants';
import { createBoardServer } from '../src/server/http';
import { ProjectStore, writeAtomic } from '../src/server/store';
import { hostHeaders, must, cleanup, object, project  } from './helpers';

const token = '3f2b8c1e-7d4a-4e5b-9a6c-1d2e3f4a5b6c';
const browserId = `browser-${createHash('sha256').update(token).digest('hex')}`;

/** An older board: Host created it, then the host's own browser joined as Ana and worked, and Host acted before that. */
function olderBoard(): Board {
  let board = createBoard('Old', { id: 'owner', name: 'Host', kind: 'human', icon: 'stamps/star' }, '2026-12-01T10:00:00.000Z');
  board = applyRequest(board, { id: 'a', commands: [{ type: 'create', object: object('by-host') }] }, 'owner');
  board = { ...board, participants: { ...board.participants, [browserId]: { id: browserId, name: 'Collaborator 1', kind: 'human', icon: 'stamps/bolt' } } };
  board = applyRequest(board, { id: 'b', commands: [{ type: 'rename', participantId: browserId, name: 'Ana' }, { type: 'create', object: object('by-ana') }] }, browserId);
  board = applyRequest(board, { id: 'c', commands: [{ type: 'discuss', discussion: { id: 't', objectId: 'by-ana', message: { id: 'm', text: 'Hi @Host', mentions: ['owner', browserId] } } }] }, browserId);
  board = applyRequest(board, { id: 'd', commands: [{ type: 'react', messageId: 'm', emoji: '👍', participantId: 'owner', active: true }] }, 'owner');
  board = applyRequest(board, { id: 'e', commands: [{ type: 'react', messageId: 'm', emoji: '👍', participantId: browserId, active: true }] }, browserId);
  // All of it from before the local address acted as Host, when a browser there made a participant of its own.
  return { ...board, history: board.history.map(entry => ({ ...entry, timestamp: '2026-12-01T10:00:00.000Z' })) };
}

describe('adopting the host browser into the Host participant', () => {
  it('keeps every action and shows it under the browser participant name and icon', () => {
    const board = adoptBrowser(olderBoard(), browserId);
    expect(JSON.stringify(board)).not.toContain(browserId);
    expect(board.ownerId).toBe('owner');
    expect(board.participants['owner']).toMatchObject({ name: 'Ana', icon: 'stamps/bolt' });
    expect(Object.keys(board.participants)).toEqual(['owner']);
    const byAna = board.objects.find(o => o.id === 'by-ana')!, byHost = board.objects.find(o => o.id === 'by-host')!;
    expect(byAna.provenance.createdBy).toBe('owner');
    expect(byHost.provenance.createdBy).toBe('owner');
    expect(must(board.discussions[0], 'board.discussions[0]').messages[0]).toMatchObject({ authorId: 'owner', mentions: ['owner'] });
    expect(must(must(board.discussions[0], 'board.discussions[0]').messages[0], 'nested array entry').reactions).toEqual([{ emoji: '👍', participantIds: ['owner'] }]);
    expect(namesOf(board, 'owner')).toEqual(expect.arrayContaining(['Ana', 'Host', 'Collaborator 1']));
    expect(parseBoard(serializeBoard(board)).history.length).toBe(board.history.length);
  });

  it('keeps a name the owner chose', () => {
    let board = olderBoard();
    board = applyRequest(board, { id: 'r', commands: [{ type: 'rename', participantId: 'owner', name: 'Roberto' }] }, 'owner');
    expect(must(adoptBrowser(board, browserId).participants['owner'], 'adoptBrowser(board, browserId).participants.owner').name).toBe('Roberto');
  });

  it('leaves the board alone for the owner, an unknown participant or an agent', () => {
    const board = olderBoard();
    expect(adoptBrowser(board, 'owner')).toBe(board);
    expect(adoptBrowser(board, 'browser-unknown')).toBe(board);
    const withAgent = { ...board, participants: { ...board.participants, bot: { id: 'bot', name: 'Bot', kind: 'agent' as const } } };
    expect(adoptBrowser(withAgent, 'bot')).toBe(withAgent);
  });
});

const stops: (() => Promise<void>)[] = [];
afterEach(async () => { await Promise.all(stops.splice(0).map(stop => stop())); });

async function host(seed?: Board, folder?: string) {
  folder ??= await project('Host identity ');
  const client = join(folder, 'client');
  await mkdir(client, { recursive: true });
  await writeFile(join(client, 'index.html'), '<!doctype html><title>FRAMES</title>');
  if (seed) { await mkdir(join(folder, '.frames'), { recursive: true }); await writeAtomic(join(folder, '.frames', 'board.json'), seed); }
  const store = await ProjectStore.open(folder);
  const sharing = { publicOrigin: 'https://board.example.ts.net' };
  const server = createBoardServer(store, 'host-identity', client, undefined, undefined, sharing);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stops.push(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; });
  const local = (path: string, cookie?: string, init: RequestInit = {}) => fetch(url + path, { ...init, headers: { ...(cookie ? { Cookie: cookie } : {}), ...hostHeaders(server), ...init.headers } });
  const guest = (path: string, cookie?: string, init: RequestInit = {}) => fetch(url + path, { ...init, headers: { Host: 'board.example.ts.net', Origin: sharing.publicOrigin, 'X-Forwarded-For': '203.0.113.7', ...(cookie ? { Cookie: cookie } : {}), ...hostHeaders(server), ...init.headers } });
  return { folder, store, local, guest, url, stop: stops.pop()! };
}
const me = async (response: Response) => (await response.json()).id as string | null;

describe('who the local address saves as', () => {
  it('is the Host participant with a cookie, without one, and after a restart', async () => {
    const first = await host();
    const owner = first.store.ownerId;
    expect(await me(await first.local('/api/me'))).toBe(owner);
    expect(await me(await first.local('/api/me', `frames_browser=${token}`))).toBe(owner);
    const saved = await first.local('/api/commands', `frames_browser=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'n', commands: [{ type: 'create', object: object('mine') }] }) });
    expect((await saved.json()).objects[0].provenance.createdBy).toBe(owner);
    await first.stop();
    const second = await host(undefined, first.folder);
    expect(await me(await second.local('/api/me', `frames_browser=${token}`))).toBe(owner);
    expect(await me(await second.local('/api/me'))).toBe(owner);
    expect(Object.keys(second.store.read().participants)).toEqual([owner]);
    await cleanup(first.folder);
  });

  it('is never the Host participant for a Share-link guest', async () => {
    const { store, guest, folder } = await host();
    expect(await me(await guest('/api/me'))).toBeNull();
    expect(await me(await guest('/api/me', `frames_browser=${token}`))).toBe(browserId);
    expect(browserId).not.toBe(store.ownerId);
    const spoof = await guest('/api/commands', `frames_browser=${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'g', commands: [{ type: 'rename', participantId: store.ownerId, name: 'Mine' }] }) });
    expect(spoof.status).toBeGreaterThanOrEqual(400);
    expect(must(store.read().participants[store.ownerId], 'store.read().participants[store.ownerId]').name).toBe('Host');
    await cleanup(folder);
  });

  // Any page on 127.0.0.1 can give the host's browser a cookie, so an agent could join as a guest, post, and plant that guest's cookie.
  it('leaves someone who joined through the Share link as themselves when their cookie turns up in the host browser', async () => {
    const { store, local, guest, folder } = await host();
    const cookie = `frames_browser=${token}`, json = { 'Content-Type': 'application/json' };
    const save = (id: string, command: object) => guest('/api/commands', cookie, { method: 'POST', headers: json, body: JSON.stringify({ id, commands: [command] }) });
    expect((await save('join', { type: 'rename', participantId: browserId, name: 'Visitor' })).status).toBe(200);
    expect((await save('say', { type: 'discuss', discussion: { id: 't', objectId: null, message: { id: 'm', text: 'Approved.', mentions: [] } } })).status).toBe(200);

    expect(await me(await local('/api/me', cookie))).toBe(store.ownerId);

    expect(store.read().discussions[0]!.messages[0]!.authorId).toBe(browserId);
    expect(store.read().participants[browserId]!.name).toBe('Visitor');
    await cleanup(folder);
  });

  it('folds the host browser of an existing board into Host the first time it opens', async () => {
    const first = await host(olderBoard());
    expect(await me(await first.local('/api/me', `frames_browser=${token}`))).toBe('owner');
    const board = first.store.read();
    expect(Object.keys(board.participants)).toEqual(['owner']);
    expect(board.participants['owner']).toMatchObject({ name: 'Ana', icon: 'stamps/bolt' });
    expect(board.objects.find(o => o.id === 'by-ana')!.provenance.createdBy).toBe('owner');
    await first.stop();
    const second = await host(undefined, first.folder);
    expect(second.store.read()).toEqual(board);
    await cleanup(first.folder);
  });
});
