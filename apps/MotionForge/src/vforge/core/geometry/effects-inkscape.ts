// Copied from VectorForge (src/core/geometry/effects-inkscape.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// More of Inkscape's Path Effects (src/live_effects): Stitch Sub-Paths, Interpolate Sub-Paths, Rotate Copies, Mirror
// Symmetry, Knot, Von Koch, Construct Grid, Ruler, Show Handles, Bounding Box, BSpline, Simplify, Interpolate Points,
// Extrude, Gears, Circle by 3 Points, Circle by Center and Radius, Ellipse by 5 Points and Ellipse from Points.
// Each takes the path (after the effects above it) and gives a new one; the settings are Inkscape's.
import type { Anchor, PathData, SubPath } from '../model/types';
import type { Vec } from '../math/matrix';
import { flattenPath, pathBounds } from './path';
import { fitRing } from './fit';
import { engine } from './boolean';
import { at, plainSub, rng, tracks, trackOf, type Track } from './effects-core';

const A = (p: Vec): Anchor => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y });
const line = (a: Vec, b: Vec): SubPath => ({ closed: false, nodes: [A(a), A(b)] });
const mapPath = (d: PathData, f: (p: Vec) => Vec): PathData => d.map((sp) => ({
  closed: sp.closed,
  nodes: sp.nodes.map((n) => { const p = f(n), i = f({ x: n.ix, y: n.iy }), o = f({ x: n.ox, y: n.oy }); return { ...n, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }),
}));
const reversed = (sp: SubPath): SubPath => ({ closed: sp.closed, nodes: [...sp.nodes].reverse().map((n) => ({ ...n, ix: n.ox, iy: n.oy, ox: n.ix, oy: n.iy })) });
/** The nodes of a path, in order, across its subpaths. */
const nodesOf = (d: PathData): Vec[] => d.flatMap((sp) => sp.nodes.map((n) => ({ x: n.x, y: n.y })));

/** An ellipse as four cubic arcs: centre c, conjugate semi-diameters u (t = 0) and v (t = 90°). */
export function ellipseSub(c: Vec, u: Vec, v: Vec): SubPath {
  const k = 0.5522847498;
  const P = (cs: number, sn: number) => ({ x: c.x + u.x * cs + v.x * sn, y: c.y + u.y * cs + v.y * sn });
  const T = (cs: number, sn: number) => ({ x: -u.x * sn + v.x * cs, y: -u.y * sn + v.y * cs });
  const nodes: Anchor[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2, cs = Math.cos(a), sn = Math.sin(a), p = P(cs, sn), t = T(cs, sn);
    nodes.push({ x: p.x, y: p.y, ix: p.x - t.x * k, iy: p.y - t.y * k, ox: p.x + t.x * k, oy: p.y + t.y * k, smooth: true });
  }
  return { closed: true, nodes };
}
const circleSub = (c: Vec, r: number) => ellipseSub(c, { x: r, y: 0 }, { x: 0, y: r });

// ---- Stitch Sub-Paths ------------------------------------------------------------------------------------------

export interface StitchOpts { count: number; startEdge: number; startSpacing: number; endEdge: number; endSpacing: number; scale: number; relative: boolean; seed: number }
/**
 * Stitches between every pair of subpaths (Inkscape's Stitch Sub-Paths): `count` stitches from evenly spaced points
 * on one to the other, each a copy of the stitch path (a straight line unless one is picked) stretched from end to
 * end. The variances jitter the ends across (edge) and along (spacing) the guide paths.
 */
export function stitchSubpaths(d: PathData, o: StitchOpts, stitch?: PathData | null): PathData {
  const ts = tracks(d);
  if (ts.length < 2) return d;
  const r = rng(o.seed);
  // Random in 0…v, centred: Inkscape's RandomParam minus half its value.
  const jitter = (v: number) => (v ? r() * v - v / 2 : 0);
  const shape = stitch?.length ? stitch : [line({ x: 0, y: 0 }, { x: 1, y: 0 })];
  const sb = pathBounds(shape);
  if (!sb || sb.w <= 1e-9) return d;
  const sx = sb.x, sy = sb.y + sb.h / 2, span = sb.w;
  const out: PathData = [], n = Math.max(2, Math.round(o.count));
  for (let i = 0; i < ts.length - 1; i++) for (let j = i + 1; j < ts.length; j++) {
    const ta = ts[i], tb = ts[j], incA = ta.total / (n - 1), incB = tb.total / (n - 1);
    let sa = 0, sbb = 0;
    for (let k = 0; k < n; k++) {
      let s = at(ta, Math.min(ta.total, sa)).p, e = at(tb, Math.min(tb.total, sbb)).p;
      const dx0 = e.x - s.x, dy0 = e.y - s.y;
      if (o.startEdge) { const f = jitter(o.startEdge); s = { x: s.x + f * dx0, y: s.y + f * dy0 }; }
      if (o.endEdge) { const f = jitter(o.endEdge); e = { x: e.x + f * (e.x - s.x), y: e.y + f * (e.y - s.y) }; }
      const dx = e.x - s.x, dy = e.y - s.y, L = Math.hypot(dx, dy);
      if (L > 1e-6) {
        const sy2 = o.relative ? (L / span) * o.scale : o.scale;
        // x along the stitch (the stitch path's width maps onto start → end), y across it.
        const ax = dx / span, ay = dy / span, nx = (-dy / L) * sy2, ny = (dx / L) * sy2;
        out.push(...mapPath(shape, (p) => { const u = p.x - sx, v = p.y - sy; return { x: s.x + ax * u + nx * v, y: s.y + ay * u + ny * v }; }));
      }
      sa = incA * (k + 1) + incA * jitter(o.startSpacing);
      sbb = incB * (k + 1) + incB * jitter(o.endSpacing);
    }
  }
  return out;
}

// ---- Interpolate Sub-Paths -------------------------------------------------------------------------------------

/** Points along a track at equal steps (n points; a closed track doesn't repeat its start). */
function resampleN(t: Track, n: number): Vec[] {
  const out: Vec[] = [], k = t.closed ? n : n - 1;
  for (let i = 0; i < n; i++) out.push(at({ ...t, closed: false }, (t.total * i) / Math.max(1, k)).p);
  return out;
}
/**
 * Inkscape's Interpolate Sub-Paths: `steps` shapes from the first subpath to the second (both ends included), each
 * a blend of the two, their centres moving along a straight line from the first's to the second's.
 */
export function interpolateSubpaths(d: PathData, steps: number): PathData {
  const ts = tracks(d);
  if (ts.length < 2 || steps < 2) return d;
  const a = ts[0], b = ts[1], closed = a.closed && b.closed;
  const n = Math.max(16, Math.min(600, Math.ceil(Math.max(a.total, b.total) / 2)));
  const pa = resampleN(a, n), pb = resampleN(b, n);
  // A closed pair starts where they're closest, so the blend doesn't twist.
  if (closed) {
    const ca = centroid(pa), cb = centroid(pb);
    let best = 0, bd = Infinity;
    for (let s = 0; s < n; s++) {
      let dd = 0;
      for (let i = 0; i < n; i += Math.max(1, n >> 5)) { const p = pa[i], q = pb[(i + s) % n]; dd += Math.hypot(p.x - ca.x - q.x + cb.x, p.y - ca.y - q.y + cb.y); }
      if (dd < bd) { bd = dd; best = s; }
    }
    pb.push(...pb.splice(0, best));
  }
  const out: PathData = [];
  for (let s = 0; s < steps; s++) {
    const f = s / (steps - 1);
    if (f === 0) { out.push(d[0]); continue; }
    if (f === 1) { out.push(d[1]); continue; }
    const pts = pa.map((p, i) => ({ x: p.x + (pb[i].x - p.x) * f, y: p.y + (pb[i].y - p.y) * f }));
    out.push(fitRing(pts, closed, 0.2));
  }
  return out;
}
function centroid(p: Vec[]): Vec { let x = 0, y = 0; for (const q of p) { x += q.x; y += q.y; } return { x: x / (p.length || 1), y: y / (p.length || 1) }; }

// ---- Rotate Copies / Mirror Symmetry ----------------------------------------------------------------------------

const rotAbout = (c: Vec, a: number) => { const cs = Math.cos(a), sn = Math.sin(a); return (p: Vec) => ({ x: c.x + (p.x - c.x) * cs - (p.y - c.y) * sn, y: c.y + (p.x - c.x) * sn + (p.y - c.y) * cs }); };
/** Reflection in the line through c at angle a. */
const mirrorIn = (c: Vec, a: number) => { const cs = Math.cos(2 * a), sn = Math.sin(2 * a); return (p: Vec) => { const x = p.x - c.x, y = p.y - c.y; return { x: c.x + x * cs + y * sn, y: c.y + x * sn - y * cs }; }; };

/** The copies' closed parts melted into one outline (each copy keeps its own holes; open parts stay as they are). */
function fuse(copies: PathData[]): PathData {
  const e = engine();
  let acc: Vec[][] = [];
  const open: PathData = [];
  for (const c of copies) {
    open.push(...c.filter((sp) => !sp.closed));
    const rings = flattenPath(c.filter((sp) => sp.closed), 0.1).map((r) => r.pts).filter((r) => r.length >= 3);
    if (rings.length) acc = e.boolean('union', acc, 0, e.normalize(rings, 1), 0);
  }
  return [...acc.filter((r) => r.length >= 3).map((r) => fitRing(e.simplify(r, 0.02), true, 0.2)), ...open];
}

export interface RotateOpts { copies: number; start: number; angle: number; ox: number; oy: number; mirror: boolean; fuse: boolean }
/** Inkscape's Rotate Copies (normal mode): copies turned about the origin (the box centre, moved by ox, oy). */
export function rotateCopies(d: PathData, o: RotateOpts): PathData {
  const b = pathBounds(d);
  if (!b) return d;
  const c = { x: b.x + b.w / 2 + o.ox, y: b.y + b.h / 2 + o.oy };
  const parts: PathData[] = [], n = Math.max(1, Math.round(o.copies));
  for (let i = 0; i < n; i++) {
    // Copy i is turned by i × the angle; with Mirror copies every other one is instead the mirror image in the line
    // halfway between it and the original (the start angle sets where that first line points).
    const mirror = o.mirror && i % 2 === 1;
    const f = mirror ? mirrorIn(c, ((o.start + (o.angle * i) / 2) * Math.PI) / 180) : rotAbout(c, (o.angle * i * Math.PI) / 180);
    const part = mapPath(d, f);
    parts.push(mirror ? part.map(reversed) : part);
  }
  return o.fuse ? fuse(parts) : parts.flat();
}

export type MirrorAxis = 'vertical' | 'horizontal' | 'free';
export interface MirrorOpts { axis: MirrorAxis; angle: number; offset: number; fuse: boolean; discard: boolean; opposite: boolean }
/** Inkscape's Mirror Symmetry: the path and its mirror image in a line through the box centre (moved by offset). */
export function mirrorSymmetry(d: PathData, o: MirrorOpts): PathData {
  const b = pathBounds(d);
  if (!b) return d;
  // (A horizontal line points left, so a positive offset moves it down, and a vertical one right.)
  const a = o.axis === 'vertical' ? Math.PI / 2 : o.axis === 'horizontal' ? Math.PI : (o.angle * Math.PI) / 180;
  // The offset moves the line across itself.
  const c = { x: b.x + b.w / 2 + Math.sin(a) * o.offset, y: b.y + b.h / 2 - Math.cos(a) * o.offset };
  const m = mirrorIn(c, a);
  if (!o.fuse) {
    const img = mapPath(d, m).map(reversed);
    return o.discard ? img : [...d, ...img];
  }
  // Fuse: keep the side of the line the shape is on (or the other side), and join it with its mirror image.
  const e = engine(), side = (p: Vec) => (p.x - c.x) * Math.sin(a) - (p.y - c.y) * Math.cos(a);
  const R = Math.hypot(b.w, b.h) * 4 + Math.abs(o.offset) * 4 + 10;
  const dir = { x: Math.cos(a), y: Math.sin(a) }, nrm = { x: Math.sin(a), y: -Math.cos(a) };
  const half = (s: number): Vec[] => [
    { x: c.x - dir.x * R, y: c.y - dir.y * R }, { x: c.x + dir.x * R, y: c.y + dir.y * R },
    { x: c.x + dir.x * R + nrm.x * R * s, y: c.y + dir.y * R + nrm.y * R * s }, { x: c.x - dir.x * R + nrm.x * R * s, y: c.y - dir.y * R + nrm.y * R * s }];
  const pts = flattenPath(d, 0.1).flatMap((r) => r.pts);
  const mean = pts.reduce((s, p) => s + side(p), 0) / (pts.length || 1);
  const keep = (mean >= 0 ? 1 : -1) * (o.opposite ? -1 : 1);
  const closed = flattenPath(d.filter((sp) => sp.closed), 0.1).map((r) => r.pts).filter((r) => r.length >= 3);
  const kept = e.boolean('intersect', closed, 1, [half(keep)], 1);
  const both = e.boolean('union', kept, 1, kept.map((r) => r.map(m)), 1);
  const open = d.filter((sp) => !sp.closed);
  return [...both.filter((r) => r.length >= 3).map((r) => fitRing(e.simplify(r, 0.02), true, 0.2)), ...open, ...mapPath(open, m).map(reversed)];
}

// ---- Knot ------------------------------------------------------------------------------------------------------

export interface KnotOpts { gap: number; both: boolean; swap: boolean }
/**
 * Inkscape's Knot: wherever the path crosses itself (or another of its subpaths), the strand passing under is cut
 * by the gap. Going along the path, the crossings alternate over and under, like a woven knot.
 */
export function knot(d: PathData, o: KnotOpts): PathData {
  const ts = flattenPath(d, 0.1).filter((r) => r.pts.length > 1).map((r) => trackOf(r.pts, r.closed));
  if (!ts.length || o.gap <= 0) return d;
  interface Hit { t: number; s: number; id: number; sin: number }
  const hits: Hit[] = [];
  let id = 0;
  // Segment bounding boxes for a quick reject.
  const segs = ts.flatMap((t, ti) => t.pts.slice(0, -1).map((p, i) => { const q = t.pts[i + 1]; return { ti, i, p, q, x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), y0: Math.min(p.y, q.y), y1: Math.max(p.y, q.y) }; }));
  if (segs.length > 20000) return d;
  segs.sort((a, b) => a.x0 - b.x0);
  for (let a = 0; a < segs.length; a++) {
    const A1 = segs[a];
    for (let b = a + 1; b < segs.length && segs[b].x0 <= A1.x1; b++) {
      const B = segs[b];
      if (B.y0 > A1.y1 || B.y1 < A1.y0) continue;
      // Neighbouring segments of one track share an end: not a crossing.
      if (A1.ti === B.ti) {
        const n = ts[A1.ti].pts.length - 1, di = Math.abs(A1.i - B.i);
        if (di <= 1 || (ts[A1.ti].closed && di === n - 1)) continue;
      }
      const rx = A1.q.x - A1.p.x, ry = A1.q.y - A1.p.y, sx = B.q.x - B.p.x, sy = B.q.y - B.p.y;
      const den = rx * sy - ry * sx;
      if (Math.abs(den) < 1e-12) continue;
      const u = ((B.p.x - A1.p.x) * sy - (B.p.y - A1.p.y) * sx) / den, v = ((B.p.x - A1.p.x) * ry - (B.p.y - A1.p.y) * rx) / den;
      if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
      const ta = ts[A1.ti], tb = ts[B.ti];
      const la = ta.len[A1.i] + u * (ta.len[A1.i + 1] - ta.len[A1.i]), lb = tb.len[B.i] + v * (tb.len[B.i + 1] - tb.len[B.i]);
      const sin = Math.abs(den) / (Math.hypot(rx, ry) * Math.hypot(sx, sy));
      hits.push({ t: A1.ti, s: la, id, sin }, { t: B.ti, s: lb, id, sin });
      id++;
    }
  }
  if (!hits.length) return d;
  // Over / under alternate along the path.
  hits.sort((a, b) => a.t - b.t || a.s - b.s);
  const under = new Set<Hit>(), seen = new Map<number, Hit>();
  let flip = o.swap;
  for (const h of hits) {
    const first = seen.get(h.id);
    if (!first) { seen.set(h.id, h); if (flip) under.add(h); flip = !flip; continue; }
    if (o.both || !under.has(first)) under.add(h);
  }
  const out: PathData = [];
  ts.forEach((t, ti) => {
    // The hidden stretches (crossing at a shallow angle hides more of the strand).
    const cuts = hits.filter((h) => h.t === ti && under.has(h)).map((h) => { const r = Math.min(o.gap * 4, o.gap / 2 / Math.max(0.15, h.sin)); return [h.s - r, h.s + r]; });
    let ivs: [number, number][] = [];
    for (const [a, b] of cuts) {
      if (t.closed) {
        if (a < 0) { ivs.push([a + t.total, t.total], [0, b]); continue; }
        if (b > t.total) { ivs.push([a, t.total], [0, b - t.total]); continue; }
      }
      ivs.push([Math.max(0, a), Math.min(t.total, b)]);
    }
    ivs.sort((x, y) => x[0] - y[0]);
    const merged: [number, number][] = [];
    for (const iv of ivs) { const l = merged[merged.length - 1]; if (l && iv[0] <= l[1]) l[1] = Math.max(l[1], iv[1]); else merged.push([...iv]); }
    ivs = merged;
    if (!ivs.length) { out.push(fitRing(t.closed ? t.pts.slice(0, -1) : t.pts, t.closed, 0.1)); return; }
    const keep: [number, number][] = [];
    let s = 0;
    for (const [a, b] of ivs) { if (a > s) keep.push([s, a]); s = Math.max(s, b); }
    if (s < t.total) keep.push([s, t.total]);
    // A closed path: the piece through its start is one piece.
    if (t.closed && keep.length > 1 && keep[0][0] === 0 && keep[keep.length - 1][1] === t.total) {
      const last = keep.pop()!; keep[0] = [last[0], keep[0][1] + t.total];
    }
    for (const [a, b] of keep) out.push(fitRing(piece(t, a, b), false, 0.1));
  });
  return out;
}
/** The polyline of a track between two lengths (b may run past the end of a closed track). */
function piece(t: Track, a: number, b: number): Vec[] {
  const pts: Vec[] = [at(t, a).p];
  const T = t.total;
  for (let k = 0; k < 2; k++) {
    for (let i = 1; i < t.len.length - 1; i++) { const s = t.len[i] + k * T; if (s > a && s < b) pts.push(t.pts[i]); }
  }
  pts.push(at(t, b > T ? b - T : b).p);
  return pts;
}

