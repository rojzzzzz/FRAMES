/** A rectangle of the screen's edges. */
type Edges = { left: number; top: number; right: number; bottom: number };

/**
 * Where the options bar goes, in the same coordinates as its inputs: above the object, starting at the button, and always on screen.
 * It stays under the top bar (`minTop`), within 8 px of the sides, and opens below the object when there is no room above.
 * `top` and `bottom` are the object's edges as drawn, `buttonLeft` and `buttonTop` the button's.
 */
export function placeBar({ view, minTop, bar, top, bottom, buttonLeft, buttonTop }: {
  view: Edges; minTop: number; bar: { width: number; height: number }; top: number; bottom: number; buttonLeft: number; buttonTop: number;
}): { left: number; top: number; below: boolean } {
  const margin = 8, x = Math.max(view.left + margin, Math.min(buttonLeft, view.right - margin - bar.width));
  const above = Math.min(top - 22, buttonTop - 9) - bar.height;
  if (above >= minTop) return { left: x, top: above, below: false };
  const under = bottom + 22;
  if (under >= minTop && under + bar.height <= view.bottom - margin) return { left: x, top: under, below: true };
  return { left: x, top: minTop + margin, below: false };
}
