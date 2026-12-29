import { useEffect, useRef, useState, type RefObject } from 'react';
import { useViewport, type ReactFlowInstance } from '@xyflow/react';
import type { Area, Board, StrokePoint } from '../domain/board';
import { areaOf } from '../domain/board-area';
import { usePointerPath } from './pen';
import { dialogOwnsInput, pressed, SHORTCUTS } from './shortcuts';

/** How long a loop that caught nothing takes to shake and fade, and how long a sent area stays when shown again. */
const MISS_MS = 800, SHOW_MS = 2000;
type Flow = RefObject<Pick<ReactFlowInstance, 'screenToFlowPosition' | 'getZoom'> | null>;

/**
 * Circling part of the board for a message. `conversation` is the open discussion, undefined when none is.
 * Each conversation keeps the area attached to its unsent message, as it keeps the text, until the panel closes.
 */
export function useCircleArea(board: Board, conversation: string | null | undefined) {
  const [circling, setCircling] = useState(false);
  const [areas, setAreas] = useState<ReadonlyMap<string | null, Area>>(() => new Map());
  const [missed, setMissed] = useState<{ points: StrokePoint[]; key: string }>();
  const [shown, setShown] = useState<{ area: Area; key: string }>();
  useEffect(() => {
    setCircling(false); setMissed(undefined); setShown(undefined);
    if (conversation === undefined) setAreas(new Map());
  }, [conversation]);
  useEffect(() => {
    if (!circling) return;
    // Before any other Escape handler: ending the circling leaves the discussion open.
    const cancel = (e: KeyboardEvent) => {
      // An open dialog or menu closes first.
      if (!pressed(SHORTCUTS.cancelCircle, e) || dialogOwnsInput(e.target) || (e.target instanceof Element && e.target.closest('[role="menu"]'))) return;
      e.preventDefault(); e.stopPropagation();
      setCircling(false);
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [circling]);
  useEffect(() => {
    if (!missed) return;
    const timer = setTimeout(() => setMissed(undefined), MISS_MS);
    return () => clearTimeout(timer);
  }, [missed]);

  useEffect(() => {
    if (!shown) return;
    const timer = setTimeout(() => setShown(undefined), SHOW_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  function attach(area: Area | undefined) {
    if (conversation === undefined) return;
    setAreas(previous => {
      const next = new Map(previous);
      if (area) next.set(conversation, area); else next.delete(conversation);
      return next;
    });
  }
  const area = conversation === undefined ? undefined : areas.get(conversation);
  return {
    circling, missed, area, shown,
    /** The objects to outline: those of the area shown again, or of the one attached. */
    outlined: (shown?.area ?? area)?.objectIds,
    show(sent: Area) { setCircling(false); setShown({ area: sent, key: crypto.randomUUID() }); },
    cancel: () => setCircling(false),
    /** Circling again starts over. */
    toggle() { if (!circling) attach(undefined); setMissed(undefined); setShown(undefined); setCircling(!circling); },
    remove: () => attach(undefined),
    /** A released loop: attaches what it caught and ends the circling, or says it caught nothing. */
    draw(loop: StrokePoint[]) {
      // A click draws no loop.
      if (loop.length < 3) return;
      const caught = areaOf(board, loop);
      if (!caught) { setMissed({ points: loop, key: crypto.randomUUID() }); return; }
      attach(caught); setCircling(false);
    },
  };
}

/** A loop over the board, in board coordinates. */
function Loop({ points, closed, className }: { points: StrokePoint[]; closed: boolean; className?: 'missed' | 'shown' }) {
  const { x, y, zoom } = useViewport();
  if (points.length < 2) return null;
  return <div className={className ? `area-loop ${className}` : 'area-loop'} aria-hidden="true">
    <svg width="1" height="1" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})` }}>
      <path className={closed ? 'closed' : undefined} d={`M${points.map(point => point.join(',')).join('L')}${closed ? 'Z' : ''}`}/>
    </svg>
  </div>;
}

function CircleDrawing({ surface, flow, onDraw }: { surface: RefObject<HTMLDivElement | null>; flow: Flow; onDraw: (loop: StrokePoint[]) => void }) {
  // The board changes while a loop is drawn; the drag must survive that.
  const latest = useRef(onDraw);
  latest.current = onDraw;
  const [draw] = useState(() => (loop: StrokePoint[]) => latest.current(loop));
  return <Loop points={usePointerPath(surface, flow, draw)} closed={false}/>;
}

/** The loop being drawn, the one shown again or attached to the message, and one that caught nothing. */
export function CircleOverlay({ circle, surface, flow }: { circle: ReturnType<typeof useCircleArea>; surface: RefObject<HTMLDivElement | null>; flow: Flow }) {
  return <>
    {circle.circling && <CircleDrawing surface={surface} flow={flow} onDraw={circle.draw}/>}
    {circle.shown ? <Loop key={circle.shown.key} points={circle.shown.area.points} closed className="shown"/>
      : circle.area && <Loop points={circle.area.points} closed/>}
    {circle.missed && <Loop key={circle.missed.key} points={circle.missed.points} closed className="missed"/>}
  </>;
}
