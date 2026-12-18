/** User preferences (stored in localStorage, not in documents). */
import type { SavedKeys } from '@forge/controls/shortcuts';
import { setBindingSource } from '../core/bindings';
import type { Theme } from './theme';
import type { WorkspacePrefs } from './workspace';
import type { SnapSettings } from '../core/snapping/snapper';
import { gridDefaults } from '../core/docgrid';
import { dropSnapFrom } from '@forge/controls/dragflow';

export interface Prefs {
  theme: string;
  /** −1…1: interface grays lighter/darker (After Effects-style brightness). */
  uiBrightness: number;
  /** Corner radius of buttons/fields/panels in px (0 = square). */
  uiRadius: number;
  /** Pasteboard (area around the artboard) follows the UI brightness, like Illustrator. */
  pasteboardMatchesUI: boolean;
  /** The built-in key scheme the keys start from. */
  keyScheme: 'inkscape' | 'illustrator';
  /** Per-action overrides: action id → key combos. */
  keys: Record<string, string[]>;
  /** The saved key preset in use (`mine:<n>`), if any: its keys are in `keys`. */
  keySet?: string;
  /** Key presets saved under a name (Preferences › Keyboard). */
  keySets?: Record<string, SavedKeys>;
  customThemes: Theme[];
  /** How color boxes write colors (the format menu in the color selector). */
  colorFormat?: 'hsv' | 'hex' | 'rgb' | 'cmyk' | 'hsl';
  /** The color picker's shape (picked with the format in the picker's format menu). */
  colorPicker?: 'square' | 'triangle' | 'ring' | 'wheel' | 'sliders';
  /** Gradients saved with + in the color selector's gradient presets. */
  gradientPresets?: { name: string; stops: import('@forge/drawing/model/types').GradientStop[] }[];
  /** Colors picked recently (color selector's Recent row), newest first. */
  recentColors?: string[];
  /** Color selector sizes (Preferences › Interface › Color selector): pop-up width, stop list height, crop area height. */
  /** How far the view can scroll and zoom out from the page center, in document units (0 = no limit). */
  canvasLimit?: number;
  /** Every document was closed: the app starts on Home without opening one. */
  allClosed?: boolean;
  /** The pixel grid shows from this zoom (in %, default 4000) and can be turned off altogether. */
  pixelGridZoom?: number;
  pixelGrid?: boolean;
  /** Scroll bars on the canvas (default on). */
  scrollbars?: boolean;
  /** Libraries panel: the library shown, and list view instead of thumbnails. */
  library?: string;
  libraryList?: boolean;
  /** Libraries panel: thumbnail size (px) and folded sections / groups (`sec:<kind>`, `grp:<library>:<group>`). */
  libraryThumb?: number;
  libraryClosed?: string[];
  /** Home tab: list view instead of cards. */
  homeList?: boolean;
  /** Galleries (Path Effects' Add effect…): list view instead of pictures, and the picture size, per gallery. */
  galleries?: Record<string, { list?: boolean; size?: number }>;
  /** Transform reference point 0…8 (row by row from the top left), shared by Properties and the Transform panel. */
  transformRef?: number;
  colorPopWidth?: number;
  colorStopsHeight?: number;
  /** Gradient editor › Pick from screen: the most stops a picked gradient gets. */
  gradPickStops?: number;
  /** The exe asked once whether to open SVG files with VectorForge. */
  svgAppAsked?: boolean;
  /** Halftone panel: show changes on the selection at once. */
  halftoneLive?: boolean;
  /** Color pop-up: stay open through clicks on the canvas. */
  colorPopPin?: boolean;
  /** CMYK Checker: the profile, the pointer readout and one decimal. */
  cmykProfile?: import('../core/color/cmyk').CmykProfileId;
  cmykTip?: boolean;
  cmykDecimals?: boolean;
  colorCropHeight?: number;
  /** Workspaces: the current one and every workspace's panel layout. */
  workspace?: WorkspacePrefs;
  /** Snapping options (the magnet on the control bar). */
  snap?: Partial<SnapSettings>;
  /** Save As: the format picked last. */
  saveFormat?: string;
  /** Shapes tool: the user's own shapes (gallery › My shapes). */
  customShapes?: import('@forge/drawing/geometry/shapes').CustomShape[];
  /** Path › Clean Up Path options (only the ones changed from the defaults). */
  cleanup?: Partial<import('../core/geometry/cleanup').CleanupOptions>;
  /** Shape Builder options (its control bar). */
  builder?: Partial<import('../core/tools/shape-builder').BuilderOptions>;
  /** The last radial menu made (the generator starts from it). */
  radialMenu?: Partial<import('@forge/drawing/radialmenu').RadialMenuSpec>;
  /** Contextual task bar: pinned items in order, rows, and where it was dragged to. */
  taskbar?: TaskbarPrefs;
  /** My presets in the New Document dialog (sizes in px, shown in their unit). */
  docPresets?: { name: string; w: number; h: number; unit: import('@forge/drawing/units').Unit; seamless?: boolean }[];
  /** New Document › Recent: the last sizes made. */
  recentDocs?: { name: string; w: number; h: number; unit: string; seamless?: boolean }[];
  /** New Document: Advanced Options open. */
  docAdvanced?: boolean;
  /** Open/closed sections of combined panels. */
  folds?: Record<string, Record<string, boolean>>;
  /** The Properties filter tab picked, per panel and kind of selection. */
  propTabs?: Record<string, string>;
  /** Export window: last settings and the user's own presets. */
  exportLast?: import('./exportdialog').ExportSettings;
  exportPresets?: (import('./exportdialog').ExportSettings & { name: string })[];
  /** Last Preferences tab. */
  prefsTab?: string;
  /** Snapshots kept per document (File › Snapshots). */
  snapshots?: number;
  /**
   * Notifications (exports, saves, messages): how long one stays, in seconds. Every new notification's time (from its
   * length, or what it asks for) is kept between the two.
   */
  notifyMin?: number;
  notifyMax?: number;
  /** Windows' sizes as last resized (by window name), and the windows that don't remember theirs (≡ › Remember size). */
  winSizes?: Record<string, { w: number; h: number }>;
  winSizeOff?: string[];
  /** Where Duplicate puts the copies: the top of their layer or group (default) or right above the originals. */
  duplicatePlace?: 'top' | 'above';
  /** Interface scale (0.8…1.5), SurfacePaint-style. */
  uiScale?: number;
  /** How hard dragged panels, tools and rows snap into place, in percent (default 60). */
  dropSnap?: number;
  /** Look for new versions (default: yes), and one not to speak of again. */
  updateCheck?: boolean;
  updateSkip?: string;
  /** Status bar height in px (18…40; default 25). */
  statusHeight?: number;
  /** Command palette: most recently run commands first. */
  paletteRecent?: string[];
  /** New objects take the stroke width last set, not 1 px (default off). */
  keepStrokeWidth?: boolean;
  /** The Fill & Stroke widget's Keep last used toggle. */
  keepLastUsed?: boolean;
  /** The perspective grid's how-to card was read. */
  perspHelp?: boolean;
  /** What Keep last used carries over to new objects (core/keepstyle.ts `KEEP_PROPS` ids; unset: fill, stroke, stroke width). */
  keepProps?: string[];
  /** Show the Start screen when the app opens. */
  startScreen?: boolean;
  /** Only the document in front stays loaded; the other tabs are packed away until clicked (default on). */
  unloadTabs?: boolean;
  /** Changed modifier keys (core/bindings.ts): action id → "Alt", "Ctrl+Shift"…; '' means none. */
  modKeys?: Record<string, string>;
  /** Old settings (up to 0.8.4), read once into `modKeys`. */
  constrainKey?: 'ctrl' | 'shift';
  skewKey?: 'shift' | 'ctrl';
  /** Skew: 'side' (default) moves only the dragged side, 'both' skews around the middle; the skew key does the other. */
  skewMode?: 'side' | 'both';
  /** Alt+wheel: step through the Layers panel's rows (default) or only through what is under the pointer. */
  altWheel?: 'layers' | 'pointer';
  /** Node tool: dragging a box around nodes picks their corner handles too (default on). */
  marqueeCorners?: boolean;
  /** Inkscape's bounding box: 'visual' (default: round what's painted, stroke included) or 'geometric' (the outline). */
  bbox?: 'visual' | 'geometric';
  /** Status bar: the document controls switched off (zoom, rotation, artboard, color mode). */
  statusDocOff?: string[];
  /** The start screen: page, grid or list, card size; and the recents kept on top. */
  home?: unknown;
  homePins?: string[];
  /** The suite's common look has taken the place of the old default theme. */
  suiteLook?: boolean;
  /** History panel: the current step's background (SurfacePaint's blue by default). */
  historyHighlight?: string;
  /** Alt+wheel: the outline the picked object flashes in. */
  pickHighlight?: string;
  /** Default folder for saving and exporting (a path in the exe). */
  defaultFolder?: string;
  /** Recently saved / opened files (paths). */
  recentFiles?: string[];
  /** Inkscape 1.4: File › Save as Default Template — new empty documents start from it (serialized document). */
  template?: string;
  /** Align & Distribute settings, shared by every align command. */
  align?: Partial<import('../core/align').AlignSettings>;
  /** Commands bar and tool controls sizes (Preferences › Interface). */
  barSizes?: { commands?: number; control?: number };
  /** Status bar items shown (right-click the status bar). */
  statusItems?: string[];
  /** Commands bar items ('|' = separator). */
  commandBar?: string[];
  /** Inkscape's Commands bar toggles: scaling also scales stroke widths / rounded corners. */
  scaleStroke?: boolean; scaleCorners?: boolean;
  /** The snapping controls were added to a customized Commands bar. */
  cmdSnap?: boolean;
  /** The commands bar got its spring (the space that keeps the snapping controls at the right edge). */
  cmdSpring?: boolean;
  /** The two toggles were added to a customized Commands bar. */
  cmdScaleToggles?: boolean;
  /** Swatch bar: swatch size in px (pinned ones are twice as wide and tall). */
  swatchSize?: number;
  /** Swatch bar: padding between swatches (px, default 1). */
  swatchGap?: number;
  /** Swatch bar: pinned swatch size as % of the others (default 125). */
  swatchPinScale?: number;
  /** All Tools window position when moved away from the Tools panel. */
  allToolsPos?: { x: number; y: number };
  /** Saved custom corners (Custom Corners window): every corner style menu lists them. */
  customCorners?: { id: string; name: string; pts: [number, number][] }[];
  /** Order of folding sections per panel (drag their grips, like Blender). */
  sectionOrder?: Record<string, string[]>;
  /** Swatch bar: pinned swatch ids, in order (max 10; None is always first and always pinned). */
  swatchBarPins?: string[];
  /** 9-slice window background. */
  sliceBg?: { mode: 'checker' | 'none' | 'color'; color: string };
  /** Tools panel arrangement: groups of tool ids, top to bottom. */
  toolLayout?: string[][];
  /** Tools taken off the Tools panel (All Tools lists them in gray). */
  toolHidden?: string[];
  /** Rulers shown (View › Rulers). */
  rulers?: boolean;
  /** Unit of transform fields and rulers. */
  unit?: import('@forge/drawing/units').Unit;
  /** Canvas cues: transform handle and rotation-center sizes (1 = normal), and how selected objects are marked. */
  canvas?: { handleSize: number; centerSize: number; cue: 'box' | 'outline' | 'both'; looks?: Partial<Record<import('../core/tools/draw').LookKind, Partial<import('../core/tools/draw').HandleLook>>> };
  /** Checkerboard colors: the page's transparency checks and the desk's checks (each two colors). */
  checker?: { page?: [string, string]; desk?: [string, string]; pageSize?: number; deskSize?: number };
  /** Snapping to the grid was switched on once (see load). */
  gridSnaps?: boolean;
  /** The grid new documents start with, and what a document's grid leaves open (Preferences › Canvas). */
  grid?: Partial<import('@forge/drawing/model/types').DocGrid>;
  /** Canvas edges: 'smooth' (default) draws the art on the CPU with full anti-aliasing; 'fast' lets the GPU draw it. */
  canvasEdges?: 'smooth' | 'fast';
  /** Canvas desk around the page: theme gray, Inkscape's checkerboard, or a color. */
  desk?: { mode: 'theme' | 'checker' | 'color'; color: string };
  /** Size and background of the last new document. */
  lastDoc?: { width: number; height: number; background: { color: string; alpha: number } };
  /** Layers panel sizes in px (Preferences › Interface › Layers panel). */
  layersPanel?: Partial<LayersPanelPrefs>;
  /** Layers panel: draw a thumbnail of each object (default on); off shows a small icon of its kind instead. */
  layerThumbs?: boolean;
  /** Select › Same…: what to match, where to look and the options. */
  selectSame?: import('./selectsame').SameSettings;
  /** Inkscape's grab sensitivity: how close (screen px) the pointer must be to an object or path to pick it (1–30, default 8). */
  grabSensitivity?: number;
  /** Two clicks count as a double-click on the canvas (corner widgets) when they come within this many ms (default 250). */
  doubleClickMs?: number;
  toolsTwoColumns: boolean;
  nudge: number;
  showCornerWidgets: boolean;
}
export interface TaskbarPrefs { items: string[]; rows: 1 | 2; /** Has the property fields added in 0.3 (fill, stroke, opacity, corners). */ v2?: boolean; /** Pinned in place (Pin position): its spot in the canvas. */ offset: { x: number; y: number } | null; /** Following the selection: extra distance from its usual spot under the object. */ pad?: { x: number; y: number }; /** Phone-style layout: [column, row] per item id ('more' too). */ cells?: Record<string, [number, number]> }

