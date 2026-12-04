// Copied from VectorForge (src/core/geometry/effects-strokes.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// The newer Path Effects. From Inkscape: Power Stroke (any number of width points, interpolators and caps), Dashed
// Stroke, Hatches (rough) and Sketch. VectorForge's own: Drape (segments hang between their nodes like chains), Ink
// Pool (the width follows how sharply the path bends) and Braid (strands woven over and under along the path).
import type { PathData, SubPath, WidthPoint } from '../model/types';
import type { Vec } from '../math/matrix';
import { cubicAt, flattenPath } from './path';
import { engine } from './boolean';
import { at, noise1, plainSub, poly, resample, rng, trackOf, tracks, variableStroke, type Cap, type Track } from './effects-core';

// ───────────── Power Stroke ─────────────

export type Interp = 'smooth' | 'ease' | 'linear';
export interface PowerStrokeSpec { width: number; points: WidthPoint[]; interp: Interp; start: Cap; end: Cap; smooth: number }

/** A width curve through knots (t, w), sorted by t; flat before the first and after the last. */
export function interpolate(knots: WidthPoint[], kind: Interp): (t: number) => number {
  const k = [...knots].sort((a, b) => a.t - b.t);
  if (!k.length) return () => 1;
  if (k.length === 1) return () => k[0].w;
  // Catmull-Rom tangents (non-uniform spacing); flat at the two ends.
  const m = k.map((_p, i) => {
    if (kind !== 'smooth' || i === 0 || i === k.length - 1) return 0;
    const a = k[i - 1], b = k[i + 1];
    return (b.w - a.w) / Math.max(1e-9, b.t - a.t);
  });
  return (t) => {
    if (t <= k[0].t) return k[0].w;
    if (t >= k[k.length - 1].t) return k[k.length - 1].w;
    let i = 1;
    while (i < k.length - 1 && t > k[i].t) i++;
    const a = k[i - 1], b = k[i], h = Math.max(1e-9, b.t - a.t), f = (t - a.t) / h;
    if (kind === 'linear') return a.w + (b.w - a.w) * f;
    if (kind === 'ease') return a.w + (b.w - a.w) * (0.5 - Math.cos(f * Math.PI) / 2);
    const f2 = f * f, f3 = f2 * f;
    return Math.max(0, (2 * f3 - 3 * f2 + 1) * a.w + (f3 - 2 * f2 + f) * h * m[i - 1] + (-2 * f3 + 3 * f2) * b.w + (f3 - f2) * h * m[i]);
  };
}

/** Inkscape's Power Stroke: width points along the whole path (0…1 of its length), with caps on open subpaths. */
export function powerStroke(d: PathData, o: PowerStrokeSpec): PathData {
  const G = interpolate(o.points, o.interp);
  return variableStroke(d, (t, fa, fb) => {
    const span = Math.max(1e-9, fb - fa);
    const inner = o.points.filter((p) => p.t > fa + 1e-9 && p.t < fb - 1e-9).map((p) => ({ t: (p.t - fa) / span, w: p.w }));
    let ends: [number, number];
    if (t.closed) { const avg = (G(fa) + G(fb)) / 2; ends = [avg, avg]; }
    else ends = [o.start === 'zero' ? 0 : G(fa), o.end === 'zero' ? 0 : G(fb)];
    const local = interpolate([{ t: 0, w: ends[0] }, ...inner, { t: 1, w: ends[1] }], o.interp);
    return (f) => o.width * local(f);
  }, { smooth: o.smooth, start: o.start, end: o.end });
}

// ───────────── Dashed Stroke ─────────────

export interface DashSpec { count: number; hole: number; perSegment: boolean; halfEnds: boolean; equalize: boolean }

/** Where the dashes of one run are, as [from, to] fractions of its length (Inkscape's Dashed Stroke maths). */
export function dashRanges(n: number, hole: number, half: boolean): [number, number][] {
  n = Math.max(half ? 2 : 1, Math.round(n));
  const holes = n - 1;
  if (holes <= 0) return [[0, 1]];
  const amount = n + holes - (half ? 1 : 0), base = 1 / amount, hf = Math.max(-0.99, Math.min(0.99, hole));
  const global = half ? base * (n - 1) * (1 + hf) : base * n * (1 + hf);
  const dash = global / (half ? n - 1 : n), gap = (1 - global) / holes;
  const out: [number, number][] = [[0, half ? dash / 2 : dash]];
  for (let s = (half ? dash / 2 : dash) + gap; s < 1 - 1e-9; s += dash + gap) out.push([s, Math.min(1, s + dash)]);
  return out;
}