// ---- Von Koch ----------------------------------------------------------------------------------------------------

export type KochPreset = 'koch' | 'cantor' | 'levy' | 'sierpinski' | 'tree';
/** Generators on the reference segment (0,0)→(1,0): each segment is one of the iterated transforms. */
const KOCH: Record<KochPreset, [Vec, Vec][]> = {
  koch: [[{ x: 0, y: 0 }, { x: 1 / 3, y: 0 }], [{ x: 1 / 3, y: 0 }, { x: 0.5, y: -Math.sqrt(3) / 6 }], [{ x: 0.5, y: -Math.sqrt(3) / 6 }, { x: 2 / 3, y: 0 }], [{ x: 2 / 3, y: 0 }, { x: 1, y: 0 }]],
  // Inkscape's default generator: M0,0 L30,0 M0,10 L10,10 M20,10 L30,10 (the first is the reference).
  cantor: [[{ x: 0, y: 1 / 3 }, { x: 1 / 3, y: 1 / 3 }], [{ x: 2 / 3, y: 1 / 3 }, { x: 1, y: 1 / 3 }]],
  levy: [[{ x: 0, y: 0 }, { x: 0.5, y: -0.5 }], [{ x: 0.5, y: -0.5 }, { x: 1, y: 0 }]],
  sierpinski: [[{ x: 0, y: 0 }, { x: 0.5, y: 0 }], [{ x: 0.5, y: 0 }, { x: 1, y: 0 }], [{ x: 0.25, y: -Math.sqrt(3) / 4 }, { x: 0.75, y: -Math.sqrt(3) / 4 }]],
  tree: [[{ x: 0, y: 0 }, { x: 0.5, y: 0 }], [{ x: 0.5, y: 0 }, { x: 0.5 + 0.35 * Math.cos(-0.6), y: 0.35 * Math.sin(-0.6) }], [{ x: 0.5, y: 0 }, { x: 0.5 + 0.35 * Math.cos(0.6), y: 0.35 * Math.sin(0.6) }]],
};
export interface KochOpts { generations: number; preset: KochPreset; drawAll: boolean }
/**
 * Inkscape's Von Koch: each segment of the generator is a similarity taking the reference segment (the box's
 * horizontal midline, left to right) onto it; the path is copied through every transform, again and again. A
 * picked generator object uses its own straight segments, against its own box's midline.
 */
