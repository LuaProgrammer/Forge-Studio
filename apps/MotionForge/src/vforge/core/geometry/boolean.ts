// Copied from VectorForge (src/core/geometry/boolean.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
import * as pcNs from 'polygon-clipping';
import type { MultiPolygon, Polygon, Ring as PCRing } from 'polygon-clipping';
import type { Vec } from '../math/matrix';
import type { BooleanOp } from '../model/types';
import { polygonArea } from './path';

/** A set of closed rings with even-odd semantics after normalization ("ring soup"). */
export type RingSet = Vec[][];
export type FillRuleCode = 0 | 1; // 0 = nonzero, 1 = evenodd
export const OP_CODE: Record<BooleanOp, number> = { union: 0, subtract: 1, intersect: 2, exclude: 3 };

export interface GeometryEngine {
  name: 'wasm' | 'js';
  boolean(op: BooleanOp, a: RingSet, aRule: FillRuleCode, b: RingSet, bRule: FillRuleCode): RingSet;
  normalize(a: RingSet, rule: FillRuleCode): RingSet;
  offset(a: RingSet, rule: FillRuleCode, distance: number): RingSet;
  simplify(ring: Vec[], tolerance: number): Vec[];
  alphaBleed(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): void;
  // The rest is Rust-only (WASM); every caller keeps a JS fallback for when the engine isn't loaded.
  /** Points → Bézier anchors (Schneider fit, corners kept): `[n, x, y, ix, iy, ox, oy, smooth, …]`. */
  fit?(pts: Float64Array, closed: boolean, error: number, cornerDeg: number): Float64Array;
  /** Stroke area of polylines `[count, n, closed, x, y, …]` (join 0 miter / 1 round / 2 bevel, cap 0 butt / 1 round / 2 square). */
  strokePolylines?(buf: Float64Array, width: number, join: number, cap: number, miterLimit: number): RingSet;
  /** Variable-width stroke outline: points and half widths. */
  widthOutline?(pts: Float64Array, closed: boolean, half: Float64Array): RingSet;
  /** Shape Builder regions of ring sets (bottom first): connected pieces with the topmost shape over them. */
  planarRegions?(shapes: RingSet[], minArea: number): { rings: RingSet; top: number }[];
  /** A ring soup (even-odd) as its connected pieces, each an outline with its holes. */
  splitComponents?(rings: RingSet): RingSet[];
  /** The areas the shapes enclose, gaps up to `gap` closed first, each a piece bigger than `minArea`. */
  enclosedRegions?(shapes: RingSet[], gap: number, minArea: number): RingSet[];
  meshRaster?(pts: Float64Array, colors: Float64Array, rows: number, cols: number, w: number, h: number): Uint8Array;
  /** Halftone dots `[channel, cx, cy, ink, …]`. */
  halftoneDots?(rgba: Uint8Array, w: number, h: number, mode: number, radius: number, angles: Float64Array): Float32Array;
  hardMask?(rgba: Uint8Array): void;
  /** The Image panel's adjustments, in place (`FX_ORDER` in paint/imagefx.ts), and Pixelate. */
  imageFx?(rgba: Uint8Array, w: number, h: number, fx: Float64Array): void;
  pixelate?(rgba: Uint8Array, w: number, h: number, block: number): void;
  /** Metaball's blended outlines: `[edge count, (ax, ay, bx, by) × count, …]` and `[ox, oy, h, gw, gh, k, reach, round]`. */
  metaballOutline?(bodies: Float64Array, grid: Float64Array): RingSet;
  /** Trace Bitmap's pixel-edge outlines of a mask. */
  maskRings?(mask: Uint8Array, w: number, h: number): RingSet;
  /**
   * Trace Bitmap (wasm-geometry/src/trace.rs): RGBA → colored layers of fitted Bézier outlines, bottom first.
   * `params`: `[mode, threshold, edge, scans, invert, speckle, cornerDeg, smooth, stack, removeBg, edgeBg, ignoreR, ignoreG, ignoreB, blur]`.
   */
  traceBitmap?(rgba: Uint8Array, w: number, h: number, params: Float64Array): { color: [number, number, number]; d: import('../model/types').PathData }[];
  /** Fitted outlines of `field > iso` (sampled at pixel centers): sub-pixel contours, corners, Schneider curves. */
  traceField?(field: Float32Array, w: number, h: number, iso: number, cornerDeg: number, smooth: number, speckle: number): import('../model/types').PathData;
  /** Sprite packing: `[sheetW, sheetH, x, y, …]`. */
  packRects?(sizes: Float64Array, maxW: number, pad: number): Float64Array;
}

