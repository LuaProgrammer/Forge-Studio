// Stroke to Path, exactly. The area a stroke paints is worked out on polygons (stroke.ts / width.ts), which decides
// what is inside; its edge is then rebuilt from the curves a stroke's edge is really made of:
//  • each segment moved half the width to both sides (a curve's offset, fitted to a thousandth of the width),
//  • the joins' arcs and miter lines, the caps' arcs and lines,
//  • the shape's own curves for an inside / outside stroke, and the markers' outlines.
// So the path looks the same as the stroke did, at any zoom and any size. (Fitting new curves to the polygon instead
// made outlines puffy and uneven.)
import type { Mat, Vec } from '@forge/drawing/math/matrix';
import type { PathData, Style, SubPath, WidthPoint } from '@forge/drawing/model/types';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import { applyLiveCorners } from '@forge/drawing/geometry/corners';
import { CurveSource, rebuildRing, subCubic } from '@forge/drawing/geometry/curve-keep';
import { fitRing } from '@forge/drawing/geometry/fit';
import { markerParts, markerSpots, type MarkerKind, markerMatrix, type MarkerAdjust } from '@forge/drawing/geometry/markers';
import { cubicAt, flattenPath, forEachSegment, transformPath } from '@forge/drawing/geometry/path';
import { strokeOutline } from './stroke';
import { parsePathData } from '@forge/drawing/geometry/svgpath';
import { widthAt, widthOutline } from '@forge/drawing/geometry/width';

type Cubic = [Vec, Vec, Vec, Vec];
export type StrokeShape = Pick<Style, 'strokeWidth' | 'lineJoin' | 'lineCap' | 'miterLimit' | 'dash' | 'strokeAlign' | 'fillRule'> & {
  widthProfile?: WidthPoint[];
  /** Markers drawn with this stroke, sized by `markerWidth` (the object's stroke width × marker scale). */
  markers?: { start?: MarkerKind | null; mid?: MarkerKind | null; end?: MarkerKind | null; width: number; adjust?: MarkerAdjust };
};

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const at = (p: Vec, d: Vec, k: number): Vec => ({ x: p.x + d.x * k, y: p.y + d.y * k });
const len = (a: Vec) => Math.hypot(a.x, a.y);
const unit = (a: Vec): Vec => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const left = (d: Vec): Vec => ({ x: -d.y, y: d.x });

// A straight piece with its handles at the thirds: its parameter then runs evenly along it, which matching relies on.
const line = (a: Vec, b: Vec): Cubic => [a, { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, { x: b.x + (a.x - b.x) / 3, y: b.y + (a.y - b.y) / 3 }, b];
const isStraight = ([a, b, c, d]: Cubic) => {
  const dir = sub(d, a), L = len(dir);
  if (L < 1e-12) return len(sub(b, a)) < 1e-9 && len(sub(c, a)) < 1e-9;
  const off = (p: Vec) => Math.abs((p.x - a.x) * dir.y - (p.y - a.y) * dir.x) / L;
  const along = (p: Vec) => ((p.x - a.x) * dir.x + (p.y - a.y) * dir.y) / (L * L);
  return off(b) < 1e-7 * L + 1e-9 && off(c) < 1e-7 * L + 1e-9 && along(b) >= -1e-9 && along(c) <= 1 + 1e-9 && along(b) <= along(c) + 1e-9;
};
/** Direction a curve leaves its start / arrives at its end. */
const startDir = ([a, b, c, d]: Cubic) => unit(sub(len(sub(b, a)) > 1e-9 ? b : len(sub(c, a)) > 1e-9 ? c : d, a));
const endDir = ([a, b, c, d]: Cubic) => unit(sub(d, len(sub(d, c)) > 1e-9 ? c : len(sub(d, b)) > 1e-9 ? b : a));
function derivative([a, b, c, d]: Cubic, t: number): Vec {
  const u = 1 - t;
  return { x: 3 * u * u * (b.x - a.x) + 6 * u * t * (c.x - b.x) + 3 * t * t * (d.x - c.x), y: 3 * u * u * (b.y - a.y) + 6 * u * t * (c.y - b.y) + 3 * t * t * (d.y - c.y) };
}
function tangent(q: Cubic, t: number): Vec {
  if (t <= 1e-6) return startDir(q);
  if (t >= 1 - 1e-6) return endDir(q);
  const d = derivative(q, t);
  return len(d) > 1e-9 ? unit(d) : unit(sub(cubicAt(...q, Math.min(1, t + 1e-4)), cubicAt(...q, Math.max(0, t - 1e-4))));
}

// 8-point Gauss-Legendre, over a few pieces.
const GX = [-0.9602898564975363, -0.7966664774136267, -0.525532409916329, -0.1834346424956498, 0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363];
const GW = [0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.362683783378362, 0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763];
function lengthTo(q: Cubic, t: number): number {
  let total = 0;
  const parts = 4;
  for (let p = 0; p < parts; p++) {
    const a = (t * p) / parts, b = (t * (p + 1)) / parts, mid = (a + b) / 2, half = (b - a) / 2;
    for (let i = 0; i < 8; i++) total += GW[i] * half * len(derivative(q, mid + half * GX[i]));
  }
  return total;
}
function tAtLength(q: Cubic, s: number, total: number): number {
  if (s <= 0) return 0;
  if (s >= total) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (lengthTo(q, m) < s) lo = m; else hi = m; }
  return (lo + hi) / 2;
}