/** Points of a track between two lengths. */
function slice(t: Track, a: number, b: number): Vec[] {
  const out: Vec[] = [at(t, a).p];
  for (let i = 1; i < t.len.length - 1; i++) if (t.len[i] > a && t.len[i] < b) out.push(t.pts[i]);
  const end = at(t, b).p;
  if (Math.hypot(end.x - out[out.length - 1].x, end.y - out[out.length - 1].y) > 1e-9 || out.length < 2) out.push(end);
  return out;
}

/** The runs dashes are laid on: each segment between two nodes, or each whole subpath. */
function runs(d: PathData, perSegment: boolean): { pts: Vec[]; closedRing: boolean; ring: number }[] {
  const out: { pts: Vec[]; closedRing: boolean; ring: number }[] = [];
  d.forEach((sp, ring) => {
    if (sp.nodes.length < 2) return;
    if (!perSegment) { const r = flattenPath([sp], 0.1)[0]; if (r) out.push({ pts: r.closed ? [...r.pts, r.pts[0]] : r.pts, closedRing: sp.closed, ring }); return; }
    const n = sp.nodes.length, segs = sp.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = sp.nodes[i], b = sp.nodes[(i + 1) % n], pts: Vec[] = [];
      const len = Math.hypot(b.x - a.x, b.y - a.y) + Math.hypot(a.ox - a.x, a.oy - a.y) + Math.hypot(b.ix - b.x, b.iy - b.y);
      const k = Math.max(2, Math.min(200, Math.ceil(len / 2)));
      for (let j = 0; j <= k; j++) pts.push(cubicAt(a, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, b, j / k));
      out.push({ pts, closedRing: sp.closed, ring });
    }
  });
  return out;
}

export function dashedStroke(d: PathData, o: DashSpec): PathData {
  const rs = runs(d, o.perSegment).map((r) => ({ ...r, t: trackOf(r.pts, false) })).filter((r) => r.t.total > 1e-9);
  // Equalize: every run gets about as many dashes as fit at the shortest run's dash length.
  const shortest = Math.min(...rs.map((r) => r.t.total));
  const pieces: { pts: Vec[]; ring: number; first: boolean; last: boolean }[] = [];
  for (let ri = 0; ri < rs.length; ri++) {
    const r = rs[ri], n = o.equalize && o.perSegment ? Math.max(o.halfEnds ? 2 : 1, Math.round((r.t.total / shortest) * o.count)) : o.count;
    const rr = dashRanges(n, o.hole, o.halfEnds);
    rr.forEach(([a, b], i) => {
      if (b - a <= 1e-6) return;
      pieces.push({ pts: slice(r.t, a * r.t.total, b * r.t.total), ring: r.ring, first: i === 0 && a <= 1e-9, last: i === rr.length - 1 && b >= 1 - 1e-9 });
    });
  }
  // A dash that runs through a node joins the dash on the next segment (and, closed, the last joins the first).
  const out: Vec[][] = [], ringOf: number[] = [], startsRing: boolean[] = [];
  for (const p of pieces) {
    const prev = out[out.length - 1], pe = prev?.[prev.length - 1];
    if (prev && p.first && ringOf[ringOf.length - 1] === p.ring && pe && Math.hypot(pe.x - p.pts[0].x, pe.y - p.pts[0].y) < 1e-6) prev.push(...p.pts.slice(1));
    else { out.push([...p.pts]); ringOf.push(p.ring); startsRing.push(p.first); }
    (out[out.length - 1] as Vec[] & { last?: boolean }).last = p.last;
  }
  // Close the loop: the last dash of a closed ring that reaches its end continues into the ring's first dash.
  for (let ring = 0; ring < d.length; ring++) {
    if (!d[ring].closed) continue;
    const idx = ringOf.map((r, i) => (r === ring ? i : -1)).filter((i) => i >= 0);
    if (idx.length < 2) continue;
    const f = idx[0], l = idx[idx.length - 1], L = out[l] as Vec[] & { last?: boolean };
    if (L.last && startsRing[f]) { out[f] = [...L, ...out[f].slice(1)]; out[l] = []; }
  }
  return out.filter((p) => p.length >= 2).map((p) => poly(p, false, 0.15));
}

// ───────────── Hatches ─────────────

export interface HatchSpec { angle: number; spacing: number; random: number; growth: number; turnRandom: number; bend: number; front: number; back: number; turn: number; seed: number }

