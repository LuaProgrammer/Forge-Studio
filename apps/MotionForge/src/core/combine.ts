// Combine and Break apart (VectorForge's, Inkscape's): several shapes as the parts of one path, and the other way round.
// Effects that work between the parts of a path (Interpolate, Stitch, Metaball) need them in one.
import { deep } from '@forge/motion/core/util';
import { descendantsOf, effLocked } from '@forge/motion/core/groups';
import { removeLayer } from './layer-ops';
import { evalLayer, getProp } from '@forge/motion/core/model/interp';
import { P } from '@forge/motion/core/model/project';
import { uid } from '@forge/motion/core/util';
import { layerWorld, shapeNodes, shapeToPath } from '@forge/motion/render/geometry';
import { S, selLayers } from '../state/app-state';

const pathsOf = () => selLayers().flatMap((L) => (L.type === 'null' ? descendantsOf(L) : [L])).filter((L, i, a) => (L.type === 'path' || L.type === 'shape') && !effLocked(L) && a.indexOf(L) === i);
export const canCombine = () => pathsOf().length > 1;
export const canBreak = () => { const L = selLayers()[0]; return selLayers().length === 1 && L.type === 'path' && evalLayer(L, S.t).path.length > 1; };
const mapped = (subs: any[], m: DOMMatrix) => subs.map((s) => ({ c: s.c, p: s.p.map((v) => {
  const o = [m.a * v[0] + m.c * v[1] + m.e, m.b * v[0] + m.d * v[1] + m.f, m.a * (v[2] || 0) + m.c * (v[3] || 0), m.b * (v[2] || 0) + m.d * (v[3] || 0), m.a * (v[4] || 0) + m.c * (v[5] || 0), m.b * (v[4] || 0) + m.d * (v[5] || 0)];
  if (v[6]) o[6] = v[6] * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)); if (v[7]) o[7] = v[7]; return o;
}) }));
/** The selected shapes become parts of the top one (as they are at the playhead); its look and its movement stay. */
export function combinePaths(): any | null {
  const Ls = P.layers.filter((l) => pathsOf().includes(l)); if (Ls.length < 2) return null;
  const top = Ls[0], inv = layerWorld(top, S.t).inverse();
  const more = Ls.slice(1).flatMap((L) => { const ev = evalLayer(L, S.t); return mapped(L.type === 'path' ? ev.path : shapeNodes(L, ev), inv.multiply(layerWorld(L, S.t, ev))); });
  if (top.type === 'shape') shapeToPath(top);
  const p = getProp(top, 'path'); p.v = [...p.v, ...deep(more)]; if (p.k) for (const k of p.k) k.v = [...k.v, ...deep(more)];
  for (const L of Ls.slice(1)) removeLayer(L.id);
  return top;
}
/** Every part of a path as a layer of its own. */
export function breakApart(): any[] {
  const L = selLayers()[0]; if (!canBreak()) return [];
  const n = evalLayer(L, S.t).path.length, at = P.layers.indexOf(L), only = (v: any[], i: number) => (v[i] ? [v[i]] : []);
  const out = Array.from({ length: n }, (_, i) => {
    const c = i ? deep(L) : L; if (i) { c.id = uid('L'); c.name = `${L.name} ${i + 1}`; for (const q in c.props) if (c.props[q].k) for (const k of c.props[q].k) k.id = uid('k'); }
    return c;
  });
  const src = deep(L.props.path);
  out.forEach((c, i) => { c.props.path = { v: only(deep(src.v), i), ...(src.k ? { k: deep(src.k).map((k) => ({ ...k, id: uid('k'), v: only(k.v, i) })) } : {}) }; });
  P.layers.splice(at + 1, 0, ...out.slice(1));
  return out;
}
