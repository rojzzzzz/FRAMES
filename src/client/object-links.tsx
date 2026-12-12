import { Fragment, type ReactNode } from 'react';
import type { Board } from '../domain/board';

/** Object references in replies stay on the board; code examples and other text stay literal. */
export function ObjectLinks({ text, board, onPreview, onReveal }: {
  text: string; board: Board; onPreview: (id?: string) => void; onReveal: (id: string) => void;
}) {
  const parts: ReactNode[] = [];
  const tokens = /(`+)[\s\S]*?\1|(~{3,})[\s\S]*?\2|\\[\s\S]|\[([^\]\n]+)\]\(frames:([^\s()]+)\)/g;
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const [token, , , label, id] = match;
    parts.push(text.slice(end, match.index));
    if (id && label) {
      const exists = board.objects.some(object => object.id === id);
      parts.push(<button key={match.index} type="button" className="object-link" disabled={!exists}
        onPointerEnter={() => { if (exists) onPreview(id); }} onPointerLeave={() => onPreview()}
        onFocus={() => { if (exists) onPreview(id); }} onBlur={() => onPreview()}
        onClick={() => { if (exists) onReveal(id); }}>{label}</button>);
    } else parts.push(token);
    end = match.index + token.length;
  }
  parts.push(text.slice(end));
  return <>{parts.map((part, index) => <Fragment key={index}>{part}</Fragment>)}</>;
}
