import type { CSSProperties } from 'react';
import { isTextAlignment, isTextOpacity, isTextSize, isTextStyle, shapeKind, TEXT_ALIGNMENTS, TEXT_STYLES, type BoardObject, type ObjectStyle, type TextStyle } from '../domain/board';
import { BOARD_PALETTE } from '../domain/object-defaults';
import { boardPaint, LEGACY_INK, paintPreview } from './theme';

const styleLabels: Record<TextStyle, string> = {
  default: 'Default', regular: 'Regular', bold: 'Bold', italic: 'Italic', 'bold-italic': 'Bold italic',
};
const sizes = [8, 10, 12, 15, 18, 24, 28, 32, 40, 48, 64, 96];

export function hasEditableText(object: BoardObject) {
  return !['image', 'document', 'group', 'stroke', 'sticker', 'link'].includes(object.type);
}

export function textProperties({ textStyle, textSize, textAlign, textOpacity }: ObjectStyle, boxHeight?: number): CSSProperties {
  const formatted = isTextStyle(textStyle) && textStyle !== 'default';
  return {
    '--text-size': isTextSize(textSize) ? `${textSize}px` : undefined,
    '--text-weight': formatted ? (textStyle.includes('bold') ? 700 : 400) : undefined,
    '--text-slant': formatted ? (textStyle.includes('italic') ? 'italic' : 'normal') : undefined,
    '--text-align': isTextAlignment(textAlign) ? textAlign : undefined,
    '--text-opacity': isTextOpacity(textOpacity) ? textOpacity / 100 : undefined,
    '--text-box-height': boxHeight === undefined ? undefined : `${boxHeight}px`,
  } as CSSProperties;
}

const colors = [
  ['Default', BOARD_PALETTE.ink], ['Slate', '#8792a8'], ['Lilac', '#bb76d7'], ['Purple', '#8d44b6'],
  ['Blue', '#4e70eb'], ['Sky', '#2496d1'], ['Gold', '#b97710'], ['Orange', '#d86122'],
  ['Teal', '#138779'], ['Green', '#349655'], ['Rose', '#d96379'], ['Red', '#d74548'],
] as const;
const presets = [['Small', 'S', 16], ['Medium', 'M', 24], ['Large', 'L', 32], ['Extra large', 'XL', 48]] as const;
const typefaces = ['regular', 'bold', 'italic', 'bold-italic'] as const;
const alignmentLabels = { left: 'Left', center: 'Center', right: 'Right', justify: 'Justify' };


export function TextBoxFormatting({ style, editing = false, drawing = false, onChange }: {
  style: ObjectStyle; editing?: boolean; drawing?: boolean; onChange: (style: Partial<ObjectStyle>) => void;
}) {
  const { color, textSize, textStyle, textAlign, textOpacity } = style;
  const selectedInk = color.toLowerCase() === LEGACY_INK ? BOARD_PALETTE.ink : color.toLowerCase();
  const size = isTextSize(textSize) ? textSize : 24;
  const sizeOptions = [...new Set([...sizes, ...presets.map(([, , value]) => value), size])].sort((a, b) => a - b);
  return <div className={`text-formatting-panel${editing ? ' is-editing' : ''}${drawing ? ' is-drawing' : ''}`} role="group" aria-label="Text formatting">
    <div className="text-formatting-options" role="group" aria-label="Color">
      {colors.map(([name, value]) => <button key={value} type="button" aria-label={name} title={name} aria-pressed={selectedInk === value}
        onClick={() => onChange({ color: value })}><span className="text-color-chip" style={{ backgroundColor: boardPaint(value, 'ink') }}/></button>)}
    </div>
    <div className="text-formatting-adjustment">
      <input type="range" min={0} max={100} value={isTextOpacity(textOpacity) ? textOpacity : 100} aria-label="Opacity" title="Opacity"
        onChange={e => onChange({ textOpacity: e.currentTarget.valueAsNumber })}/>
      <input type="color" className="paint-swatch-input" style={paintPreview(color, 'ink')} value={color === 'transparent' ? BOARD_PALETTE.ink : color} aria-label="Custom color" title="Custom color"
        onChange={e => onChange({ color: e.currentTarget.value })}/>
    </div>
    <div className="text-formatting-options text-formatting-row text-formatting-sizes" role="group" aria-label="Size">
      {presets.map(([name, label, value]) => <button key={value} type="button" aria-label={name} title={name} aria-pressed={size === value}
        onClick={() => onChange({ textSize: value })}>{label}</button>)}
      <select value={size} aria-label="Exact size" title="Exact size" onChange={e => onChange({ textSize: Number(e.currentTarget.value) })}>
        {sizeOptions.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </div>
    <div className="text-formatting-options text-formatting-row text-formatting-styles" role="group" aria-label="Style">
      {typefaces.map(option => <button key={option} type="button" aria-label={styleLabels[option]} title={styleLabels[option]}
        aria-pressed={option === (textStyle === 'default' || !isTextStyle(textStyle) ? 'regular' : textStyle)}
        style={textProperties({ ...style, textStyle: option })}
        onClick={() => onChange({ textStyle: option })}>Aa</button>)}
    </div>
    <div className="text-formatting-options text-formatting-row" role="group" aria-label="Alignment">
      {TEXT_ALIGNMENTS.map(option => <button key={option} type="button" aria-label={alignmentLabels[option]} title={alignmentLabels[option]}
        aria-pressed={option === (isTextAlignment(textAlign) ? textAlign : 'left')} onClick={() => onChange({ textAlign: option })}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true">
          <path d="M3 5h12M3 13h12"/>
          <path d={{ left: 'M3 9h7', center: 'M5.5 9h7', right: 'M8 9h7', justify: 'M3 9h12' }[option]}/>
        </svg>
      </button>)}
    </div>
  </div>;
}

export function TextFormatting({ object, onChange, onClose }: {
  object: BoardObject;
  onClose: () => void;
  onChange: (style: Partial<ObjectStyle>) => void;
}) {
  const { style, type } = object;
  const defaultSize = type === 'text' ? 24 : (type === 'section' || (type === 'shape' && shapeKind(object) === 'table')) ? 15 : 18;
  const size = isTextSize(style.textSize) ? style.textSize : defaultSize;
  const options = sizes.includes(size) ? sizes : [...sizes, size].sort((a, b) => a - b);
  return <div className="object-formatting" role="group" aria-label="Text formatting" data-text-formatting-for={object.id}
    onBlur={event => {
      const next = event.relatedTarget as HTMLElement | null;
      if (!event.currentTarget.contains(next) && next?.closest('.react-flow__node')?.getAttribute('data-id') !== object.id) onClose();
    }}>
    <label>Style <select value={isTextStyle(style.textStyle) ? style.textStyle : 'default'} onChange={e => onChange({ textStyle: e.currentTarget.value as TextStyle })}>
      {TEXT_STYLES.map(option => <option key={option} value={option}>{styleLabels[option]}</option>)}
    </select></label>
    <label>Size <select value={size} onChange={e => onChange({ textSize: Number(e.currentTarget.value) })}>
      {options.map(option => <option key={option} value={option}>{option}</option>)}
    </select></label>
    <label>Color <input type="color" className="paint-swatch-input" style={paintPreview(style.color, 'ink')} value={style.color === 'transparent' ? BOARD_PALETTE.ink : style.color} onChange={e => onChange({ color: e.currentTarget.value })}/></label>
  </div>;
}
