// Copied from VectorForge (src/core/paint/fxshapes.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Geometry effects ported from VectorCraft (crates/effects/src/distort.rs, stylize.rs, doc/src/live/warp.rs):
// Pucker & Bloat, Tweak, Twist, Zig Zag, Round Corners and the 15 Warp styles. Each takes an outline in the node's
// own coordinates and returns the changed outline; they are used as fill / stroke effects (Appearance).
import type { Anchor, PathData, SubPath } from '../model/types';
import type { Vec } from '../math/matrix';
import { flattenPath, pathBounds } from '../geometry/path';
import { densify, fitRing } from '../geometry/fit';

type Box = { x: number; y: number; w: number; h: number };
const KAPPA = 0.5522847498;
const lerp = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const hasOut = (a: Anchor) => a.ox !== a.x || a.oy !== a.y;
const hasIn = (a: Anchor) => a.ix !== a.x || a.iy !== a.y;

/** Seeded noise in −1…1 for (seed, key, channel): the same object always gets the same shake. */
function noise(seed: number, key: number, c: number, k: number): number {
  let s = (seed * 374761393 + key * 668265263 + c * 2246822519 + k * 3266489917) >>> 0;
  s = Math.imul(s ^ (s >>> 15), 2246822519) >>> 0; s = Math.imul(s ^ (s >>> 13), 3266489917) >>> 0; s = (s ^ (s >>> 16)) >>> 0;
  return (s / 4294967295) * 2 - 1;
}

/** The cubic of segment i of a subpath (lines get handles at a third). */
function segCubic(sp: SubPath, i: number): [Vec, Vec, Vec, Vec] {
  const a = sp.nodes[i], b = sp.nodes[(i + 1) % sp.nodes.length];
  const p0 = { x: a.x, y: a.y }, p3 = { x: b.x, y: b.y };
  if (!hasOut(a) && !hasIn(b)) return [p0, lerp(p0, p3, 1 / 3), lerp(p0, p3, 2 / 3), p3];
  return [p0, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, p3];
}
const segCount = (sp: SubPath) => (sp.closed ? sp.nodes.length : Math.max(0, sp.nodes.length - 1));
function evalCubic(c: [Vec, Vec, Vec, Vec], t: number): Vec {
  const m = 1 - t, a = m * m * m, b = 3 * m * m * t, d = 3 * m * t * t, e = t * t * t;
  return { x: a * c[0].x + b * c[1].x + d * c[2].x + e * c[3].x, y: a * c[0].y + b * c[1].y + d * c[2].y + e * c[3].y };
}
function derivCubic(c: [Vec, Vec, Vec, Vec], t: number): Vec {
  const m = 1 - t;
  const x = 3 * m * m * (c[1].x - c[0].x) + 6 * m * t * (c[2].x - c[1].x) + 3 * t * t * (c[3].x - c[2].x);
  const y = 3 * m * m * (c[1].y - c[0].y) + 6 * m * t * (c[2].y - c[1].y) + 3 * t * t * (c[3].y - c[2].y);
  if (Math.hypot(x, y) < 1e-9) { const dx = c[3].x - c[0].x, dy = c[3].y - c[0].y; return { x: dx, y: dy }; }
  return { x, y };
}
/** Lengths along a cubic at 64 samples, for spacing points by length. */
function arcTable(c: [Vec, Vec, Vec, Vec]): { ts: number[]; ls: number[] } {
  const ts = [0], ls = [0];
  let prev = c[0];
  for (let i = 1; i <= 64; i++) { const t = i / 64, p = evalCubic(c, t); ls.push(ls[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y)); ts.push(t); prev = p; }
  return { ts, ls };
}
function tAtLength(tab: { ts: number[]; ls: number[] }, s: number): number {
  const { ts, ls } = tab;
  let i = 1;
  while (i < ls.length - 1 && ls[i] < s) i++;
  const span = ls[i] - ls[i - 1] || 1;
  return ts[i - 1] + ((s - ls[i - 1]) / span) * (ts[i] - ts[i - 1]);
}
const plain = (p: Vec): Anchor => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y });

/** Run a point map over the outline: flattened, with points close enough that curves bend smoothly, then refit. */
function mapNonlinear(d: PathData, piece: number, f: (p: Vec) => Vec): PathData {
  return flattenPath(d, 0.1).filter((r) => r.pts.length > 1).map((r) => {
    const pts = densify(r.pts, r.closed, Math.max(0.5, piece)).map(f);
    return fitRing(pts, r.closed, 0.15, 30);
  });
}

