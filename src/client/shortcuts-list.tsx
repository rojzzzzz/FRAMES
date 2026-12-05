import { useEffect, useRef, useSyncExternalStore } from 'react';
import { Icon } from './icon';
import { closeShortcuts, keyCap, SHORTCUT_GROUPS, shortcutsList } from './shortcuts';

/** The shortcuts list: opens on `openShortcuts()`, closes with Escape, its close button or a click outside, and puts focus back. */
export function ShortcutsList() {
  const open = useSyncExternalStore(shortcutsList.subscribe, shortcutsList.isOpen);
  return open ? <ShortcutsDialog onClose={closeShortcuts}/> : null;
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    dialog.current?.showModal();
    return () => trigger?.focus();
  }, []);
  // Close the modal before it unmounts, so it never lingers in the top layer.
  const close = () => { dialog.current?.close(); onClose(); };
  return <dialog ref={dialog} className="shortcuts" aria-labelledby="shortcuts-title"
    onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } }}
    onPointerDown={e => e.stopPropagation()}
    // The dialog's own box is only its backdrop; its content fills the card.
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="shortcuts-card">
      <header>
        <h2 id="shortcuts-title">Keyboard shortcuts</h2>
        <button className="icon-button" aria-label="Close" autoFocus onClick={close}><Icon name="close"/></button>
      </header>
      <div className="shortcuts-groups">
        {SHORTCUT_GROUPS.map(group => <section key={group.name} aria-labelledby={`shortcuts-${group.name.replace(/ /g, '-')}`}>
          <h3 id={`shortcuts-${group.name.replace(/ /g, '-')}`}>{group.name}</h3>
          <ul>{group.shortcuts.map(shortcut => <li key={shortcut.action}>
            <span>{shortcut.action}</span>
            <span className="shortcut-keys">{shortcut.keys.map(combo => <kbd key={combo}>{keyCap(combo)}</kbd>)}</span>
          </li>)}</ul>
        </section>)}
      </div>
    </div>
  </dialog>;
}