/** Inkscape's Hatches (rough): a zig-zag of strokes across the shape, thick one way, thin the other. */
export function hatches(d: PathData, o: HatchSpec): PathData {
  const rings = flattenPath(d, 0.15).filter((r) => r.pts.length >= 3);
  if (!rings.length) return d;
  const a = (o.angle * Math.PI) / 180, v = { x: Math.cos(a), y: Math.sin(a) }, w = { x: -v.y, y: v.x };
  // Hatch space: X across the hatches, Y along them.
  const toH = (p: Vec) => ({ x: p.x * w.x + p.y * w.y, y: p.x * v.x + p.y * v.y });
  const fromH = (q: Vec) => ({ x: q.x * w.x + q.y * v.x, y: q.x * w.y + q.y * v.y });
  const hr = rings.map((r) => r.pts.map(toH));
  let x0 = Infinity, x1 = -Infinity;
  for (const r of hr) for (const p of r) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); }
  const span = (x: number): [number, number] | null => {
    let lo = Infinity, hi = -Infinity;
    for (const r of hr) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const p = r[j], q = r[i];
      if ((p.x <= x && q.x > x) || (q.x <= x && p.x > x)) { const y = p.y + ((x - p.x) / (q.x - p.x)) * (q.y - p.y); lo = Math.min(lo, y); hi = Math.max(hi, y); }
    }
    return lo < hi ? [lo, hi] : null;
  };
  const r = rng(o.seed), half = Math.max(0.5, o.spacing / 2), strokes: Vec[][] = [];
  let x = x0 + 0.01, k = 0, step = half, prev: Vec | null = null, guard = 0;
  while (x < x1 && guard++ < 4000) {
    const sp = span(x);
    if (sp) {
      const len = sp[1] - sp[0], top = k % 2 === 0, inset = Math.min(len / 2, o.turn / 2 + 0.5 + r() * o.turnRandom * len * 0.5);
      const T = { x, y: top ? sp[0] + inset : sp[1] - inset };
      if (prev) strokes.push(hatchStroke(prev, T, k % 2 === 1 ? o.front : o.back, o.turn, o.bend));
      prev = T; k++;
    } else { prev = null; }
    step *= 1 + o.growth / 100;
    x += Math.max(0.25, step * (1 + (r() * 2 - 1) * Math.min(0.95, o.random / 100)));
  }
  if (!strokes.length) return [];
  const e = engine(), shape = rings.map((q) => q.pts);
  const ribbons = strokes.map((s) => s.map(fromH));
  const clipped = e.boolean('intersect', e.normalize(ribbons, 0), 0, e.normalize(shape, 0), 0);
  return clipped.filter((q) => q.length >= 3).map((q) => poly(q, true, 0.15));
}
/** One stroke from turn a to turn b: thickest in the middle, `turn` wide at the ends, bent sideways by `bend`. */
function hatchStroke(a: Vec, b: Vec, thick: number, turn: number, bend: number): Vec[] {
  const n = 18, c: Vec[] = [];
  for (let i = 0; i <= n; i++) { const f = i / n; c.push({ x: a.x + (b.x - a.x) * f + bend * 4 * f * (1 - f), y: a.y + (b.y - a.y) * f }); }
  const L: Vec[] = [], R: Vec[] = [];
  for (let i = 0; i <= n; i++) {
    const p = c[Math.max(0, i - 1)], q = c[Math.min(n, i + 1)], dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1;
    const hw = (turn + (thick - turn) * Math.sin((i / n) * Math.PI)) / 2;
    L.push({ x: c[i].x - (dy / l) * hw, y: c[i].y + (dx / l) * hw });
    R.push({ x: c[i].x + (dy / l) * hw, y: c[i].y - (dx / l) * hw });
  }
  return [...L, ...R.reverse()];
}

// ───────────── Sketch ─────────────

export interface SketchSpec { strokes: number; length: number; lengthRandom: number; overlap: number; offset: number; tremble: number; detail: number; lines: number; lineLength: number; lineScale: number; seed: number }

