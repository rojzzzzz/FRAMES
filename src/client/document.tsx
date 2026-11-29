import { useEffect, useState } from 'react';
import type { BoardObject } from '../domain/board';
import { imagePaths, Markdown } from './markdown';

/** Markdown sources already read, by asset: a document added in this browser shows before the host serves its file. */
const sources = new Map<string, string>();
export const rememberSource = (assetId: string, source: string) => { sources.set(assetId, source); };

const fileName = (path: string) => { try { return decodeURI(path).split(/[\\/]/).pop()!; } catch { return path.split(/[\\/]/).pop()!; } };
/** The images a Markdown text shows, matched by file name against the images given with it, then against the board's. */
export function matchImages<T extends { name: string }>(source: string, given: T[], board: T[]): Record<string, T> {
  const matched: Record<string, T> = {};
  for (const path of imagePaths(source)) {
    const name = fileName(path).toLowerCase(), image = given.find(i => i.name.toLowerCase() === name) ?? board.find(i => i.name.toLowerCase() === name);
    if (image) matched[path] = image;
  }
  return matched;
}

/** A Markdown document read from its file on the host, scrolling inside its box. */
export function DocumentBody({ object, url }: { object: BoardObject; url: (assetId: string) => string }) {
  const assetId = String(object.content.assetId), images = (object.content.images ?? {}) as Record<string, string>;
  const [source, setSource] = useState(() => sources.get(assetId)), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (sources.has(assetId)) { setSource(sources.get(assetId)); return; }
    const controller = new AbortController();
    fetch(url(assetId), { signal: controller.signal }).then(r => { if (!r.ok) throw new Error(r.statusText); return r.text(); })
      .then(text => { sources.set(assetId, text); setSource(text); setFailed(false); }, () => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [assetId, url]);
  return <article className="document-body nowheel" aria-label={object.content.text}>
    {source !== undefined ? <Markdown source={source} image={path => Object.hasOwn(images, path) ? url(images[path]) : undefined}/>
      : <p className="document-status">{failed ? 'This document could not be read from the host.' : 'Opening…'}</p>}
  </article>;
}