export function vonKoch(d: PathData, o: KochOpts, generator?: PathData | null): PathData {
  const b = pathBounds(d);
  if (!b || b.w <= 1e-9) return d;
  let gens: [Vec, Vec][];
  let ref: [Vec, Vec];
  if (generator?.length) {
    const gb = pathBounds(generator);
    if (!gb || gb.w <= 1e-9) return d;
    ref = [{ x: gb.x, y: gb.y + gb.h / 2 }, { x: gb.x + gb.w, y: gb.y + gb.h / 2 }];
    gens = generator.flatMap((sp) => sp.nodes.slice(1).map((n, i) => [{ x: sp.nodes[i].x, y: sp.nodes[i].y }, { x: n.x, y: n.y }] as [Vec, Vec]).concat(sp.closed && sp.nodes.length > 2 ? [[{ x: sp.nodes[sp.nodes.length - 1].x, y: sp.nodes[sp.nodes.length - 1].y }, { x: sp.nodes[0].x, y: sp.nodes[0].y }]] : []));
    // Put the generator on the path's own reference segment.
    const k = b.w / gb.w;
    const toPath = (p: Vec) => ({ x: b.x + (p.x - ref[0].x) * k, y: b.y + b.h / 2 + (p.y - ref[0].y) * k });
    gens = gens.map(([p, q]) => [toPath(p), toPath(q)]);
  } else {
    gens = KOCH[o.preset].map(([p, q]) => [{ x: b.x + p.x * b.w, y: b.y + b.h / 2 + p.y * b.w }, { x: b.x + q.x * b.w, y: b.y + b.h / 2 + q.y * b.w }]);
  }
  ref = [{ x: b.x, y: b.y + b.h / 2 }, { x: b.x + b.w, y: b.y + b.h / 2 }];
  // Similarity z → p + (q − p)/(r1 − r0) · (z − r0), in complex numbers.
  const rx = ref[1].x - ref[0].x, ry = ref[1].y - ref[0].y, rr = rx * rx + ry * ry;
  const maps = gens.filter(([p, q]) => Math.hypot(q.x - p.x, q.y - p.y) > 1e-9).map(([p, q]) => {
    const qx = q.x - p.x, qy = q.y - p.y, ar = (qx * rx + qy * ry) / rr, ai = (qy * rx - qx * ry) / rr;
    return (z: Vec) => { const x = z.x - ref[0].x, y = z.y - ref[0].y; return { x: p.x + ar * x - ai * y, y: p.y + ai * x + ar * y }; };
  });
  if (!maps.length) return d;
  const nodes = d.reduce((s, sp) => s + sp.nodes.length, 0);
  // Keep it drawable: stop before the copies run into the hundreds of thousands of nodes.
  let gN = Math.max(0, Math.round(o.generations));
  while (gN > 0 && nodes * Math.pow(maps.length, gN) > 60000) gN--;
  const out: PathData = o.drawAll ? [...d] : [];
  let cur = d;
  for (let g = 0; g < gN; g++) {
    cur = maps.flatMap((f) => mapPath(cur, f));
    if (o.drawAll || g === gN - 1) out.push(...cur);
  }
  return out.length ? out : d;
}

