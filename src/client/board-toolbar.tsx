import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import type { ShapeKind } from '../domain/board';
import { SHAPE_PICKER } from './shapes';
import { ShapeSvg } from './shape-svg';
import { Icon } from './icon';
import { LinkTool } from './link-card';

export const BOARD_TOOLS = [
  { id: 'select', label: 'Select', key: 'V' },
  { id: 'hand', label: 'Hand', key: 'H' },
  { id: 'text', label: 'Text', key: 'T' },
  { id: 'section', label: 'Section', key: 'S' },
  { id: 'note', label: 'Note', key: 'N' },
  { id: 'pen', label: 'Pen', key: 'P' },
  { id: 'shape', label: 'Shape', key: 'R' },
  { id: 'stickers', label: 'Stickers', key: 'E' },
  { id: 'file', label: 'File', key: 'F' },
  { id: 'link', label: 'Link', key: 'L' },
  { id: 'discussion', label: 'Discussion', key: 'D' },
] as const;
export type BoardTool = typeof BOARD_TOOLS[number]['id'];
export type BoardMode = Extract<BoardTool, 'select' | 'hand' | 'pen' | 'text'>;
export type BoardPicker = Extract<BoardTool, 'shape' | 'stickers' | 'link'>;
const nativeToolbarFocus = 'focusGroup' in HTMLElement.prototype;
const MENU_COLUMNS = 5;
export const SHAPE_OPTIONS = SHAPE_PICKER.map(kind => ({
  value: kind.id, name: kind.name, icon: <ShapeSvg kind={kind.id} {...kind.icon} fill="none" stroke="currentColor" strokeWidth={1.4}/>,
}));
export const STICKER_PICKER = ([
  ['😀', 'Grinning face'], ['😂', 'Tears of joy'], ['😍', 'Heart eyes'], ['🤔', 'Thinking face'], ['😎', 'Sunglasses'],
  ['👍', 'Thumbs up'], ['👏', 'Clapping hands'], ['🙌', 'Raised hands'], ['🎉', 'Party popper'], ['❤️', 'Red heart'],
  ['⭐', 'Star'], ['🔥', 'Fire'], ['💡', 'Light bulb'], ['🚀', 'Rocket'], ['✅', 'Check mark'],
] satisfies [string, string][]).map(([emoji, name]) => ({ value: emoji, name, icon: <span className="picker-emoji">{emoji}</span> }));
/** A toolbar picker grid, worked by pointer or arrow keys; Escape, Tab or a click elsewhere closes it. */
function ToolPicker<T extends string>({ label, open, onClose, onPick, trigger, items }: {
  label: string; open: boolean; onClose: () => void; onPick: (value: T) => void; trigger: ReactNode;
  items: readonly { value: T; name: string; icon: ReactNode }[];
}) {
  const tool = useRef<HTMLDivElement>(null);
  const restoreFocus = () => tool.current?.querySelector('button')?.focus();
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!tool.current?.contains(e.target as Element)) onClose(); };
    document.addEventListener('pointerdown', outside, true); return () => document.removeEventListener('pointerdown', outside, true);
  }, [open, onClose]);
  function keys(e: ReactKeyboardEvent<HTMLDivElement>) {
    const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')], at = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowDown: MENU_COLUMNS, ArrowUp: -MENU_COLUMNS } as Record<string, number>)[e.key];
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); restoreFocus(); }
    else if (e.key === 'Tab') { restoreFocus(); onClose(); }
    else if (step) { e.preventDefault(); items[Math.min(items.length - 1, Math.max(0, at + step))]?.focus(); }
  }
  return <div ref={tool}>
    {trigger}
    {open && <div className="tool-picker" role="menu" aria-label={label} {...{ focusgroup: 'none' }} onKeyDown={keys}>
      {items.map(({ value, name, icon }, i) => <button key={value} type="button" role="menuitem" aria-label={name} tabIndex={-1} autoFocus={i === 0} onClick={() => { restoreFocus(); onPick(value); }}>
        {icon}
      </button>)}
    </div>}
  </div>;
}
export function BoardToolbar({ mode, openPicker, onTool, onClosePicker, onPickShape, onPickSticker, onAddLink }: {
  mode: BoardMode; openPicker: BoardPicker | null; onTool: (tool: BoardTool) => void; onClosePicker: () => void;
  onPickShape: (kind: ShapeKind) => void; onPickSticker: (emoji: string) => void; onAddLink: (typed: string) => boolean;
}) {
  const [tabTool, setTabTool] = useState<BoardTool>('select');
  function moveToolbarFocus(e: ReactKeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement;
    if (nativeToolbarFocus || !target.matches('[data-board-tool]')) return;
    const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-board-tool]'));
    const index = buttons.findIndex(button => button === target);
    const direction = getComputedStyle(e.currentTarget).direction === 'rtl' ? -1 : 1;
    const next = {
      ArrowLeft: (index + buttons.length - direction) % buttons.length,
      ArrowRight: (index + buttons.length + direction) % buttons.length,
      Home: 0, End: buttons.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault(); buttons[next]?.focus();
  }
  return <div className="board-tools" role="toolbar" aria-label="Board tools" {...{ focusgroup: 'toolbar wrap' }} onKeyDown={moveToolbarFocus}>
    {BOARD_TOOLS.map(({ id, label, key }) => {
      const isMode = id === 'select' || id === 'hand' || id === 'pen' || id === 'text';
      const hasPicker = id === 'shape' || id === 'stickers' || id === 'link';
      const trigger = <button key={id} type="button" data-board-tool={id} aria-label={label} title={`${label} (${key})`} aria-keyshortcuts={key}
        aria-pressed={isMode ? mode === id : undefined} aria-haspopup={hasPicker ? id === 'link' ? 'dialog' : 'menu' : undefined} aria-expanded={hasPicker ? openPicker === id : undefined}
        tabIndex={nativeToolbarFocus || tabTool === id ? 0 : -1} onFocus={() => setTabTool(id)} onClick={() => onTool(id)}><Icon name={id}/></button>;
      if (id === 'shape') return <ToolPicker key={id} label="Shapes" trigger={trigger} open={openPicker === id} onClose={onClosePicker} onPick={onPickShape} items={SHAPE_OPTIONS}/>;
      if (id === 'stickers') return <ToolPicker key={id} label={label} trigger={trigger} open={openPicker === id} onClose={onClosePicker} onPick={onPickSticker} items={STICKER_PICKER}/>;
      if (id === 'link') return <LinkTool key={id} trigger={trigger} open={openPicker === id} onClose={onClosePicker} onAdd={onAddLink}/>;
      return trigger;
    })}
  </div>;
}
