// User preferences (Edit › Preferences), kept in this browser.
import { DROP_SNAP_DEFAULT, dropSnapFrom } from '@forge/controls/dragflow';
import { bus } from '../util';

export const PREFS = {
  polyColor: '#2f7dff', polyOpacity: 0.5, polyEraseColor: '#ff4040',
  pathColor: '#6aa7ff', wireOpacity: 0.38, decalColor: '#ffb547',
  /** 3D wireframe and 2D UV lines. */
  wireColor: '#0b0b0b', uvColor: '#ffffff', uvOpacity: 0.22,
  /** Path control points: their color and size (1 = normal). */
  pointColor: '#6aa7ff', pointSize: 1,
  /** The models Library thumbnails are drawn on: materials and smart materials. */
  /** Exports: ask where to save every time (starting in the chosen export folder). */
  askExportFolder: true,
  /** Interface brightness: -1 darkest … 0 as designed … +1 lightest (ui/theme.ts). */
  uiBrightness: 0,
  /** Interface theme (ui/theme.ts THEMES): 'default', dark tints, or light ones. */
  theme: 'default' as string,
  /** Themes you made (Preferences › Interface › Custom…): tint hue and strength, lightness, accent, light or dark. */
  customThemes: [] as import('../ui/theme').Theme[],
  /** Corner radius of the interface in px (3: as designed, 0: square), menu borders, and UI scale (ui/appearance.ts). */
  uiRadius: 3, menuBorders: false, uiScale: 1,
  /** Rows as they were before 0.16 (taller sliders and previews); off: the tighter rows. */
  roomy: false,
  /** The bar of buttons beside a selected decal (ui/decalbar.ts). */
  decalBar: true,
  /** How hard dragged panels, tools and layers snap into place, in percent. */
  dropSnap: DROP_SNAP_DEFAULT,
  /** Look for new versions, and one not to speak of again. */
  updateCheck: true, updateSkip: '',
  /** Height of the tool bar under the menus, in pixels. */
  topbarH: 34, frameV: 1,
  /** Tools panel: its buttons (each may hold several tools), tools taken off it, where All Tools was left. */
  toolLayout: undefined as string[][] | undefined, toolHidden: undefined as string[] | undefined, allToolsPos: undefined as { x: number; y: number } | undefined,
  /** Panel sections: their order and which are folded, per panel. */
  sectionOrder: undefined as Record<string, string[]> | undefined, folds: undefined as Record<string, Record<string, boolean>> | undefined,
  /** Properties: which tab under the brush preview is open ('all' shows everything in one column). */
  toolTab: 'all' as string,
  /** Properties: the filter tab last used for each kind of selection (paint, fill, decal, mask…). */
  propTabs: undefined as Record<string, string> | undefined,
  /** The view layout last chosen (2D / 3D, 3D only, 2D only) and which side the 3D view is on: kept between sessions. */
  viewMode: 'split' as '3d' | 'split' | '2d', viewSwap: true,
  /** Decal gizmo: Shift snaps to grid steps (a share of the model's size) and angle steps (degrees); its size. */
  decGrid: 0.01, decAngle: 15, decGizmo: 0.75,
  /** Undo: how many steps are kept (up to 512), and the memory painting steps may use (each holds whole textures). */
  undoSteps: 120, undoMB: 384,
  /** Color palettes kept for every project, and the palette shown ('project', 'recent' or a palette's name). */
  palettes: [] as { name: string; colors: string[] }[], paletteSel: 'project' as string,
  /** The color picker's sliders: RGB, HSV or HSL (switched with the button beside the values). */
  colorMode: 'hsv' as string,
  /** The color picker: its shape (square, triangle, ring, wheel, sliders) and how it writes colors. */
  colorPicker: 'square' as string, colorFormat: '' as string,
  gradientPresets: [] as any[], gradPickStops: 8,
  /** Depth arrows on a selected planar decal in Surface mode (off: the Depth slider and the gizmo's Z handle set it). */
  decDepthArrows: false,
  /** Lazy mouse: the circle around the brush (the string's reach) while painting, its color and strength. */
  /** Brush size: 'model' keeps what it covers on the model when you zoom (Substance's default), 'screen' keeps its
   *  size on the screen (it covers more of the model when zoomed out). */
  brushSpace: 'model' as 'model' | 'screen',
  lazyCircle: true, lazyColor: '#000000', lazyOpacity: 0.3,
  /** 'sphere', 'custom:<path in the Library>' for one of your models, or 'sample:<sample .sfp>#<camera preset>' (library/previewmodels.ts).
   *  Smart materials start on the preview mascot (Projects/preview-mascot.sfp, or the built-in head), like Substance. */
  /** Minutes between recovery copies while there are unsaved changes (0 = off). */
  autosaveMin: 4,
  /** Snapshots a project keeps (File › Snapshots), 1–10: each is a full copy inside the project file. */
  snapshots: 4,
  matModel: 'sphere' as string, smartModel: 'mascot' as string, genModel: 'sphere' as string, filterModel: 'sphere' as string,
  /** Status bar items shown (ui/app.ts STATUS); unset = the default set. */
  statusItems: undefined as string[] | undefined,
  loopAngle: 0,
  /** Symmetry switched on with a placed decal on the selected layer: ask whether it gets a mirrored copy, or always / never. */
  symDecals: 'ask' as 'ask' | 'always' | 'never',
  /** The start screen (recent projects, samples) in the empty viewport at start; off: the New project window opens. */
  startScreen: true,
  // symmetry display
  symColor: '#4f8fe6', symPlane: true, symInter: true, symAxis: true, symHandles: true, symHideCursors: false, symGizmo: 14,
};
export type Prefs = typeof PREFS;
const DEFAULTS = { ...PREFS };
export const PREFS_DEFAULT: Readonly<Prefs> = DEFAULTS;
try {
  const was = JSON.parse(localStorage.getItem('sp.prefs') || '{}');
  // the tool bar became lower in 0.7: a height nobody chose follows
  if (!was.frameV && was.topbarH === 40) delete was.topbarH;
  Object.assign(PREFS, was);
} catch { /* */ }
// the built-in box, cube and cylinder thumbnail models were removed: those choices become the sphere
for (const k of ['matModel', 'smartModel', 'genModel', 'filterModel'] as const) if (PREFS[k] !== 'mascot' && (typeof PREFS[k] !== 'string' || !/^(custom|sample|project):/.test(PREFS[k]))) PREFS[k] = 'sphere';
// the old sample heads (Meet Mat, then the built-in head chosen by its file) became the preview mascot
for (const k of ['matModel', 'smartModel', 'genModel', 'filterModel'] as const) if (/Sample Projects\/(Meet Mat|Mascot Head)\.sfp/.test(PREFS[k])) PREFS[k] = 'mascot';
/** Remember something nothing has to redraw for (folds, the order of things). */
export function keepPrefs(p: Partial<Prefs>) { Object.assign(PREFS, p); try { localStorage.setItem('sp.prefs', JSON.stringify(PREFS)); } catch { /* */ } }
export function setPrefs(p: Partial<Prefs>) {
  Object.assign(PREFS, p);
  try { localStorage.setItem('sp.prefs', JSON.stringify(PREFS)); } catch { /* */ }
  bus.emit('prefs');
}
export function resetPrefs() { setPrefs({ ...DEFAULTS }); }
dropSnapFrom(() => PREFS.dropSnap);
