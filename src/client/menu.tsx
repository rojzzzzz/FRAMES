import { Icon, type IconName } from './icon';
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
    const element = menu.current!;
    function positionMenu() {
      const box = element.getBoundingClientRect(), gap = 8;
      setPosition({ x: Math.max(gap, Math.min(at.x, innerWidth - box.width - gap)), y: Math.max(gap, Math.min(at.y, innerHeight - box.height - gap)) });
    }
    positionMenu();
    const observer = new ResizeObserver(positionMenu);
    observer.observe(element);
    // Opened by a finger the menu holds the focus itself, so no item looks chosen.
    (matchMedia('(pointer: coarse)').matches ? element : element.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)'))?.focus();
    return () => observer.disconnect();
  }, [at]);
  useEffect(() => {
    const outside = (e: PointerEvent) => { if (!menu.current?.contains(e.target as Element)) close.current(); };
    document.addEventListener('pointerdown', outside, true);
    return () => { document.removeEventListener('pointerdown', outside, true); if (menu.current?.contains(document.activeElement)) opener?.focus?.(); };
  }, []);
  function keys(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key === 'Tab') { e.preventDefault(); onClose(); return; }
    const target = e.target as HTMLElement;
    if (target.matches('input[type=range]') && !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
    if (target.matches('input:not([type=color],[type=range])')) return;
    const steps: Partial<Record<string, number>> = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 };
    const step = steps[e.key];
    if (!step && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled), input[type=range]')], at = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' || (at < 0 && step === -1) ? items.length - 1 : (at + (step ?? 0) + items.length) % items.length;
    items[next]?.focus();
  }
  return <div ref={menu} tabIndex={-1} className="context-menu" role="menu" aria-label={label} style={{ left: position.x, top: position.y }} onKeyDown={keys} onContextMenu={e => e.preventDefault()}>{children}</div>;
}
export function MenuItem({ children, onSelect, disabled, danger }: { children: ReactNode; onSelect: () => void; disabled?: boolean; danger?: boolean }) {
  return <button role="menuitem" tabIndex={-1} disabled={disabled} className={danger ? 'danger' : undefined} onClick={onSelect}>{children}</button>;
}
/** One of several places to put something; the current one is checked. */
export function MenuChoice({ children, checked, onSelect }: { children: ReactNode; checked: boolean; onSelect: () => void }) {
  return <button role="menuitemradio" aria-checked={checked} tabIndex={-1} className="menu-choice" onClick={onSelect}>{children}{checked && <Icon name="check"/>}</button>;
}
export function QuickAction({ label, icon, disabled, onSelect }: { label: string; icon: IconName; disabled?: boolean; onSelect: () => void }) {
  return <button role="menuitem" tabIndex={-1} title={label} aria-label={label} disabled={disabled} onClick={onSelect}><Icon name={icon}/></button>;
}

export function ObjectMenu({ actions, arrange, info, onDelete, children }: {
  actions: ReactNode; arrange: ReactNode; info: ReactNode; onDelete: () => void; children: ReactNode;
}) {
  const [panel, setPanel] = useState<'Arrange' | 'Info' | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef(panel);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = panel;
    if (panel) root.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    else if (from) root.current?.querySelector<HTMLElement>(`[aria-label="${from}"]`)?.focus();
  }, [panel]);
  const back = () => setPanel(null);
  return <div className="object-menu" ref={root} onKeyDown={e => {
    if (panel && (e.key === 'Escape' || e.key === 'ArrowLeft')) { e.stopPropagation(); e.preventDefault(); back(); }
  }}>
    {panel ? <>
      <button role="menuitem" tabIndex={-1} className="menu-back" aria-label="Back" onClick={back}>
        <Icon name="chevron"/>{panel === 'Info' ? 'Object details' : 'Arrange'}
      </button>
      <Separator/>
      {panel === 'Arrange' ? arrange : info}
    </> : <>
      <div role="group" aria-label="Quick actions" className="quick-actions">{actions}</div>
      <Separator/>
      <button role="menuitem" tabIndex={-1} className="menu-arrange" aria-label="Arrange" onClick={() => setPanel('Arrange')}
        onKeyDown={e => { if (e.key === 'ArrowRight') { e.stopPropagation(); setPanel('Arrange'); } }}>
        <Icon name="layers"/>Arrange<Icon name="chevron"/>
      </button>
      {children}
      <Separator/>
      <div className="menu-footer">
        <MenuItem danger onSelect={onDelete}><Icon name="delete"/>Delete</MenuItem>
        {info && <QuickAction icon="info" label="Info" onSelect={() => setPanel('Info')}/>}
      </div>
    </>}
  </div>;
}

/** A row of colour swatches; the current colour is checked. */
export function Swatches({ label, colors, value, paint, onSelect, compact }: { compact?: boolean; label: string; colors: [string, string][]; value?: string | undefined; paint: 'fill' | 'outline'; onSelect: (color: string) => void }) {
  const hex = value && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
  const custom = hex && !colors.some(([color]) => color === hex);
  return <div className="menu-swatches" role="group" aria-label={label}>
    {colors.map(([color, name]) => <button key={color} role="menuitemradio" tabIndex={-1} aria-checked={color === value} aria-label={name} title={name} style={{ background: boardPaint(color, paint) }} onClick={() => onSelect(color)}>
      {compact && color === value && <Icon name="check"/>}
    </button>)}
    <label className="menu-custom-color" data-selected={compact && !!custom} style={compact && custom ? { backgroundColor: hex } : undefined}>
      {compact ? <Icon name={custom ? 'check' : 'plus'}/> : 'Custom color'}
      <input type="color" role="menuitem" tabIndex={-1} aria-label="Custom color" title="Custom color"
        value={hex ?? '#ffffff'} onChange={event => onSelect(event.currentTarget.value)}/>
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
