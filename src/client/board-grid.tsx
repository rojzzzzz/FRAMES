import { useLayoutEffect, useRef } from 'react';
import { useReactFlowStoreApi } from '@xyflow/react';
import { GRID_SIZE } from './geometry';

/** How wide a dot is on the board, in board pixels. */
const DOT_SIZE = 1.25;

/** How long the board must hold still before the dots box moves from a whole pixel to its exact place. */
const SETTLE_MS = 120;

/** How far the dots box reaches past the canvas on every side: more than the largest cell (20 px at the highest zoom, 2.5), so a shift of less than a cell never shows its edge. */
export const GRID_MARGIN = 100;

/**
 * Where the board's dots lie for a viewport: the cell and dot size on screen, and how far the first cell starts into the screen. Dots sit half a cell
 * from the board origin. `x` and `y` are where the first dot of a cell lies on screen; `boxX` and `boxY` move a box whose edge is GRID_MARGIN before the
 * canvas there. The shift is only the part of the pan that is not a whole cell, so a pan changes just the shift (see docs/measurements/lk-19.md).
 */
export function gridPlacement([tx, ty, zoom]: readonly [number, number, number], gap: number, size: number) {
  const tile = gap * zoom, wrap = (offset: number) => ((offset % tile) + tile) % tile;
  const x = wrap(tx - tile / 2), y = wrap(ty - tile / 2);
  return { tile, radius: size * zoom / 2, x, y, boxX: wrap(x + GRID_MARGIN), boxY: wrap(y + GRID_MARGIN) };
}

/**
 * The dotted background. The browser used to paint it again every frame of a pan (an SVG pattern whose attributes move with the board, 58 ms of raster work
 * a frame in the LK-19 trace). Here it is one box 100 px larger than the canvas on each side whose dots are drawn once per zoom: a pan only moves the box with a
 * compositor transform, and a zoom redraws it.
 */
export function BoardGrid() {
  const { viewportStore } = useReactFlowStoreApi(), dots = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = dots.current;
    if (!box) return;
    let zoom = NaN, settle: ReturnType<typeof setTimeout> | undefined, exact = '';
    const place = () => {
      const transform = viewportStore.getState().transform, { tile, radius, boxX, boxY } = gridPlacement(transform, GRID_SIZE, DOT_SIZE);
      // A pan keeps the box on a layer of its own, until the next zoom, and only moves it. A zoom draws the dots at a new size every frame, and on a
      // layer of its own that cost more than drawing them in the canvas (LK-19).
      const zoomed = transform[2] !== zoom;
      if (zoomed) { zoom = transform[2]; box.style.setProperty('--grid-tile', `${tile}px`); box.style.setProperty('--grid-radius', `${radius}px`); }
      box.style.willChange = zoomed ? 'auto' : 'transform';
      // Moving, the box sits on whole pixels: a compositor that has to blend a screen-sized layer between pixels drew it slower than the browser's own
      // SVG pattern (LK-19). A moment after the board stops, the box takes its exact place.
      exact = `translate(${boxX}px,${boxY}px)`;
      box.style.transform = `translate(${Math.round(boxX)}px,${Math.round(boxY)}px)`;
      clearTimeout(settle); settle = setTimeout(() => { box.style.transform = exact; }, SETTLE_MS);
    };
    place();
    const stop = viewportStore.subscribe(place);
    return () => { stop(); clearTimeout(settle); };
  }, [viewportStore]);
  return <div className="board-grid" aria-hidden="true"><div className="board-grid-dots" ref={dots}/></div>;
}
