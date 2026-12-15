// Copied from VectorForge (src/core/geometry/envelope.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Envelope warp geometry (one bicubic Bézier patch, 4 × 4 control points), shared by the Envelope Warp tool and
// the live `envelope` path effect. Pure functions.
import type { Anchor, PathData, SubPath } from '../model/types';
import { apply, type Mat, type Rect, type Vec } from '../math/matrix';
import { isLine, splitSegment } from './path';

export type WarpStyle = 'custom' | 'arc' | 'arcLower' | 'arcUpper' | 'bulge' | 'flag' | 'wave' | 'rise' | 'squeeze' | 'inflate';
export const WARP_STYLES: [WarpStyle, string][] = [
  ['custom', 'Custom'], ['arc', 'Arc'], ['arcLower', 'Arc Lower'], ['arcUpper', 'Arc Upper'], ['bulge', 'Bulge'],
  ['flag', 'Flag'], ['wave', 'Wave'], ['rise', 'Rise'], ['squeeze', 'Squeeze'], ['inflate', 'Inflate'],
];

/** 16 control points, row major: index j·4 + i, i across (u), j down (v). */
export type WarpGrid = Vec[];

// ───────────────────────── the patch ─────────────────────────

export const B = (i: number, t: number) => { const s = 1 - t; return i === 0 ? s * s * s : i === 1 ? 3 * s * s * t : i === 2 ? 3 * s * t * t : t * t * t; };
/** Derivative of the cubic Bernstein basis. */
const dB = (i: number, t: number) => { const s = 1 - t; return i === 0 ? -3 * s * s : i === 1 ? 3 * s * s - 6 * s * t : i === 2 ? 6 * s * t - 3 * t * t : 3 * t * t; };

/** The patch at (u, v) in 0…1. */
export function patchPoint(g: WarpGrid, u: number, v: number): Vec {
  let x = 0, y = 0;
  for (let j = 0; j < 4; j++) { const bv = B(j, v); for (let i = 0; i < 4; i++) { const w = B(i, u) * bv, p = g[j * 4 + i]; x += w * p.x; y += w * p.y; } }
  return { x, y };
}
/** ∂P/∂u and ∂P/∂v at (u, v). */
export function patchJacobian(g: WarpGrid, u: number, v: number): { du: Vec; dv: Vec } {
  const du = { x: 0, y: 0 }, dv = { x: 0, y: 0 };
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const p = g[j * 4 + i], a = dB(i, u) * B(j, v), b = B(i, u) * dB(j, v);
    du.x += a * p.x; du.y += a * p.y; dv.x += b * p.x; dv.y += b * p.y;
  }
  return { du, dv };
}
/** (u, v) of a page point on the patch (Newton's method from the box guess); null when it's off the patch. */
export function patchInverse(g: WarpGrid, box: Rect, p: Vec): Vec | null {
  let u = (p.x - box.x) / (box.w || 1), v = (p.y - box.y) / (box.h || 1);
  for (let k = 0; k < 24; k++) {
    const q = patchPoint(g, u, v), { du, dv } = patchJacobian(g, u, v);
    const ex = q.x - p.x, ey = q.y - p.y, det = du.x * dv.y - du.y * dv.x;
    if (Math.abs(det) < 1e-12) return null;
    u -= (ex * dv.y - ey * dv.x) / det; v -= (du.x * ey - du.y * ex) / det;
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
    if (Math.hypot(ex, ey) < 1e-6) break;
  }
  const e = 1e-4;
  return u >= -e && u <= 1 + e && v >= -e && v <= 1 + e && Math.hypot(patchPoint(g, u, v).x - p.x, patchPoint(g, u, v).y - p.y) < 0.5 ? { x: u, y: v } : null;
}

/** The unwarped grid over `box`. */
export function flatGrid(box: Rect): WarpGrid {
  const g: WarpGrid = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) g.push({ x: box.x + (box.w * i) / 3, y: box.y + (box.h * j) / 3 });
  return g;
}

/**
 * A warp style as control-point offsets, in fractions of the box (horizontal direction). `k` is the bend, −1…1;
 * positive bends up (or out).
 */
