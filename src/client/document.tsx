import { useCallback, useEffect, useRef, useState } from 'react';
import { BoardError, MARKDOWN_TYPE, portableName, type BoardObject, type NewAsset } from '../domain/board';
import { maxAppStorageBytes, type AppStorageSnapshot } from '../domain/html-app';
import { LocalFiles, useAssetUrls } from './board-assets';
import type { Editor } from './editor';
import { Markdown } from './markdown';
import { onSharedChange } from './shared-channel';
import { imagePaths } from '../domain/markdown-images';

/** Markdown sources already read, by asset: a document added in this browser shows before the host serves its file. */
const sources = new LocalFiles();
export const rememberSource = (assetId: string, source: string) => { sources.set(assetId, source); };
/** A Markdown file's text, read from the host unless this browser has it already. */
export async function markdownSource(assetId: string, url: string): Promise<string> {
  const known = sources.get(assetId);
  if (known !== undefined) return known;
  const response = await fetch(url);
  if (!response.ok) throw new Error('This document could not be read from the host. Reload to try again.');
  const text = await response.text();
  sources.set(assetId, text);
  return text;
}

export function HtmlDocumentBody({ object, assetId, boardId, me, ready }: { object: BoardObject; assetId: string; boardId: string; me: string; ready: boolean }) {
  const name = object.content.text;
  const appUrl = `/api/html-apps/${object.id}/${object.incarnation}/${assetId}`;
  const imagesKey = Object.values((object.content.images ?? {}) as Record<string, string>).map(id => id.slice(0, 8)).join('');
  const pendingKey = `frames-app-pending:${JSON.stringify([boardId, me, appUrl])}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const writes = useRef(Promise.resolve());
  const pending = useRef<AppStorageSnapshot | undefined>(undefined);
  const lastRevision = useRef(0);
  const [running, setRunning] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const savePending = useCallback(() => {
    writes.current = writes.current.then(async () => {
      const snapshot = pending.current;
      if (!snapshot) return;
      try {
        const response = await fetch(appUrl, { method: 'PUT', body: snapshot.entries, keepalive: true, headers: {
          'X-Frames-Board': boardId, 'X-Frames-App-Revision': String(snapshot.revision), 'Content-Type': 'application/json',
        } });
        // A guest who has not joined is refused every save; there is nothing to keep for them, and nothing to keep trying.
        const refused = response.status === 403;
        setStorageFailed(!response.ok && !refused);
        if ((!response.ok && !refused) || pending.current !== snapshot) return;
        pending.current = undefined;
        try { sessionStorage.removeItem(pendingKey); } catch { /* The host has saved it. */ }
      } catch { setStorageFailed(true); }
    });
    return writes.current;
  }, [appUrl, boardId, pendingKey]);
  useEffect(() => {
    function saveState(event: MessageEvent) {
      if (event.origin !== 'null' || event.source !== frame.current?.contentWindow
        || event.data?.type !== 'frames-html-storage' || typeof event.data.encoded !== 'string') return;
      const entries = event.data.encoded;
      if (entries.length > maxAppStorageBytes) return;
      // Order snapshots across reloads and tabs, including requests left in flight by a previous page.
      const revision = Math.max(lastRevision.current + 1, Math.floor((performance.timeOrigin + performance.now()) * 1024));
      lastRevision.current = revision;
      pending.current = { revision, entries };
      try { sessionStorage.setItem(pendingKey, JSON.stringify(pending.current)); } catch { /* Keep the in-memory copy. */ }
      void savePending();
    }
    window.addEventListener('message', saveState);
    return () => window.removeEventListener('message', saveState);
  }, [pendingKey, savePending]);
  // What everyone running this card shares: the card asks through this page, and the host's poll tells it when to look again.
  const sharedUrl = appUrl + '/shared', sharedTag = useRef<string | undefined>(undefined), sharedWrites = useRef(Promise.resolve()), retry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tell = useCallback((message: object) => { frame.current?.contentWindow?.postMessage({ ...message }, '*'); }, []);
  const learn = useCallback((payload: { tag?: string }) => { sharedTag.current = payload.tag; }, []);
  const refresh = useCallback(async () => {
    try {
      const after = sharedTag.current;
      const response = await fetch(after === undefined ? sharedUrl : `${sharedUrl}?after=${after}`);
      if (response.status === 204) return;
      if (response.status !== 200) throw new Error('The host did not answer.');
      const payload = await response.json() as { tag?: string };
      learn(payload);
      tell({ type: 'frames-html-shared', payload });
    } catch {
      // An announcement comes only once, so ask again.
      clearTimeout(retry.current);
      retry.current = setTimeout(() => { void refresh(); }, 1000);
    }
  }, [sharedUrl, learn, tell]);
  useEffect(() => {
    if (!running) return;
    const effect = (event: MessageEvent) => {
      if (event.origin !== 'null' || event.source !== frame.current?.contentWindow || event.data?.type !== 'frames-html-effect') return;
      if (event.data.kind !== 'confetti' && event.data.kind !== 'rain') return;
      void fetch(appUrl + '/effect', { method: 'POST', headers: { 'X-Frames-Board': boardId, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: event.data.kind }) }).catch(() => { /* Effects are transient; retrying might play one twice. */ });
    };
    window.addEventListener('message', effect);
    sharedTag.current = undefined;
    const stop = onSharedChange(() => { void refresh(); });
    async function save(event: MessageEvent) {
      const { data } = event as { data?: { type?: unknown; id?: unknown; body?: unknown } };
      if (event.origin !== 'null' || event.source !== frame.current?.contentWindow || data?.type !== 'frames-html-shared-write') return;
      try {
        const response = await fetch(sharedUrl, { method: 'POST', body: JSON.stringify(data.body), headers: { 'X-Frames-Board': boardId, 'Content-Type': 'application/json' } });
        const answer = await response.json().catch(() => ({})) as { revision?: number; error?: string };
        if (response.ok) learn(answer as { tag?: string });
        tell({ type: 'frames-html-shared-result', id: data.id, ok: response.ok, payload: answer, error: answer.error ?? 'The host could not save this change.', status: response.status });
      } catch {
        tell({ type: 'frames-html-shared-result', id: data.id, ok: false, error: 'The host could not be reached.', status: 0 });
      }
    }
    // One request at a time, so a card's writes reach the host in the order it made them.
    const write = (event: MessageEvent) => { sharedWrites.current = sharedWrites.current.then(() => save(event)); };
    window.addEventListener('message', write);
    return () => { stop(); clearTimeout(retry.current); window.removeEventListener('message', write); window.removeEventListener('message', effect); };
  }, [running, appUrl, sharedUrl, boardId, refresh, learn, tell]);
  async function run() {
    if (!pending.current) {
      try { pending.current = JSON.parse(sessionStorage.getItem(pendingKey) ?? 'null') ?? undefined; } catch { /* No pending save. */ }
    }
    await savePending();
    if (!pending.current) setRunning(true);
  }
  return <>
    <div className="html-document-header">
      <div className="html-document-title" title={name}>{name}</div>
      {ready && <button type="button" className="html-document-run nodrag nopan" onClick={() => {
        if (running) setRunning(false);
        else void run();
      }}>{running ? 'Stop' : 'Run'}</button>}
    </div>
    {storageFailed && <div className="document-error" role="alert">Couldn’t save app state.</div>}
    {ready && (running
      ? <iframe key="app" ref={frame} className="html-document-preview nodrag nopan nowheel" sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer" title={name} src={appUrl} onLoad={() => { void refresh(); }}/>
      : <iframe key="preview" className="html-document-preview" loading="lazy" sandbox="" referrerPolicy="no-referrer"
          title={name} src={`/api/assets/${assetId}/preview?card=${encodeURIComponent(object.id)}&images=${imagesKey}`}/>)}
  </>;
}

const fileName = (path: string) => { try { return portableName(decodeURI(path)); } catch { return portableName(path); } };
/** The images a Markdown text shows, matched by file name against the images given with it. */
export function matchImages<T extends { name: string }>(source: string, given: T[]): Record<string, T> {
  const matched: Record<string, T> = {};
  for (const path of imagePaths(source)) {
    const name = fileName(path).toLowerCase(), image = given.find(i => i.name.toLowerCase() === name);
    if (image) matched[path] = image;
  }
  return matched;
}

type Draft = { original: BoardObject; initial: string; text: string; wasPending: boolean };
type DocumentProps = {
  object: BoardObject; url: (assetId: string) => string; editing: boolean; editor: Editor;
  upload: (file: File) => Promise<NewAsset>; onClose: () => void;
};

/** Renders the current asset or opens its source in the same document box. */
export function DocumentBody({ object, url, editing, editor, upload, onClose }: DocumentProps) {
  const assetId = String(object.content.assetId), images = (object.content.images ?? {}) as Record<string, string>;
  const [load, setLoad] = useState<{ id: string; source?: string }>();
  // Only to redraw: the pictures in the text read their own addresses.
  useAssetUrls(Object.values(images));
  const source = sources.use(() => sources.get(assetId)) ?? (load?.id === assetId ? load.source : undefined);
  const [draft, setDraft] = useState<Draft>(), [uploading, setUploading] = useState(false);
  const [error, setError] = useState<{ message: string; conflict: boolean }>();
  const pending = useRef(false), input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (sources.get(assetId) !== undefined) return;
    const controller = new AbortController();
    fetch(url(assetId), { signal: controller.signal }).then(r => { if (!r.ok) throw new Error(r.statusText); return r.text(); })
      .then(text => { sources.set(assetId, text); setLoad({ id: assetId, source: text }); },
        () => { if (!controller.signal.aborted) setLoad({ id: assetId }); });
    return () => controller.abort();
  }, [assetId, url]);

  useEffect(() => {
    if (!editing || draft || source === undefined) return;
    const initial = source.replace(/\r\n?/g, '\n');
    setDraft({ original: object, initial, text: initial, wasPending: editor.isDocumentVersionPending(object) });
  }, [editing, draft, editor, object, source]);
  const typing = !!draft && !uploading && (editing || !!error);
  useEffect(() => {
    if (typing && input.current && !error) {
      const field = input.current;
      field.focus(); field.setSelectionRange(field.value.length, field.value.length);
    }
  }, [typing, error]);
  const draftStatus = error ? 'error' : uploading ? 'saving' : draft ? draft.text !== draft.initial ? 'unsaved' : 'editing' : undefined;
  useEffect(() => {
    editor.documentDraft(object.id, draftStatus);
  }, [editor, object.id, draftStatus]);
  useEffect(() => () => editor.documentDraft(object.id), [editor, object.id]);

  async function finish() {
    if (!draft || pending.current) return;
    onClose();
    if (draft.text === draft.initial) {
      setDraft(undefined); setError(undefined); return;
    }
    pending.current = true;
    setUploading(true); setError(undefined);
    try {
      const asset = await upload(new File([draft.text], draft.original.content.text, { type: MARKDOWN_TYPE }));
      rememberSource(asset.id, draft.text);
      editor.updateDocument(draft.original, asset, draft.wasPending);
      setDraft(undefined);
    } catch (cause) {
      setError({ message: cause instanceof Error ? cause.message : 'Could not save the Markdown file.', conflict: cause instanceof BoardError && cause.status === 409 });
    } finally {
      pending.current = false;
      setUploading(false);
    }
  }

  if (typing) return <>
    <textarea ref={input} className="object-text document-source is-editing nodrag nopan nowheel" aria-label="Markdown source" spellCheck={false}
      value={draft.text} onChange={e => setDraft({ ...draft, text: e.target.value })} onBlur={() => { if (!error) void finish(); }}
      onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur(); } }}/>
    {error && <div className="document-error nodrag nopan">
      <span role="alert">{error.message}</span>
      {!error.conflict && <button onClick={() => void finish()}>Retry</button>}
      <button onClick={() => { onClose(); setDraft(undefined); setError(undefined); }}>Discard draft</button>
    </div>}
  </>;
  const rendered = uploading ? draft?.text : source;
  return <article className="document-body nowheel" aria-label={object.content.text} aria-busy={rendered === undefined}>
    {rendered !== undefined ? <Markdown source={rendered} image={path => { const id = Object.hasOwn(images, path) ? images[path] : undefined; return id === undefined ? undefined : url(id); }}/>
      : load?.id === assetId && <p className="document-status">This document could not be read from the host. Reload to try again.</p>}
  </article>;
}
