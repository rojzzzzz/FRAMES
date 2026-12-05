import { useRef, useState, type CSSProperties } from 'react';

const key = 'frames.discussion-width', min = 320, max = 760, step = 24, initial = 388;
const fit = (width: number) => Math.round(Math.min(Math.max(width, min), Math.max(min, Math.min(max, window.innerWidth - 40))));
function remembered() {
  try { return fit(Number(localStorage.getItem(key)) || initial); } catch { return initial; }
}

/** The discussion panel's width, set by dragging its edge or with the arrow keys, and remembered by this browser. */
export function usePanelWidth() {
  const [width, setWidth] = useState(remembered), drag = useRef<{ x: number; width: number }>(undefined);
  function resize(next: number) {
    const value = fit(next);
    setWidth(value);
    try { localStorage.setItem(key, String(value)); } catch { /* The width lasts until the panel closes. */ }
  }
  const style = { '--discussion-width': `${width}px` } as CSSProperties;
  const edge = <div className="discussion-edge" role="separator" aria-orientation="vertical" aria-label="Resize discussion" tabIndex={0}
    aria-valuenow={width} aria-valuemin={min} aria-valuemax={max}
    onPointerDown={e => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, width }; }}
    onPointerMove={e => { if (drag.current) resize(drag.current.width + drag.current.x - e.clientX); }}
    onPointerUp={() => { drag.current = undefined; }} onPointerCancel={() => { drag.current = undefined; }}
    onKeyDown={e => {
      const next = { ArrowLeft: width + step, ArrowRight: width - step, Home: min, End: max }[e.key];
      if (next === undefined) return;
      e.preventDefault();
      resize(next);
    }}/>;
  return { style, edge };
}
