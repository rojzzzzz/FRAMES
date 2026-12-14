import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { findUrls } from './text-urls';

/** A second click this soon after the first is a double-click, which edits the text instead of opening the link. */
const DOUBLE_CLICK_MS = 350;

/**
 * Object text drawn as links while nobody is typing in it. It lays out exactly like the text field it covers;
 * the field stays underneath as the saved text, and only the links take the pointer.
 */
export function LinkedText({ text, className }: { text: string; className: string }) {
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(pending.current), []);
  function open(event: MouseEvent<HTMLAnchorElement>) {
    // Enter on a focused link, and a modified click, use the browser's own new-tab behaviour.
    if (event.detail === 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const url = event.currentTarget.href;
    clearTimeout(pending.current);
    pending.current = window.setTimeout(() => { window.open(url, '_blank', 'noopener,noreferrer'); }, DOUBLE_CLICK_MS);
  }
  const parts: ReactNode[] = []; let end = 0;
  for (const { start, end: to, url } of findUrls(text)) {
    parts.push(<span key={`t${start}`} aria-hidden="true">{text.slice(end, start)}</span>,
      <a key={start} href={url} target="_blank" rel="noopener noreferrer" draggable={false} className="nodrag nopan" onMouseDown={event => event.preventDefault()} onClick={open} onDoubleClick={() => clearTimeout(pending.current)}>{text.slice(start, to)}</a>);
    end = to;
  }
  // A text field shows the empty last line after a final line break; a plain block would not.
  parts.push(<span key="rest" aria-hidden="true">{text.slice(end)}{text.endsWith('\n') ? '\u200b' : ''}</span>);
  return <div className={`${className} object-text-links`}>{parts}</div>;
}
