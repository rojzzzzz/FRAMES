import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon } from './icon';
import { setPreference, usePreferences } from './preferences';
import { keyCap, openShortcuts, SHORTCUTS } from './shortcuts';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="preference-row"><span>{label}</span>{children}</div>;
}
function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange?: (checked: boolean) => void }) {
  return <button type="button" className="switch" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange?.(!checked)}/>;
}
function Segmented<T extends string>({ label, options, value, disabled, onChange }: { label: string; options: [T, string][]; value: T; disabled?: boolean; onChange?: (value: T) => void }) {
  return <span className="segmented" role="group" aria-label={label}>{options.map(([id, name]) =>
    <button key={id} type="button" aria-pressed={id === value} disabled={disabled} onClick={() => onChange?.(id)}>{name}</button>)}</span>;
}

/** The Preferences button for the top bar and the panel it opens below the bar. */
export function usePreferencesMenu() {
  const [open, setOpen] = useState(false), id = useId();
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const prefs = usePreferences();
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      setOpen(false); button.current?.focus();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('keydown', escape, true); };
  }, [open]);
  const trigger = <button ref={button} type="button" className="bar-button bar-menu" aria-label="Preferences" aria-expanded={open} aria-controls={id}
    onClick={() => setOpen(value => !value)}><Icon name="sliders"/><Icon name="chevron"/></button>;
  const listKey = SHORTCUTS.shortcuts.keys[0];
  // Focus goes back to Preferences first, so closing the list returns there rather than to a hidden row.
  const showShortcuts = () => { setOpen(false); button.current?.focus(); openShortcuts(); };
  const popover = <div ref={panel} id={id} className="preferences" role="dialog" aria-label="Preferences" hidden={!open}>
    <Row label="Theme"><Segmented label="Theme" value={prefs.theme} onChange={value => setPreference('theme', value)} options={[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']]}/></Row>
    <Row label="Comment counts"><Switch label="Comment counts" checked={prefs.commentCounts} onChange={value => setPreference('commentCounts', value)}/></Row>
    <Row label="Mouse wheel"><Segmented label="Mouse wheel" value={prefs.wheel} options={[['zoom', 'Zoom'], ['pan', 'Pan']]} onChange={value => setPreference('wheel', value)}/></Row>
    <Row label="Mention sound"><Switch label="Mention sound" checked={prefs.mentionSound} onChange={value => setPreference('mentionSound', value)}/></Row>
    <Row label="Show grid"><Switch label="Show grid" checked disabled/></Row>
    <Row label="Snap to grid"><Switch label="Snap to grid" checked={false} disabled/></Row>
    <button type="button" className="preference-link" aria-label={SHORTCUTS.shortcuts.action} aria-keyshortcuts={listKey} onClick={showShortcuts}>
      <span><Icon name="keyboard"/>{SHORTCUTS.shortcuts.action}</span><kbd aria-hidden="true">{keyCap(listKey)}</kbd></button>
  </div>;
  return { trigger, popover };
}