/** Cubics following f(t), t in 0…1, to within `tol`. */
export function fitFunction(f: (t: number) => Vec, tol: number, t0 = 0, t1 = 1, depth = 0): Cubic[] {
  const p0 = f(t0), p3 = f(t1), span = t1 - t0, e = span * 1e-5;
  const m = 20, pts: Vec[] = [];
  for (let i = 0; i <= m; i++) pts.push(f(t0 + (span * i) / m));
  const d0 = sub(f(t0 + e), p0), d1 = sub(f(t1 - e), p3);
  const split = () => { const tm = t0 + span / 2; return [...fitFunction(f, tol, t0, tm, depth + 1), ...fitFunction(f, tol, tm, t1, depth + 1)]; };
  if (len(d0) < 1e-12 || len(d1) < 1e-12) {
    if (pts.every((p) => len(sub(p, p0)) <= tol)) return [line(p0, p3)];
    return depth < 11 ? split() : [line(p0, p3)];
  }
  const T0 = unit(d0), T1 = unit(d1);
  // Handle lengths along the end directions: first by least squares on the samples, then Gauss-Newton on their
  // distance to the curve (which settles in a few steps where re-parameterizing alone crawls).
  let u = [0];
  for (let i = 1; i <= m; i++) u.push(u[i - 1] + len(sub(pts[i], pts[i - 1])));
  const total = u[m] || 1;
  u = u.map((v) => v / total);
  const chord = len(sub(p3, p0));
  let A = Math.max(chord, total) / 3, B = A;
  const solve = (normals: boolean) => {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    const q: Cubic = [p0, at(p0, T0, A), at(p3, T1, B), p3];
    for (let i = 1; i < m; i++) {
      const t = u[i], mt = 1 - t, b0 = mt * mt * mt, b1 = 3 * t * mt * mt, b2 = 3 * t * t * mt, b3 = t * t * t;
      const a1 = { x: T0.x * b1, y: T0.y * b1 }, a2 = { x: T1.x * b2, y: T1.y * b2 };
      if (!normals) {
        const r = { x: pts[i].x - p0.x * (b0 + b1) - p3.x * (b2 + b3), y: pts[i].y - p0.y * (b0 + b1) - p3.y * (b2 + b3) };
        c00 += a1.x * a1.x + a1.y * a1.y; c01 += a1.x * a2.x + a1.y * a2.y; c11 += a2.x * a2.x + a2.y * a2.y;
        x0 += a1.x * r.x + a1.y * r.y; x1 += a2.x * r.x + a2.y * r.y;
      } else {
        const n = left(unit(derivative(q, t))), r = sub(pts[i], cubicAt(...q, t));
        const g1 = n.x * a1.x + n.y * a1.y, g2 = n.x * a2.x + n.y * a2.y, d = n.x * r.x + n.y * r.y;
        c00 += g1 * g1; c01 += g1 * g2; c11 += g2 * g2; x0 += g1 * d; x1 += g2 * d;
      }
    }
    const det = c00 * c11 - c01 * c01;
    if (Math.abs(det) < 1e-18) return;
    const a = (x0 * c11 - c01 * x1) / det, b = (c00 * x1 - x0 * c01) / det;
    const na = normals ? A + a : a, nb = normals ? B + b : b;
    if (na > 1e-9 * chord && nb > 1e-9 * chord && na < total * 4 && nb < total * 4) { A = na; B = nb; }
  };
  let best: Cubic = [p0, at(p0, T0, A), at(p3, T1, B), p3], err = Infinity;
  for (let it = 0; it < 12; it++) {
    solve(it > 1);
    const q: Cubic = [p0, at(p0, T0, A), at(p3, T1, B), p3];
    // Each sample's nearest parameter (Newton), and how far it is from the curve there.
    let worst = 0;
    u = u.map((t, i) => {
      if (i === 0 || i === m) return t;
      let n = t;
      for (let k = 0; k < 2; k++) {
        const v = sub(cubicAt(...q, n), pts[i]), d = derivative(q, n);
        const d2 = sub(derivative(q, Math.min(1, n + 1e-4)), d);
        const den = d.x * d.x + d.y * d.y + (v.x * d2.x + v.y * d2.y) / 1e-4;
        if (Math.abs(den) > 1e-18) n = Math.max(0, Math.min(1, n - (v.x * d.x + v.y * d.y) / den));
      }
      worst = Math.max(worst, len(sub(cubicAt(...q, n), pts[i])));
      return n;
    });
    if (worst < err) { err = worst; best = q; }
    if (err <= tol) break;
  }
  return err <= tol || depth >= 11 ? [best] : split();
}

