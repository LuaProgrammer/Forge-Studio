// Variable-width strokes (Illustrator's Width tool): the stroke's width changes along the path, set by width points
// (where along the path, 0…1 of its length, and how wide there, × the stroke width). Between points the width eases
// smoothly; before the first and after the last it stays at theirs. The outline is drawn as a filled shape in the
// stroke's paint, so it shows the same on screen, in PNG and (as a filled path) in SVG.
import type { Vec } from '../math/matrix';
import type { PathData, WidthPoint } from '../model/types';
import { engine, type RingSet } from './boolean';
import { applyLiveCorners } from './corners';
import { flattenPath } from './path';

/** The width (× the stroke width) at t (0…1 of the path's length). */
export function widthAt(profile: WidthPoint[] | undefined, t: number): number {
  if (!profile?.length) return 1;
  const p = [...profile].sort((a, b) => a.t - b.t);
  if (t <= p[0].t) return p[0].w;
  for (let i = 1; i < p.length; i++) if (t <= p[i].t) {
    const a = p[i - 1], b = p[i], f = (t - a.t) / Math.max(1e-9, b.t - a.t);
    return a.w + (b.w - a.w) * (0.5 - Math.cos(f * Math.PI) / 2);
  }
  return p[p.length - 1].w;
}

/** Ready-made profiles (Illustrator's width profiles). */
export const WIDTH_PRESETS: Record<string, { label: string; points: WidthPoint[] }> = {
  uniform: { label: 'Uniform', points: [] },
  taper: { label: 'Taper both ends', points: [{ t: 0, w: 0 }, { t: 0.5, w: 1 }, { t: 1, w: 0 }] },
  taperStart: { label: 'Taper start', points: [{ t: 0, w: 0 }, { t: 1, w: 1 }] },
  taperEnd: { label: 'Taper end', points: [{ t: 0, w: 1 }, { t: 1, w: 0 }] },
  bulge: { label: 'Bulge', points: [{ t: 0, w: 0.3 }, { t: 0.5, w: 1.8 }, { t: 1, w: 0.3 }] },
  pinch: { label: 'Pinch', points: [{ t: 0, w: 1.6 }, { t: 0.5, w: 0.25 }, { t: 1, w: 1.6 }] },
  brush: { label: 'Brush', points: [{ t: 0, w: 0.1 }, { t: 0.15, w: 1.2 }, { t: 0.7, w: 0.9 }, { t: 1, w: 0 }] },
};

/**
 * The path flattened, with where along its whole length (0…1) every point is. `walk` / `walkT` repeat the first point
 * at the end of a closed ring (the closing segment), for measuring along it.
 */