/** Inkscape's Sketch: the path redrawn as several overlapping rough pencil strokes, plus construction lines. */
export function sketch(d: PathData, o: SketchSpec): PathData {
  const out: SubPath[] = [], r = rng(o.seed);
  let seed = o.seed * 7919;
  for (const t of tracks(d, 0.15)) {
    if (t.total < 1) continue;
    for (let it = 0; it < Math.max(1, Math.round(o.strokes)); it++) {
      let s = -r() * o.length * 0.3 * (t.closed ? 1 : 0);
      const end = t.total + (t.closed ? o.length * 0.2 : 0);
      if (!t.closed) s = r() * Math.min(o.length, t.total) * 0.08;
      let guard = 0;
      while (s < end - 0.5 && guard++ < 2000) {
        const l = Math.max(2, o.length * (1 - Math.min(0.95, o.lengthRandom) * r()));
        const e = Math.min(t.closed ? end : t.total - r() * Math.min(o.length, t.total) * 0.06, s + l);
        if (e - s < 1) break;
        const off = o.offset * (r() * 2 - 1), nz = noise1(seed++, Math.max(2, 50 / Math.max(0.01, o.detail))), pts: Vec[] = [];
        const n = Math.max(2, Math.ceil((e - s) / 2));
        for (let i = 0; i <= n; i++) {
          const ss = s + ((e - s) * i) / n, q = at(t, ss), dd = off + o.tremble * nz(ss - s) * 0.5;
          pts.push({ x: q.p.x - q.ty * dd, y: q.p.y + q.tx * dd });
        }
        out.push(poly(pts, false, 0.3));
        s = e - l * Math.min(0.9, o.overlap) * (0.5 + r() * 0.5);
        if (e >= (t.closed ? end : t.total) - 1e-6) break;
      }
    }
    // Construction lines: tangents, longer where the path is flatter.
    const nl = Math.max(0, Math.round(o.lines));
    for (let i = 0; i < nl; i++) {
      const s = ((i + 0.5 + (r() - 0.5) * 0.8) / nl) * t.total, q = at(t, s), k = Math.abs(curvature(t, s, 4));
      const len = Math.min(o.lineLength, k > 1e-6 ? o.lineScale / k : Infinity) * (0.6 + r() * 0.4);
      if (!(len > 0.5)) continue;
      out.push(plainSub([{ x: q.p.x - (q.tx * len) / 2, y: q.p.y - (q.ty * len) / 2 }, { x: q.p.x + (q.tx * len) / 2, y: q.p.y + (q.ty * len) / 2 }], false));
    }
  }
  return out;
}

/** Signed curvature (1/px) at s, from the heading change over ±h px. */
function curvature(t: Track, s: number, h: number): number {
  const a = at(t, s - h), b = at(t, s + h);
  let da = Math.atan2(b.ty, b.tx) - Math.atan2(a.ty, a.tx);
  while (da > Math.PI) da -= 2 * Math.PI;
  while (da < -Math.PI) da += 2 * Math.PI;
  return da / (2 * h);
}

// ───────────── Drape (VectorForge) ─────────────

export interface DrapeSpec { slack: number; gravity: number; stiffness: number; endsOnly: boolean }

/** A chain of length L hung from a to b (gravity along g); returns m + 1 points from a to b. */
export function catenary(a: Vec, b: Vec, L: number, g: Vec, m = 48): Vec[] {
  const e = { x: -g.y, y: g.x }, u = { x: -g.x, y: -g.y };
  const X = (p: Vec) => p.x * e.x + p.y * e.y, U = (p: Vec) => p.x * u.x + p.y * u.y;
  const back = (x: number, y: number): Vec => ({ x: x * e.x + y * u.x, y: x * e.y + y * u.y });
  let X1 = X(a), U1 = U(a), X2 = X(b), U2 = U(b), flip = false;
  if (X2 < X1) { [X1, X2] = [X2, X1]; [U1, U2] = [U2, U1]; flip = true; }
  const h = X2 - X1, v = U2 - U1, chord = Math.hypot(h, v);
  const pts: Vec[] = [];
  if (L <= chord + 1e-6) { for (let i = 0; i <= m; i++) pts.push(back(X1 + (h * i) / m, U1 + (v * i) / m)); }
  else if (h < 1e-6 * Math.max(1, L)) {
    // Straight above each other: it hangs down and folds back up.
    const low = Math.min(U1, U2) - (L - Math.abs(v)) / 2;
    const half = Math.floor(m / 2);
    for (let i = 0; i <= half; i++) pts.push(back(X1, U1 + ((low - U1) * i) / half));
    for (let i = 1; i <= m - half; i++) pts.push(back(X1, low + ((U2 - low) * i) / (m - half)));
  } else {
    // sinh(z)/z = √(L² − v²)/h, solved for z by bisection; then a = h / 2z.
    const target = Math.sqrt(L * L - v * v) / h;
    let lo = 1e-9, hi = 1;
    while (Math.sinh(hi) / hi < target && hi < 700) hi *= 2;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (Math.sinh(mid) / mid < target) lo = mid; else hi = mid; }
    const z = (lo + hi) / 2, A = h / (2 * z);
    const x0 = (X1 + X2) / 2 - A * Math.atanh(Math.max(-0.999999, Math.min(0.999999, v / L)));
    const c = U1 - A * Math.cosh((X1 - x0) / A);
    // Even steps along the chain's length, not across it, so the steep ends get points too.
    const sOf = (x: number) => A * Math.sinh((x - x0) / A), s1 = sOf(X1), s2 = sOf(X2);
    for (let i = 0; i <= m; i++) {
      const x = x0 + A * Math.asinh((s1 + ((s2 - s1) * i) / m) / A);
      pts.push(back(x, A * Math.cosh((x - x0) / A) + c));
    }
  }
  if (flip) pts.reverse();
  return pts;
}

