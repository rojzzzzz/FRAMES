import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { useViewport, type ReactFlowInstance } from '@xyflow/react';
import { isStrokePattern, isStrokeWidth, MAX_STROKE_POINTS, OBJECT_SIZE_LIMITS, STROKE_PATTERNS,
  type BoardObject, type Geometry, type ObjectStyle, type StrokePattern, type StrokePoint } from '../domain/board';
import { BOARD_PALETTE } from '../domain/object-defaults';
import { boardPaint, paintPreview } from './theme';
import { ToolColorSwatches } from './tool-color-swatches';

export type StrokeAppearance = { stroke: string; strokeWidth: number; strokePattern: StrokePattern };
export const DEFAULT_STROKE: StrokeAppearance = { stroke: BOARD_PALETTE.ink, strokeWidth: 3, strokePattern: 'solid' };
const widths = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32];
const patternNames: Record<StrokePattern, string> = { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted' };
export const penColors = [[BOARD_PALETTE.ink, 'Ink'], ['#9165ee', 'Lilac'], ['#21b477', 'Mint'], ['#ee7254', 'Coral'], ['#f4c743', 'Amber']] as const;
const penWeights = [[1, 'Fine'], [3, 'Medium'], [6, 'Bold']] as const;

export function strokeAppearance(style: ObjectStyle): StrokeAppearance {
  return {
    stroke: style.stroke,
    strokeWidth: isStrokeWidth(style.strokeWidth) ? style.strokeWidth : DEFAULT_STROKE.strokeWidth,
    strokePattern: isStrokePattern(style.strokePattern) ? style.strokePattern : DEFAULT_STROKE.strokePattern,
  };
}

export function PenFormatting({ appearance, onChange }: {
  appearance: StrokeAppearance;
  onChange: (patch: Partial<StrokeAppearance>) => void;
}) {
  const { stroke, strokeWidth, strokePattern } = appearance;
  const options = widths.includes(strokeWidth) ? widths : [...widths, strokeWidth].sort((a, b) => a - b);
  return <div className="pen-formatting" role="group" aria-label="Pen formatting">
    <ToolColorSwatches colors={penColors} value={stroke} paint="outline" label="Stroke color" onSelect={color => onChange({ stroke: color })}/>
    <div className="tool-option-row" role="group" aria-label="Stroke weight">
      {penWeights.map(([width, label]) => <button key={width} type="button" aria-label={label} title={label}
        aria-pressed={strokeWidth === width} onClick={() => onChange({ strokeWidth: width })}>
        <span className="pen-weight" style={{ height: width }}/>
      </button>)}
    </div>
    <div className="tool-option-row">
      <select aria-label="Style" title="Style" value={strokePattern} onChange={e => onChange({ strokePattern: e.currentTarget.value as StrokePattern })}>
        {STROKE_PATTERNS.map(pattern => <option value={pattern} key={pattern}>{patternNames[pattern]}</option>)}
      </select>
      <select aria-label="Size" title="Size" value={strokeWidth} onChange={e => onChange({ strokeWidth: Number(e.currentTarget.value) })}>
        {options.map(width => <option value={width} key={width}>{width}</option>)}
      </select>
      <input type="color" aria-label="Color" title="Custom color" className="paint-swatch-input"
        style={paintPreview(stroke, 'outline')} value={stroke === 'transparent' ? DEFAULT_STROKE.stroke : stroke}
        onChange={e => onChange({ stroke: e.currentTarget.value })}/>
    </div>
  </div>;
}

/** Round the turns using midpoints, keeping the first and last samples as the endpoints. */
function strokePath(points: StrokePoint[]) {
  const first = points.at(0), last = points.at(-1);
  if (points.length < 2 || !first || !last) return '';
  const [x, y] = first;
  const segments = [`M${x},${y}`];
  for (let i = 1; i < points.length - 1; i++) {
    const point = points.at(i), next = points.at(i + 1);
    if (!point || !next) continue;
    const [x, y] = point, [nextX, nextY] = next;
    segments.push(`Q${x},${y} ${(x + nextX) / 2},${(y + nextY) / 2}`);
  }
  segments.push(`L${last.join(',')}`);
  return segments.join(' ');
}

function fitStroke(points: StrokePoint[], strokeWidth: number) {
  const first = points.at(0);
  if (!first) return undefined;
  let [left, top] = first, right = left, bottom = top;
  for (const [x, y] of points) {
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const { width: w, height: h } = OBJECT_SIZE_LIMITS;
  const spanX = Math.max(w.min, right - left + strokeWidth), spanY = Math.max(h.min, bottom - top + strokeWidth);
  const centerX = (left + right) / 2, centerY = (top + bottom) / 2;
  const width = Math.min(w.max, spanX), height = Math.min(h.max, spanY);
  const geometry = { x: centerX - width / 2, y: centerY - height / 2, width, height, rotation: 0 };
  const relative = points.map(([x, y]): StrokePoint => [0.5 + (x - centerX) / spanX, 0.5 + (y - centerY) / spanY]);
  return { geometry, points: relative };
}

function StrokePath({ path, appearance, overImage = false }: { path: string; appearance: StrokeAppearance; overImage?: boolean | undefined }) {
  const { stroke, strokeWidth, strokePattern } = appearance;
  const dashes = strokePattern === 'solid' ? undefined : `${strokePattern === 'dotted' ? 0 : strokeWidth * 3} ${strokeWidth * 2}`;
  return <path d={path} fill="none" stroke={stroke} style={{ stroke: boardPaint(stroke, 'outline', overImage) }}
    strokeWidth={strokeWidth} strokeDasharray={dashes} strokeLinecap="round" strokeLinejoin="round"/>;
}

export function StrokeBody({ object, overImage }: { object: BoardObject; overImage?: boolean | undefined }) {
  const { width, height } = object.geometry, points = object.content.points as StrokePoint[];
  const path = useMemo(() => strokePath(points.map(([x, y]) => [x * width, y * height])), [points, width, height]);
  return <svg className="stroke-outline" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    <StrokePath path={path} appearance={strokeAppearance(object.style)} overImage={overImage}/>
  </svg>;
}

/**
 * One pointer drag on the canvas as board points: returned while it lasts, handed to `onDraw` on release.
 * Buttons and links on the canvas keep their own clicks.
 */
export function usePointerPath(surface: RefObject<HTMLDivElement | null>,
  flow: RefObject<Pick<ReactFlowInstance, 'screenToFlowPosition' | 'getZoom'> | null>, onDraw: (points: StrokePoint[]) => void): StrokePoint[] {
  const [drawn, setDrawn] = useState<StrokePoint[]>([]);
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
      canvas.focus({ preventScroll: true });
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
        if (gesture) setDrawn([...gesture.points]);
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
      clear(); setDrawn([]);
    }
    function up(e: PointerEvent) {
      if (gesture?.pointer !== e.pointerId) return;
      append(gesture, e, true);
      const { points } = gesture;
      cancel(e);
      onDraw(points);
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
  return drawn;
}

/** The in-progress path lives in the viewport only. Releasing the pointer commits one board object. */
export function PenDrawing({ surface, flow, appearance, onDraw }: {
  surface: RefObject<HTMLDivElement | null>;
  flow: RefObject<Pick<ReactFlowInstance, 'screenToFlowPosition' | 'getZoom'> | null>;
  appearance: StrokeAppearance;
  onDraw: (geometry: Geometry, points: StrokePoint[], appearance: StrokeAppearance) => void;
}) {
  const { x, y, zoom } = useViewport();
  const points = usePointerPath(surface, flow, useCallback((drawn: StrokePoint[]) => {
    if (drawn.length < 2) return;
    const stroke = fitStroke(drawn, appearance.strokeWidth);
    if (stroke) onDraw(stroke.geometry, stroke.points, appearance);
  }, [appearance, onDraw]));
  const path = strokePath(points);

  return path && <svg className="pen-preview" width="1" height="1" aria-hidden="true" style={{ transform: `translate(${x}px, ${y}px) scale(${zoom})` }}>
    <StrokePath path={path} appearance={appearance}/>
  </svg>;
}
