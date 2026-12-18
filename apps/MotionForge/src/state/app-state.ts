import { P } from '@forge/motion/core/model/project';
import { clamp } from '@forge/motion/core/util';
import { setMotionHost } from '@forge/motion/host';


export const S = {
  t: 0, playing: false, loop: true, /** Preview playback speed (×). Exports are not affected. */ speed: 1, sel: null, selKeys: new Set<any>(), tool: 'select', shapeKind: 'star', polySides: 5, starPoints: 5, rec: false, mode: 'animate',
  zoom: 1, panX: 0, panY: 0, fitPending: true, selSet: new Set<any>(), selVerts: new Set<any>(), pen: null, nodeEdit: null, textEdit: null,
  tlZoom: null, tlScroll: 0, tlScrollY: 0,
};
export const frames = () => Math.max(1, Math.round(P.duration * P.fps));
export const fr = t => Math.round(t * P.fps);
export const tf = f => f / P.fps;
export const snapT = t => clamp(tf(fr(t)), 0, P.duration);
export const EPS = () => 0.5 / P.fps;
export const selLayer = () => P.layers.find(l => l.id === S.sel) || null;
/* multi-selection: S.sel is the primary layer, S.selSet holds all selected ids */
export function selLayers() {
  if (!S.selSet) S.selSet = new Set();
  if (!S.sel) { if (S.selSet.size) S.selSet = new Set(); return []; }
  if (!S.selSet.has(S.sel)) S.selSet = new Set([S.sel]);
  const out = P.layers.filter(l => S.selSet.has(l.id));
  if (out.length !== S.selSet.size) S.selSet = new Set(out.map(l => l.id));
  return out;
}
export const isSel = id => { selLayers(); return S.selSet.has(id); };
/* selected layers without any selected ancestor (so group moves don't double up) */
export function topSelLayers() { const ls = selLayers(), ids = new Set(ls.map(l => l.id)); return ls.filter(l => { let p = l, n = 0; while (p.parent && n++ < 64) { if (ids.has(p.parent)) return false; p = P.layers.find(x => x.id === p.parent); if (!p) break; } return true; }); }
export const layerById = id => P.layers.find(l => l.id === id) || null;

// The shared renderer reads the playhead from here.
setMotionHost({ time: () => S.t, playing: () => !!S.playing });