// ---- Construct Grid / Ruler / Show Handles / Bounding Box --------------------------------------------------------

/** Inkscape's Construct Grid: the first three nodes are a corner (the middle one) and its two sides. */
export function constructGrid(d: PathData, nx: number, ny: number): PathData {
  const p = nodesOf(d);
  if (p.length < 3) return d;
  const o = p[1], a = { x: p[0].x - o.x, y: p[0].y - o.y }, b = { x: p[2].x - o.x, y: p[2].y - o.y };
  const out: PathData = [];
  for (let i = 0; i <= nx; i++) { const s = { x: o.x + b.x * i, y: o.y + b.y * i }; out.push(line(s, { x: s.x + a.x * ny, y: s.y + a.y * ny })); }
  for (let j = 0; j <= ny; j++) { const s = { x: o.x + a.x * j, y: o.y + a.y * j }; out.push(line(s, { x: s.x + b.x * nx, y: s.y + b.y * nx })); }
  return out;
}

export type RulerSide = 'left' | 'right' | 'both';
export type RulerBorder = 'none' | 'start' | 'end' | 'both';
export interface RulerOpts { distance: number; major: number; minor: number; steps: number; side: RulerSide; offset: number; shift: number; angle: number; border: RulerBorder }
/** Inkscape's Ruler: the path with marks every `distance` along it, every `steps`th one long. */
export function ruler(d: PathData, o: RulerOpts): PathData {
  const out: PathData = [...d];
  const dist = Math.max(0.5, o.distance), steps = Math.max(1, Math.round(o.steps));
  const ang = (o.angle * Math.PI) / 180, cs = Math.cos(ang), sn = Math.sin(ang);
  const mark = (t: Track, s: number, len: number) => {
    const q = at({ ...t, closed: false }, s);
    // Turned left of the direction of travel, then by the mark angle.
    const nx = -q.ty * cs - q.tx * sn, ny = q.tx * cs - q.ty * sn;
    const a = o.side === 'right' ? 0 : len, b2 = o.side === 'left' ? 0 : len;
    out.push(line({ x: q.p.x + nx * a, y: q.p.y + ny * a }, { x: q.p.x - nx * b2, y: q.p.y - ny * b2 }));
  };
  for (const t of tracks(d)) {
    if (t.total / dist > 5000) continue;
    let i = 0;
    for (let s = o.offset; s <= t.total + 1e-6; s += dist, i++) if (s >= 0) mark(t, s, (i + o.shift) % steps === 0 ? o.major : o.minor);
    if (o.border === 'start' || o.border === 'both') mark(t, 0, o.major);
    if (o.border === 'end' || o.border === 'both') mark(t, t.total, o.major);
  }
  return out;
}