/** Pucker & Bloat: anchors toward (bloat) or away from (pucker) the middle, handles the other way. −200…200 %. */
export function puckerBloat(d: PathData, b: Box, amount: number): PathData {
  const a = Math.max(-200, Math.min(200, amount)) / 100;
  if (!a) return d;
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  return d.map((sp) => {
    const n = sp.nodes.length, out = sp.nodes.map((x) => ({ ...x }));
    for (let i = 0; i < segCount(sp); i++) { const cub = segCubic(sp, i), j = (i + 1) % n; out[i].ox = cub[1].x; out[i].oy = cub[1].y; out[j].ix = cub[2].x; out[j].iy = cub[2].y; }
    return {
      ...sp, nodes: out.map((an) => {
        const p = lerp(an, c, a * 0.5), hi = lerp({ x: an.ix, y: an.iy }, c, -a * 0.5), ho = lerp({ x: an.ox, y: an.oy }, c, -a * 0.5);
        return { x: p.x, y: p.y, ix: hi.x, iy: hi.y, ox: ho.x, oy: ho.y };
      }),
    };
  });
}

/** Tweak: every anchor (and its handles) shaken by up to h / v (px, or % of the size when relative). */
export function tweak(d: PathData, b: Box, o: { h: number; v: number; relative: boolean; anchors: boolean; handles: boolean; seed: number }): PathData {
  const ah = o.relative ? (o.h / 100) * b.w : o.h, av = o.relative ? (o.v / 100) * b.h : o.v;
  return d.map((sp, si) => ({
    ...sp, nodes: sp.nodes.map((an, ai) => {
      const key = si * 65536 + ai, D = (c: number) => ({ x: ah * noise(o.seed, key, c, 1), y: av * noise(o.seed, key, c, 2) });
      let { x, y, ix, iy, ox, oy } = an;
      const hadIn = hasIn(an), hadOut = hasOut(an);
      if (o.anchors) { const p = D(0); x += p.x; y += p.y; ix += p.x; iy += p.y; ox += p.x; oy += p.y; }
      if (o.handles) { if (hadIn) { const p = D(1); ix += p.x; iy += p.y; } if (hadOut) { const p = D(2); ox += p.x; oy += p.y; } }
      return { x, y, ix, iy, ox, oy };
    }),
  }));
}

/** Twist: a turn that is strongest in the middle and fades to nothing at the bounding circle (°, clockwise). */
export function twist(d: PathData, b: Box, angle: number): PathData {
  const ang = (Math.max(-3600, Math.min(3600, angle)) * Math.PI) / 180;
  if (!ang) return d;
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }, r = Math.hypot(b.w, b.h) / 2 || 1;
  const f = (q: Vec): Vec => {
    const dx = q.x - c.x, dy = q.y - c.y, a = ang * Math.max(0, 1 - Math.hypot(dx, dy) / r);
    if (!a) return q;
    const s = Math.sin(a), co = Math.cos(a);
    return { x: c.x + dx * co - dy * s, y: c.y + dx * s + dy * co };
  };
  return mapNonlinear(d, Math.min(r / 8, r / (1 + Math.abs(ang) * 2)), f);
}

