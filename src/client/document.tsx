import { useEffect, useRef, useState } from 'react';
import { BoardError, MARKDOWN_TYPE, portableName, type BoardObject, type NewAsset } from '../domain/board';
import type { Editor } from './editor';
import { imagePaths, Markdown } from './markdown';

/** Markdown sources already read, by asset: a document added in this browser shows before the host serves its file. */
const sources = new Map<string, string>();
export const rememberSource = (assetId: string, source: string) => { sources.set(assetId, source); };

export function HtmlDocumentBody({ object, assetId, boardId, ready }: { object: BoardObject; assetId: string; boardId: string; ready: boolean }) {
  const name = object.content.text;
  const appUrl = `/api/html-apps/${object.id}/${object.incarnation}/${assetId}`;
  const frame = useRef<HTMLIFrameElement>(null);
  const writes = useRef(Promise.resolve());
  const [running, setRunning] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  useEffect(() => {
    function saveState(event: MessageEvent) {
      if (event.origin !== 'null' || event.source !== frame.current?.contentWindow
        || event.data?.type !== 'frames-html-storage' || typeof event.data.encoded !== 'string') return;
      const body = event.data.encoded;
      if (body.length > 48 * 1024) return;
      writes.current = writes.current.then(async () => {
        try {
          const response = await fetch(appUrl, { method: 'PUT', headers: { 'X-Frames-Board': boardId, 'Content-Type': 'application/json' }, body, keepalive: true });
          setStorageFailed(!response.ok);
        } catch { setStorageFailed(true); }
      });
    }
    window.addEventListener('message', saveState);
    return () => window.removeEventListener('message', saveState);
  }, [appUrl, boardId]);
  return <>
    <div className="html-document-header">
      <div className="html-document-title" title={name}>{name}</div>
      {ready && <button type="button" className="html-document-run nodrag nopan" onClick={async () => {
        if (running) setRunning(false);
        else {
          await writes.current;
          setRunning(true);
        }
      }}>{running ? 'Stop' : 'Run'}</button>}
    </div>
    {storageFailed && <div className="document-error" role="alert">Couldn’t save app state.</div>}
    {ready && (running
      ? <iframe key="app" ref={frame} className="html-document-preview nodrag nopan nowheel" sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer" title={name} src={appUrl}/>
      : <iframe key="preview" className="html-document-preview" loading="lazy" sandbox="" referrerPolicy="no-referrer"
          title={name} src={`/api/assets/${assetId}/preview`}/>)}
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
  const source = sources.get(assetId) ?? (load?.id === assetId ? load.source : undefined);
  const [draft, setDraft] = useState<Draft>(), [uploading, setUploading] = useState(false);
  const [error, setError] = useState<{ message: string; conflict: boolean }>();
  const pending = useRef(false), input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (sources.has(assetId)) return;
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
  return <article className="document-body nowheel" aria-label={object.content.text}>
    {rendered !== undefined ? <Markdown source={rendered} image={path => Object.hasOwn(images, path) ? url(images[path]) : undefined}/>
      : load?.id === assetId && <p className="document-status">This document could not be read from the host. Reload to try again.</p>}
  </article>;
}
