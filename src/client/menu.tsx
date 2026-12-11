import { boardPaint } from './theme';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';

/**
 * A menu at a screen point, kept inside the window. It takes focus, moves by arrow keys, and closes on Escape,
 * Tab, a click elsewhere, or after an item runs; focus then returns to where it was.
 */
export function ContextMenu({ at, label, onClose, children }: { at: { x: number; y: number }; label: string; onClose: () => void; children: ReactNode }) {
  // Whatever had focus before the menu took it gets it back when the menu closes.
  const menu = useRef<HTMLDivElement>(null), [position, setPosition] = useState(at), [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(onClose); close.current = onClose;
  useLayoutEffect(() => {
    const box = menu.current!.getBoundingClientRect(), gap = 8;
    setPosition({ x: Math.max(gap, Math.min(at.x, innerWidth - box.width - gap)), y: Math.max(gap, Math.min(at.y, innerHeight - box.height - gap)) });
    menu.current!.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus();
  }, [at]);
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Element)) close.current(); };
    document.addEventListener('pointerdown', outside, true);
    return () => { document.removeEventListener('pointerdown', outside, true); if (menu.current?.contains(document.activeElement)) opener?.focus?.(); };
  }, []);
  function keys(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key === 'Tab') { e.preventDefault(); onClose(); return; }
    if ((e.target as HTMLElement).matches('input:not([type=color])')) return;
    const steps: Partial<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 };
    const step = steps[e.key];
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')], at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (at + (step ?? 0) + items.length) % items.length;
    items[next]?.focus();
  }
  return <div ref={menu} className="context-menu" role="menu" aria-label={label} style={{ left: position.x, top: position.y }} onKeyDown={keys} onContextMenu={e => e.preventDefault()}>{children}</div>;
}
export function MenuItem({ children, onSelect, disabled, danger }: { children: ReactNode; onSelect: () => void; disabled?: boolean; danger?: boolean }) {
  return <button role="menuitem" tabIndex={-1} disabled={disabled} className={danger ? 'danger' : undefined} onClick={onSelect}>{children}</button>;
}
/** A row of colour swatches; the current colour is checked. */
export function Swatches({ label, colors, value, paint, onSelect }: { label: string; colors: [string, string][]; value?: string | undefined; paint: 'fill' | 'outline'; onSelect: (color: string) => void }) {
  return <div className="menu-swatches" role="group" aria-label={label}>
    {colors.map(([color, name]) => <button key={color} role="menuitemradio" tabIndex={-1} aria-checked={color === value} aria-label={name} title={name} style={{ background: boardPaint(color, paint) }} onClick={() => onSelect(color)}/>)}
    <label className="menu-custom-color">Custom color
      <input type="color" role="menuitem" tabIndex={-1} aria-label="Custom color" title="Custom color"
        value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff'} onChange={event => onSelect(event.currentTarget.value)}/>
    </label>
  </div>;
}
/** A labelled percentage slider; arrow keys and dragging change it live. */
export function Slider({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label className="menu-slider"><span>{label}</span>
    <input type="range" min={0} max={100} step={1} value={value} aria-label={label} onChange={e => onChange(Number(e.currentTarget.value))}/>
    <output>{value}%</output></label>;
}
export const Separator = () => <div className="menu-separator" role="separator"/>;
/** A row of mutually exclusive text choices; the current one is checked. */
export function Choices<T extends string>({ label, options, value, onSelect }: { label: string; options: [T, string][]; value: T; onSelect: (value: T) => void }) {
  return <div className="menu-choices" role="group" aria-label={label}>
    <span aria-hidden="true">{label}</span>
    {options.map(([option, name]) => <button key={option} role="menuitemradio" tabIndex={-1} aria-checked={option === value} onClick={() => onSelect(option)}>{name}</button>)}
  </div>;
}