/** Zig Zag: `ridges` points per segment, spaced by length and pushed alternately out and in; corners or waves. */
export function zigZag(d: PathData, size: number, ridges: number, smooth: boolean): PathData {
  const R = Math.max(0, Math.min(100, Math.round(ridges)));
  const out: PathData = [];
  for (const sp of d) {
    const segs = segCount(sp);
    if (!segs) { out.push(sp); continue; }
    const pts: { p: Vec; dir: Vec; gi: number; go: number }[] = [];
    const cubs = Array.from({ length: segs }, (_, i) => segCubic(sp, i)), tabs = cubs.map(arcTable);
    const lens = tabs.map((t) => t.ls[t.ls.length - 1]);
    const nrm = (v: Vec): Vec => { const l = Math.hypot(v.x, v.y) || 1; return { x: -v.y / l, y: v.x / l }; };
    let k = 0;
    for (let i = 0; i < segs; i++) {
      const c = cubs[i], step = lens[i] / (R + 1);
      for (let j = 0; j <= R; j++) {
        const t = j ? tAtLength(tabs[i], (j / (R + 1)) * lens[i]) : 0;
        let n = nrm(derivCubic(c, t)), gi = step;
        if (j === 0) {
          const pi = i > 0 ? i - 1 : sp.closed ? segs - 1 : -1;
          gi = pi >= 0 ? lens[pi] / (R + 1) : 0;
          if (pi >= 0) { const m = nrm(derivCubic(cubs[pi], 1)), sx = n.x + m.x, sy = n.y + m.y, l = Math.hypot(sx, sy); if (l > 1e-9) n = { x: sx / l, y: sy / l }; }
        }
        const sign = k % 2 === 0 ? 1 : -1, p = evalCubic(c, t);
        pts.push({ p: { x: p.x + n.x * size * sign, y: p.y + n.y * size * sign }, dir: { x: -n.y, y: n.x }, gi, go: step });
        k++;
      }
    }
    if (!sp.closed) {
      const c = cubs[segs - 1], n = nrm(derivCubic(c, 1)), sign = k % 2 === 0 ? 1 : -1;
      pts.push({ p: { x: c[3].x + n.x * size * sign, y: c[3].y + n.y * size * sign }, dir: { x: -n.y, y: n.x }, gi: lens[segs - 1] / (R + 1), go: 0 });
    }
    // Smooth: every peak and valley a smooth point, handles along the path a third of the way to the next ridge.
    out.push({ closed: sp.closed, nodes: pts.map((q) => smooth ? { x: q.p.x, y: q.p.y, ix: q.p.x - q.dir.x * q.gi / 3, iy: q.p.y - q.dir.y * q.gi / 3, ox: q.p.x + q.dir.x * q.go / 3, oy: q.p.y + q.dir.y * q.go / 3, smooth: true } : plain(q.p)) });
  }
  return out;
}

/** Round Corners: every sharp corner without handles becomes a round arc of `radius` (px). */
export function roundCorners(d: PathData, radius: number): PathData {
  if (!(radius > 0)) return d;
  return d.map((sp) => {
    const n = sp.nodes.length;
    if (n < 3 && (n !== 2 || sp.closed)) return sp;
    const out: Anchor[] = [];
    for (let i = 0; i < n; i++) {
      const a = sp.nodes[i], interior = sp.closed || (i > 0 && i + 1 < n);
      if (!interior || hasIn(a) || hasOut(a)) { out.push(a); continue; }
      const prev = sp.nodes[(i + n - 1) % n], next = sp.nodes[(i + 1) % n];
      const tp = hasOut(prev) ? { x: prev.ox, y: prev.oy } : prev, tn = hasIn(next) ? { x: next.ix, y: next.iy } : next;
      const vp = { x: tp.x - a.x, y: tp.y - a.y }, vn = { x: tn.x - a.x, y: tn.y - a.y }, lp = Math.hypot(vp.x, vp.y), ln = Math.hypot(vn.x, vn.y);
      if (lp < 1e-9 || ln < 1e-9) { out.push(a); continue; }
      const up = { x: vp.x / lp, y: vp.y / lp }, un = { x: vn.x / ln, y: vn.y / ln };
      if (up.x * un.x + up.y * un.y < -0.9999) { out.push(a); continue; }
      const dd = Math.min(radius, Math.hypot(prev.x - a.x, prev.y - a.y) / 2, Math.hypot(next.x - a.x, next.y - a.y) / 2);
      const pa = { x: a.x + up.x * dd, y: a.y + up.y * dd }, pb = { x: a.x + un.x * dd, y: a.y + un.y * dd }, k = dd * KAPPA;
      out.push({ x: pa.x, y: pa.y, ix: pa.x, iy: pa.y, ox: pa.x - up.x * k, oy: pa.y - up.y * k });
      out.push({ x: pb.x, y: pb.y, ix: pb.x - un.x * k, iy: pb.y - un.y * k, ox: pb.x, oy: pb.y });
    }
    // Keep the neighbours' handles where a corner was split (an open path's lines stay lines).
    return { ...sp, nodes: out };
  });
}

export type WarpStyle = 'arc' | 'arcLower' | 'arcUpper' | 'arch' | 'bulge' | 'shellLower' | 'shellUpper' | 'flag' | 'wave' | 'fish' | 'rise' | 'fisheye' | 'inflate' | 'squeeze' | 'twist';
export const WARP_STYLES: [WarpStyle, string][] = [
  ['arc', 'Arc'], ['arcLower', 'Arc Lower'], ['arcUpper', 'Arc Upper'], ['arch', 'Arch'], ['bulge', 'Bulge'], ['shellLower', 'Shell Lower'], ['shellUpper', 'Shell Upper'],
  ['flag', 'Flag'], ['wave', 'Wave'], ['fish', 'Fish'], ['rise', 'Rise'], ['fisheye', 'Fisheye'], ['inflate', 'Inflate'], ['squeeze', 'Squeeze'], ['twist', 'Twist'],
];

