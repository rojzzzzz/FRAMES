import { useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { useViewport, type ReactFlowInstance } from '@xyflow/react';
import { OBJECT_SIZE_LIMITS, type Geometry } from '../domain/board';
import { pressed, SHORTCUTS } from './shortcuts';

type Point = { x: number; y: number };
const arrowSteps: Record<string, Point> = {
  ArrowLeft: { x: -16, y: 0 }, ArrowRight: { x: 16, y: 0 },
  ArrowUp: { x: 0, y: -16 }, ArrowDown: { x: 0, y: 16 },
};

function boxBetween(start: Point, end: Point): Geometry {
  const { width: w, height: h } = OBJECT_SIZE_LIMITS;
  const width = Math.min(w.max, Math.max(w.min, Math.abs(end.x - start.x)));
  const height = Math.min(h.max, Math.max(h.min, Math.abs(end.y - start.y)));
  return { x: start.x - (end.x < start.x ? width : 0), y: start.y - (end.y < start.y ? height : 0), width, height, rotation: 0 };
}

export function TextBoxDrawing({ flow, onDraw, onCancel }: {
  flow: RefObject<Pick<ReactFlowInstance, 'screenToFlowPosition'> | null>;
  onDraw: (geometry: Geometry) => void;
  onCancel: () => void;
}) {
  const viewport = useViewport();
  const tool = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ id: number; screen: Point; start: Point } | null>(null);
  const [preview, setPreview] = useState<Geometry | null>(null);
  useEffect(() => { tool.current?.focus({ preventScroll: true }); }, []);
  const screen = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });
  function shape(event: PointerEvent) {
    const active = gesture.current, point = screen(event);
    if (!active || active.id !== event.pointerId || Math.hypot(point.x - active.screen.x, point.y - active.screen.y) < 4) return null;
    const end = flow.current?.screenToFlowPosition(point, { snapToGrid: false });
    return end ? boxBetween(active.start, end) : null;
  }
  function clear() {
    gesture.current = null;
    setPreview(null);
  }
  return <div ref={tool} className="text-box-tool" tabIndex={0} role="group" aria-label="Draw a text box"
    aria-description="Drag to place a box, or size one with the arrow keys and press Enter."
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || gesture.current) return;
      const point = screen(event), start = flow.current?.screenToFlowPosition(point, { snapToGrid: false });
      if (!start) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      setPreview(null);
      gesture.current = { id: event.pointerId, screen: point, start };
    }}
    onPointerMove={event => { if (gesture.current?.id === event.pointerId) setPreview(shape(event)); }}
    onPointerUp={event => {
      if (gesture.current?.id !== event.pointerId) return;
      const box = shape(event);
      clear();
      if (box) onDraw(box);
    }}
    onPointerCancel={event => { if (gesture.current?.id === event.pointerId) clear(); }}
    onLostPointerCapture={event => { if (gesture.current?.id === event.pointerId) clear(); }}
    onKeyDown={event => {
      if (pressed(SHORTCUTS.cancelTextBox, event)) {
        event.preventDefault();
        clear();
        onCancel();
        return;
      }
      if (gesture.current) return;
      if (pressed(SHORTCUTS.placeTextBox, event) && preview) {
        event.preventDefault();
        onDraw(preview);
        return;
      }
      const step = pressed(SHORTCUTS.sizeTextBox, event) ? arrowSteps[event.key] : undefined;
      if (!step) return;
      event.preventDefault();
      const width = Math.min(240, event.currentTarget.clientWidth * 0.65 / viewport.zoom);
      const height = 120;
      const start = preview ?? {
        x: (event.currentTarget.clientWidth / 2 - viewport.x) / viewport.zoom - width / 2,
        y: (event.currentTarget.clientHeight / 2 - viewport.y) / viewport.zoom - height / 2,
      };
      const end = { x: start.x + Math.max(0, (preview?.width ?? width) + step.x), y: start.y + Math.max(0, (preview?.height ?? height) + step.y) };
      setPreview(boxBetween(start, end));
    }}>
    {preview && <div className="text-box-preview" aria-hidden="true" style={{
      left: viewport.x + preview.x * viewport.zoom, top: viewport.y + preview.y * viewport.zoom,
      width: preview.width * viewport.zoom, height: preview.height * viewport.zoom,
    }}/>}
  </div>;
}
