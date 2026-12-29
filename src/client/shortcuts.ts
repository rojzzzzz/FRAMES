import { BOARD_TOOLS } from './board-toolbar';

/**
 * Every FRAMES keyboard shortcut. The handlers ask `pressed` or `held` about these entries and the shortcuts list draws them,
 * so a key changed here changes both. A combination is written as KeyboardEvent keys joined by `+`, such as `Ctrl+d` or
 * `Shift+F10`; `Ctrl` also matches ⌘.
 */
export interface Shortcut { readonly action: string; readonly keys: readonly string[] }

const tool = (id: typeof BOARD_TOOLS[number]['id']): Shortcut => {
  const { label, key } = BOARD_TOOLS.find(t => t.id === id)!;
  return { action: label, keys: [key.toLowerCase()] };
};

export const SHORTCUTS = {
  select: tool('select'), hand: tool('hand'), text: tool('text'), section: tool('section'), note: tool('note'),
  pen: tool('pen'), shape: tool('shape'), stickers: tool('stickers'), file: tool('file'), link: tool('link'), discussion: tool('discussion'),
  backToSelect: { action: 'Back to Select', keys: ['Escape'] },
  pan: { action: 'Pan while held', keys: ['Space'] },
  // Copy and paste arrive as the browser's copy and paste events, which these keys start.
  copy: { action: 'Copy', keys: ['Ctrl+c'] },
  paste: { action: 'Paste', keys: ['Ctrl+v'] },
  duplicate: { action: 'Duplicate', keys: ['Ctrl+d'] },
  remove: { action: 'Delete', keys: ['Delete', 'Backspace'] },
  save: { action: 'Save now', keys: ['Ctrl+s'] },
  startTyping: { action: 'Type in the focused object', keys: ['Enter'] },
  stopTyping: { action: 'Stop typing', keys: ['Escape'] },
  nextCell: { action: 'Next cell in a table', keys: ['Tab'] },
  objectMenu: { action: 'Open the object menu', keys: ['Shift+F10', 'ContextMenu'] },
  snapRotation: { action: 'Snap rotation to 15°, held while rotating', keys: ['Shift'] },
  sizeTextBox: { action: 'Size the box', keys: ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] },
  placeTextBox: { action: 'Place the box', keys: ['Enter'] },
  cancelTextBox: { action: 'Cancel the box', keys: ['Escape'] },
  cancelCircle: { action: 'Cancel circling', keys: ['Escape'] },
  shortcuts: { action: 'Keyboard shortcuts', keys: ['?'] },
} as const satisfies Record<string, Shortcut>;

const S = SHORTCUTS;
/** The list, grouped by what the keys act on. */
export const SHORTCUT_GROUPS: readonly { name: string; shortcuts: readonly Shortcut[] }[] = [
  { name: 'Tools', shortcuts: [S.select, S.hand, S.text, S.section, S.note, S.pen, S.shape, S.stickers, S.file, S.link, S.discussion, S.backToSelect] },
  { name: 'Edit', shortcuts: [S.copy, S.paste, S.duplicate, S.remove, S.save] },
  { name: 'Objects', shortcuts: [S.startTyping, S.stopTyping, S.nextCell, S.objectMenu, S.snapRotation] },
  { name: 'Text box', shortcuts: [S.sizeTextBox, S.placeTextBox, S.cancelTextBox] },
  { name: 'Canvas', shortcuts: [S.pan, S.cancelCircle, S.shortcuts] },
];

type Press = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;
/** A modal keeps the keyboard when a focused control becomes disabled and focus falls back to the page. */
export function dialogOwnsInput(target: EventTarget | null) {
  return (target instanceof Element && !!target.closest('dialog, [role="dialog"]')) || !!document.querySelector('dialog:modal');
}

/** Whether a key press is one of the shortcut's combinations. A typed symbol such as `?` already includes the Shift it needs. */
export function pressed(shortcut: Shortcut, e: Press) {
  return shortcut.keys.some(combo => {
    const parts = combo.split('+'), key = parts.pop()!, symbol = key.length === 1 && !/[a-z0-9]/i.test(key);
    return (e.ctrlKey || e.metaKey) === parts.includes('Ctrl') && e.altKey === parts.includes('Alt')
      && (symbol || e.shiftKey === parts.includes('Shift')) && e.key.toLowerCase() === (key === 'Space' ? ' ' : key).toLowerCase();
  });
}
/** Whether a modifier shortcut, such as Shift to snap, is held during a pointer gesture. */
export function held(shortcut: Shortcut, e: Pick<MouseEvent, 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>) {
  return shortcut.keys.some(key => ({ Shift: e.shiftKey, Ctrl: e.ctrlKey || e.metaKey, Alt: e.altKey })[key] ?? false);
}

const CAPS: Record<string, string> = { Escape: 'Esc', ContextMenu: 'Menu', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
/** A combination as its key cap reads: `Ctrl+D`, `Esc`, `↑`. */
export const keyCap = (combo: string) => combo.split('+').map(part => CAPS[part] ?? (part.length === 1 ? part.toUpperCase() : part)).join('+');

let listOpen = false;
const watchers = new Set<() => void>();
function setListOpen(open: boolean) { listOpen = open; watchers.forEach(watch => watch()); }
/** Opens the shortcuts list from anywhere, such as the Preferences panel. */
export function openShortcuts() { setListOpen(true); }
export function closeShortcuts() { setListOpen(false); }
/** Whether the list is open, for `useSyncExternalStore`, so a request made before the list mounts still opens it. */
export const shortcutsList = {
  subscribe(watch: () => void) { watchers.add(watch); return () => { watchers.delete(watch); }; },
  isOpen: () => listOpen,
};
