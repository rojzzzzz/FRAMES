import type { CSSProperties } from 'react';
import { useViewportStore } from '@xyflow/react';
import type { Actor } from '../domain/board';
import { ParticipantIcon } from './participant-icon';
import './agent-badge.css';

/** One agent's mark on the object it is working on. */
function AgentBadge({ actor }: { actor: Actor }) {
  return <span className="agent-badge" role="img" aria-label={`${actor.name} is working on this`}><ParticipantIcon actor={actor}/></span>;
}

/** The badges on one object's bottom right corner, at the same size whatever the zoom. */
export function AgentBadges({ actors, selected, live, size }: { actors: readonly Actor[]; selected: boolean; live: boolean; size: number }) {
  // Only the zoom: a pan redraws no badge.
  const zoom = useViewportStore(state => state.transform[2]);
  // A selected or small object keeps its corner free for the resize handle: the badge steps out past its square, which grows with the zoom.
  // It steps out of a live card too: the page there is drawn above the card's own parts, so a badge on the corner would hide under it.
  const outward = selected || live || size * zoom < 56;
  return <div className="agent-badges" style={{ '--inverse': 1 / zoom, ...outward && { '--out': `${14 + 4 * zoom}px` } } as CSSProperties}>
    {actors.map(actor => <AgentBadge key={actor.id} actor={actor}/>)}
  </div>;
}
