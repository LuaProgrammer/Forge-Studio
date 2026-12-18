// Keyframes the motion flows through instead of stopping at (After Effects' continuous Bezier, in time), and the
// direction handles of the motion path at a Position keyframe (Bezier in space).
import { cloneEase } from '@forge/motion/core/easing';
import { flowHandles, flowsAt, sortKeys } from '@forge/motion/core/model/interp';
import { PD } from '@forge/motion/core/model/schema';
import { forSelKeys } from './keyframes';

type V2 = [number, number];
const round = (v: number) => Math.round(v * 100) / 100;

/* ---------- direction handles ---------- */
/**
 * Curve the motion path smoothly through key i: the handles lie along the line between its neighbors, each a third of
 * the way to its own neighbor. An end key points at its only neighbor's handle.
 */
export function smoothNode(ks: any[], i: number) {
  const k = ks[i], a = ks[i - 1], b = ks[i + 1];
  delete k.to; delete k.ti;
  if (!a && !b) return;
  const d = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);
  if (!a || !b) return;
  const la = d(a.v, k.v), lb = d(k.v, b.v), dir: V2 = [b.v[0] - a.v[0], b.v[1] - a.v[1]], l = Math.hypot(...dir);
  if (l < 1e-6) return; // there and back along one line: a turn, not a curve
  k.to = [round((dir[0] / l) * lb / 3), round((dir[1] / l) * lb / 3)];
  k.ti = [round((-dir[0] / l) * la / 3), round((-dir[1] / l) * la / 3)];
}
/** Straight lines in and out of the key. */
export function cornerNode(k: any) { delete k.to; delete k.ti; }
/** A key with handles whose two sides do not line up (they were dragged apart with Alt). */
export function isCusp(k: any) { if (!k.to || !k.ti) return false; const l = Math.hypot(...(k.to as V2)) * Math.hypot(...(k.ti as V2)); return l > 1e-6 && Math.abs(k.to[0] * k.ti[1] - k.to[1] * k.ti[0]) / l > 0.02; }
/** Line the two handles up again, keeping their lengths. */
export function alignNode(ks: any[], i: number) {
  const k = ks[i]; if (!k.to || !k.ti) { smoothNode(ks, i); return; }
  const lo = Math.hypot(...(k.to as V2)), li = Math.hypot(...(k.ti as V2)), d = [k.to[0] / (lo || 1) - k.ti[0] / (li || 1), k.to[1] / (lo || 1) - k.ti[1] / (li || 1)], l = Math.hypot(d[0], d[1]);
  if (l < 1e-6) { smoothNode(ks, i); return; }
  k.to = [round(d[0] / l * lo), round(d[1] / l * lo)]; k.ti = [round(-d[0] / l * li), round(-d[1] / l * li)];
}

/* ---------- flow in time ---------- */
/** Let the motion run through the selected keyframes (or stop at them again). Returns how many have keys on both sides. */
export function flowSelected(on: boolean): number {
  let n = 0;
  forSelKeys((L, name, k, p) => {
    if (!on) { delete k.flow; n++; return; }
    if (PD[name]?.type === 'paint' && k.v?.type === 'vf') return;
    const i = p.k.indexOf(k); if (i < 1 || i > p.k.length - 2) return;
    // A hold or a bounce beside it would stop the motion anyway: those parts become smooth ones.
    for (const s of [p.k[i - 1], k]) if (s.e === 'hold' || !Array.isArray(s.e)) s.e = [0.33, 0, 0.67, 1];
    k.flow = true; n++;
    if (name === 'position' && !k.to && !k.ti) smoothNode(p.k, i);
  });
  return n;
}
/** Write what a flowing key does right now into the easings beside it, so they can be shaped by hand. */
export function bakeFlow(name: string, p: any, i: number) {
  if (!flowsAt(p.k, i)) { delete p.k[i].flow; return; }
  const set: [number, any][] = [];
  for (const j of [i - 1, i]) { const h = flowHandles(PD[name].type, name, p.k, j, 0); if (h) { const e = cloneEase(p.k[j].e); if (j === i) { e[0] = h[0]; e[1] = h[1]; } else { e[2] = h[2]; e[3] = h[3]; } set.push([j, e]); } }
  for (const [j, e] of set) p.k[j].e = e.map((v) => Math.round(v * 1000) / 1000);
  delete p.k[i].flow; sortKeys(p);
}