/** A circular arc round c from angle a0, turning by `sweep`, as cubics of at most a quarter turn. */
function arcCubics(c: Vec, r: number, a0: number, sweep: number): Cubic[] {
  const n = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-6)), step = sweep / n, k = (4 / 3) * Math.tan(step / 4) * r;
  return Array.from({ length: n }, (_, i) => {
    const a = a0 + step * i, b = a + step;
    const p = { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) }, q = { x: c.x + r * Math.cos(b), y: c.y + r * Math.sin(b) };
    return [p, { x: p.x - k * Math.sin(a), y: p.y + k * Math.cos(a) }, { x: q.x + k * Math.sin(b), y: q.y - k * Math.cos(b) }, q] as Cubic;
  });
}

interface Run { segs: Cubic[]; closed: boolean }

function runsOf(d: PathData): Run[] {
  return d.map((sp) => {
    const segs: Cubic[] = [];
    forEachSegment(sp, (a, b, c, e) => { if (len(sub(b, a)) > 1e-9 || len(sub(c, a)) > 1e-9 || len(sub(e, a)) > 1e-9) segs.push([a, b, c, e]); });
    if (!segs.length && sp.nodes.length) segs.push(line(sp.nodes[0], sp.nodes[0]));
    return { segs, closed: sp.closed && segs.length > 0 };
  }).filter((r) => r.segs.length);
}

/** Cut runs into their dashes, along the real curves (the pattern starts again on every sub-path, as the canvas does). */
function dashRuns(runs: Run[], pattern: number[]): Run[] {
  const pat = pattern.filter((v) => v >= 0), total = pat.reduce((a, b) => a + b, 0);
  if (!pat.length || total <= 1e-9) return runs;
  const seq = pat.length % 2 ? [...pat, ...pat] : pat;
  const out: Run[] = [];
  for (const run of runs) {
    let k = 0, left_ = seq[0], on = true, cur: Cubic[] = [], startsOn = true;
    const made: Run[] = [];
    const finish = (end: Vec) => { made.push({ segs: cur.length ? cur : [line(end, end)], closed: false }); cur = []; };
    for (const q of run.segs) {
      const L = lengthTo(q, 1);
      let s = 0;
      while (L - s > 1e-9) {
        const step = Math.min(L - s, left_);
        const a = tAtLength(q, s, L), b = tAtLength(q, s + step, L);
        if (on && b > a + 1e-12) cur.push(subCubic({ p0: q[0], c1: q[1], c2: q[2], p3: q[3] }, a, b));
        s += step;
        left_ -= step;
        if (left_ <= 1e-9) {
          if (on) finish(cubicAt(...q, b));
          k = (k + 1) % seq.length;
          left_ = seq[k];
          on = k % 2 === 0;
          // A dash or gap of no length: a dot with round or square caps.
          while (left_ <= 1e-9) {
            if (on) made.push({ segs: [line(cubicAt(...q, b), cubicAt(...q, b))], closed: false });
            k = (k + 1) % seq.length;
            left_ = seq[k];
            on = k % 2 === 0;
          }
        }
      }
    }
    const endsOn = on && cur.length > 0;
    if (endsOn) finish(run.segs[run.segs.length - 1][3]);
    // On a closed shape a dash running over the start point is one dash.
    if (run.closed && startsOn && endsOn) {
      if (made.length > 1) { const last = made.pop()!; made[0] = { segs: [...last.segs, ...made[0].segs], closed: false }; }
      else if (made.length === 1) made[0] = { segs: made[0].segs, closed: true };
    }
    out.push(...made);
  }
  return out;
}

