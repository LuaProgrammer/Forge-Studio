// Inkscape's spiral (sp-spiral.cpp, rebuilt from how it behaves): a path that keeps its recipe, like Inkscape's
// sodipodi:type="spiral", so it stays editable with its two handles until its nodes are edited by hand.
//   point(t) = center + rad · t^exp · (cos θ, sin θ),   θ = 2π · revo · t + arg,   t from t0 (inner end) to 1 (outer)
// revo: turns; exp: divergence (1 = evenly spaced, Archimedean; above 1 tighter in the middle, below 1 looser);
// t0: inner radius (0 = from the very center, up to 0.9); arg: the turn of the outer end.
import type { Anchor, PathData, PathNode } from '../model/types';

export interface SpiralParams { cx: number; cy: number; rad: number; arg: number; revo: number; exp: number; t0: number }
export type LiveSpiral = SpiralParams & { /** The path it made last: hand edits make it a plain path. */ sig: string };

export const SPIRAL_DEFAULTS = { revo: 3, exp: 1, t0: 0 };

export function spiralPoint(p: SpiralParams, t: number) {
  const r = p.rad * Math.pow(Math.max(0, t), p.exp), a = 2 * Math.PI * p.revo * t + p.arg;
  return { x: p.cx + r * Math.cos(a), y: p.cy + r * Math.sin(a) };
}

/**
 * The spiral as one smooth open path: points along t (more per turn where it is wide), joined by Bézier curves
 * whose handles follow the curve's own tangent (exact to well under a pixel at any size).
 */
export function spiralPath(p: SpiralParams): PathData {
  const t0 = Math.max(0, Math.min(0.99, p.t0)), span = 1 - t0;
  const n = Math.max(4, Math.min(720, Math.ceil(p.revo * span * 16) + 2));
  const at = (t: number) => spiralPoint(p, t);
  // Tangent by a small central difference, scaled to a third of the step (a Hermite → Bézier conversion).
  const tan = (t: number, dt: number) => {
    const e = Math.min(dt * 0.25, 1e-3);
    const a = at(Math.max(t0, t - e)), b = at(Math.min(1, t + e)), len = Math.min(1, t + e) - Math.max(t0, t - e) || 1;
    return { x: ((b.x - a.x) / len) * (dt / 3), y: ((b.y - a.y) / len) * (dt / 3) };
  };
  const dt = span / n, nodes: Anchor[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + dt * i, q = at(t), d = tan(t, dt);
    nodes.push({ x: q.x, y: q.y, ix: i ? q.x - d.x : q.x, iy: i ? q.y - d.y : q.y, ox: i < n ? q.x + d.x : q.x, oy: i < n ? q.y + d.y : q.y, smooth: i > 0 && i < n });
  }
  return [{ closed: false, nodes }];
}

/** A short fingerprint of path data (node positions, rounded). */
export function pathSig(d: PathData) {
  let h = 2166136261;
  for (const sp of d) for (const a of sp.nodes) for (const v of [a.x, a.y, a.ox, a.oy]) { h = Math.imul(h ^ Math.round(v * 100), 16777619); }
  return `${d.reduce((s, sp) => s + sp.nodes.length, 0)}:${(h >>> 0).toString(36)}`;
}

/** The spiral recipe of a path, if it still draws what the recipe made. */
export function liveSpiral(n: unknown): LiveSpiral | null {
  const p = n as PathNode & { spiral?: LiveSpiral };
  if (!p || p.type !== 'path' || !p.spiral) return null;
  return pathSig(p.d) === p.spiral.sig ? p.spiral : null;
}

/** The recipe with its path, ready to store. */
export function spiralNode(p: SpiralParams): { d: PathData; spiral: LiveSpiral } {
  const d = spiralPath(p);
  return { d, spiral: { ...p, sig: pathSig(d) } };
}
