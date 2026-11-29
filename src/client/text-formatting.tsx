import type { CSSProperties } from 'react';
import { isTextSize, isTextStyle, shapeKind, TEXT_STYLES, type BoardObject, type ObjectStyle, type TextStyle } from '../domain/board';

const styleLabels: Record<TextStyle, string> = {
  default: 'Default', regular: 'Regular', bold: 'Bold', italic: 'Italic', 'bold-italic': 'Bold italic',
};
const sizes = [8, 10, 12, 15, 18, 24, 28, 32, 40, 48, 64, 96];

export function hasEditableText(object: BoardObject) {
  return !['image', 'document', 'group', 'stroke', 'sticker'].includes(object.type);
}

export function textProperties({ textStyle, textSize }: ObjectStyle): CSSProperties {
  const formatted = isTextStyle(textStyle) && textStyle !== 'default';
  return {
    '--text-size': isTextSize(textSize) ? `${textSize}px` : undefined,
    '--text-weight': formatted ? (textStyle.includes('bold') ? 700 : 400) : undefined,
    '--text-slant': formatted ? (textStyle.includes('italic') ? 'italic' : 'normal') : undefined,
  } as CSSProperties;
}

export function TextFormatting({ object, onChange }: {
  object: BoardObject;
  onChange: (style: Partial<ObjectStyle>) => void;
}) {
  const { style, type } = object;
  const defaultSize = type === 'text' ? 24 : (type === 'section' || (type === 'shape' && shapeKind(object) === 'table')) ? 15 : 18;
  const size = isTextSize(style.textSize) ? style.textSize : defaultSize;
  const options = sizes.includes(size) ? sizes : [...sizes, size].sort((a, b) => a - b);
  return <div className="object-formatting" role="group" aria-label="Text formatting">
    <label>Style <select value={isTextStyle(style.textStyle) ? style.textStyle : 'default'} onChange={e => onChange({ textStyle: e.currentTarget.value as TextStyle })}>
      {TEXT_STYLES.map(option => <option key={option} value={option}>{styleLabels[option]}</option>)}
    </select></label>
    <label>Size <select value={size} onChange={e => onChange({ textSize: Number(e.currentTarget.value) })}>
      {options.map(option => <option key={option} value={option}>{option}</option>)}
    </select></label>
    <label>Color <input type="color" value={style.color === 'transparent' ? '#26382f' : style.color} onChange={e => onChange({ color: e.currentTarget.value })}/></label>
  </div>;
}