/** The curves along the edge of a plain (even-width) stroke. */
function edgeCurves(runs: Run[], hw: number, st: StrokeShape, tol: number): Cubic[] {
  const out: Cubic[] = [];
  const join = st.lineJoin ?? 'miter', cap = st.lineCap ?? 'butt', limit = st.miterLimit || 4;
  for (const run of runs) {
    const first = run.segs[0], last = run.segs[run.segs.length - 1];
    if (run.segs.length === 1 && len(sub(first[3], first[0])) < 1e-9 && len(sub(first[1], first[0])) < 1e-9 && len(sub(first[2], first[0])) < 1e-9) {
      const c = first[0];
      if (cap === 'round') out.push(...arcCubics(c, hw, 0, Math.PI * 2));
      else if (cap === 'square') {
        const p = [{ x: c.x - hw, y: c.y - hw }, { x: c.x + hw, y: c.y - hw }, { x: c.x + hw, y: c.y + hw }, { x: c.x - hw, y: c.y + hw }];
        p.forEach((a, i) => out.push(line(a, p[(i + 1) % 4])));
      }
      continue;
    }
    for (const q of run.segs) {
      if (isStraight(q)) {
        const n = left(unit(sub(q[3], q[0])));
        out.push(line(at(q[0], n, hw), at(q[3], n, hw)), line(at(q[3], n, -hw), at(q[0], n, -hw)));
      } else {
        for (const side of [1, -1]) out.push(...fitFunction((t) => at(cubicAt(...q, t), left(tangent(q, t)), hw * side), tol));
      }
    }
    // Joins, on the outer side of every turn.
    const count = run.closed ? run.segs.length : run.segs.length - 1;
    for (let i = 0; i < count; i++) {
      const a = run.segs[i], b = run.segs[(i + 1) % run.segs.length];
      const c = b[0], d0 = endDir(a), d1 = startDir(b);
      const cross = d0.x * d1.y - d0.y * d1.x, dot = d0.x * d1.x + d0.y * d1.y;
      if (Math.abs(cross) < 1e-6 && dot > 0) continue;
      const s = cross > 0 ? -1 : 1;
      const e0 = at(c, left(d0), hw * s), e1 = at(c, left(d1), hw * s);
      if (join === 'round') {
        const a0 = Math.atan2(e0.y - c.y, e0.x - c.x);
        let sweep = Math.atan2(e1.y - c.y, e1.x - c.x) - a0;
        while (sweep > Math.PI) sweep -= 2 * Math.PI;
        while (sweep < -Math.PI) sweep += 2 * Math.PI;
        out.push(...arcCubics(c, hw, a0, sweep));
        continue;
      }
      if (join === 'miter') {
        const theta = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot)));
        const ratio = 1 / Math.max(1e-9, Math.sin(theta / 2));
        if (ratio <= limit) {
          const bis = unit({ x: e0.x + e1.x - 2 * c.x, y: e0.y + e1.y - 2 * c.y });
          const tip = at(c, bis, hw * ratio);
          out.push(line(e0, tip), line(tip, e1));
          continue;
        }
      }
      out.push(line(e0, e1));
    }
    if (!run.closed) {
      for (const [c, d] of [[first[0], unit(sub({ x: 0, y: 0 }, startDir(first)))], [last[3], endDir(last)]] as [Vec, Vec][]) {
        const n = left(d), a = at(c, n, hw), b = at(c, n, -hw);
        if (cap === 'round') out.push(...arcCubics(c, hw, Math.atan2(n.y, n.x), -Math.PI));
        else if (cap === 'square') { const a2 = at(a, d, hw), b2 = at(b, d, hw); out.push(line(a, a2), line(a2, b2), line(b2, b)); }
        else out.push(line(a, b));
      }
    }
  }
  return out;
}

