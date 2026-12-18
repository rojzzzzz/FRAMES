/** From this many live views on screen, moving the board rests their pages. See docs/measurements/lk-10.md for what one to eight cost. */
const QUIET_FROM = 3;

export function quietsLiveViews(onScreen: number) { return onScreen >= QUIET_FROM; }

const framesOf = (surface: Element) => [...surface.querySelectorAll('.link-live-embed iframe')];
const onScreen = (frame: Element, view: DOMRect) => {
  const box = frame.getBoundingClientRect();
  return box.right > view.left && box.left < view.right && box.bottom > view.top && box.top < view.bottom;
};

/** When the board starts moving: with enough live views on screen, flags the board so their pages rest behind the saved cover. The browser already stops painting the others. */
export function restLiveViews(surface: Element) {
  const view = surface.getBoundingClientRect(), frames = framesOf(surface), rest = quietsLiveViews(frames.filter(frame => onScreen(frame, view)).length);
  surface.toggleAttribute('data-moving-live', rest);
  // The browser matches :focus on the iframe itself only, never when the focus is inside its page, so the page in use is flagged here and stays showing.
  // A hidden page cannot take the focus, so none arrives in the middle of a move.
  if (rest) for (const frame of frames) frame.toggleAttribute('data-in-use', frame === document.activeElement);
}

/** When the board stops: every page shows again. */
export function wakeLiveViews(surface: Element) {
  surface.removeAttribute('data-moving-live');
  for (const frame of framesOf(surface)) frame.removeAttribute('data-in-use');
}