export function drape(d: PathData, o: DrapeSpec): PathData {
  const ga = (o.gravity * Math.PI) / 180, g = { x: Math.cos(ga), y: Math.sin(ga) }, stiff = Math.max(0, Math.min(1, o.stiffness));
  return d.map((sp) => {
    const n = sp.nodes.length;
    if (n < 2) return sp;
    const segs = sp.closed ? n : n - 1, curve = (i: number, f: number) => { const a = sp.nodes[i], b = sp.nodes[(i + 1) % n]; return cubicAt(a, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, b, f); };
    const segPts = (i: number, m: number) => Array.from({ length: m + 1 }, (_, j) => curve(i, j / m));
    const lenOf = (p: Vec[]) => p.reduce((acc, q, j) => (j ? acc + Math.hypot(q.x - p[j - 1].x, q.y - p[j - 1].y) : 0), 0);
    const hang = (orig: Vec[], a: Vec, b: Vec) => {
      const m = orig.length - 1, ch = catenary(a, b, lenOf(orig) * (1 + o.slack / 100), g, m);
      return ch.map((p, j) => ({ x: p.x + (orig[j].x - p.x) * stiff, y: p.y + (orig[j].y - p.y) * stiff }));
    };
    let pts: Vec[] = [];
    if (o.endsOnly && !sp.closed) {
      const orig: Vec[] = [];
      for (let i = 0; i < segs; i++) orig.push(...segPts(i, 32).slice(i ? 1 : 0));
      // Resample the original evenly along its length, so stiffness blends matching points.
      const t = trackOf(orig, false), even = resample(t, Math.max(0.5, t.total / 160)).map((q) => q.p);
      pts = hang(even, sp.nodes[0], sp.nodes[n - 1]);
    } else {
      for (let i = 0; i < segs; i++) { const seg = hang(segPts(i, 48), sp.nodes[i], sp.nodes[(i + 1) % n]); pts.push(...(i ? seg.slice(1) : seg)); }
      if (sp.closed) pts.pop();
    }
    return poly(pts, sp.closed, 0.35);
  });
}

// ───────────── Ink Pool (VectorForge) ─────────────

export interface InkSpec { width: number; thin: number; pool: number; reach: number; spread: number; nib: number; nibAngle: number; ends: number; smooth: number }