/** The curves along the edge of a variable-width stroke (the Width tool). */
function widthCurves(d: PathData, strokeWidth: number, profile: WidthPoint[], tol: number): Cubic[] {
  const runs = runsOf(d), lengths = runs.map((r) => r.segs.map((q) => lengthTo(q, 1)));
  const total = lengths.flat().reduce((a, b) => a + b, 0) || 1;
  const out: Cubic[] = [];
  let before = 0;
  runs.forEach((run, ri) => {
    const sides: { l0: Vec; r0: Vec; l1: Vec; r1: Vec; c: [Vec, Vec]; d: [Vec, Vec]; h: [number, number] }[] = [];
    run.segs.forEach((q, i) => {
      const L = lengths[ri][i], s0 = before;
      before += L;
      if (L < 1e-9) return;
      const half = (t: number) => (strokeWidth / 2) * widthAt(profile, (s0 + (t >= 1 ? L : lengthTo(q, t))) / total);
      // Cut at the width points, where the easing starts over.
      const cuts = [0, ...profile.map((p) => p.t * total - s0).filter((s) => s > 1e-6 && s < L - 1e-6).map((s) => tAtLength(q, s, L)).sort((a, b) => a - b), 1];
      for (const side of [1, -1]) for (let k = 0; k + 1 < cuts.length; k++) out.push(...fitFunction((t) => at(cubicAt(...q, t), left(tangent(q, t)), half(t) * side), tol, cuts[k], cuts[k + 1]));
      const d0 = startDir(q), d1 = endDir(q), h0 = half(0), h1 = half(1);
      sides.push({ l0: at(q[0], left(d0), h0), r0: at(q[0], left(d0), -h0), l1: at(q[3], left(d1), h1), r1: at(q[3], left(d1), -h1), c: [q[0], q[3]], d: [d0, d1], h: [h0, h1] });
    });
    if (!sides.length) return;
    // Mitered corners (at most three times the half width), as the outline draws them.
    const count = run.closed ? sides.length : sides.length - 1;
    for (let i = 0; i < count; i++) {
      const a = sides[i], b = sides[(i + 1) % sides.length], c = b.c[0], d0 = a.d[1], d1 = b.d[0];
      if (Math.abs(d0.x * d1.y - d0.y * d1.x) < 1e-6 && d0.x * d1.x + d0.y * d1.y > 0) continue;
      const t = unit({ x: d0.x + d1.x, y: d0.y + d1.y }), cosHalf = Math.max(1 / 3, t.x * d1.x + t.y * d1.y), h = b.h[0] / cosHalf, n = left(t);
      for (const s of [1, -1]) { const tip = at(c, n, h * s); out.push(line(s > 0 ? a.l1 : a.r1, tip), line(tip, s > 0 ? b.l0 : b.r0)); }
    }
    if (!run.closed) out.push(line(sides[0].l0, sides[0].r0), line(sides[sides.length - 1].l1, sides[sides.length - 1].r1));
  });
  return out;
}

const asPath = (q: Cubic): SubPath => ({ closed: false, nodes: [{ x: q[0].x, y: q[0].y, ix: q[0].x, iy: q[0].y, ox: q[1].x, oy: q[1].y }, { x: q[3].x, y: q[3].y, ix: q[2].x, iy: q[2].y, ox: q[3].x, oy: q[3].y }] });

/** The markers' shapes, placed on the path. */
function markerPaths(d: PathData, m: NonNullable<StrokeShape['markers']>): PathData {
  const out: PathData = [];
  for (const spot of markerSpots(d)) {
    const kind = spot.at === 'start' ? m.start : spot.at === 'mid' ? m.mid : m.end;
    if (!kind) continue;
    const M: Mat = markerMatrix(spot, m.width, m.adjust?.[spot.at]);
    for (const part of markerParts(kind)) out.push(...transformPath(parsePathData(part.d), M));
  }
  return out;
}

/** Nodes closer than `eps` become one (where the edge passes from one curve to the next, two can land side by side). */
function mergeClose(sp: SubPath, eps: number): SubPath {
  const nodes = sp.nodes.map((n) => ({ ...n }));
  for (let i = 0; nodes.length > 2 && i < nodes.length; i++) {
    const a = nodes[i], b = nodes[(i + 1) % nodes.length];
    // Both handles of the piece between them must be short too: a loop back to the same spot is a real curve.
    if (len(sub(a, b)) > eps || len(sub({ x: a.ox, y: a.oy }, a)) > eps * 2 || len(sub({ x: b.ix, y: b.iy }, b)) > eps * 2) continue;
    const p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    a.ix += p.x - a.x; a.iy += p.y - a.y;
    a.ox = b.ox + (p.x - b.x); a.oy = b.oy + (p.y - b.y);
    a.x = p.x; a.y = p.y;
    nodes.splice((i + 1) % nodes.length, 1);
    i--;
  }
  for (const n of nodes) {
    const u = sub(n, { x: n.ix, y: n.iy }), v = sub({ x: n.ox, y: n.oy }, n);
    n.smooth = len(u) > 1e-9 && len(v) > 1e-9 && (u.x * v.x + u.y * v.y) / (len(u) * len(v)) > 0.999;
  }
  return { closed: sp.closed, nodes };
}

