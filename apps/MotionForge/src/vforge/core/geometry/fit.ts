// Copied from VectorForge (src/core/geometry/fit.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
import type { Vec } from '../math/matrix';
import type { Anchor, SubPath } from '../model/types';
import { anchor } from './path';
import { engine } from './boolean';

/**
 * Converts flattened polygons (e.g. boolean results) back into clean, editable Bézier
 * paths: sharp corners are kept as corner nodes, straight runs become line segments and
 * curved runs are fitted with cubic Béziers (Schneider's algorithm).
 */
export function fitRing(input: Vec[], closed: boolean, error = 0.5, cornerDeg = 40): SubPath {
  // A closed ring with no corners is fit as one run from point 0 round to itself, and its two seam handles are then
  // lined up: if point 0 sits where the outline turns, that turns long handles and bows whole sides out. Starting
  // at the straightest point keeps the seam where lining up changes nothing.
  if (closed && input.length > 3) input = startStraight(input);
  // The Rust engine does the same fit (wasm-geometry/src/extra.rs `fit_ring`), much faster on long runs.
  const e = engine();
  if (e.fit && input.length > 2) {
    const buf = new Float64Array(input.length * 2);
    input.forEach((p, i) => { buf[i * 2] = p.x; buf[i * 2 + 1] = p.y; });
    const o = e.fit(buf, closed, error, cornerDeg), nodes: Anchor[] = [];
    for (let k = 0, i = 1; k < o[0]; k++, i += 7) {
      nodes.push({ x: o[i], y: o[i + 1], ix: o[i + 2], iy: o[i + 3], ox: o[i + 4], oy: o[i + 5], smooth: !!o[i + 6] });
    }
    return { closed, nodes };
  }
  return fitRingJS(input, closed, error, cornerDeg);
}

/** The JS fit (the fallback; the Rust engine's is the same algorithm). */
export function fitRingJS(input: Vec[], closed: boolean, error = 0.5, cornerDeg = 40): SubPath {
  if (closed && input.length > 3) input = startStraight(input);
  const pts = dedupe(input, closed);
  if (pts.length < 3) return { closed, nodes: pts.map((p) => anchor(p.x, p.y)) };
  const n = pts.length;
  const corners: number[] = [];
  const cosLimit = Math.cos((cornerDeg * Math.PI) / 180);
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) { corners.push(i); continue; }
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y;
    const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (!lu || !lv) continue;
    const cos = (ux * vx + uy * vy) / (lu * lv);
    // A long edge next to the vertex also indicates a polygon corner (straight segment boundary).
    if (cos < cosLimit) corners.push(i);
  }
  if (closed && corners.length === 0) {
    const nodes: Anchor[] = [];
    const run = [...pts, pts[0]];
    fitRun(run, error, nodes, true);
    const last = nodes.pop()!;
    nodes[0].ix = last.ix; nodes[0].iy = last.iy;
    alignSeam(nodes[0]);
    return { closed: true, nodes };
  }
  const nodes: Anchor[] = [];
  const count = closed ? corners.length : corners.length - 1;
  for (let k = 0; k < count; k++) {
    const s = corners[k], e = corners[(k + 1) % corners.length];
    const run: Vec[] = [];
    for (let i = s; ; i = (i + 1) % n) { run.push(pts[i]); if (i === e && run.length > 1) break; }
    fitRun(run, error, nodes, k === 0);
  }
  if (closed) {
    // last pushed anchor duplicates first corner: merge its incoming handle.
    const last = nodes.pop()!;
    nodes[0].ix = last.ix; nodes[0].iy = last.iy;
  }
  return { closed, nodes };
}

function alignSeam(a: Anchor) {
  const ix = a.ix - a.x, iy = a.iy - a.y, ox = a.ox - a.x, oy = a.oy - a.y;
  const li = Math.hypot(ix, iy), lo = Math.hypot(ox, oy);
  if (!li || !lo) return;
  let tx = ox / lo - ix / li, ty = oy / lo - iy / li;
  const lt = Math.hypot(tx, ty) || 1; tx /= lt; ty /= lt;
  a.ix = a.x - tx * li; a.iy = a.y - ty * li; a.ox = a.x + tx * lo; a.oy = a.y + ty * lo; a.smooth = true;
}