/** The stroke thickens where the path bends sharply and thins on straight runs, like ink pooling from a nib. */
export function inkPool(d: PathData, o: InkSpec): PathData {
  return variableStroke(d, (t) => {
    const step = 1, samples = resample(t, step), n = samples.length, win = Math.max(1, Math.round(o.spread / step));
    const head = samples.map((q) => Math.atan2(q.ty, q.tx));
    for (let i = 1; i < n; i++) { while (head[i] - head[i - 1] > Math.PI) head[i] -= 2 * Math.PI; while (head[i] - head[i - 1] < -Math.PI) head[i] += 2 * Math.PI; }
    const idx = (i: number) => (t.closed ? ((i % (n - 1)) + (n - 1)) % (n - 1) : Math.max(0, Math.min(n - 1, i)));
    const turn = (i: number) => {
      const a = idx(i - win), b = idx(i + win);
      let da = head[b] - head[a];
      if (t.closed && (i - win < 0 || i + win > n - 1)) { da = Math.atan2(samples[b].ty, samples[b].tx) - Math.atan2(samples[a].ty, samples[a].tx); while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI; }
      const ds = Math.max(step, Math.abs(b - a) * step);
      return Math.abs(da) / ds;
    };
    const nibA = (o.nibAngle * Math.PI) / 180;
    let w = samples.map((_q, i) => {
      const p = 1 - Math.exp(-o.reach * turn(i));
      let f = o.thin + (o.pool - o.thin) * p;
      if (o.nib > 0) f *= 1 - o.nib + o.nib * Math.abs(Math.sin(head[i] - nibA));
      return f;
    });
    // Ink spreads: soften the width curve over the same distance.
    for (let pass = 0; pass < 2; pass++) {
      const acc = [0];
      for (const x of w) acc.push(acc[acc.length - 1] + x);
      w = w.map((_, i) => { const a = Math.max(0, i - win), b = Math.min(n - 1, i + win); return (acc[b + 1] - acc[a]) / (b - a + 1); });
    }
    const endLen = Math.max(1e-6, (o.ends / 100) * t.total);
    return (_f, s) => {
      const i = Math.min(n - 1, Math.max(0, Math.round((s * (n - 1)) / Math.max(1e-9, t.total))));
      let k = 1;
      if (!t.closed && o.ends > 0) k = Math.min(1, Math.sqrt(Math.min(s, t.total - s) / endLen));
      return o.width * w[i] * k;
    };
  }, { smooth: o.smooth, start: 'round', end: 'round' });
}

// ───────────── Braid (VectorForge) ─────────────

export interface BraidSpec { strands: number; plait: boolean; spread: number; strand: number; twist: number; gap: number; smooth: number }

/** Strands woven along the path: each crosses the others, alternating over and under, with a gap where it goes under. */
export function braid(d: PathData, o: BraidSpec): PathData {
  const out: PathData = [], N = Math.max(2, Math.min(8, Math.round(o.strands))), sw = Math.max(0.1, o.strand);
  const A = Math.max(0, (o.spread - sw) / 2);
  for (const t of tracks(d, 0.1)) {
    if (t.total < 1) continue;
    let cycles = t.total / Math.max(2, o.twist);
    if (t.closed) cycles = Math.max(1, Math.round(cycles));
    const om = (2 * Math.PI * cycles) / t.total, base = resample(t, Math.min(2, Math.max(0.5, o.twist / 60)));
    const theta = (k: number, s: number) => om * s + (2 * Math.PI * k) / N;
    const lat = (k: number, s: number) => A * Math.sin(theta(k, s));
    const slope = (k: number, s: number) => A * om * Math.cos(theta(k, s));
    const depth = (k: number, s: number) => (o.plait ? Math.sin(2 * theta(k, s)) + 0.3 * Math.cos(theta(k, s)) : Math.cos(theta(k, s)));
    for (let k = 0; k < N; k++) {
      const hidden = base.map((q) => {
        const xk = lat(k, q.s), ak = Math.atan(slope(k, q.s)), zk = depth(k, q.s);
        for (let j = 0; j < N; j++) {
          if (j === k || depth(j, q.s) <= zk) continue;
          const aj = Math.atan(slope(j, q.s));
          if (Math.abs(xk - lat(j, q.s)) * Math.cos(aj) < sw / 2 + o.gap + (sw / 2) * Math.abs(Math.cos(ak - aj))) return true;
        }
        return false;
      });
      const pt = (i: number) => { const q = base[i], x = lat(k, q.s); return { x: q.p.x - q.ty * x, y: q.p.y + q.tx * x }; };
      // Runs of visible samples; on a closed path start the walk at a hidden one so no run is cut at the seam.
      const n = base.length - (t.closed ? 1 : 0);
      let start = 0;
      if (t.closed) { const h = hidden.findIndex((x, i) => x && i < n); if (h < 0) { out.push(...variableStroke([plainSub(Array.from({ length: n }, (_, i) => pt(i)), true)], () => () => sw, { smooth: o.smooth })); continue; } start = h; }
      let run: Vec[] = [];
      const runLen = () => run.reduce((a, q, i) => (i ? a + Math.hypot(q.x - run[i - 1].x, q.y - run[i - 1].y) : 0), 0);
      const flush = () => { if (run.length >= 2 && runLen() >= sw * 0.6) out.push(...variableStroke([plainSub(run, false)], () => () => sw, { smooth: o.smooth, start: 'butt', end: 'butt' })); run = []; };
      for (let c = 0; c <= n; c++) {
        const i = t.closed ? (start + c) % n : c;
        if (!t.closed && c === n) break;
        if (hidden[i]) flush(); else run.push(pt(i));
      }
      flush();
    }
  }
  return out;
}

