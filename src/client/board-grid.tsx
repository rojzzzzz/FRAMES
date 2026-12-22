import { useLayoutEffect, useRef } from 'react';
import { useReactFlowStoreApi } from '@xyflow/react';
import { GRID_SIZE } from './geometry';

/** How wide a dot is on the board, in board pixels. */
const DOT_SIZE = 1.25;

/**
 * Where the board's dots lie for a viewport: the cell and dot size on screen, and how far the first cell starts into the screen. Dots sit half a cell
 * from the board origin. The shift is only the part of the pan that is not a whole cell, so a pan changes just the shift (see docs/measurements/lk-19.md).
 */
export function gridPlacement([tx, ty, zoom]: readonly [number, number, number], gap: number, size: number) {
  const tile = gap * zoom, wrap = (offset: number) => ((offset % tile) + tile) % tile;
  return { tile, radius: size * zoom / 2, x: wrap(tx - tile / 2), y: wrap(ty - tile / 2) };
}

/**
 * The dotted background. The browser used to paint it again every frame of a pan (an SVG pattern whose attributes move with the board, 58 ms of raster work
 * a frame in the LK-19 trace). Here it is one box a cell larger than the board on each side whose dots are drawn once per zoom: a pan only moves the box with a
 * compositor transform, and a zoom redraws it.
 */
export function BoardGrid() {
  const { viewportStore } = useReactFlowStoreApi(), dots = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = dots.current;
    if (!box) return;
    let zoom = NaN;
    const place = () => {
      const transform = viewportStore.getState().transform, { tile, radius, x, y } = gridPlacement(transform, GRID_SIZE, DOT_SIZE);
      if (transform[2] !== zoom) { zoom = transform[2]; box.style.setProperty('--grid-tile', `${tile}px`); box.style.setProperty('--grid-radius', `${radius}px`); }
      box.style.transform = `translate(${x}px,${y}px)`;
    };
    place();
    return viewportStore.subscribe(place);
  }, [viewportStore]);
  return <div className="board-grid" aria-hidden="true"><div className="board-grid-dots" ref={dots}/></div>;
}