export interface LayersPanelPrefs { thumb: number; objectRow: number; layerRow: number; tagWidth: number }
export const LAYERS_PANEL_DEFAULT: LayersPanelPrefs = { thumb: 22, objectRow: 26, layerRow: 28, tagWidth: 4 };
/** The Layers panel sizes, with defaults for anything not set. */
export const layersPanelPrefs = (): LayersPanelPrefs => ({ ...LAYERS_PANEL_DEFAULT, ...(PREFS.layersPanel ?? {}) });

export const PREFS_DEFAULT: Prefs = {
  theme: 'forge', uiBrightness: 0, uiRadius: 2, pasteboardMatchesUI: true,
  keyScheme: 'inkscape', keys: {}, customThemes: [], toolsTwoColumns: false, nudge: 2, showCornerWidgets: true,
};

const KEY = 'vf.prefs';
function load(): Prefs {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>;
    // Settings keep every value, the default theme too: whoever had the old default gets the suite's gray, once.
    if (!saved.suiteLook && saved.theme === 'medium-dark') saved.theme = 'forge';
    // The grid only snaps while it shows, so snapping to it is on for everyone (it was off by default before 0.18).
    if (!saved.gridSnaps && saved.snap) saved.snap = { ...saved.snap, grid: true };
    return { ...PREFS_DEFAULT, ...saved, suiteLook: true, gridSnaps: true };
  } catch { return { ...PREFS_DEFAULT }; }
}
export const PREFS: Prefs = typeof localStorage !== 'undefined' ? load() : { ...PREFS_DEFAULT };
// The two modifier choices of earlier versions become entries of the modifier list.
if (PREFS.constrainKey || PREFS.skewKey) {
  PREFS.modKeys = { ...(PREFS.constrainKey === 'shift' ? { 'drag.constrain': 'Shift', 'drag.center': 'Ctrl' } : {}), ...(PREFS.skewKey === 'ctrl' ? { 'drag.skew': 'Ctrl' } : {}), ...PREFS.modKeys };
  delete PREFS.constrainKey; delete PREFS.skewKey;
}
setBindingSource(() => PREFS);
gridDefaults.value = PREFS.grid ?? {};

