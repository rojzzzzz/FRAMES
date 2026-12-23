import { useState } from 'react';
import type { Node, NodeProps } from '@xyflow/react';
import { canvasGeometry, type Board, type BoardObject } from '../domain/board';
import { voteLabel, type DebateView, type Side } from '../domain/debate';
import { FRAME } from '../domain/debate-layout';
import { ParticipantIcon } from './participant-icon';
import { actOnDebate } from './debates';

export type DebateNode = Node<{ debate: DebateView; board: Board; me: string; onReveal: (id: string) => void }, 'debate'>;
const SIDES: readonly Side[] = [0, 1];
const left = (column: Side) => FRAME.padding + column * (FRAME.columnWidth + FRAME.gutter);

/** What a debate shows on top of its section: who argues each side, sources, fair points and the vote. The notes themselves are ordinary board objects. */
export function debateNodes(board: Board, debates: readonly DebateView[] | undefined, me: string, onReveal: (id: string) => void): DebateNode[] {
  return (debates ?? []).flatMap(debate => {
    const section = board.objects.find(object => object.id === debate.sectionId);
    if (!section) return [];
    const box = canvasGeometry(board, section.id);
    return [{ id: `debate:${debate.id}`, type: 'debate' as const, data: { debate, board, me, onReveal }, position: { x: box.x, y: box.y }, width: box.width, height: box.height,
      draggable: false, selectable: false, connectable: false, focusable: false, deletable: false, zIndex: board.order.length * 2 + 10 }];
  });
}

const DocumentIcon = () => <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M4 1.8h5.5L12.5 5v9.2H4z"/><path d="M6 8h4.5M6 11h4.5"/></svg>;

function Agent({ board, id, className = '' }: { board: Board; id: string; className?: string }) {
  return <span className={`debate-icon ${className}`}><ParticipantIcon actor={board.participants[id]}/></span>;
}

export function DebateFrame({ data }: NodeProps<DebateNode>) {
  const { debate, board, me, onReveal } = data;
  const [problem, setProblem] = useState('');
  const asker = me === debate.askerId, joined = Object.hasOwn(board.participants, me);
  const labels: [string, string] = debate.labels ?? [board.participants[debate.agents[0]]?.name ?? '', board.participants[debate.agents[1]]?.name ?? ''];
  const object = (id: string): BoardObject | undefined => board.objects.find(item => item.id === id);
  const act = async (action: 'vote' | 'end' | 'stop', side?: Side) => setProblem(await actOnDebate(board.id, debate.id, action, side) ?? '');
  const mine = debate.votes[me];
  const closed = debate.status === 'closed', ended = debate.closed === 'ended', winner = debate.result?.winner ?? null;
  const crowd = (side: Side) => Object.entries(debate.votes).filter(([, voted]) => voted === side).map(([id]) => id);
  const notice = problem || (debate.closed === 'stopped' ? `${board.participants[debate.askerId]?.name ?? 'Someone'} stopped the debate.` : debate.halted ?? '');
  return <div className={`debate-frame${debate.running ? ' is-running' : ''}`} data-status={debate.status} data-tone={debate.tone ?? undefined}>
    {SIDES.map(side => <div key={side} className={`debate-who${debate.running?.side === side ? ' is-busy' : ''}`} style={{ left: left(side), width: FRAME.columnWidth }}>
      <Agent board={board} id={debate.agents[side]}/>
      <div><b>{labels[side]}</b><span className="debate-activity" aria-live="polite">{debate.running?.side === side ? debate.running.activity : ''}</span></div>
    </div>)}
    {debate.posts.map(post => {
      const note = object(post.id);
      // A note someone dragged out of the section has left the frame's coordinates, so its badges stay behind.
      if (!note || note.parent !== debate.sectionId) return null;
      return <span key={post.id}>
        {post.kind === 'reply' && <span className="debate-reply-icon" style={{ left: note.geometry.x - 12, top: note.geometry.y - 8 }}><Agent board={board} id={debate.agents[post.side]}/></span>}
        {post.sources.length > 0 && <span className="debate-sources" style={{ left: note.geometry.x, top: note.geometry.y + note.geometry.height + 6, width: note.geometry.width }}>
          {post.sources.map(source => <button key={source.objectId} type="button" className="debate-source nodrag nopan" disabled={!object(source.objectId)} onClick={() => onReveal(source.objectId)}>
            <DocumentIcon/>{source.label}</button>)}
        </span>}
        {post.fair !== null && <span className="debate-fair" style={{ left: note.geometry.x + note.geometry.width - 10, top: note.geometry.y + note.geometry.height - 13 }}>
          <Agent board={board} id={debate.agents[post.fair]}/>Fair point</span>}
      </span>;
    })}
    {asker && !closed && <button type="button" className="debate-stop nodrag nopan" onClick={() => void act('stop')}>Stop</button>}
    {debate.status !== 'running' && <div className="debate-foot">
      {notice && <p className="debate-notice" role="status">{notice}</p>}
      {debate.closed !== 'stopped' && <>
        <div className="debate-votes">{SIDES.map(side => <div key={side} className={`debate-vote${ended && winner === side ? ' is-winner' : ''}`}>
          {ended
            ? <span className="debate-result"><span className="debate-badge"><Agent board={board} id={debate.agents[side]}/>{winner === side && <span className="debate-mark" role="img" aria-label="Winner">{debate.tone === 'joke' ? '👑' : '✓'}</span>}</span>{labels[side]}</span>
            : <button type="button" className="nodrag nopan" aria-pressed={mine === side} disabled={!joined} onClick={() => { if (mine !== side) void act('vote', side); }}>{voteLabel(labels[side])}</button>}
          <span className="debate-crowd">{crowd(side).map(id => <span key={id} className={`debate-voter${id === me ? ' is-me' : ''}`} title={board.participants[id]?.name}><ParticipantIcon actor={board.participants[id]}/></span>)}</span>
        </div>)}</div>
        <div className={`debate-tug${ended && winner === null ? ' is-tied' : ''}`} role="img" aria-label={`${labels[0]} ${debate.counts[0]}, ${labels[1]} ${debate.counts[1]}${ended && winner === null ? ', tie' : ''}`}>
          <div className="debate-tug-a" style={{ flexGrow: debate.counts[0] + 1 }}>{debate.counts[0]}</div>
          <div className="debate-tug-b" style={{ flexGrow: debate.counts[1] + 1 }}>{debate.counts[1]}</div>
          <span className="debate-tie">Tie</span>
        </div>
        {asker && !closed && <div className="debate-bottom"><button type="button" className="debate-end nodrag nopan" onClick={() => void act('end')}>End vote</button></div>}
      </>}
    </div>}
  </div>;
}