function dedupe(pts: Vec[], closed: boolean): Vec[] {
  const out: Vec[] = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-4) out.push(p); }
  if (closed && out.length > 1 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < 1e-4) out.pop();
  return out;
}

/** Fit a run of points; pushes anchors (including the start if `includeStart`). */
function fitRun(run: Vec[], error: number, nodes: Anchor[], includeStart: boolean) {
  if (includeStart || !nodes.length) nodes.push(anchor(run[0].x, run[0].y));
  if (run.length === 2 || isStraight(run, error)) { nodes.push(anchor(run[run.length - 1].x, run[run.length - 1].y)); return; }
  const t1 = normalize(sub(run[1], run[0])), t2 = normalize(sub(run[run.length - 2], run[run.length - 1]));
  fitCubic(run, 0, run.length - 1, t1, t2, error, nodes);
}

function isStraight(run: Vec[], error: number) {
  const a = run[0], b = run[run.length - 1];
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  if (len < 1e-9) return false;
  return run.every((p) => Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len <= error * 0.5);
}

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, s: number): Vec => ({ x: a.x * s, y: a.y * s });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;
const normalize = (a: Vec): Vec => { const l = Math.hypot(a.x, a.y) || 1; return { x: a.x / l, y: a.y / l }; };

function fitCubic(pts: Vec[], first: number, last: number, t1: Vec, t2: Vec, error: number, nodes: Anchor[]) {
  if (last - first === 1) {
    const d = Math.hypot(pts[last].x - pts[first].x, pts[last].y - pts[first].y) / 3;
    pushCurve(nodes, [pts[first], add(pts[first], mul(t1, d)), add(pts[last], mul(t2, d)), pts[last]]);
    return;
  }
  let u = chordLength(pts, first, last);
  let bez = generate(pts, first, last, u, t1, t2);
  let [maxErr, split] = maxError(pts, first, last, bez, u);
  if (maxErr < error) { pushCurve(nodes, bez); return; }
  if (maxErr < error * 4) {
    for (let i = 0; i < 6; i++) {
      u = reparam(pts, first, last, u, bez);
      bez = generate(pts, first, last, u, t1, t2);
      [maxErr, split] = maxError(pts, first, last, bez, u);
      if (maxErr < error) { pushCurve(nodes, bez); return; }
    }
  }
  const center = normalize(sub(pts[split - 1], pts[split + 1]));
  fitCubic(pts, first, split, t1, center, error, nodes);
  fitCubic(pts, split, last, mul(center, -1), t2, error, nodes);
}

function pushCurve(nodes: Anchor[], b: Vec[]) {
  const prev = nodes[nodes.length - 1];
  prev.ox = b[1].x; prev.oy = b[1].y;
  if (prev.ix !== prev.x || prev.iy !== prev.y) prev.smooth = true;
  nodes.push({ x: b[3].x, y: b[3].y, ix: b[2].x, iy: b[2].y, ox: b[3].x, oy: b[3].y });
}

