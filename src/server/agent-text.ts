import { OBJECT_SIZE_LIMITS, isTextSize, type NewObject } from '../domain/board.ts';
import { WriteError } from './agent-write-common.ts';

/** Grow a text box, never shrink it. Conservative glyph advances leave room for the host's system font. */
export function fitAgentText(object: NewObject): NewObject {
  if (object.type !== 'text' || !object.content.text) return object;
  const size = isTextSize(object.style.textSize) ? object.style.textSize : 24;
  const width = Math.max(object.geometry.width, Math.ceil(size * 1.1 + 26));
  // Text boxes have 12px horizontal padding and a 1px border on either side.
  const columns = Math.max(1, Math.floor((width - 26) / (size * 1.1)));
  let lines = 0;
  for (const line of object.content.text.replace(/\t/g, '    ').split(/\r\n|[\n\r\u2028\u2029]/u)) {
    let used = 0;
    lines++;
    for (const word of line.match(/\s+|\S+/gu) ?? []) {
      const length = [...word].length;
      if (used && used + length > columns) { lines++; used = 0; }
      lines += Math.floor((length - 1) / columns);
      used += (length - 1) % columns + 1;
    }
  }
  // 1.45 line height, up to 18px vertical padding, and the two borders.
  const height = Math.max(object.geometry.height, Math.ceil(lines * size * 1.45 + 38));
  if (height > OBJECT_SIZE_LIMITS.height.max) {
    throw new WriteError(413, 'too_large', 'Text does not fit within an 8192-pixel-tall text box. Widen the box, reduce the text size or shorten the text.');
  }
  return { ...object, geometry: { ...object.geometry, width, height } };
}