type Measured = { pts: Vec[]; closed: boolean; t: number[]; walk: Vec[]; walkT: number[] }[];
/** Measured paths, per outline object and detail: the Width tool asks for the same one many times a frame. */
const measuredCache = new WeakMap<PathData, { tol: number; m: Measured }>();
export function measured(d: PathData, tol: number): Measured {
  const hit = measuredCache.get(d);
  if (hit && hit.tol === tol) return hit.m;
  const m = measure(d, tol);
  measuredCache.set(d, { tol, m });
  return m;
}
function measure(d: PathData, tol: number): Measured {
  const flat = flattenPath(applyLiveCorners(d), tol).filter((r) => r.pts.length >= 2);
  // Long straight runs get points along them, or the width could only change at the corners.
  let total = 0;
  for (const r of flat) { const pts = r.closed ? [...r.pts, r.pts[0]] : r.pts; for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); }
  const step = Math.max(tol * 2, total / 400);
  const rings = flat.map((r) => {
    const src = r.closed ? [...r.pts, r.pts[0]] : r.pts, out: Vec[] = [src[0]];
    for (let i = 1; i < src.length; i++) {
      const a = src[i - 1], b = src[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
      for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
    if (r.closed) out.pop();
    return { pts: out, closed: r.closed };
  });
  total = 0;
  const lens = rings.map((r) => {
    const pts = r.closed ? [...r.pts, r.pts[0]] : r.pts, s = [0];
    for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    total += s[s.length - 1];
    return { pts, s };
  });
  let acc = 0;
  return rings.map((r, k) => {
    const { pts, s } = lens[k], walkT = s.map((v) => (acc + v) / (total || 1));
    acc += s[s.length - 1];
    return { pts: r.pts, closed: r.closed, t: walkT.slice(0, r.pts.length), walk: pts, walkT };
  });
}

/** JS fallback of the Rust `width_outline`: a trapezoid per segment and a disc per inner point, unioned. */
function outlineJS(pts: Vec[], closed: boolean, half: number[]): RingSet {
  const n = pts.length, out: Vec[][] = [];
  const segs = closed ? n : n - 1;
  const ccw = (r: Vec[]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y); return a < 0 ? r.reverse() : r; };
  for (let i = 0; i < segs; i++) {
    const a = pts[i], b = pts[(i + 1) % n], wa = Math.max(0, half[i]), wb = Math.max(0, half[(i + 1) % n]);
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy);
    if (l < 1e-12 || (wa <= 0 && wb <= 0)) continue;
    const nx = -dy / l, ny = dx / l;
    out.push(ccw([{ x: a.x + nx * wa, y: a.y + ny * wa }, { x: b.x + nx * wb, y: b.y + ny * wb }, { x: b.x - nx * wb, y: b.y - ny * wb }, { x: a.x - nx * wa, y: a.y - ny * wa }]));
  }
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const r = half[i];
    if (r <= 1e-9) continue;
    const k = Math.max(12, Math.min(48, Math.round(Math.sqrt(r * 2) * 4)));
    out.push(Array.from({ length: k }, (_, j) => ({ x: pts[i].x + Math.cos((j / k) * Math.PI * 2) * r, y: pts[i].y + Math.sin((j / k) * Math.PI * 2) * r })));
  }
  return out.length ? engine().normalize(out, 0) : [];
}

/** The area a variable-width stroke paints, in the path's own coordinates (fill with even-odd). */
export function widthOutline(d: PathData, strokeWidth: number, profile: WidthPoint[], tol: number): RingSet {
  const e = engine(), all: Vec[][] = [];
  for (const r of measured(d, tol)) {
    const half = r.t.map((t) => (strokeWidth / 2) * widthAt(profile, t));
    if (e.widthOutline) {
      const buf = new Float64Array(r.pts.length * 2);
      r.pts.forEach((p, i) => { buf[i * 2] = p.x; buf[i * 2 + 1] = p.y; });
      all.push(...e.widthOutline(buf, r.closed, new Float64Array(half)));
    } else all.push(...outlineJS(r.pts, r.closed, half));
  }
  return all.length > 1 ? e.normalize(all, 1) : all;
}

/** Where on the path a point is: t (0…1), the point on the path and the path's normal there. */
export function nearestT(d: PathData, p: Vec, tol: number): { t: number; at: Vec; normal: Vec; dist: number } | null {
  let best: { t: number; at: Vec; normal: Vec; dist: number } | null = null;
  for (const r of measured(d, tol)) for (let i = 0; i + 1 < r.walk.length; i++) {
    const a = r.walk[i], b = r.walk[i + 1], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    if (L2 < 1e-18) continue;
    const f = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2));
    const q = { x: a.x + dx * f, y: a.y + dy * f }, dist = Math.hypot(p.x - q.x, p.y - q.y), L = Math.sqrt(L2);
    if (!best || dist < best.dist) best = { t: r.walkT[i] + (r.walkT[i + 1] - r.walkT[i]) * f, at: q, normal: { x: -dy / L, y: dx / L }, dist };
  }
  return best;
}

/** The point and normal at t (0…1 of the length). */
export function pointAtT(d: PathData, t: number, tol: number): { at: Vec; normal: Vec } | null {
  for (const r of measured(d, tol)) for (let i = 0; i + 1 < r.walk.length; i++) {
    const t1 = r.walkT[i], t2 = r.walkT[i + 1];
    if (t < t1 - 1e-9 || t > t2 + 1e-9) continue;
    const a = r.walk[i], b = r.walk[i + 1], f = t2 > t1 ? (t - t1) / (t2 - t1) : 0;
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
    return { at: { x: a.x + dx * f, y: a.y + dy * f }, normal: { x: -dy / L, y: dx / L } };
  }
  return null;
}