export interface HandlesOpts { nodes: boolean; handles: boolean; path: boolean; size: number }
/** Inkscape's Show Handles: the path drawn with its nodes (squares, circles for smooth ones) and handles. */
export function showHandles(d: PathData, o: HandlesOpts): PathData {
  const out: PathData = o.path ? [...d] : [];
  const s = Math.max(0.1, o.size) / 2;
  const square = (p: Vec): SubPath => plainSub([{ x: p.x - s, y: p.y - s }, { x: p.x + s, y: p.y - s }, { x: p.x + s, y: p.y + s }, { x: p.x - s, y: p.y + s }], true);
  const diamond = (p: Vec): SubPath => plainSub([{ x: p.x, y: p.y - s * 1.3 }, { x: p.x + s * 1.3, y: p.y }, { x: p.x, y: p.y + s * 1.3 }, { x: p.x - s * 1.3, y: p.y }], true);
  for (const sp of d) sp.nodes.forEach((n, i) => {
    if (o.handles) for (const h of [{ x: n.ix, y: n.iy, on: sp.closed || i > 0 }, { x: n.ox, y: n.oy, on: sp.closed || i < sp.nodes.length - 1 }]) {
      if (!h.on || Math.hypot(h.x - n.x, h.y - n.y) < 1e-6) continue;
      out.push(line(n, h), circleSub(h, s * 0.8));
    }
    if (o.nodes) out.push(n.smooth ? diamond(n) : square(n));
  });
  return out;
}

/** Inkscape's Bounding Box: the path's box. */
export function boundingBox(d: PathData): PathData {
  const b = pathBounds(d);
  if (!b) return d;
  return [plainSub([{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }], true)];
}

// ---- BSpline / Simplify / Interpolate Points ----------------------------------------------------------------------