/** One warp on box coordinates x, y ∈ −1…1 (y down); `b` the bend, dh / dv the distortions (−1…1). */
function warpPoint(style: WarpStyle, b: number, dh: number, dv: number, aspect: number, x: number, y: number): [number, number] {
  const t = (y + 1) / 2, par = 1 - x * x, PI = Math.PI;
  let x2 = x, y2 = y;
  switch (style) {
    case 'arc': {
      if (Math.abs(b) < 1e-6) break;
      const k = aspect > 0 && isFinite(aspect) ? aspect : 1, sweep = Math.abs(b) * PI, r0 = 2 / sweep;
      const yy = (b > 0 ? y : -y) * k, a = x / r0, r = Math.max(0, r0 - yy);
      const ny = (r0 - r * Math.cos(a)) / k;
      x2 = r * Math.sin(a); y2 = b > 0 ? ny : -ny;
      break;
    }
    case 'arcLower': y2 = y + b * par * t; break;
    case 'arcUpper': y2 = y - b * par * (1 - t); break;
    case 'arch': y2 = y - b * par; break;
    case 'bulge': y2 = y + b * par * y; break;
    case 'shellLower': x2 = x * (1 - 0.5 * b * (1 - t)); y2 = y + b * par * t; break;
    case 'shellUpper': x2 = x * (1 - 0.5 * b * t); y2 = y - b * par * (1 - t); break;
    case 'flag': y2 = y + 0.5 * b * Math.sin(PI * x); break;
    case 'wave': x2 = x + 0.1 * b * Math.sin(PI * y); y2 = y + 0.3 * b * Math.sin(2 * PI * x) * (0.5 + 0.5 * t); break;
    case 'fish': y2 = y * (1 + 0.5 * b * Math.sin(0.75 * PI * (x + 1))); break;
    case 'rise': y2 = y - b * ((x + 1) / 2) ** 2 * 2 + b; break;
    case 'fisheye': { const r2 = x * x + y * y, s = r2 < 1 ? 1 + 0.5 * b * (1 - r2) : 1; x2 = x * s; y2 = y * s; break; }
    case 'inflate': x2 = x * (1 + 0.5 * b * (1 - y * y)); y2 = y * (1 + 0.5 * b * par); break;
    case 'squeeze': x2 = x * (1 - 0.5 * b * (1 - y * y)); y2 = y * (1 + 0.3 * b * par); break;
    case 'twist': { const r = Math.hypot(x, y), a = -b * PI * 0.5 * Math.max(0, 1 - r / Math.SQRT2), s = Math.sin(a), c = Math.cos(a); x2 = x * c - y * s; y2 = x * s + y * c; break; }
  }
  if (dh) y2 *= Math.max(0, 1 + dh * x2 * 0.5);
  if (dv) x2 *= Math.max(0, 1 + dv * y2 * 0.5);
  return [x2, y2];
}

/** Warp (Illustrator's Effect › Warp): bend −100…100 %, horizontal / vertical distortion −100…100 %. */
export function warp(d: PathData, b: Box, style: WarpStyle, bend: number, dh: number, dv: number, vertical: boolean): PathData {
  const B = Math.max(-1, Math.min(1, bend / 100)), H = Math.max(-1, Math.min(1, dh / 100)), V = Math.max(-1, Math.min(1, dv / 100));
  if (!B && !H && !V) return d;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, hw = Math.max(1e-9, b.w / 2), hh = Math.max(1e-9, b.h / 2);
  const f = (q: Vec): Vec => {
    const x = (q.x - cx) / hw, y = (q.y - cy) / hh;
    let x2: number, y2: number;
    if (vertical) { const [a, c] = warpPoint(style, B, H, V, hw / hh, y, x); x2 = c; y2 = a; } else [x2, y2] = warpPoint(style, B, H, V, hh / hw, x, y);
    return { x: cx + x2 * hw, y: cy + y2 * hh };
  };
  return mapNonlinear(d, Math.hypot(b.w, b.h) / 60, f);
}

export const boundsOf = (d: PathData): Box | null => pathBounds(d);
