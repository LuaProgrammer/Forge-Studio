/** User preferences (stored in localStorage, not in documents). */
import type { Theme } from './theme';

export interface Prefs {
  theme: string;
  /** −1…1: interface grays lighter/darker (After Effects-style brightness). */
  uiBrightness: number;
  /** Corner radius of buttons/fields/panels in px (0 = square). */
  uiRadius: number;
  /** Pasteboard (area around the artboard) follows the UI brightness, like Illustrator. */
  pasteboardMatchesUI: boolean;
  keyScheme: 'inkscape' | 'illustrator';
  /** Per-action overrides: action id → key combos. */
  keys: Record<string, string[]>;
  customThemes: Theme[];
  /** Dock: which panels are open and in which group/order. */
  dock?: DockState;
  toolsTwoColumns: boolean;
  nudge: number;
  showCornerWidgets: boolean;
}
export interface DockState { groups: { tabs: string[]; active: string; collapsed?: boolean; height?: number }[]; width: number }

export const PREFS_DEFAULT: Prefs = {
  theme: 'medium-dark', uiBrightness: 0, uiRadius: 2, pasteboardMatchesUI: true,
  keyScheme: 'inkscape', keys: {}, customThemes: [], toolsTwoColumns: false, nudge: 2, showCornerWidgets: true,
};

const KEY = 'vf.prefs';
function load(): Prefs {
  try { return { ...PREFS_DEFAULT, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) }; } catch { return { ...PREFS_DEFAULT }; }
}
export const PREFS: Prefs = typeof localStorage !== 'undefined' ? load() : { ...PREFS_DEFAULT };

const listeners = new Set<(changed: Partial<Prefs>) => void>();
export function onPrefs(fn: (changed: Partial<Prefs>) => void) { listeners.add(fn); return () => listeners.delete(fn); }
export function setPrefs(p: Partial<Prefs>) {
  Object.assign(PREFS, p);
  try { localStorage.setItem(KEY, JSON.stringify(PREFS)); } catch { /* private mode */ }
  listeners.forEach((fn) => fn(p));
}
