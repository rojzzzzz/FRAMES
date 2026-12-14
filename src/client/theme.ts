import type { CSSProperties } from 'react';
import { BOARD_PALETTE } from '../domain/object-defaults';
import { isFillTransparency, type BoardObject } from '../domain/board';

export const LEGACY_INK = '#26382f';

/** An object's fill on the canvas, faded by its saved transparency. */
export function fillPaint(style: BoardObject['style'], overImage = false) {
  const paint = boardPaint(style.fill, 'fill', overImage), transparency = isFillTransparency(style.fillTransparency) ? style.fillTransparency : 0;
  return transparency && paint !== 'transparent' ? `color-mix(in srgb, ${paint} ${100 - transparency}%, transparent)` : paint;
}

const themeFills = new Map<string, string>([
  [BOARD_PALETTE.paper, 'surface'],
  [BOARD_PALETTE.mint, 'note-mint'],
  [BOARD_PALETTE.lilac, 'note-lilac'],
  [BOARD_PALETTE.amber, 'note-amber'],
]);

/** Map the palette to the active theme without writing it back to the board. */
export function boardPaint(color: string, paint: 'fill' | 'ink' | 'outline', overImage = false) {
  if (overImage || color === 'transparent') return color;
  const key = color.toLowerCase();
  if (paint === 'fill') {
    const token = themeFills.get(key);
    if (token) return `var(--${token})`;
    return `light-dark(${color}, color-mix(in srgb, ${color} 18%, var(--canvas)))`;
  }
  if (key === BOARD_PALETTE.ink) return 'var(--ink)';
  if (key === BOARD_PALETTE.boundary) return 'var(--boundary)';
  const dark = key === LEGACY_INK && paint === 'ink' ? 'var(--ink)'
    : `color-mix(in srgb, ${color}, var(--ink) ${paint === 'ink' ? 70 : 55}%)`;
  return `light-dark(${color}, ${dark})`;
}

/** Keep a native color input's displayed swatch in sync with the canvas. */
export function paintPreview(color: string, paint: 'ink' | 'outline'): CSSProperties {
  return { '--paint-preview': boardPaint(color === 'transparent' ? BOARD_PALETTE.ink : color, paint) } as CSSProperties;
}
