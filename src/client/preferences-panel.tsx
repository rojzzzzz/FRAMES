import { useState, type ReactNode } from 'react';
import type { Actor } from '../domain/board';
import { Icon } from './icon';
import { usePastMembers } from './past-members';
import { usePopover } from './popover';
import { setPreference, usePreferences } from './preferences';
import { keyCap, openShortcuts, SHORTCUTS } from './shortcuts';
import { boardNavigation } from './host-access';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return <div className="preference-row"><span>{label}</span>{children}</div>;
}
export function Switch({ label, checked, disabled, onChange }: { label: string; checked: boolean; disabled?: boolean; onChange?: (checked: boolean) => void }) {
  return <button type="button" className="switch" role="switch" aria-label={label} aria-checked={checked} disabled={disabled} onClick={() => onChange?.(!checked)}/>;
}
export function Segmented<T extends string>({ label, options, value, disabled, onChange }: { label: string; options: [T, string][]; value: T; disabled?: boolean; onChange?: (value: T) => void }) {
  return <span className="segmented" role="group" aria-label={label}>{options.map(([id, name]) =>
    <button key={id} type="button" aria-pressed={id === value} disabled={disabled} onClick={() => onChange?.(id)}>{name}</button>)}</span>;
}

/** The Preferences button for the top bar, the panel it opens below the bar and the Host's past members dialog. */
export function usePreferencesMenu(host: boolean, boardId: string, participants: Record<string, Actor>) {
  const menu = usePopover();
  const members = usePastMembers({ host, open: !menu.panel.hidden, boardId, participants, dismiss: menu.dismiss });
  const prefs = usePreferences();
  const [exportError, setExportError] = useState(false);
  const trigger = <button {...menu.trigger} className="bar-button bar-menu" aria-label="Preferences"><Icon name="sliders"/><Icon name="chevron"/></button>;
  const listKey = SHORTCUTS.shortcuts.keys[0];
  // Focus goes back to Preferences first, so closing the list returns there rather than to a hidden row.
  const showShortcuts = () => { menu.dismiss(); openShortcuts(); };
  /** The host's board as one .frames archive; the browser saves it under the name the host gives it. */
  const exportBoard = async () => {
    setExportError(false);
    try {
      const link = document.createElement('a');
      link.href = await boardNavigation('/api/export');
      link.download = '';
      link.click();
      menu.dismiss();
    } catch { setExportError(true); }
  };
  const popover = <div {...menu.panel} className="bar-popover preferences" aria-label="Preferences">
    <Row label="Theme"><Segmented label="Theme" value={prefs.theme} onChange={value => setPreference('theme', value)} options={[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']]}/></Row>
    <Row label="Comment counts"><Switch label="Comment counts" checked={prefs.commentCounts} onChange={value => setPreference('commentCounts', value)}/></Row>
    <Row label="Mouse wheel"><Segmented label="Mouse wheel" value={prefs.wheel} options={[['zoom', 'Zoom'], ['pan', 'Pan']]} onChange={value => setPreference('wheel', value)}/></Row>
    <Row label="Mention sound"><Switch label="Mention sound" checked={prefs.mentionSound} onChange={value => setPreference('mentionSound', value)}/></Row>
    <Row label="Show grid"><Switch label="Show grid" checked={prefs.showGrid} onChange={value => setPreference('showGrid', value)}/></Row>
    <Row label="Snap to grid"><Switch label="Snap to grid" checked={prefs.snapToGrid} onChange={value => setPreference('snapToGrid', value)}/></Row>
    <button type="button" className="preference-link" aria-label={SHORTCUTS.shortcuts.action} aria-keyshortcuts={listKey} onClick={showShortcuts}>
      <span><Icon name="keyboard"/>{SHORTCUTS.shortcuts.action}</span><kbd aria-hidden="true">{keyCap(listKey)}</kbd></button>
    {host && <button type="button" className="preference-link" onClick={() => { void exportBoard(); }}><span><Icon name="file"/>Export board</span></button>}
    {host && exportError && <p role="alert">Could not export the board.</p>}
    {members.row}
  </div>;
  return { trigger, popover, overlays: members.overlays };
}