// ───────────── flat encoding shared with Rust ─────────────
export function encodeRings(rs: RingSet): Float64Array {
  let len = 1;
  for (const r of rs) len += 1 + r.length * 2;
  const out = new Float64Array(len);
  let i = 0;
  out[i++] = rs.length;
  for (const r of rs) { out[i++] = r.length; for (const p of r) { out[i++] = p.x; out[i++] = p.y; } }
  return out;
}
export function decodeRings(buf: ArrayLike<number>): RingSet {
  const out: RingSet = [];
  let i = 0;
  const n = buf[i++] ?? 0;
  for (let r = 0; r < n; r++) {
    const m = buf[i++];
    const ring: Vec[] = [];
    for (let k = 0; k < m; k++) { ring.push({ x: buf[i], y: buf[i + 1] }); i += 2; }
    out.push(ring);
  }
  return out;
}

// ───────────── JS engine (polygon-clipping) ─────────────
// The package ships a default export at runtime but declares named exports; support both.
const polygonClipping = ((pcNs as unknown as { default?: typeof pcNs }).default ?? pcNs) as typeof pcNs;
const toPC = (r: Vec[]): PCRing => r.map((p) => [p.x, p.y] as [number, number]);
const fromMP = (mp: MultiPolygon): RingSet => {
  const out: RingSet = [];
  for (const poly of mp) for (const ring of poly) {
    const pts = ring.map(([x, y]) => ({ x, y }));
    if (pts.length > 1) { const a = pts[0], b = pts[pts.length - 1]; if (a.x === b.x && a.y === b.y) pts.pop(); }
    if (pts.length >= 3) out.push(pts);
  }
  return out;
};

function safe(fn: () => MultiPolygon, fallback: MultiPolygon): MultiPolygon {
  try { return fn(); } catch (e) { console.warn('[boolean] degenerate geometry', e); return fallback; }
}

/** Ring soup → valid multipolygon. Nonzero: rings processed by area, same-winding unions, opposite subtracts. */
function normalizeJS(rs: RingSet, rule: FillRuleCode): MultiPolygon {
  const rings = rs.filter((r) => r.length >= 3 && Math.abs(polygonArea(r)) > 1e-9);
  if (!rings.length) return [];
  if (rule === 1) {
    const polys: Polygon[] = rings.map((r) => [toPC(r)]);
    if (polys.length === 1) return safe(() => polygonClipping.union(polys[0]), []);
    return safe(() => polygonClipping.xor(polys[0], ...polys.slice(1)), []);
  }
  const sorted = [...rings].sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
  const dominant = Math.sign(polygonArea(sorted[0]));
  let acc: MultiPolygon = safe(() => polygonClipping.union([toPC(sorted[0])]), []);
  for (let i = 1; i < sorted.length; i++) {
    const p: Polygon = [toPC(sorted[i])];
    const prev = acc;
    acc = Math.sign(polygonArea(sorted[i])) === dominant ? safe(() => polygonClipping.union(prev, p), prev) : safe(() => polygonClipping.difference(prev, p), prev);
  }
  return acc;
}

function circle(c: Vec, r: number, n: number): PCRing {
  const out: PCRing = [];
  // Half a step off the axes, and a hair larger, so disc points never land exactly on the edge strips' corners
  // (exact touching points make the sweep line fail).
  const rr = r / Math.cos(Math.PI / n);
  for (let i = 0; i < n; i++) { const a = ((i + 0.5) / n) * Math.PI * 2; out.push([c.x + Math.cos(a) * rr, c.y + Math.sin(a) * rr]); }
  return out;
}