/**
 * Inkscape's BSpline: the nodes become control points. Each segment's handles sit `weight` of the way along it
 * (a third: a uniform cubic B-spline), and each in-between node moves to the middle of its two handles.
 */
export function bspline(d: PathData, weight: number): PathData {
  const w = Math.max(0, Math.min(0.5, weight));
  return d.map((sp) => {
    const n = sp.nodes.length;
    if (n < 2) return sp;
    const P = sp.nodes.map((q) => ({ x: q.x, y: q.y }));
    const seg = sp.closed ? n : n - 1;
    const outH: Vec[] = [], inH: Vec[] = [];
    for (let i = 0; i < seg; i++) {
      const a = P[i], b = P[(i + 1) % n];
      outH[i] = { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w };
      inH[(i + 1) % n] = { x: b.x + (a.x - b.x) * w, y: b.y + (a.y - b.y) * w };
    }
    const nodes: Anchor[] = P.map((p, i) => {
      const hi = inH[i], ho = outH[i];
      const ends = !sp.closed && (i === 0 || i === n - 1);
      const c = !ends && hi && ho ? { x: (hi.x + ho.x) / 2, y: (hi.y + ho.y) / 2 } : p;
      return { x: c.x, y: c.y, ix: hi?.x ?? c.x, iy: hi?.y ?? c.y, ox: ho?.x ?? c.x, oy: ho?.y ?? c.y, smooth: !ends };
    });
    return { closed: sp.closed, nodes };
  });
}

/** Inkscape's Simplify: the path refitted with fewer nodes (threshold like Inkscape's, × the path's size). */
export function simplifyPath(d: PathData, threshold: number, repeats: number): PathData {
  const b = pathBounds(d);
  if (!b) return d;
  const size = Math.max(b.w, b.h), tol = Math.max(0.01, (threshold / 1000) * size);
  let out = d;
  for (let r = 0; r < Math.max(1, Math.round(repeats)); r++) out = flattenPath(out, Math.min(0.25, tol / 4)).filter((q) => q.pts.length > 1).map((q) => fitRing(q.pts, q.closed, tol, 60));
  return out;
}

/** Inkscape's Interpolate Points: a smooth curve through the nodes (centripetal Catmull-Rom). */
export function interpolatePoints(d: PathData): PathData {
  return d.map((sp) => {
    const P = sp.nodes.map((q) => ({ x: q.x, y: q.y })), n = P.length;
    if (n < 3) return { closed: sp.closed, nodes: sp.nodes.map((q) => A(q)) };
    // Open ends: a mirrored point beyond each end, so the end segments curve like the rest.
    const get = (i: number): Vec => {
      if (sp.closed) return P[((i % n) + n) % n];
      if (i < 0) return { x: 2 * P[0].x - P[1].x, y: 2 * P[0].y - P[1].y };
      if (i > n - 1) return { x: 2 * P[n - 1].x - P[n - 2].x, y: 2 * P[n - 1].y - P[n - 2].y };
      return P[i];
    };
    const nodes: Anchor[] = P.map((p) => ({ ...A(p), smooth: true }));
    const segs = sp.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
      const d1 = Math.sqrt(Math.hypot(p1.x - p0.x, p1.y - p0.y)) || 1e-9, d2 = Math.sqrt(Math.hypot(p2.x - p1.x, p2.y - p1.y)) || 1e-9, d3 = Math.sqrt(Math.hypot(p3.x - p2.x, p3.y - p2.y)) || 1e-9;
      // The Bézier handles of the centripetal Catmull-Rom segment p1 → p2.
      const b1 = (k: 'x' | 'y') => (d1 * d1 * p2[k] - d2 * d2 * p0[k] + (2 * d1 * d1 + 3 * d1 * d2 + d2 * d2) * p1[k]) / (3 * d1 * (d1 + d2));
      const b2 = (k: 'x' | 'y') => (d3 * d3 * p1[k] - d2 * d2 * p3[k] + (2 * d3 * d3 + 3 * d3 * d2 + d2 * d2) * p2[k]) / (3 * d3 * (d3 + d2));
      const a = nodes[i], z = nodes[(i + 1) % n];
      a.ox = b1('x'); a.oy = b1('y'); z.ix = b2('x'); z.iy = b2('y');
    }
    if (!sp.closed) { nodes[0].smooth = false; nodes[n - 1].smooth = false; }
    return { closed: sp.closed, nodes };
  });
}

// ---- Extrude -------------------------------------------------------------------------------------------------------

/**
 * Inkscape's Extrude: the path, a copy moved by (dx, dy), and lines joining them where the outline turns parallel to
 * the direction (its silhouette) and at the ends of open parts.
 */
export function extrude(d: PathData, dx: number, dy: number): PathData {
  const L = Math.hypot(dx, dy);
  if (L < 1e-9) return d;
  const out: PathData = [...d, ...mapPath(d, (p) => ({ x: p.x + dx, y: p.y + dy }))];
  const join = (p: Vec) => out.push(line(p, { x: p.x + dx, y: p.y + dy }));
  for (const r of flattenPath(d, 0.05)) {
    const pts = r.pts, n = pts.length;
    if (n < 2) continue;
    if (!r.closed) { join(pts[0]); join(pts[n - 1]); }
    // Where the cross product of the tangent with the direction changes sign.
    const cr = (i: number) => { const a = pts[i], b = pts[(i + 1) % n]; return (b.x - a.x) * dy - (b.y - a.y) * dx; };
    const m = r.closed ? n : n - 1;
    for (let i = 1; i <= m - (r.closed ? 0 : 1); i++) {
      const c0 = cr((i - 1 + n) % n), c1 = cr(i % n);
      if ((c0 > 0 && c1 < 0) || (c0 < 0 && c1 > 0)) join(pts[i % n]);
    }
  }
  return out;
}