/** Pieces that are straight lose their handles. */
function straighten(sp: SubPath): SubPath {
  const n = sp.nodes.length;
  for (let i = 0; i < (sp.closed ? n : n - 1); i++) {
    const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
    if (!isStraight([a, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, b])) continue;
    a.ox = a.x; a.oy = a.y; b.ix = b.x; b.iy = b.y;
    a.smooth = false; b.smooth = false;
  }
  return sp;
}

/** A ring too thin to be seen: a leftover of merging overlapping pieces. */
function isSliver(r: Vec[], eps: number): boolean {
  let area = 0, around = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) { area += (r[j].x + r[i].x) * (r[j].y - r[i].y); around += len(sub(r[i], r[j])); }
  return Math.abs(area / 2) <= around * eps * 0.5;
}

/**
 * The area a stroke paints as a path, in the object's own coordinates (fill with even-odd). `scale` is how much the
 * object is scaled on the page, so a tiny object enlarged a lot is still followed closely.
 */
export function strokePath(d: PathData, st: StrokeShape, scale = 1): PathData {
  const geo = applyLiveCorners(d);
  const profile = st.widthProfile?.length ? st.widthProfile : null;
  const widest = st.strokeWidth * (profile ? Math.max(1, ...profile.map((p) => p.w)) : 1);
  if (!(widest > 0)) return [];
  // How closely the polygons follow the stroke: a thousandth of its width, and never worse than 1/50 px at 100 %.
  const tol = Math.max(1e-5, Math.min(st.strokeWidth / 1000, 0.02 / (scale || 1)));
  const closed = geo.length > 0 && geo.every((sp) => sp.closed);
  const align = !profile && closed ? st.strokeAlign ?? 'center' : 'center';
  const w = st.strokeWidth * (align === 'center' ? 1 : 2);
  // A variable width is offset along the flattened path, which has to be much finer: each of its bends leaves a small
  // step on the edge, and the step must stay under what the edge is matched with.
  let region: RingSet = profile ? widthOutline(geo, st.strokeWidth, profile, Math.max(1e-6, tol / 40)) : strokeOutline(d, st, tol);
  let curves: Cubic[];
  // How closely the offset curves are fitted (looser than the polygons, so the path gets few nodes).
  const fitTol = Math.max(tol, Math.min(st.strokeWidth / 400, 0.02 / (scale || 1)));
  if (profile) curves = widthCurves(geo, st.strokeWidth, profile, fitTol);
  else {
    let runs = runsOf(geo);
    if (st.dash?.length && st.dash.some((v) => v > 0)) runs = dashRuns(runs, st.dash);
    curves = edgeCurves(runs, w / 2, st, fitTol);
  }
  // The shape's own edge, for an inside / outside stroke (its straight pieces evened out like the others).
  const extra: PathData = align === 'center' ? [] : runsOf(geo).flatMap((r) => r.segs).map((q) => asPath(isStraight(q) ? line(q[0], q[3]) : q));
  const marks = st.markers ? markerPaths(geo, st.markers) : [];
  if (marks.length) {
    const rings = flattenPath(marks, tol).map((r) => r.pts).filter((r) => r.length >= 3);
    region = engine().boolean('union', region, 0, rings, 0);
  }
  if (!region.length) return [];
  // Round caps and joins in the polygons cut their arcs into chords: allow for that when matching them to the curves.
  const eps = Math.max(tol * 4, w * 0.003);
  const src = new CurveSource([curves.map(asPath), extra, marks], eps);
  const size = Math.max(st.strokeWidth, 1e-3);
  return region.filter((r) => r.length >= 3 && !isSliver(r, tol))
    .map((r) => straighten(mergeClose(rebuildRing(r, src, { snapEnds: true, fitError: size / 500 }) ?? fitRing(r, true, size / 500), eps)))
    .filter((sp) => sp.nodes.length > 1);
}
