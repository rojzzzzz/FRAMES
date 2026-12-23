import { useEffect, useState } from 'react';
import { pressed, SHORTCUTS } from './shortcuts';

/**
 * Circling part of the board for a message. `conversation` is the open discussion, undefined when none is:
 * circling belongs to it, so it ends when the person moves to another or closes the panel.
 */
export function useCircleArea(conversation: string | null | undefined) {
  const [circling, setCircling] = useState(false);
  useEffect(() => { setCircling(false); }, [conversation]);
  useEffect(() => {
    if (!circling) return;
    // Before any other Escape handler: ending the circling leaves the discussion open.
    const cancel = (e: KeyboardEvent) => {
      if (!pressed(SHORTCUTS.cancelCircle, e)) return;
      e.preventDefault(); e.stopPropagation();
      setCircling(false);
    };
    window.addEventListener('keydown', cancel, true);
    return () => window.removeEventListener('keydown', cancel, true);
  }, [circling]);
  return { circling, setCircling };
}
