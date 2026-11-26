// Inkscape's Path Effects (LPE), live and stackable on paths and shapes: Power Stroke, Taper Stroke, Pattern Along
// Path, Bend and Roughen. The node keeps its own outline (the Node tool edits that); what you see is the outline run
// through the effects in order. Object to Path bakes them.
import type { PathData, SubPath, Anchor } from '../model/types';
import type { Vec } from '../math/matrix';
import { flattenPath, pathBounds } from './path';
import { densify, fitRing } from './fit';
import { flatGrid, warpPath } from './envelope';
import type { Mat } from '../math/matrix';

export type EffectKind = 'powerstroke' | 'taper' | 'pattern' | 'bend' | 'roughen' | 'envelope';
export interface PathEffect {
  id: string;
  kind: EffectKind;
  on: boolean;
  /** powerstroke / taper: width; powerstroke: widths at start, middle and end (fractions of width). */
  width?: number; w0?: number; w1?: number; w2?: number;
  /** taper: how much of the length tapers at each end (0…0.5); smooth 0…1. */
  start?: number; end?: number; smooth?: number;
  /** pattern along path: the object drawn along this path, its height scale, spacing, repeated or stretched. */
  source?: string; scale?: number; spacing?: number; repeat?: boolean; normal?: number;
  /** bend: −100…100, the direction (horizontal: bends left/right edges up/down). */
  amount?: number; vertical?: boolean;
  /** roughen: displacement and segment length (px), seed. */
  amp?: number; seg?: number; seed?: number;
  /** envelope (live Envelope Warp): `D` takes the node's own points to the patch's u, v; `grid` is the 4 × 4 patch
   *  in the node's own coordinates. Made and edited by the Envelope Warp tool. */
  env?: { D: number[]; grid: Vec[] };
  /** Set when adding a stroke effect moved the stroke color to the fill; undone on removal. */
  swapped?: boolean;
}

export const EFFECTS: [EffectKind, string, string][] = [
  ['powerstroke', 'Power Stroke', 'A filled stroke whose width changes along the path'],
  ['taper', 'Taper Stroke', 'A filled stroke with pointed ends'],
  ['pattern', 'Pattern Along Path', 'Draws another object along this path'],
  ['bend', 'Bend', 'Curves the shape like an arc'],
  ['roughen', 'Roughen', 'Makes the outline rough and hand-drawn'],
  ['envelope', 'Envelope Warp', 'Bends the object through a 4 × 4 mesh (edit it with the Envelope Warp tool)'],
];
/** Effects the Add menu offers (an envelope is made with its tool). */
export const ADDABLE = EFFECTS.filter((e) => e[0] !== 'envelope');

export function defaultEffect(kind: EffectKind, id: string, strokeWidth: number): PathEffect {
  const w = Math.max(6, strokeWidth * 3);
  switch (kind) {
    case 'powerstroke': return { id, kind, on: true, width: w, w0: 0.3, w1: 1, w2: 0.3, smooth: 0.5 };
    case 'taper': return { id, kind, on: true, width: w, start: 0.2, end: 0.2, smooth: 0.5 };
    case 'pattern': return { id, kind, on: true, scale: 1, spacing: 0, repeat: false, normal: 0 };
    case 'bend': return { id, kind, on: true, amount: 40, vertical: false };
    case 'roughen': return { id, kind, on: true, amp: 3, seg: 6, seed: 1 };
    case 'envelope': return { id, kind, on: true, env: { D: [1, 0, 0, 1, 0, 0], grid: flatGrid({ x: 0, y: 0, w: 1, h: 1 }) } };
  }
}

/** A polyline with its running length, for walking along a path. */
interface Track { pts: Vec[]; len: number[]; total: number; closed: boolean }
function tracks(d: PathData): Track[] {
  return flattenPath(d, 0.1).filter((r) => r.pts.length > 1).map((r) => {
    const pts = r.closed ? [...r.pts, r.pts[0]] : r.pts;
    const len = [0];
    for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    return { pts, len, total: len[len.length - 1], closed: r.closed };
  });
}
/** Point and unit tangent at length s along a track. */
function at(t: Track, s: number): { p: Vec; tx: number; ty: number } {
  s = Math.max(0, Math.min(t.total, s));
  let lo = 0, hi = t.len.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (t.len[m] < s) lo = m; else hi = m; }
  const a = t.pts[lo], b = t.pts[hi], L = t.len[hi] - t.len[lo] || 1, k = (s - t.len[lo]) / L;
  const dx = b.x - a.x, dy = b.y - a.y, dl = Math.hypot(dx, dy) || 1;
  return { p: { x: a.x + dx * k, y: a.y + dy * k }, tx: dx / dl, ty: dy / dl };
}

const poly = (pts: Vec[], closed: boolean, smooth: number): SubPath =>
  smooth > 0 ? fitRing(pts, closed, 0.15 + smooth * 0.6, 20 + smooth * 100) : { closed, nodes: pts.map((p) => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y })) };

