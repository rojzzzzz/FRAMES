import { boardPaint } from './theme';

export function ToolColorSwatches({ colors, label, paint, value, onSelect }: {
  colors: readonly (readonly [color: string, label: string])[];
  label: string;
  paint: 'fill' | 'outline';
  value: string;
  onSelect: (color: string) => void;
}) {
  return <div className="tool-option-row" role="group" aria-label={label}>
    {colors.map(([color, name]) => <button key={color} type="button" aria-label={name} title={name}
      aria-pressed={value.toLowerCase() === color} onClick={() => onSelect(color)}>
      <span className="text-color-chip" style={{ backgroundColor: boardPaint(color, paint) }}/>
    </button>)}
  </div>;
}
