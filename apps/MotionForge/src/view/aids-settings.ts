import { Prefs } from '../state/prefs';


/* ================= grid, snapping, guides, rulers, onion skin ================= */
export const GRID_DEFAULTS = { type: 'lines', unit: 'px', size: 16, divX: 8, divY: 8, color: [123, 97, 255, 0.28], major: 4, rings: 6, spokes: 12, spiral: true, corner: 'tl', snap: true, always: true };
export const SNAP_DEFAULTS = { bbox: true, bbEdges: true, bbCorners: true, bbMids: true, bbCenters: true, nodes: true, nodeCusp: true, nodeSmooth: true, lineMids: false, other: true, anchors: true, textBase: true, align: true, sameDist: true, grid: true, guides: true, page: true, pageCenter: true, dist: 8, showDist: true, ctrlBypass: false };
export const ONION_DEFAULTS = { on: false, before: 2, after: 1, step: 2, opacity: 0.35, tint: true };
export const gridO = () => (Prefs.gridO = Object.assign({}, GRID_DEFAULTS, Prefs.gridO || {}, Prefs.gridO ? {} : { size: Prefs.gridSize || 16 }));
export const snapO = () => (Prefs.snapO = Object.assign({}, SNAP_DEFAULTS, Prefs.snapO || {}));
export const onionO = () => (Prefs.onionO = Object.assign({}, ONION_DEFAULTS, Prefs.onionO || {}));
export const PHI = (1 + Math.sqrt(5)) / 2;