/** A variable-width stroke turned into a filled outline; width(f) for f = 0…1 along each subpath. */
function variableStroke(d: PathData, width: (f: number) => number, smooth: number): PathData {
  const out: PathData = [];
  for (const t of tracks(d)) {
    const n = Math.max(8, Math.min(600, Math.ceil(t.total / 2)));
    const L: Vec[] = [], R: Vec[] = [];
    for (let i = 0; i <= n; i++) {
      const s = (t.total * i) / n, q = at(t, s), w = Math.max(0, width(i / n)) / 2;
      L.push({ x: q.p.x - q.ty * w, y: q.p.y + q.tx * w });
      R.push({ x: q.p.x + q.ty * w, y: q.p.y - q.tx * w });
    }
    if (t.closed) { out.push(poly(L, true, smooth), poly(R.reverse(), true, smooth)); continue; }
    out.push(poly([...L, ...R.reverse()], true, smooth));
  }
  return out;
}

const smoothstep = (x: number) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };

/** Seeded random numbers, so a roughened outline doesn't change on every redraw. */
function rng(seed: number) { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

/** Run one effect. `pattern` gives the source object's outline (in this node's space) for Pattern Along Path. */
export function runEffect(d: PathData, e: PathEffect, pattern?: PathData | null): PathData {
  if (!e.on || !d.length) return d;
  switch (e.kind) {
    case 'envelope': return e.env ? warpPath(d, e.env.D as Mat, e.env.grid) : d;
    case 'powerstroke': {
      const W = e.width ?? 6, a = e.w0 ?? 0.3, b = e.w1 ?? 1, c = e.w2 ?? 0.3;
      // A smooth curve through the three widths.
      return variableStroke(d, (f) => W * (f < 0.5 ? a + (b - a) * smoothstep(f * 2) : b + (c - b) * smoothstep((f - 0.5) * 2)), e.smooth ?? 0.5);
    }
    case 'taper': {
      const W = e.width ?? 6, s0 = Math.max(0.001, e.start ?? 0.2), s1 = Math.max(0.001, e.end ?? 0.2);
      return variableStroke(d, (f) => W * Math.min(1, smoothstep(f / s0), smoothstep((1 - f) / s1)), e.smooth ?? 0.5);
    }
    case 'roughen': {
      const amp = e.amp ?? 3, seg = Math.max(1, e.seg ?? 6), r = rng(e.seed ?? 1);
      return tracks(d).map((t) => {
        const n = Math.max(3, Math.round(t.total / seg)), pts: Vec[] = [];
        for (let i = 0; i < (t.closed ? n : n + 1); i++) {
          const q = at(t, (t.total * i) / n), k = (r() - 0.5) * 2 * amp, j = (r() - 0.5) * amp;
          pts.push({ x: q.p.x - q.ty * k + q.tx * j, y: q.p.y + q.tx * k + q.ty * j });
        }
        return { closed: t.closed, nodes: pts.map((p) => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y })) };
      });
    }
    case 'bend': {
      const b = pathBounds(d);
      if (!b || !(e.amount ?? 0)) return d;
      const v = !!e.vertical, span = v ? b.h : b.w, k = ((e.amount ?? 0) / 100) * Math.PI;
      if (span <= 0) return d;
      // Wrap the shape around an arc of angle k: the long axis becomes the arc, the other axis its radius.
      const R = span / k, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const map = (x: number, y: number): Vec => {
        const u = v ? y - cy : x - cx, w = v ? x - cx : y - cy;
        const a = u / R, rr = R - w;
        const px = rr * Math.sin(a), py = R - rr * Math.cos(a);
        return v ? { x: cx - py, y: cy + px } : { x: cx + px, y: cy + py - 0 };
      };
      const step = Math.max(1, span / 120);
      return flattenPath(d, 0.15).map((r) => poly(densify(r.pts, r.closed, step).map((p) => map(p.x, p.y)), r.closed, 0.2));
    }
    case 'pattern': {
      if (!pattern?.length) return d;
      const pb = pathBounds(pattern);
      if (!pb || pb.w <= 0) return d;
      const sc = e.scale ?? 1, gap = e.spacing ?? 0, rings = flattenPath(pattern, 0.1);
      const out: PathData = [];
      for (const t of tracks(d)) {
        const copies = e.repeat ? Math.max(1, Math.floor((t.total + gap) / (pb.w + gap))) : 1;
        const unit = e.repeat ? (t.total - gap * (copies - 1)) / copies : t.total;
        for (let c = 0; c < copies; c++) {
          const s0 = c * (unit + gap);
          for (const r of rings) {
            const pts = densify(r.pts, r.closed, Math.max(0.5, pb.w / 80)).map((p) => {
              const q = at(t, s0 + ((p.x - pb.x) / pb.w) * unit), off = (p.y - (pb.y + pb.h / 2)) * sc + (e.normal ?? 0);
              return { x: q.p.x - q.ty * off, y: q.p.y + q.tx * off };
            });
            out.push(poly(pts, r.closed, 0.25));
          }
        }
      }
      return out;
    }
  }
}

export function runEffects(d: PathData, list: PathEffect[] | undefined, pattern: (id: string) => PathData | null): PathData {
  let out = d;
  for (const e of list ?? []) out = runEffect(out, e, e.kind === 'pattern' && e.source ? pattern(e.source) : null);
  return out;
}

export const plainAnchor = (p: Vec): Anchor => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y });
