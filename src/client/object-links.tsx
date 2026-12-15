import { Fragment, type ReactNode } from 'react';
import type { Board, BoardObject } from '../domain/board';
import { Icon } from './icon';

function ObjectLinkIcon({ type }: { type: BoardObject['type'] }) {
  switch (type) {
    case 'note':
    case 'shape':
      return <svg viewBox="0 0 12 12" aria-hidden="true">
        {type === 'note' ? <rect x="1" y="1" width="10" height="10" rx="1" fill="currentColor"/>
          : <rect x="1" y="1" width="10" height="10" rx="2" fill="none" stroke="currentColor" strokeWidth="1.6"/>}
      </svg>;
    case 'text': return <Icon name="text"/>;
    case 'image': return <Icon name="image"/>;
    case 'section': return <Icon name="section"/>;
    case 'group': return <Icon name="group"/>;
    case 'stroke': return <Icon name="pen"/>;
    case 'sticker': return <Icon name="stickers"/>;
    case 'document': return <Icon name="file"/>;
    case 'link': return <Icon name="link"/>;
    default: return <Icon name="link"/>;
  }
}

/** Object references in replies stay on the board; an outside change links to its web address. Code examples and other text stay literal. */
export function ObjectLinks({ text, board, onPreview, onReveal }: {
  text: string; board: Board; onPreview: (id: string) => void; onReveal: (id: string) => void;
}) {
  const parts: ReactNode[] = [];
  const tokens = /(`+)[\s\S]*?\1|(~{3,})[\s\S]*?\2|\\[\s\S]|\[([^\]\n]+)\]\((?:frames:([^\s()]+)|(https?:\/\/[^\s()]+))\)/g;
  let end = 0;
  for (const match of text.matchAll(tokens)) {
    const [token, , , label, id, address] = match;
    parts.push(text.slice(end, match.index));
    if (address && label && URL.canParse(address)) {
      parts.push(<a key={match.index} className="object-link" href={address} title={address} target="_blank" rel="noopener noreferrer">
        <Icon name="link"/><span>{label}</span></a>);
    } else if (id && label) {
      const target = board.objects.find(object => object.id === id);
      parts.push(<button key={match.index} type="button" className="object-link" disabled={!target}
        onPointerEnter={() => { if (target) onPreview(id); }}
        onFocus={event => { if (target && event.currentTarget.matches(':focus-visible')) onPreview(id); }}
        onClick={() => { if (target) onReveal(id); }}>{target && <ObjectLinkIcon type={target.type}/>}
        <span>{label}</span></button>);
    } else parts.push(token);
    end = match.index + token.length;
  }
  parts.push(text.slice(end));
  return <>{parts.map((part, index) => <Fragment key={index}>{part}</Fragment>)}</>;
}