/** Minkowski-style buffer: original ± (edge rectangles ∪ vertex discs). Robust for any polygon. */
function offsetJS(rs: RingSet, rule: FillRuleCode, d: number): MultiPolygon {
  const base = normalizeJS(rs, rule);
  if (!d || !base.length) return base;
  const r = Math.abs(d);
  // Enough sides that the round corners stay within ~0.05 px of a true circle (fewer read as bumps and swelling).
  const segs = Math.max(8, Math.min(72, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.05 / r)))));
  const pieces: Polygon[] = [];
  for (const poly of base) for (const raw of poly) {
    // Without the closing duplicate point (identical discs make the sweep line fail).
    const ring = raw.length > 1 && raw[0][0] === raw[raw.length - 1][0] && raw[0][1] === raw[raw.length - 1][1] ? raw.slice(0, -1) : raw;
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % n];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 1e-9) continue;
      const nx = (-(by - ay) / len) * r, ny = ((bx - ax) / len) * r;
      pieces.push([[[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]]);
      pieces.push([circle({ x: ax, y: ay }, r, segs)]);
    }
  }
  if (!pieces.length) return base;
  const band = safe(() => polygonClipping.union(pieces[0], ...pieces.slice(1)), []);
  return d > 0 ? safe(() => polygonClipping.union(base, band), base) : safe(() => polygonClipping.difference(base, band), base);
}

function rdp(pts: Vec[], tol: number): Vec[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const a = pts[s], b = pts[e];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    let max = -1, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const p = pts[i];
      const dd = len < 1e-12 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
      if (dd > max) { max = dd; idx = i; }
    }
    if (max > tol && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Closed-ring RDP: split at the farthest point from vertex 0 so both halves are open polylines. */
export function simplifyClosedJS(ring: Vec[], tol: number): Vec[] {
  if (ring.length < 4) return ring;
  let far = 0, fd = -1;
  for (let i = 1; i < ring.length; i++) { const d = Math.hypot(ring[i].x - ring[0].x, ring[i].y - ring[0].y); if (d > fd) { fd = d; far = i; } }
  const a = rdp(ring.slice(0, far + 1), tol);
  const b = rdp([...ring.slice(far), ring[0]], tol);
  return [...a, ...b.slice(1, -1)];
}

/** Pixelfix-style edge bleed: every fully transparent pixel takes the average color of its nearest opaque neighbors. */
export function alphaBleedJS(px: Uint8ClampedArray | Uint8Array, w: number, h: number) {
  const n = w * h;
  const filled = new Uint8Array(n);
  let frontier: number[] = [];
  for (let i = 0; i < n; i++) if (px[i * 4 + 3] > 0) filled[i] = 1;
  for (let i = 0; i < n; i++) {
    if (filled[i]) continue;
    const x = i % w, y = (i / w) | 0;
    if ((x > 0 && filled[i - 1]) || (x < w - 1 && filled[i + 1]) || (y > 0 && filled[i - w]) || (y < h - 1 && filled[i + w])) frontier.push(i);
  }
  const queued = new Uint8Array(n);
  for (const i of frontier) queued[i] = 1;
  while (frontier.length) {
    const next: number[] = [];
    const colors: [number, number, number, number][] = [];
    for (const i of frontier) {
      const x = i % w, y = (i / w) | 0;
      let r = 0, g = 0, b = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (!filled[j]) continue;
        r += px[j * 4]; g += px[j * 4 + 1]; b += px[j * 4 + 2]; c++;
      }
      colors.push([i, r, g, b].map((v, k) => (k === 0 ? v : c ? Math.round(v / c) : 0)) as [number, number, number, number]);
    }
    for (const [i, r, g, b] of colors) { px[i * 4] = r; px[i * 4 + 1] = g; px[i * 4 + 2] = b; filled[i] = 1; }
    for (const i of frontier) {
      const x = i % w, y = (i / w) | 0;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) if (j >= 0 && !filled[j] && !queued[j]) { queued[j] = 1; next.push(j); }
    }
    frontier = next;
  }
}

export const jsEngine: GeometryEngine = {
  name: 'js',
  normalize: (a, rule) => fromMP(normalizeJS(a, rule)),
  boolean(op, a, aRule, b, bRule) {
    const A = normalizeJS(a, aRule), B = normalizeJS(b, bRule);
    if (!A.length && op !== 'union' && op !== 'exclude') return [];
    const fn = { union: polygonClipping.union, subtract: polygonClipping.difference, intersect: polygonClipping.intersection, exclude: polygonClipping.xor }[op];
    if (!B.length) return op === 'intersect' ? [] : fromMP(A);
    if (!A.length) return op === 'subtract' ? [] : fromMP(B);
    return fromMP(safe(() => fn(A, B), A));
  },
  offset: (a, rule, d) => fromMP(offsetJS(a, rule, d)),
  simplify: simplifyClosedJS,
  alphaBleed: alphaBleedJS,
};

// ───────────── active engine (WASM when available) ─────────────
let active: GeometryEngine = jsEngine;
export const engine = () => active;
export function setEngine(e: GeometryEngine) { active = e; }
