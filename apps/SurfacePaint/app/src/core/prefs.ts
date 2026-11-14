import { BRAND } from '../brand';
// User preferences (Edit › Preferences), kept in this browser.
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
  /** Corner radius of the interface in px (3: as designed, 0: square), menu borders, and UI scale (ui/appearance.ts). */
  uiRadius: 3, menuBorders: false, uiScale: 1,
  /** Height of the tool bar under the menus, in pixels. */
  topbarH: 40,
  /** Tool properties: which tab under the brush preview is open ('all' shows everything in one column). */
  toolTab: 'all' as string,
  /** The view layout last chosen (2D / 3D, 3D only, 2D only) and which side the 3D view is on: kept between sessions. */
  viewMode: 'split' as '3d' | 'split' | '2d', viewSwap: true,
  /** Decal gizmo: Shift snaps to grid steps (a share of the model's size) and angle steps (degrees); its size. */
  decGrid: 0.01, decAngle: 15, decGizmo: 0.75,
  /** Undo: how many steps are kept (up to 512), and the memory painting steps may use (each holds whole textures). */
  undoSteps: 120, undoMB: 384,
  /** Color palettes kept for every project, and the palette shown ('project', 'recent' or a palette's name). */
  palettes: [] as { name: string; colors: string[] }[], paletteSel: 'project' as string,
  /** The color picker's sliders: RGB, HSV or HSL (switched with the button beside the values). */
  colorMode: 'rgb' as string,
  /** Depth arrows on a selected planar decal in Surface mode (off: the Depth slider and the gizmo's Z handle set it). */
  decDepthArrows: false,
  /** Lazy mouse: the circle around the brush (the string's reach) while painting, its color and strength. */
  /** Brush size: 'model' keeps what it covers on the model when you zoom (Substance's default), 'screen' keeps its
   *  size on the screen (it covers more of the model when zoomed out). */
  brushSpace: 'model' as 'model' | 'screen',
  lazyCircle: true, lazyColor: '#000000', lazyOpacity: 0.3,
  /** 'sphere', 'custom:<path in the Library>' for one of your models, or 'sample:<sample .sfp>#<camera preset>' (library/previewmodels.ts).
   *  Smart materials start on the brand's sample head (brand/brand.json: thumbnailSample, thumbnailCamera), like Substance. */
  matModel: 'sphere' as string, smartModel: `sample:Presets/Sample Projects/${BRAND.thumbnailSample}#${BRAND.thumbnailCamera}` as string, genModel: 'sphere' as string, filterModel: 'sphere' as string,
  loopAngle: 0,
  /** The start screen (recent projects, samples) in the empty viewport at start; off: the New project window opens. */
  startScreen: true,
  // symmetry display
  symColor: '#4f8fe6', symPlane: true, symInter: true, symAxis: true, symHandles: true, symHideCursors: false, symGizmo: 14,
};
export type Prefs = typeof PREFS;
const DEFAULTS = { ...PREFS };
export const PREFS_DEFAULT: Readonly<Prefs> = DEFAULTS;
try { Object.assign(PREFS, JSON.parse(localStorage.getItem('sp.prefs') || '{}')); } catch { /* */ }
// the built-in box, cube and cylinder thumbnail models were removed: those choices become the sphere
for (const k of ['matModel', 'smartModel', 'genModel', 'filterModel'] as const) if (typeof PREFS[k] !== 'string' || !/^(custom|sample):/.test(PREFS[k])) PREFS[k] = 'sphere';
// the Meet Mat sample was removed: its cameras become the default sample head's thumbnail camera
for (const k of ['matModel', 'smartModel', 'genModel', 'filterModel'] as const) if (/Sample Projects\/Meet Mat\.sfp/.test(PREFS[k])) PREFS[k] = DEFAULTS.smartModel;
export function setPrefs(p: Partial<Prefs>) {
  Object.assign(PREFS, p);
  try { localStorage.setItem('sp.prefs', JSON.stringify(PREFS)); } catch { /* */ }
  bus.emit('prefs');
}
export function resetPrefs() { setPrefs({ ...DEFAULTS }); }
