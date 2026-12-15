import { Prefs } from '../state/prefs';
import { SNAP_DEFAULTS, type SnapSettings } from './snapper';
export { SNAP_DEFAULTS };


/* ================= grid, snapping, guides, rulers, onion skin ================= */
export const GRID_DEFAULTS = { type: 'lines', unit: 'px', size: 16, divX: 8, divY: 8, color: [255, 255, 255, 0.15], major: 4, rings: 6, spokes: 12, spiral: true, corner: 'tl', snap: true, always: true };
export const ONION_DEFAULTS = { on: false, before: 2, after: 1, step: 2, opacity: 0.35, tint: true };
/** The grid's color before 0.9 (purple): settings that still carry it untouched get the new default. */
const OLD_GRID = '123,97,255,0.28';
export const gridO = () => {
  const o = (Prefs.gridO = Object.assign({}, GRID_DEFAULTS, Prefs.gridO || {}, Prefs.gridO ? {} : { size: Prefs.gridSize || 16 }));
  if (String(o.color) === OLD_GRID) o.color = GRID_DEFAULTS.color.slice();
  return o;
};
/** VectorForge's snapping settings (view/snapper.ts). Older MotionForge settings keep their guides and distance. */
export const snapO = (): SnapSettings & { v?: number } => {
  const o: any = Prefs.snapO;
  if (!o || o.v !== 2) Prefs.snapO = { ...SNAP_DEFAULTS, v: 2, guides: o?.guides ?? true, threshold: o?.dist ?? SNAP_DEFAULTS.threshold };
  else Prefs.snapO = Object.assign(o, { ...SNAP_DEFAULTS, ...o });
  return Prefs.snapO;
};
export const onionO = () => (Prefs.onionO = Object.assign({}, ONION_DEFAULTS, Prefs.onionO || {}));
export const PHI = (1 + Math.sqrt(5)) / 2;