function styleOffset(style: WarpStyle, k: number, i: number, j: number): [number, number] {
  const inner = i === 1 || i === 2, mid = j === 1 || j === 2;
  switch (style) {
    case 'arc': return [0, inner ? -k : 0];
    case 'arcLower': return [0, inner ? k * (j / 3) : 0];
    case 'arcUpper': return [0, inner ? -k * (1 - j / 3) : 0];
    case 'bulge': return [0, inner ? -k * (1 - (2 * j) / 3) : 0];
    case 'flag': return [0, i === 1 ? -k * 0.8 : i === 2 ? k * 0.8 : 0];
    case 'wave': return [0, (i === 1 ? -k * 0.8 : i === 2 ? k * 0.8 : 0) * (1 - (2 * j) / 3)];
    case 'rise': return [0, -k * 0.6 * [0, 0, 1 / 3, 1][i]];
    case 'squeeze': return [mid ? (i === 0 ? k * 0.4 : i === 3 ? -k * 0.4 : 0) : 0, inner ? (j === 0 ? -k * 0.4 : j === 3 ? k * 0.4 : 0) : 0];
    case 'inflate': return [mid ? (i === 0 ? -k * 0.5 : i === 3 ? k * 0.5 : 0) : 0, inner ? (j === 0 ? -k * 0.5 : j === 3 ? k * 0.5 : 0) : 0];
    default: return [0, 0];
  }
}
/** The grid for a warp style over `box`. `bend` in % (−100…100); vertical bends along the height instead. */
export function styleGrid(box: Rect, style: WarpStyle, bend: number, vertical = false): WarpGrid {
  const g = flatGrid(box), k = Math.max(-1, Math.min(1, bend / 100));
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    // Vertical: the same style on the transposed grid (offsets swap axes; "up" becomes "left").
    const [du, dv] = vertical ? (([a, b]) => [b, a])(styleOffset(style, k, j, i)) : styleOffset(style, k, i, j);
    const p = g[j * 4 + i]; p.x += du * box.w; p.y += dv * box.h;
  }
  return g;
}

// ───────────────────────── mapping paths ─────────────────────────

/** The matrix taking points of `box` to 0…1 (the patch's u, v). */
export const boxToUnit = (box: Rect): Mat => { const bw = box.w || 1, bh = box.h || 1; return [1 / bw, 0, 0, 1 / bh, -box.x / bw, -box.y / bh]; };

/** Map path data (page coordinates) through the patch over `box`. */
export function warpPathData(d: PathData, box: Rect, g: WarpGrid): PathData { return warpPath(d, boxToUnit(box), g); }

/** A warped surface: where (u, v) lands, and ∂P/∂u, ∂P/∂v there. */
export type Surface = (u: number, v: number) => { p: Vec; du: Vec; dv: Vec };

/**
 * Map path data through the patch: `D` takes the path's points to the patch's u, v (0…1), `g` is the grid in the
 * path's own coordinates. Straight segments become curves and long ones are split so the outline follows the patch;
 * handles are mapped through the patch's Jacobian at their anchor, so smooth points stay smooth.
 */
export function warpPath(d: PathData, D: Mat, g: WarpGrid): PathData {
  return mapPath(d, D, (u, v) => ({ p: patchPoint(g, u, v), ...patchJacobian(g, u, v) }));
}

/** warpPath for any surface. `keepLines`: it maps straight lines to straight lines (perspective), so they stay lines. */
export function mapPath(d: PathData, D: Mat, at: Surface, keepLines = false): PathData {
  const U = (p: Vec) => apply(D, p);
  return d.map((sp): SubPath => {
    const c: SubPath = { closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a })) };
    const n = c.nodes.length, segs = c.closed ? n : n - 1;
    // Straight segments become curves (handles at thirds) so they can bend.
    for (let i = 0; i < segs && !keepLines; i++) {
      const a = c.nodes[i], b = c.nodes[(i + 1) % n];
      if (isLine(a, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, b)) {
        a.ox = a.x + (b.x - a.x) / 3; a.oy = a.y + (b.y - a.y) / 3; b.ix = b.x - (b.x - a.x) / 3; b.iy = b.y - (b.y - a.y) / 3;
      }
    }
    // Long segments (relative to the box) are split so the outline follows the patch.
    for (let i = segs - 1; i >= 0; i--) {
      const a = c.nodes[i], b = c.nodes[(i + 1) % c.nodes.length];
      if (keepLines && isLine(a, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, b)) continue;
      const us = [a, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, b].map(U);
      const span = Math.max(Math.max(...us.map((q) => q.x)) - Math.min(...us.map((q) => q.x)), Math.max(...us.map((q) => q.y)) - Math.min(...us.map((q) => q.y)));
      const pieces = Math.max(1, Math.min(8, Math.ceil(span * 4)));
      for (let s = pieces; s >= 2; s--) splitSegment(c, i, (s - 1) / s);
    }
    return {
      closed: c.closed,
      nodes: c.nodes.map((a): Anchor => {
        const q = U(a), J = at(q.x, q.y), p = J.p;
        // The handle's offset in u, v (the linear part of D), then through the Jacobian.
        const h = (hx: number, hy: number): Vec => { const dx = hx - a.x, dy = hy - a.y, ux = D[0] * dx + D[2] * dy, uy = D[1] * dx + D[3] * dy; return { x: p.x + J.du.x * ux + J.dv.x * uy, y: p.y + J.du.y * ux + J.dv.y * uy }; };
        const i = h(a.ix, a.iy), o = h(a.ox, a.oy);
        return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y };
      }),
    };
  });
}

