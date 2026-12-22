/**
 * The padding for fitting the board into a view: `margin` of the view's width and height on every side, and at the bottom at least as much
 * as the bars floating over it cover. `barTops` are the top edges of those bars in the view's own coordinates; one in the top half is not at the bottom.
 */
export function fitPadding(view: { width: number; height: number }, margin: number, barTops: readonly number[]) {
  const covered = Math.max(0, ...barTops.filter(top => top > view.height / 2).map(top => view.height - top + 16));
  const px = (value: number): `${number}px` => `${Math.round(value)}px`;
  return { top: px(view.height * margin), right: px(view.width * margin), bottom: px(Math.max(view.height * margin, covered)), left: px(view.width * margin) };
}