function chordLength(pts: Vec[], first: number, last: number): number[] {
  const u = [0];
  for (let i = first + 1; i <= last; i++) u.push(u[u.length - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const total = u[u.length - 1] || 1;
  return u.map((v) => v / total);
}

function generate(pts: Vec[], first: number, last: number, u: number[], t1: Vec, t2: Vec): Vec[] {
  const p0 = pts[first], p3 = pts[last];
  const C = [[0, 0], [0, 0]], X = [0, 0];
  for (let i = 0; i < u.length; i++) {
    const t = u[i], mt = 1 - t;
    const b0 = mt * mt * mt, b1 = 3 * t * mt * mt, b2 = 3 * t * t * mt, b3 = t * t * t;
    const a1 = mul(t1, b1), a2 = mul(t2, b2);
    C[0][0] += dot(a1, a1); C[0][1] += dot(a1, a2); C[1][1] += dot(a2, a2);
    const tmp = sub(pts[first + i], add(mul(p0, b0 + b1), mul(p3, b2 + b3)));
    X[0] += dot(a1, tmp); X[1] += dot(a2, tmp);
  }
  C[1][0] = C[0][1];
  const det = C[0][0] * C[1][1] - C[1][0] * C[0][1];
  let alpha1 = 0, alpha2 = 0;
  if (Math.abs(det) > 1e-12) {
    alpha1 = (X[0] * C[1][1] - X[1] * C[0][1]) / det;
    alpha2 = (C[0][0] * X[1] - C[1][0] * X[0]) / det;
  }
  const segLen = Math.hypot(p3.x - p0.x, p3.y - p0.y), eps = 1e-6 * segLen;
  if (alpha1 < eps || alpha2 < eps) alpha1 = alpha2 = segLen / 3;
  return [p0, add(p0, mul(t1, alpha1)), add(p3, mul(t2, alpha2)), p3];
}

const bez = (b: Vec[], t: number): Vec => {
  const mt = 1 - t;
  return add(add(mul(b[0], mt * mt * mt), mul(b[1], 3 * mt * mt * t)), add(mul(b[2], 3 * mt * t * t), mul(b[3], t * t * t)));
};

function maxError(pts: Vec[], first: number, last: number, b: Vec[], u: number[]): [number, number] {
  let max = 0, split = Math.floor((last - first + 1) / 2) + first;
  for (let i = first + 1; i < last; i++) {
    const p = bez(b, u[i - first]);
    const d = Math.hypot(p.x - pts[i].x, p.y - pts[i].y);
    if (d >= max) { max = d; split = i; }
  }
  return [max, split];
}

function reparam(pts: Vec[], first: number, _last: number, u: number[], b: Vec[]): number[] {
  return u.map((t, i) => {
    const p = pts[first + i];
    const d1 = [mul(sub(b[1], b[0]), 3), mul(sub(b[2], b[1]), 3), mul(sub(b[3], b[2]), 3)];
    const d2 = [mul(sub(d1[1], d1[0]), 2), mul(sub(d1[2], d1[1]), 2)];
    const q = bez(b, t);
    const mt = 1 - t;
    const q1 = add(add(mul(d1[0], mt * mt), mul(d1[1], 2 * mt * t)), mul(d1[2], t * t));
    const q2 = add(mul(d2[0], mt), mul(d2[1], t));
    const num = dot(sub(q, p), q1), den = dot(q1, q1) + dot(sub(q, p), q2);
    return Math.abs(den) < 1e-12 ? t : Math.min(1, Math.max(0, t - num / den));
  });
}

/**
 * Extra points along long straight edges, so a curve fit can't bow them out: the fit only checks its error at the
 * points it's given, and a long edge between two far-apart points is otherwise free to bulge.
 */
export function densify(pts: Vec[], closed: boolean, maxLen: number): Vec[] {
  if (pts.length < 2 || !(maxLen > 0)) return pts;
  const out: Vec[] = [];
  const n = pts.length, last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    out.push(a);
    const L = Math.hypot(b.x - a.x, b.y - a.y), k = Math.min(400, Math.floor(L / maxLen));
    for (let j = 1; j <= k; j++) { const t = j / (k + 1); out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
  }
  if (!closed) out.push(pts[n - 1]);
  return out;
}

/** The ring started at its straightest point (the one where it turns least). */
function startStraight(pts: Vec[]): Vec[] {
  const n = pts.length;
  let best = 0, bestTurn = Infinity;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y, lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    if (lu < 1e-6 || lv < 1e-6) continue;
    const turn = Math.abs(Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy));
    // Ties (a straight run): prefer the longer neighbors.
    const score = turn - Math.min(lu, lv) * 1e-9;
    if (score < bestTurn) { bestTurn = score; best = i; }
  }
  return best ? [...pts.slice(best), ...pts.slice(0, best)] : pts;
}
