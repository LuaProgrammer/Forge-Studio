/* ================= preferences ================= */
// Everything in Edit › Preferences (stored in localStorage, not in projects). Add a setting here with its default,
// then give it a row in ui/prefs/; setPrefs() saves it and tells whoever listens with onPrefs().
import type { VideoFormat } from '../io/video';
import { store } from '@forge/motion/core/util';
import { DROP_SNAP_DEFAULT, dropSnapFrom } from '@forge/controls/dragflow';
import type { Theme } from '../ui/theme';
import { setMotionHost } from '@forge/motion/host';

const DEFAULTS = {
  theme: 'forge', customThemes: [] as Theme[], uiBrightness: 0, uiRadius: 3, uiScale: 1, pasteboardMatchesUI: true,
  /** How hard dragged panels, tools and layers snap into place, in percent. */
  dropSnap: DROP_SNAP_DEFAULT,
  /** Look for new versions, and one not to speak of again. */
  updateCheck: true, updateSkip: '',
  prefsTab: 'interface',
  /** Show the Home page when the app starts (the tabs from last time stay open behind it). */
  startScreen: true,
  /** Saved .mfproj files carry the fonts their texts use. */
  embedFonts: true,
  /** The last composition made, saved presets, recently made sizes and where the Home panel was left. */
  lastComp: null as null | { w: number; h: number; fps: number; duration: number; bg: string | null },
  compPresets: [] as { name: string; w: number; h: number; fps?: number; duration?: number }[],
  recentSizes: [] as { w: number; h: number; fps: number; duration: number }[],
  /** The start screen: page, grid or list, card size; and the recents kept on top. */
  home: null as unknown,
  homePins: [] as string[],
  /** The tool column (ui/toolbox.ts): its buttons (null: the default), tools taken off it, columns, All Tools' spot. */
  toolLayout: null as null | string[][], toolHidden: [] as string[], toolCols: 1, allToolsPos: null as null | { x: number; y: number },
  /** Arrow keys move the selection by this much (px), and what the mouse wheel does on the canvas. */
  nudge: 2, wheel: 'scroll' as 'scroll' | 'zoom',
  /** How keyframes look (ui/timeline/key-look.ts); null: white with a black outline. */
  keyLook: null as null | Partial<import('../ui/timeline/key-look').KeyLook>,
  /** The color pop-up's picker shape and the format its boxes show (components/color-picker.ts): the HSV square. */
  colorPicker: 'square', colorFormat: 'hsv',
  // The gradient editor's own presets, and how many stops a gradient picked off the screen gets at most.
  gradientPresets: [] as any[], gradPickStops: 8,
  /** The Library panel: the library shown, thumbnail size, list view, folded sections, and previews on hover. */
  library: 'my', libraryPanel: false, libraryThumb: 72, libraryList: false, libraryClosed: [] as string[], libraryHover: true,
  /** The graph editor shows speeds instead of values. */
  graphSpeed: false,
  /** The last choices in Export video or GIF. */
  video: { format: 'mp4' as VideoFormat, scale: 2, quality: 2, repeat: 1, gifFps: 0, clear: true, color: [43, 43, 51, 1] as number[] },
  dockW: 300, tlH: 250, defaultEase: 'smooth', checker: [58, 58, 58, 1], snap: true, snapNodes: true, snapGrid: true, grid: false, lockComp: true,
  /** Preferences › Canvas: the grid compositions start with (view/grid.ts), and the checkerboards (render/backdrop.ts). */
  canvasGrid: null as null | Partial<import('@forge/drawing/model/types').DocGrid>, canvasLook: null as null | import('../render/backdrop').CanvasLook,
  gridSnaps: false,
};
export type Prefs = typeof DEFAULTS & Record<string, any>;

/** The themes of version 0.1, by their new ids. */
const OLD_THEMES: Record<string, string> = { darkest: 'darkest', dark: 'motion-dark', medium: 'medium-dark', light: 'medium-light' };

function load(): Prefs {
  const saved = store.get('prefs', {}) as Record<string, any>;
  if (!saved.themesV2 && saved.theme) saved.theme = OLD_THEMES[saved.theme] ?? saved.theme;
  // Settings keep every value, the default theme too: whoever had the old default gets the suite's gray, once.
  if (!saved.suiteLook && (!saved.theme || saved.theme === 'motion-dark')) saved.theme = 'forge';
  return { ...DEFAULTS, ...saved, themesV2: true, suiteLook: true };
}
export const Prefs: Prefs = load();

dropSnapFrom(() => Prefs.dropSnap);

const listeners = new Set<() => void>();
export function onPrefs(fn: () => void) { listeners.add(fn); return () => listeners.delete(fn); }
export function savePrefs() { store.set('prefs', Prefs); }
export function setPrefs(p: Partial<Prefs>) {
  Object.assign(Prefs, p);
  savePrefs();
  for (const fn of listeners) fn();
}

setMotionHost({ warpGradients: () => Prefs.warpGradients !== false });
