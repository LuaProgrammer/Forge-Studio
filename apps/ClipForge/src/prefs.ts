// ClipForge's settings, kept in this browser (and the exe's settings store): one object under `cf.prefs`.
import type { SavedKeys } from '@forge/controls/shortcuts';
import type { SectionPrefs } from '@forge/controls/sections';
import type { WorkspacePrefs } from '@forge/controls/workspace';
import type { Starter } from './sequence';

export interface Prefs extends SectionPrefs {
  /** Shortcut preset in use (built-in id or a saved `mine:<n>`), changes on top of it, and sets saved under a name. */
  keyPreset?: string;
  keys?: Record<string, string[]>;
  keySets?: Record<string, SavedKeys>;
  /** Starters saved under a name (sequence size and frame rate). */
  starters?: Starter[];
  /** One player, or Source and Program side by side. */
  twoPlayers?: boolean;
  /** Platform safe zones over the player. */
  safeZones?: boolean;
  /** Track heights (px) by track id, and the share of the timeline video tracks take. */
  trackH?: Record<string, number>;
  videoShare?: number;
  workspace?: WorkspacePrefs & { v?: number };
  home?: unknown;
  startScreen?: boolean;
  prefsTab?: string;
  propTabs?: Record<string, string>;
  quickRecent?: string[];
  /** Recording: the microphone and the device whose sound is recorded (names; '' none, 'default' Windows' own), playing the sequence meanwhile, putting it on the timeline. */
  recMic?: string; recDesktop?: string; recPlay?: boolean; recPlace?: boolean;
  /** Speech to text: the Whisper model and the language spoken ('' finds out by itself). */
  speechModel?: string; speechLanguage?: string;
  /** The export preset last picked, when it isn't the sequence's own. */
  exportPreset?: string;
  /** Program shows the vertical copy (step 9). */
  showVertical?: boolean;
  /** Proxies: 'auto' (made for heavy files, used while playing), 'on' (always, for every video), 'off'. */
  proxies?: 'auto' | 'on' | 'off';
  /** Projects saved or opened in the desktop app, newest first (paths). */
  recent?: { path: string; time: number }[];
}
const KEY = 'cf.prefs';
const read = (): Prefs => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') as Prefs; } catch { return {}; } };
export const PREFS: Prefs = read();
export function setPrefs(p: Partial<Prefs>) {
  for (const [k, v] of Object.entries(p)) { if (v === undefined) delete (PREFS as Record<string, unknown>)[k]; else (PREFS as Record<string, unknown>)[k] = v; }
  try { localStorage.setItem(KEY, JSON.stringify(PREFS)); } catch { /* full or private: the settings last this session */ }
}
