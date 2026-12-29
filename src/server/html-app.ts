import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BoardError } from '../domain/board.ts';
import { maxAppStorageBytes, type AppStorageSnapshot } from '../domain/html-app.ts';
import { htmlWithImages, type InlineImages } from './html-preview.ts';
import { writeFileAtomic } from './replace-file.ts';
export const htmlAppHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'unsafe-inline' data: blob:; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  'Connection-Allowlist': '(); webrtc=block; report-to=frames-app',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), payment=(), usb=(), serial=(), hid=(), bluetooth=(), clipboard-read=(), clipboard-write=()',
  'X-Content-Type-Options': 'nosniff',
  'X-DNS-Prefetch-Control': 'off',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

// No uploaded markup is parsed until this document has observed its own enforced policy.
const bootstrap = String.raw`
  if (typeof ReportingObserver !== 'function' || typeof RTCPeerConnection !== 'function') return;
  const observer = new ReportingObserver(() => {}, { types: ['connection-allowlist'] });
  observer.observe();
  try {
    new RTCPeerConnection().close();
  } catch { /* Some versions reject the constructor; others disable ICE. */ }
  observer.disconnect();
  if (!observer.takeRecords().some(report => report.type === 'connection-allowlist'
      && report.body.connection === 'webrtc' && report.body.disposition === 'enforce'
      && report.body.allowlist.length === 0)) return;

  const send = parent.postMessage.bind(parent);
  Object.defineProperty(window, 'frames', { value: Object.freeze({
    celebrate: () => { if (view.canWrite) send({ type: 'frames-html-effect', kind: 'confetti' }, boardOrigin); },
    rain: () => { if (view.canWrite) send({ type: 'frames-html-effect', kind: 'rain' }, boardOrigin); },
  }) });
  let view = JSON.parse(shared);
  const previousGenerations = new Set();
  const watchers = new Set(), calls = new Map();
  let lastCall = 0;
  const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const snapshot = () => ({ keys: copy(view.keys), owned: copy(view.owned) });
  function take(next) {
    if (next.generation === view.generation) {
      if (next.revision < view.revision) return;
    } else {
      if (previousGenerations.has(next.generation)) return;
      previousGenerations.add(view.generation);
    }
    const changed = JSON.stringify(next) !== JSON.stringify(view);
    view = next;
    if (!changed) return;
    for (const watcher of [...watchers]) {
      try { watcher(snapshot()); } catch (error) { setTimeout(() => { throw error; }); }
    }
  }
  function write(body, value) {
    return new Promise((resolve, reject) => {
      if (!view.canWrite) throw Object.assign(new Error('Join the board before making changes.'), { status: 403 });
      const text = JSON.stringify(value);
      if (text === undefined && value !== undefined) throw new TypeError('Shared values must be JSON.');
      const id = ++lastCall;
      calls.set(id, { resolve, reject });
      send({ type: 'frames-html-shared-write', id, body: text === undefined ? body : { ...body, value: JSON.parse(text) } }, boardOrigin);
    });
  }
  Object.defineProperty(window, 'shared', { configurable: true, writable: true, value: Object.freeze({
    get(...key) { return key.length ? Object.hasOwn(view.keys, key[0]) ? copy(view.keys[key[0]]) : undefined : snapshot(); },
    set: (key, value) => write({ key: String(key) }, value),
    mine: Object.freeze({ set: value => write({ mine: true }, value) }),
    onChange(watcher) { watchers.add(watcher); return () => { watchers.delete(watcher); }; },
    get me() { return copy(view.me); },
    get people() { return copy(view.people); },
  }) });
  let entries = new Map(initialState);
  const methods = new class {
    get length() { return entries.size; }
    key(index) { return [...entries.keys()][index >>> 0] ?? null; }
    getItem(key) { return entries.get(String(key)) ?? null; }
    setItem(key, value) { change(state => state.set(String(key), String(value))); }
    removeItem(key) { change(state => state.delete(String(key))); }
    clear() { change(state => state.clear()); }
  }();
  function change(update) {
    const next = new Map(entries);
    update(next);
    const encoded = JSON.stringify([...next]);
    if (new TextEncoder().encode(encoded).length > limit) {
      throw new DOMException('This card reached its storage limit.', 'QuotaExceededError');
    }
    entries = next;
    send({ type: 'frames-html-storage', encoded }, boardOrigin);
  }
  const storage = new Proxy(methods, {
    get(target, key) { return key in target ? target[key] : entries.get(key); },
    set(target, key, value) { methods.setItem(key, value); return true; },
    deleteProperty(target, key) { methods.removeItem(key); return true; },
    has(target, key) { return key in target || entries.has(key); },
    ownKeys(target) { return [...new Set([...Reflect.ownKeys(target), ...entries.keys()])]; },
    getOwnPropertyDescriptor(target, key) {
      return Reflect.getOwnPropertyDescriptor(target, key) ??
        (entries.has(key) ? { value: entries.get(key), enumerable: true, configurable: true, writable: true } : undefined);
    },
  });
  Object.defineProperty(window, 'localStorage', { value: storage });

  // Reuse this Document and its response policies while restoring normal HTML parser behavior.
  document.open();
  document.write(source);
  document.close();
  // Document.open() drops listeners, so the card hears the board page only from here on.
  addEventListener('message', event => {
    const { data } = event;
    if (event.source !== parent || event.origin !== boardOrigin || typeof data !== 'object' || data === null) return;
    if (data.type === 'frames-html-shared') take(data.payload);
    else if (data.type === 'frames-html-shared-result' && calls.has(data.id)) {
      const { resolve, reject } = calls.get(data.id);
      calls.delete(data.id);
      if (data.ok) { take(data.payload); resolve(); }
      else reject(Object.assign(new Error(data.error), { status: data.status }));
    }
  });
`;

