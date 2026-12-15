// UV editor, state: the session (selection, locks, undo), the seams and the original UVs. Seams and the original
// UVs are saved in the project (uvedit/ in the zip) through the project extension registry.
import { M } from '../core/model';
import { registerProjExt } from '../core/projext';
import { bus } from '../util';

export interface UVEState {
  on: boolean;
  /** Selected and locked islands, by their first triangle (stable while the cuts stay the same). */
  sel: Set<number>; locked: Set<number>;
  /** Seams: 3D edges (welded vertex keys) to cut along when unwrapping. */
  seams: Set<string>;
  /** The mesh's UVs before the first edit (whole mesh), until they are made the original; null = none kept. */
  original: Float32Array | null;
  /** UVs when the editor opened (Cancel goes back to them), and the session's undo / redo lists (whole-mesh copies). */
  start: Float32Array | null; undo: Snap[]; redo: Snap[];
  /** What clicks pick: whole islands, UV points or UV edges (keys 1 2 3). */
  mode: SelMode;
  /** Selected points (each by its first corner, t*3+k) and edges (`a_b`, the two points' first corners, smaller first). */
  selP: Set<number>; selE: Set<string>;
  /** Pinned corners: Unwrap and Unfold keep them where they are (every corner of a pinned point). */
  pins: Set<number>;
  /** Pack by the islands' outlines (small ones fill the gaps) instead of their boxes. */
  packShape: boolean;
  /** Auto seams: the method and its settings (Mosaic: about how many islands; Pelt: most cuts out to the tips). */
  autoMethod: AutoMethod; mosaicN: number; peltN: number;
  /** Relax brush: radius (screen px) and strength. */
  brushR: number; brushS: number;
  /** The UV workspace's tool (Q W E R S). */
  tool: UVTool;
  /** What the overlay colors: problems per island, stretch or texel density per triangle, or nothing. */
  view: 'status' | 'stretch' | 'density' | 'plain';
  /** Show the painted texture under the UVs (off: the 2D view's background shows through, S.disp.bg2d). */
  tex: boolean;
  margin: number; padding: number; rotate: boolean; match: boolean;
  /** Unwrap / Unfold also keep sizes (ARAP after LSCM). */
  arap: boolean;
  /** Seams from sharp edges: the fold angle. Fix stretch: how far (most cuts per island, target stretch). */
  sharpDeg: number; maxCuts: number; goal: number;
}
export type UVTool = 'select' | 'move' | 'rotate' | 'scale' | 'seam' | 'relax';
export type SelMode = 'island' | 'point' | 'edge';
export type AutoMethod = 'pelt' | 'mosaic' | 'box' | 'sharp' | 'parts' | 'xatlas';
/** An undo step: the whole mesh's UVs with the seams and pins of that moment. */
export interface Snap { uv: Float32Array; seams: Set<string>; pins: Set<number> }
const savedTex = (() => { try { const t = localStorage.getItem('sp.uve.tex'); if (t !== null) return t !== '0'; const old = localStorage.getItem('sp.uve.bg'); return !old || old === 'texture'; } catch { return true; } })();
/** An older choice of background (sp.uve.bg: dark/light/gray/white instead of the texture), for the 2D background. */
export const oldUVBg = (() => { try { const v = localStorage.getItem('sp.uve.bg'); return v && v !== 'texture' ? v : null; } catch { return null; } })();
export const UVE: UVEState = {
  on: false, sel: new Set(), locked: new Set(), seams: new Set(), original: null, start: null, undo: [], redo: [], tool: 'select', view: 'status', tex: savedTex,
  margin: 8, padding: 4, rotate: true, match: true, arap: true, sharpDeg: 60, maxCuts: 4, goal: 1.2,
  mode: 'island', selP: new Set(), selE: new Set(), pins: new Set(), packShape: true, autoMethod: 'pelt', mosaicN: 12, peltN: 4, brushR: 40, brushS: 0.5,
};
/** Defaults for a texture size: 2 px at 256 up to 32 px at 4096 between islands, half that from the edges. */
export function defaultGaps(res: number) { return { margin: Math.max(1, Math.round(res / 128)), padding: Math.max(1, Math.round(res / 256)) }; }

registerProjExt({
  name: 'uvedit',
  save(zip) {
    if (UVE.original && M.model && UVE.original.length === M.model.uv.length) zip.file('uvedit/original.bin', new Blob([UVE.original]));
    if (UVE.seams.size || UVE.pins.size) zip.file('uvedit/state.json', JSON.stringify({ seams: [...UVE.seams], pins: [...UVE.pins] }));
  },
  async load(zip) {
    const f = zip.file('uvedit/original.bin');
    if (f && M.model) { const a = new Float32Array(await f.async('arraybuffer')); if (a.length === M.model.uv.length) UVE.original = a; }
    const s = zip.file('uvedit/state.json');
    if (s) { const j = JSON.parse(await s.async('string')); if (Array.isArray(j.seams)) UVE.seams = new Set(j.seams.filter((x: any) => typeof x === 'string')); if (Array.isArray(j.pins)) UVE.pins = new Set(j.pins.filter((x: any) => Number.isInteger(x))); }
    bus.emit('uvedit');
  },
  reset() { UVE.original = null; UVE.seams = new Set(); UVE.pins = new Set(); UVE.selP.clear(); UVE.selE.clear(); UVE.sel.clear(); UVE.locked.clear(); UVE.undo = []; UVE.redo = []; UVE.start = null; bus.emit('uvedit'); },
});
