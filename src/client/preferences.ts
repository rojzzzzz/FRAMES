import { useSyncExternalStore } from 'react';

/** Personal display and input choices, kept by this browser only. Add a field with its default and its check. */
export type Preferences = {
  theme: 'light' | 'dark' | 'system';
  /** Show the number beside the discussion icon on board objects. */
  commentCounts: boolean;
  /** What the mouse wheel does on the canvas. */
  wheel: 'zoom' | 'pan';
  /** Play a chime when a new mention for you arrives. */
  mentionSound: boolean;
  showGrid: boolean;
  snapToGrid: boolean;
};

const DEFAULT_PREFERENCES: Readonly<Preferences> = Object.freeze({ theme: 'system', commentCounts: true, wheel: 'zoom', mentionSound: true, showGrid: true, snapToGrid: false });
const checks: { [K in keyof Preferences]: (value: unknown) => value is Preferences[K] } = {
  theme: (v): v is Preferences['theme'] => v === 'light' || v === 'dark' || v === 'system',
  commentCounts: (v): v is boolean => typeof v === 'boolean',
  wheel: (v): v is Preferences['wheel'] => v === 'zoom' || v === 'pan',
  mentionSound: (v): v is boolean => typeof v === 'boolean',
  showGrid: (v): v is boolean => typeof v === 'boolean',
  snapToGrid: (v): v is boolean => typeof v === 'boolean',
};

const key = 'frames.preferences';
const listeners = new Set<() => void>();
let current = read();

/** The saved choices over the defaults; a missing, unreadable or invalid value keeps its default. */
function read(): Preferences {
  const next = { ...DEFAULT_PREFERENCES };
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (saved && typeof saved === 'object') {
      for (const name of Object.keys(checks) as (keyof Preferences)[]) {
        const value = (saved as Record<string, unknown>)[name];
        if (checks[name](value)) (next as Record<string, unknown>)[name] = value;
      }
    }
  } catch { /* The defaults apply. */ }
  return next;
}

export function preferences(): Preferences { return current; }

/** Applies a change at once and remembers it in this browser when it can. */
export function setPreference<K extends keyof Preferences>(name: K, value: Preferences[K]) {
  current = { ...current, [name]: value };
  if (name === 'theme') document.documentElement.style.colorScheme = current.theme === 'system' ? 'light dark' : current.theme;
  try { localStorage.setItem(key, JSON.stringify(current)); } catch { /* The choice lasts until the page reloads. */ }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

export function usePreferences(): Preferences { return useSyncExternalStore(subscribe, preferences); }