// ---- Gears -------------------------------------------------------------------------------------------------------

/** One involute gear (Inkscape's Gear class): centre, angle, teeth, module, pressure angle. */
class Gear {
  centre: Vec = { x: 0, y: 0 };
  angle = 0;
  constructor(public teeth: number, public module: number, public phi: number) {}
  get pitchR() { return (this.teeth * this.module) / Math.PI / 2; }
  set pitchR(R: number) { this.module = (2 * Math.PI * R) / this.teeth; }
  get baseR() { return this.pitchR * Math.cos(this.phi); }
  get addendum() { return (this.pitchR * 2) / this.teeth; }
  get rootR() { return this.pitchR - this.addendum; }
  get outerR() { return this.pitchR + this.addendum; }
  private swath(R: number) { return R <= this.baseR ? 0 : Math.sqrt(R * R - this.baseR * this.baseR) / this.baseR; }
  private intersect(R: number) { return R <= this.baseR ? 0 : Math.sqrt(R * R - this.baseR * this.baseR) / this.baseR - Math.acos(this.baseR / R); }
  private inv(a: number): Vec { const c = Math.cos(a), s = Math.sin(a), rb = this.baseR; return { x: this.centre.x + rb * (c + a * s), y: this.centre.y + rb * (s - a * c) }; }
  private arc(a: number, R: number): Vec { return { x: this.centre.x + R * Math.cos(a), y: this.centre.y + R * Math.sin(a) }; }
  outline(): Vec[] {
    const N = this.teeth, thick = Math.PI / N, rot = 2 * thick;
    const invAdv = this.intersect(this.outerR) - this.intersect(this.rootR);
    const tipAdv = thick - 2 * (this.intersect(this.outerR) - this.intersect(this.pitchR));
    const rootAdv = rot - tipAdv - 2 * invAdv;
    const sw = this.swath(this.outerR), t0 = this.swath(this.rootR) / (sw || 1);
    const pts: Vec[] = [], K = 6;
    for (let i = 0; i < N; i++) {
      let cur = this.angle - (0.5 * tipAdv + invAdv) + i * rot;
      for (let k = 0; k <= K; k++) { const f = t0 + (1 - t0) * (k / K); pts.push(rotP(this.inv(sw * f), this.centre, cur)); }
      cur += invAdv;
      for (let k = 1; k <= K; k++) pts.push(this.arc(cur + tipAdv * (k / K), this.outerR));
      cur += tipAdv + invAdv;
      for (let k = 0; k <= K; k++) { const f = 1 - (1 - t0) * (k / K); pts.push(rotP(this.inv(-sw * f), this.centre, cur)); }
      if (this.baseR > this.rootR) { const l = pts[pts.length - 1], dd = Math.hypot(l.x - this.centre.x, l.y - this.centre.y) || 1; pts.push({ x: this.centre.x + (l.x - this.centre.x) / dd * this.rootR, y: this.centre.y + (l.y - this.centre.y) / dd * this.rootR }); }
      for (let k = 1; k <= K; k++) pts.push(this.arc(cur + rootAdv * (k / K), this.rootR));
      if (this.baseR > this.rootR) pts.push(this.arc(cur + rootAdv, this.baseR));
    }
    return pts;
  }
  spawn(p: Vec): Gear {
    const R = Math.hypot(p.x - this.centre.x, p.y - this.centre.y) - this.pitchR;
    const N = Math.max(3, Math.floor((R / this.pitchR) * this.teeth));
    const g = new Gear(N, this.module, this.phi);
    g.centre = p;
    const a = Math.atan2(p.y - this.centre.y, p.x - this.centre.x);
    let na = 0;
    if (N % 2 === 0) na -= Math.PI / N;
    na -= this.angle * (this.pitchR / g.pitchR);
    na += a * (this.pitchR / g.pitchR);
    g.angle = na + a;
    return g;
  }
}
/** The involute is drawn about the centre at angle 0; this turns it to angle a. */
function rotP(p: Vec, c: Vec, a: number): Vec { const x = p.x - c.x, y = p.y - c.y, cs = Math.cos(a), sn = Math.sin(a); return { x: c.x + x * cs - y * sn, y: c.y + x * sn + y * cs }; }

export interface GearOpts { teeth: number; phi: number; minRadius: number }
/**
 * Inkscape's Gears: the second node is the first gear's centre (the first node sets its angle), the third sets its
 * radius, and each node after that is the centre of a gear meshing with the one before.
 */
export function gears(d: PathData, o: GearOpts): PathData {
  const p = nodesOf(d.slice(0, 1));
  if (p.length < 3) return d;
  const g0 = new Gear(Math.max(3, Math.round(o.teeth)), 200, (Math.max(1, Math.min(60, o.phi)) * Math.PI) / 180);
  g0.centre = p[1];
  g0.angle = Math.atan2(p[0].y - p[1].y, p[0].x - p[1].x);
  g0.pitchR = Math.max(o.minRadius, Math.hypot(p[2].x - p[1].x, p[2].y - p[1].y));
  const out: PathData = [plainSub(g0.outline(), true)];
  let g = g0;
  for (let i = 3; i < p.length; i++) {
    if (Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y) < 1e-6) continue;
    if (Math.hypot(p[i].x - g.centre.x, p[i].y - g.centre.y) <= g.pitchR * 1.05) continue;
    g = g.spawn(p[i]);
    if (g.teeth > 2000) break;
    out.push(plainSub(g.outline(), true));
  }
  return out;
}

// ---- Circles and ellipses ----------------------------------------------------------------------------------------

