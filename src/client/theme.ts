/** Adapt saved paint to the canvas without changing the colors in the board file. */
export function boardPaint(color: string, paint: 'fill' | 'ink' | 'outline') {
  if (color === 'transparent') return color;
  const dark = paint === 'fill' ? `color-mix(in srgb, ${color} 18%, var(--canvas))`
    : paint === 'ink' && color === '#26382f' ? 'var(--ink)'
    : `color-mix(in srgb, ${color}, #e7eef2 ${paint === 'ink' ? 70 : 55}%)`;
  return `light-dark(${color}, ${dark})`;
}
