import { Prefs } from '../state/prefs';
import { SNAP_DEFAULTS, type SnapSettings } from './snapper';
export { SNAP_DEFAULTS };


/* ================= grid, snapping, guides, rulers, onion skin ================= */
export const ONION_DEFAULTS = { on: false, before: 2, after: 1, step: 2, opacity: 0.35, tint: true };
/** VectorForge's snapping settings (view/snapper.ts). Older MotionForge settings keep their guides and distance. */
export const snapO = (): SnapSettings & { v?: number } => {
  const o: any = Prefs.snapO;
  if (!o || o.v !== 2) Prefs.snapO = { ...SNAP_DEFAULTS, v: 2, guides: o?.guides ?? true, threshold: o?.dist ?? SNAP_DEFAULTS.threshold };
  else Prefs.snapO = Object.assign(o, { ...SNAP_DEFAULTS, ...o });
  // The grid only snaps while it shows, so snapping to it is on for everyone (it was off by default before 0.20).
  if (!Prefs.gridSnaps) { Prefs.gridSnaps = true; Prefs.snapO.grid = true; }
  return Prefs.snapO;
};
export const onionO = () => (Prefs.onionO = Object.assign({}, ONION_DEFAULTS, Prefs.onionO || {}));

