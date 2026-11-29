import { useEffect, useMemo, useState, type RefObject } from 'react';
import { useViewport, type ReactFlowInstance } from '@xyflow/react';
import { MAX_STROKE_POINTS, OBJECT_SIZE_LIMITS, type BoardObject, type Geometry, type StrokePoint } from '../domain/board';

import { boardPaint } from './theme';

export const PEN_COLOR = '#26382f';
const STROKE_WIDTH = 3;

/** Round the turns using midpoints, keeping the first and last samples as the endpoints. */
function strokePath(points: StrokePoint[]) {
  if (points.length < 2) return '';
  const [x, y] = points[0];
  const segments = [`M${x},${y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i], [nextX, nextY] = points[i + 1];
    segments.push(`Q${x},${y} ${(x + nextX) / 2},${(y + nextY) / 2}`);
  }
  segments.push(`L${points.at(-1)!.join(',')}`);
  return segments.join(' ');
}

function fitStroke(points: StrokePoint[]) {
  let [left, top] = points[0], right = left, bottom = top;
  for (const [x, y] of points) {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const { width: w, height: h } = OBJECT_SIZE_LIMITS;
  const spanX = Math.max(w.min, right - left + STROKE_WIDTH), spanY = Math.max(h.min, bottom - top + STROKE_WIDTH);
  const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
  const width = Math.min(w.max, spanX), height = Math.min(h.max, spanY);
  const geometry = { x: centerX - width / 2, y: centerY - height / 2, width, height, rotation: 0 };
  const relative = points.map(([x, y]): StrokePoint => [0.5 + (x - centerX) / spanX, 0.5 + (y - centerY) / spanY]);
  return { geometry, points: relative };
}

function StrokePath({ path, color }: { path: string; color: string }) {
  return <path d={path} fill="none" stroke={color} style={{ stroke: boardPaint(color, 'outline') }} strokeWidth={STROKE_WIDTH} strokeLinecap="round" strokeLinejoin="round"/>;
}

export function StrokeBody({ object }: { object: BoardObject }) {
  const { width, height } = object.geometry, points = object.content.points as StrokePoint[];
  const path = useMemo(() => strokePath(points.map(([x, y]) => [x * width, y * height])), [points, width, height]);
  return <svg className="stroke-outline" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    <StrokePath path={path} color={object.style.stroke}/>
  </svg>;
}

/** The in-progress path lives in the viewport only. Releasing the pointer commits one board object. */
export function PenDrawing({ surface, flow, onDraw }: {
  surface: RefObject<HTMLDivElement | null>;
  flow: RefObject<Pick<ReactFlowInstance, 'screenToFlowPosition' | 'getZoom'> | null>;
  onDraw: (geometry: Geometry, points: StrokePoint[]) => void;
}) {
  const { x, y, zoom } = useViewport(), [path, setPath] = useState('');
  useEffect(() => {
    if (!surface.current) return;
    const canvas = surface.current;
    let gesture: { pointer: number; points: StrokePoint[]; spacing: number } | undefined;
    let frame = 0;
    function point(e: PointerEvent, view: NonNullable<typeof flow.current>): StrokePoint {
      const { x, y } = view.screenToFlowPosition({ x: e.clientX, y: e.clientY }, { snapToGrid: false });
      return [x, y];
    }
    function down(e: PointerEvent) {
      const view = flow.current;
      if (!view || gesture || !e.isPrimary || e.button !== 0 || (e.target as Element).closest('button, a')) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      gesture = { pointer: e.pointerId, points: [point(e, view)], spacing: 1 / view.getZoom() };
    }
    function append(active: NonNullable<typeof gesture>, e: PointerEvent, ending = false) {
      const view = flow.current;
      if (!view) return;
      const { points, spacing } = active, [x, y] = point(e, view), [lastX, lastY] = points.at(-1)!;
      const distance = Math.hypot(x - lastX, y - lastY);
      if (!distance || (!ending && distance < spacing)) return;
      // Thin older samples and increase the sampling distance when a long stroke reaches the save limit.
      if (points.length === MAX_STROKE_POINTS) {
        active.points = points.filter((_, i) => i % 2 === 0);
        active.spacing *= 2;
      }
      active.points.push([x, y]);
    }
    function move(e: PointerEvent) {
      if (gesture?.pointer !== e.pointerId) return;
      append(gesture, e);
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (gesture) setPath(strokePath(gesture.points));
      });
    }
    function clear() {
      const pointer = gesture?.pointer;
      gesture = undefined;
      cancelAnimationFrame(frame); frame = 0;
      if (pointer !== undefined && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    }
    function cancel(e?: PointerEvent) {
      if (!gesture || (e && gesture.pointer !== e.pointerId)) return;
      clear(); setPath('');
    }
    function up(e: PointerEvent) {
      if (gesture?.pointer !== e.pointerId) return;
      append(gesture, e, true);
      const { points } = gesture;
      cancel(e);
      if (points.length < 2) return;
      const stroke = fitStroke(points);
      onDraw(stroke.geometry, stroke.points);
    }
    const blur = () => cancel();
    canvas.addEventListener('pointerdown', down, true);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', up);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('lostpointercapture', cancel);
    window.addEventListener('blur', blur);
    return () => {
      canvas.removeEventListener('pointerdown', down, true);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('blur', blur);
      clear();
    };
  }, [flow, surface, onDraw]);

  return path && <svg className="pen-preview" width="1" height="1" aria-hidden="true" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})` }}>
    <StrokePath path={path} color={PEN_COLOR}/>
  </svg>;
}
