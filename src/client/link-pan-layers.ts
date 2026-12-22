/** How far past a card's box its cloud, shadow and connector handles reach. */
const REACH = 500;

/**
 * The board's own extent, in the custom properties the moving board's box reads. While a board with link cards moves, the browser keeps cards that
 * are far apart in a layer each and layers them all again every frame. A box over the whole board lets them share one (LK-15). Fitted to the board:
 * a box far past it made zooming slow. See docs/measurements/lk-15.md.
 */
export function boardSpan(bounds: { x: number; y: number; width: number; height: number }) {
  const left = Math.floor(bounds.x - REACH), top = Math.floor(bounds.y - REACH);
  return {
    '--board-span-x': `${left}px`, '--board-span-y': `${top}px`,
    '--board-span-width': `${Math.ceil(bounds.x + bounds.width + REACH) - left}px`, '--board-span-height': `${Math.ceil(bounds.y + bounds.height + REACH) - top}px`,
  };
}

/** The custom properties `boardSpan` sets. */
const SPAN_PROPERTIES = ['--board-span-x', '--board-span-y', '--board-span-width', '--board-span-height'] as const;

/**
 * When the board starts moving: lays the box across the board's cards, or takes it away. A live page that keeps painting beside it made panning slower
 * (a measured 33 against 36 frames a second with two, 14 against 31 with eight), so the box waits for the pages to rest.
 */
export function spanLinks(surface: HTMLElement, bounds: { x: number; y: number; width: number; height: number } | null) {
  surface.toggleAttribute('data-spans-links', bounds !== null);
  if (bounds) for (const [name, value] of Object.entries(boardSpan(bounds))) surface.style.setProperty(name, value);
}

/** When the board stops: the layers go back to the browser's choice. */
export function unspanLinks(surface: HTMLElement) {
  surface.removeAttribute('data-spans-links');
  for (const name of SPAN_PROPERTIES) surface.style.removeProperty(name);
}
