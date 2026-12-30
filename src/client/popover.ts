import { useEffect, useId, useRef, useState } from 'react';

/**
 * A panel a top-bar button opens. Focus moves into it, and it closes on its button, on a press or focus elsewhere,
 * and on Escape, which hands focus back to the button.
 */
export function usePopover() {
  const [open, setOpen] = useState(false), id = useId();
  const button = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null), opener = useRef<HTMLElement>(null);
  /** Closes the panel and hands focus back to its button. */
  const dismiss = () => { setOpen(false); (button.current ?? opener.current)?.focus(); };
  useEffect(() => {
    if (!open) return;
    // A panel with nothing to press marks what takes focus instead.
    panel.current?.querySelector<HTMLElement>('button:not(:disabled), [data-autofocus]')?.focus();
    const outside = (e: Event) => {
      const target = e.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault(); e.stopPropagation();
      dismiss();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open]);
  const trigger = { ref: button, type: 'button' as const, 'aria-expanded': open, 'aria-controls': id, onClick: () => setOpen(value => !value) };
  return { trigger, panel: { ref: panel, id, role: 'dialog', hidden: !open }, close: () => setOpen(false), dismiss,
    /** Opens the panel from somewhere other than its button, which then takes the focus back. */
    show: (from: HTMLElement | null) => { opener.current = from; setOpen(true); } };
}
