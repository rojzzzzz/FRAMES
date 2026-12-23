/** From this many live views on screen, moving the board rests their pages. See docs/measurements/lk-10.md for what one to eight cost. */
const QUIET_FROM = 3;

export function quietsLiveViews(onScreen: number) { return onScreen >= QUIET_FROM; }

/** Whether a live page keeps painting while the board moves: one on screen that is not resting, or the page in use. */
export function liveViewShowing({ onScreen, resting, inUse }: { onScreen: number; resting: boolean; inUse: number }) { return resting ? inUse > 0 : onScreen > 0; }

const framesOf = (surface: Element) => [...surface.querySelectorAll('.link-live-embed iframe')];
const onScreen = (frame: Element, view: DOMRect) => {
  const box = frame.getBoundingClientRect();
  return box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom;
};

/**
 * When the board starts moving: with enough live views on screen, flags the board so their pages rest behind the saved cover. The browser already stops
 * painting the others. Says whether a live page keeps showing.
 */
export function restLiveViews(surface: Element) {
  const view = surface.getBoundingClientRect(), frames = framesOf(surface), visible = frames.filter(frame => onScreen(frame, view)).length, rest = quietsLiveViews(visible);
  surface.toggleAttribute('data-moving-live', rest);
  // The browser matches :focus on the iframe itself only, never when the focus is inside its page, so the page in use is flagged here and stays showing.
  // A hidden page cannot take the focus, so none arrives in the middle of a move.
  if (rest) for (const frame of frames) frame.toggleAttribute('data-in-use', frame === document.activeElement);
  return liveViewShowing({ onScreen: visible, resting: rest, inUse: rest ? frames.filter(frame => frame === document.activeElement).length : 0 });
}

/** When the board stops: every page shows again. */
export function wakeLiveViews(surface: Element) {
  surface.removeAttribute('data-moving-live');
  for (const frame of framesOf(surface)) frame.removeAttribute('data-in-use');
}

/**
 * Headed Chrome and Edge can keep hit-test data from before a live page changed (the cover coming off after a zoom button press) and
 * hand presses on the page to the board until the layer changes again (docs/validation/lk-18.md). One layer change over two frames renews it.
 */
export function renewLiveHitTest(from: Element) {
  const viewport = from.closest('.react-flow')?.querySelector<HTMLElement>('.react-flow__viewport') ?? from.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewport) return;
  viewport.style.willChange = 'transform';
  requestAnimationFrame(() => requestAnimationFrame(() => { viewport.style.willChange = ''; }));
}