export function htmlApp(bytes: Uint8Array, state: string, boardOrigin: string, images: InlineImages, shared: unknown): string {
  const parameters = JSON.stringify([htmlWithImages(bytes, images), JSON.parse(state), boardOrigin, maxAppStorageBytes, JSON.stringify(shared)]).replaceAll('<', '\\u003c');
  return `<!doctype html><meta charset="utf-8"><p>To run this app, open the board in an up-to-date browser such as Edge or Chrome.</p>
<script>(([source, initialState, boardOrigin, limit, shared]) => {${bootstrap}})(${parameters})</script>`;
}

type StorageScope = { project: string; boardId: string; participantId: string; objectId: string; incarnation: number; assetId: string };
type SavedStorage = AppStorageSnapshot & { copiedFrom?: string };
function storageFile({ project, boardId, participantId, objectId, incarnation, assetId }: StorageScope) {
  const card = createHash('sha256').update(JSON.stringify([boardId, objectId, incarnation, assetId])).digest('hex');
  return join(project, '.frames', 'app-storage', participantId, card + '.json');
}

async function readStorageFile(file: string): Promise<string | undefined> {
  return readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
}

async function readSnapshot(file: string): Promise<SavedStorage | undefined> {
  const text = await readStorageFile(file);
  return text === undefined ? undefined : JSON.parse(text) as SavedStorage;
}

function parseForTransfer(text: string | undefined): SavedStorage | undefined {
  if (text === undefined) return undefined;
  try {
    const saved = JSON.parse(text) as SavedStorage | null;
    if (typeof saved?.entries === 'string' && Number.isSafeInteger(saved.revision)) return saved;
  } catch { /* A damaged snapshot still belongs to its card, never to the whole board. */ }
  return undefined;
}

export async function readAppStorage(scope: StorageScope): Promise<string> {
  return (await readSnapshot(storageFile(scope)))?.entries ?? '[]';
}

/** The store orders this with identity merges, so a snapshot cannot miss the merge or overwrite a newer one. */
export async function writeAppStorage(scope: StorageScope, revision: number, body: Buffer) {
  const entries = body.toString('utf8');
  let state: unknown;
  try { state = JSON.parse(entries); } catch { /* Refused below. */ }
  if (!Number.isSafeInteger(revision) || revision <= 0 || !Array.isArray(state) || !state.every(entry => Array.isArray(entry) && entry.length === 2
    && typeof entry[0] === 'string' && typeof entry[1] === 'string')) {
    throw new BoardError('Invalid HTML app storage.');
  }
  const file = storageFile(scope);
  const saved = await readSnapshot(file);
  if (saved && saved.revision >= revision) return;
  await mkdir(join(file, '..'), { recursive: true });
  await writeFileAtomic(file, JSON.stringify({ revision, entries }));
}

/** Copies card data before the identities merge. Keep the old files readable if the merge cannot be saved. */
export async function copyAppStorage(project: string, from: string, to: string): Promise<void> {
  const root = join(project, '.frames', 'app-storage');
  const cards = await readdir(join(root, from)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  if (!cards.length) return;
  await mkdir(join(root, to), { recursive: true });
  for (const card of cards.sort()) {
    if (!/^[a-f0-9]{64}\.json$/.test(card)) continue;
    const target = join(root, to, card);
    const destination = await readStorageFile(target);
    const existing = parseForTransfer(destination);
    if (destination !== undefined && existing?.copiedFrom !== from) continue;
    const original = await readStorageFile(join(root, from, card));
    const source = parseForTransfer(original);
    if (source && (!existing || source.revision > existing.revision)) {
      await writeFileAtomic(target, JSON.stringify({ ...source, copiedFrom: from }));
    } else if (original !== undefined && destination === undefined) {
      await writeFileAtomic(target, original);
    }
  }
}
