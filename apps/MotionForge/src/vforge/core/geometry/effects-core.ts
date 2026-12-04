// Copied from VectorForge (src/core/geometry/effects-core.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Shared helpers for the Path Effects: walking along a path by length, seeded random numbers, and turning a
// centre line into a filled variable-width outline with Inkscape's Power Stroke caps.
import type { PathData, SubPath } from '../model/types';
import type { Vec } from '../math/matrix';
import { flattenPath } from './path';
import { fitRing } from './fit';

/** A polyline with its running length, for walking along a path. */
export interface Track { pts: Vec[]; len: number[]; total: number; closed: boolean }
export function tracks(d: PathData, tol = 0.1): Track[] {
  return flattenPath(d, tol).filter((r) => r.pts.length > 1).map((r) => trackOf(r.pts, r.closed));
}
export function trackOf(points: Vec[], closed: boolean): Track {
  const pts = closed ? [...points, points[0]] : points;
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  return { pts, len, total: len[len.length - 1], closed };
}
/** Point and unit tangent at length s along a track (a closed track wraps). */
export function at(t: Track, s: number): { p: Vec; tx: number; ty: number } {
  if (t.closed && t.total > 0) s = ((s % t.total) + t.total) % t.total;
  s = Math.max(0, Math.min(t.total, s));
  let lo = 0, hi = t.len.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t.len[m] < s) lo = m; else hi = m; }
  const a = t.pts[lo], b = t.pts[hi], L = t.len[hi] - t.len[lo] || 1, k = (s - t.len[lo]) / L;
  const dx = b.x - a.x, dy = b.y - a.y, dl = Math.hypot(dx, dy) || 1;
  return { p: { x: a.x + dx * k, y: a.y + dy * k }, tx: dx / dl, ty: dy / dl };
}

/** A smooth subpath through points (smooth 0: straight segments). Sharp turns stay corners. */
export const poly = (pts: Vec[], closed: boolean, smooth: number): SubPath =>
  smooth > 0 ? fitRing(pts, closed, 0.15 + smooth * 0.6, 20 + smooth * 100) : { closed, nodes: pts.map((p) => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y })) };
export const plainSub = (pts: Vec[], closed: boolean): SubPath => poly(pts, closed, 0);

export const smoothstep = (x: number) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

/** Seeded random numbers, so a random effect doesn't change on every redraw. */
export function rng(seed: number) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/** Smooth 1-D value noise (−1…1) with a knot every `wave` px. */
export function noise1(seed: number, wave: number) {
  const r = rng(seed), knots: number[] = [];
  const k = (i: number) => { while (knots.length <= i) knots.push(r() * 2 - 1); return knots[i]; };
  return (s: number) => {
    const x = Math.max(0, s) / Math.max(0.01, wave), i = Math.floor(x), f = x - i, e = (1 - Math.cos(f * Math.PI)) / 2;
    return k(i) * (1 - e) + k(i + 1) * e;
  };
}

/** How a variable-width stroke ends (Inkscape's Power Stroke caps). */
export type Cap = 'zero' | 'butt' | 'round' | 'square' | 'peak';

export interface StrokeOpts {
  smooth: number;
  start?: Cap; end?: Cap;
}
/**
 * A centre line turned into a filled outline. `widthFor` is asked once per subpath with where the subpath starts and
 * ends along the whole path (0…1) and gives the width at f (0…1 along that subpath) and s (px along it).
 */
export function variableStroke(d: PathData, widthFor: (t: Track, fa: number, fb: number) => (f: number, s: number) => number, o: StrokeOpts): PathData {
  const out: PathData = [], all = tracks(d), grand = all.reduce((a, t) => a + t.total, 0) || 1;
  let acc = 0;
  for (const t of all) {
    const fa = acc / grand, fb = (acc + t.total) / grand;
    acc += t.total;
    if (t.total <= 1e-9) continue;
    const width = widthFor(t, fa, fb);
    const n = Math.max(8, Math.min(1200, Math.ceil(t.total / 1.5)));
    const L: Vec[] = [], R: Vec[] = [];
    let w0 = 0, w1 = 0;
    for (let i = 0; i <= n; i++) {
      const s = (t.total * i) / n, q = atClamped(t, s), w = Math.max(0, width(i / n, s)) / 2;
      if (i === 0) w0 = w;
      if (i === n) w1 = w;
      L.push({ x: q.p.x - q.ty * w, y: q.p.y + q.tx * w });
      R.push({ x: q.p.x + q.ty * w, y: q.p.y - q.tx * w });
    }
    if (t.closed) { out.push(poly(L, true, o.smooth), poly(R.reverse(), true, o.smooth)); continue; }
    const a = atClamped(t, 0), b = atClamped(t, t.total);
    const endCap = capPoints(b.p, { x: b.tx, y: b.ty }, w1, o.end ?? 'butt');
    const startCap = capPoints(a.p, { x: -a.tx, y: -a.ty }, w0, o.start ?? 'butt');
    out.push(poly([...L, ...endCap, ...R.reverse(), ...startCap], true, o.smooth));
  }
  return out;
}
/** Like `at` but never wraps (the very end of a closed track is its end, not its start). */
function atClamped(t: Track, s: number) { return at({ ...t, closed: false }, s); }

/**
 * The points a cap adds between the two sides, at the end point c going in direction dir with half width r. The
 * outline arrives on the left side (c + n·r, n = dir turned left) and leaves on the right side (c − n·r).
 */
function capPoints(c: Vec, dir: Vec, r: number, cap: Cap): Vec[] {
  if (r <= 1e-9 || cap === 'zero' || cap === 'butt') return [];
  const n = { x: -dir.y, y: dir.x };
  if (cap === 'square') return [{ x: c.x + n.x * r + dir.x * r, y: c.y + n.y * r + dir.y * r }, { x: c.x - n.x * r + dir.x * r, y: c.y - n.y * r + dir.y * r }];
  if (cap === 'peak') return [{ x: c.x + dir.x * r, y: c.y + dir.y * r }];
  const out: Vec[] = [], k = 16;
  for (let i = 1; i < k; i++) {
    const a = (i / k) * Math.PI;
    out.push({ x: c.x + r * (Math.cos(a) * n.x + Math.sin(a) * dir.x), y: c.y + r * (Math.cos(a) * n.y + Math.sin(a) * dir.y) });
  }
  return out;
}

/** Points along a polyline at a fixed step (the last point always included). */
export function resample(t: Track, step: number): { p: Vec; tx: number; ty: number; s: number }[] {
  const n = Math.max(1, Math.ceil(t.total / Math.max(0.05, step))), out = [];
  for (let i = 0; i <= n; i++) { const s = (t.total * i) / n; out.push({ ...atClamped(t, s), s }); }
  return out;
}