export const SWATCH_DEFAULTS = { gap: 1, pinScale: 125 };
/** Notification times in seconds (Preferences › Interface › Notifications). */
export const NOTIFY_DEFAULTS = { min: 4, max: 14 };
export const notifyRange = (): [number, number] => {
  const a = Math.max(1, Math.min(120, PREFS.notifyMin ?? NOTIFY_DEFAULTS.min)), b = Math.max(1, Math.min(300, PREFS.notifyMax ?? NOTIFY_DEFAULTS.max));
  return [Math.min(a, b), Math.max(a, b)];
};
/** Canvas picking defaults (Preferences › Editing). */
export const PICK_DEFAULTS = { grab: 8, doubleClick: 250 };
export const grabSensitivity = () => Math.max(1, Math.min(30, PREFS.grabSensitivity ?? PICK_DEFAULTS.grab));
export const doubleClickMs = () => Math.max(100, Math.min(500, PREFS.doubleClickMs ?? PICK_DEFAULTS.doubleClick));

const listeners = new Set<(changed: Partial<Prefs>) => void>();
export function onPrefs(fn: (changed: Partial<Prefs>) => void) { listeners.add(fn); return () => listeners.delete(fn); }
/** Change preferences. `quiet` stores them without telling listeners (for bookkeeping nobody else shows). */
dropSnapFrom(() => PREFS.dropSnap);
export function setPrefs(p: Partial<Prefs>, quiet = false) {
  Object.assign(PREFS, p);
  if ('grid' in p) gridDefaults.value = PREFS.grid ?? {};
  try { localStorage.setItem(KEY, JSON.stringify(PREFS)); } catch { /* private mode */ }
  if (!quiet) listeners.forEach((fn) => fn(p));
}