/** Inkscape's Circle by 3 Points: the circle through the first three nodes. */
export function circle3(d: PathData): PathData {
  const p = nodesOf(d);
  if (p.length < 3) return d;
  const c = circumcentre(p[0], p[1], p[2]);
  return c ? [circleSub(c, Math.hypot(p[0].x - c.x, p[0].y - c.y))] : d;
}
function circumcentre(a: Vec, b: Vec, c: Vec): Vec | null {
  const D = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(D) < 1e-12) return null;
  const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
  return { x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / D, y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / D };
}
/** Inkscape's Circle (by center and radius): the first node is the centre, the last is on the circle. */
export function circleRadius(d: PathData): PathData {
  const p = nodesOf(d);
  if (p.length < 2) return d;
  const c = p[0], q = p[p.length - 1];
  return [circleSub(c, Math.hypot(q.x - c.x, q.y - c.y))];
}

/** Solve a small linear system (Gaussian elimination with pivoting). */
function solve(M: number[][], v: number[]): number[] | null {
  const n = v.length, a = M.map((r, i) => [...r, v[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-12) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c] / a[c][c]; for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k]; }
  }
  return a.map((r, i) => r[n] / r[i]);
}
/** Least squares: the x minimising |Mx − v| (normal equations). */
function lsq(rows: number[][], rhs: number[]): number[] | null {
  const n = rows[0].length, N = Array.from({ length: n }, () => new Array(n).fill(0)), b = new Array(n).fill(0);
  rows.forEach((r, k) => { for (let i = 0; i < n; i++) { b[i] += r[i] * rhs[k]; for (let j = 0; j < n; j++) N[i][j] += r[i] * r[j]; } });
  return solve(N, b);
}
/** The ellipse a conic Ax² + Bxy + Cy² + Dx + Ey + F = 0 draws, as a centre and two semi-axes (null if not one). */
function conicEllipse(A1: number, B: number, C: number, D: number, E: number, F: number): SubPath | null {
  const det = 4 * A1 * C - B * B;
  if (det <= 1e-15) return null;
  const cx = (B * E - 2 * C * D) / det, cy = (B * D - 2 * A1 * E) / det;
  const F0 = A1 * cx * cx + B * cx * cy + C * cy * cy + D * cx + E * cy + F;
  const th = 0.5 * Math.atan2(B, A1 - C), cs = Math.cos(th), sn = Math.sin(th);
  const a2 = A1 * cs * cs + B * cs * sn + C * sn * sn, c2 = A1 * sn * sn - B * cs * sn + C * cs * cs;
  const ra = -F0 / a2, rb = -F0 / c2;
  if (!(ra > 0 && rb > 0)) return null;
  const r1 = Math.sqrt(ra), r2 = Math.sqrt(rb);
  return ellipseSub({ x: cx, y: cy }, { x: cs * r1, y: sn * r1 }, { x: -sn * r2, y: cs * r2 });
}
/** Inkscape's Ellipse by 5 Points: the ellipse through the first five nodes. */
export function ellipse5(d: PathData): PathData {
  const p = nodesOf(d);
  if (p.length < 5) return d;
  const e = fitConic(p.slice(0, 5));
  return e ? [e] : d;
}
/** A conic through (or nearest to) the points, with A + C = 1. */
function fitConic(p: Vec[]): SubPath | null {
  const c = centroid(p), q = p.map((v) => ({ x: v.x - c.x, y: v.y - c.y }));
  const s = Math.max(...q.map((v) => Math.hypot(v.x, v.y))) || 1;
  const r = q.map((v) => ({ x: v.x / s, y: v.y / s }));
  // (1 − C)x² + Bxy + Cy² + Dx + Ey + F = 0 → C(y² − x²) + Bxy + Dx + Ey + F = −x²
  const sol = lsq(r.map((v) => [v.y * v.y - v.x * v.x, v.x * v.y, v.x, v.y, 1]), r.map((v) => -v.x * v.x));
  if (!sol) return null;
  const [C, B, D, E, F] = sol;
  const e = conicEllipse(1 - C, B, C, D, E, F);
  return e ? mapPath([e], (v) => ({ x: c.x + v.x * s, y: c.y + v.y * s }))[0] : null;
}

export type EllipseMethod = 'auto' | 'circle' | 'steiner' | 'inellipse';
/**
 * Inkscape's Ellipse from Points: Auto fits a circle to 2–4 nodes and an ellipse to five or more; Force circle
 * always fits a circle; Steiner (in)ellipse is the ellipse through (inside) the triangle of the first three nodes.
 */
export function ellipseFromPoints(d: PathData, method: EllipseMethod, keepSource: boolean): PathData {
  const p = nodesOf(d);
  const res = (e: SubPath | null) => (e ? (keepSource ? [...d, e] : [e]) : d);
  if (method === 'steiner' || method === 'inellipse') {
    if (p.length < 3) return d;
    const g = centroid(p.slice(0, 3)), k = method === 'inellipse' ? 0.5 : 1;
    const u = { x: (p[2].x - g.x) * k, y: (p[2].y - g.y) * k }, v = { x: ((p[0].x - p[1].x) / Math.sqrt(3)) * k, y: ((p[0].y - p[1].y) / Math.sqrt(3)) * k };
    return res(ellipseSub(g, u, v));
  }
  if (p.length < 2) return d;
  if (p.length === 2) { const c = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 }; return res(circleSub(c, Math.hypot(p[0].x - c.x, p[0].y - c.y))); }
  if (method === 'auto' && p.length >= 5) return res(fitConic(p));
  // Circle: x² + y² + Dx + Ey + F = 0 by least squares.
  const sol = lsq(p.map((v) => [v.x, v.y, 1]), p.map((v) => -(v.x * v.x + v.y * v.y)));
  if (!sol) return d;
  const c = { x: -sol[0] / 2, y: -sol[1] / 2 }, r2 = c.x * c.x + c.y * c.y - sol[2];
  return r2 > 0 ? res(circleSub(c, Math.sqrt(r2))) : d;
}
