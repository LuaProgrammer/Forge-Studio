import { apply, boundsOfPoints, type Mat, type Rect, type Vec } from '../math/matrix';
import type { Anchor, PathData, SubPath } from '../model/types';

export const KAPPA = 0.5522847498307936;

export const anchor = (x: number, y: number, ix = x, iy = y, ox = x, oy = y, smooth = false): Anchor => ({ x, y, ix, iy, ox, oy, smooth });
export const clonePath = (d: PathData): PathData => d.map((s) => ({ closed: s.closed, nodes: s.nodes.map((n) => ({ ...n })) }));

/** Iterate cubic segments: (p0, c1, c2, p3) — straight lines have c1 = p0, c2 = p3. */
export function forEachSegment(sp: SubPath, fn: (p0: Vec, c1: Vec, c2: Vec, p3: Vec, i: number) => void) {
  const n = sp.nodes.length;
  const count = sp.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
    fn({ x: a.x, y: a.y }, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, { x: b.x, y: b.y }, i);
  }
}

export const isLine = (p0: Vec, c1: Vec, c2: Vec, p3: Vec) => c1.x === p0.x && c1.y === p0.y && c2.x === p3.x && c2.y === p3.y;

export function cubicAt(p0: Vec, c1: Vec, c2: Vec, p3: Vec, t: number): Vec {
  const mt = 1 - t;
  const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
  return { x: a * p0.x + b * c1.x + c * c2.x + d * p3.x, y: a * p0.y + b * c1.y + c * c2.y + d * p3.y };
}

/** Parameter values in (0,1) where the cubic's derivative is zero on one axis. */
function extremaT(a: number, b: number, c: number, d: number): number[] {
  const qa = 3 * (-a + 3 * b - 3 * c + d), qb = 6 * (a - 2 * b + c), qc = 3 * (b - a);
  const out: number[] = [];
  if (Math.abs(qa) < 1e-12) { if (Math.abs(qb) > 1e-12) out.push(-qc / qb); }
  else {
    const disc = qb * qb - 4 * qa * qc;
    if (disc >= 0) { const s = Math.sqrt(disc); out.push((-qb + s) / (2 * qa), (-qb - s) / (2 * qa)); }
  }
  return out.filter((t) => t > 0 && t < 1);
}

export function pathBounds(d: PathData, m?: Mat): Rect | null {
  const pts: Vec[] = [];
  const P = (v: Vec) => (m ? apply(m, v) : v);
  for (const sp of d) {
    if (sp.nodes.length === 1) pts.push(P(sp.nodes[0]));
    forEachSegment(sp, (p0, c1, c2, p3) => {
      const a = P(p0), b = P(c1), c = P(c2), e = P(p3);
      pts.push(a, e);
      for (const t of [...extremaT(a.x, b.x, c.x, e.x), ...extremaT(a.y, b.y, c.y, e.y)]) pts.push(cubicAt(a, b, c, e, t));
    });
  }
  return boundsOfPoints(pts);
}

export function transformPath(d: PathData, m: Mat): PathData {
  return d.map((sp) => ({
    closed: sp.closed,
    nodes: sp.nodes.map((n) => {
      const p = apply(m, n), i = apply(m, { x: n.ix, y: n.iy }), o = apply(m, { x: n.ox, y: n.oy });
      return { x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y, smooth: n.smooth };
    }),
  }));
}

/** Moved by (dx, dy). Live corners (`r`, `cs`) are kept: a move doesn't change their size. */
export function translatePath(d: PathData, dx: number, dy: number): PathData {
  return d.map((sp) => ({
    closed: sp.closed,
    nodes: sp.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy, ix: n.ix + dx, iy: n.iy + dy, ox: n.ox + dx, oy: n.oy + dy })),
  }));
}

/** Anything with moveTo/lineTo/bezierCurveTo/closePath (Path2D or CanvasRenderingContext2D). */
export interface PathSink { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void; closePath(): void }

export function tracePath(sink: PathSink, d: PathData, m?: Mat) {
  const P = (x: number, y: number) => (m ? apply(m, { x, y }) : { x, y });
  for (const sp of d) {
    if (!sp.nodes.length) continue;
    const s = P(sp.nodes[0].x, sp.nodes[0].y);
    sink.moveTo(s.x, s.y);
    forEachSegment(sp, (p0, c1, c2, p3) => {
      const e = P(p3.x, p3.y);
      if (isLine(p0, c1, c2, p3)) sink.lineTo(e.x, e.y);
      else { const a = P(c1.x, c1.y), b = P(c2.x, c2.y); sink.bezierCurveTo(a.x, a.y, b.x, b.y, e.x, e.y); }
    });
    if (sp.closed) sink.closePath();
  }
}

export function toPath2D(d: PathData, m?: Mat): Path2D {
  const p = new Path2D();
  tracePath(p, d, m);
  return p;
}

const f = (v: number) => {
  const r = Math.round(v * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
};
export function pathToSVG(d: PathData): string {
  const out: string[] = [];
  for (const sp of d) {
    if (!sp.nodes.length) continue;
    out.push(`M${f(sp.nodes[0].x)} ${f(sp.nodes[0].y)}`);
    forEachSegment(sp, (p0, c1, c2, p3, i) => {
      const last = sp.closed && i === sp.nodes.length - 1;
      if (isLine(p0, c1, c2, p3)) { if (!last) out.push(`L${f(p3.x)} ${f(p3.y)}`); }
      else out.push(`C${f(c1.x)} ${f(c1.y)} ${f(c2.x)} ${f(c2.y)} ${f(p3.x)} ${f(p3.y)}`);
    });
    if (sp.closed) out.push('Z');
  }
  return out.join(' ');
}

// ───────────── primitive shapes ─────────────

export function rectPath(w: number, h: number, radius: [number, number, number, number] = [0, 0, 0, 0]): PathData {
  const max = Math.min(Math.abs(w), Math.abs(h)) / 2;
  const [tl, tr, br, bl] = radius.map((r) => Math.max(0, Math.min(r, max)));
  if (!tl && !tr && !br && !bl) {
    return [{ closed: true, nodes: [anchor(0, 0), anchor(w, 0), anchor(w, h), anchor(0, h)] }];
  }
  const k = 1 - KAPPA;
  const nodes: Anchor[] = [];
  const corner = (r: number, ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
    // a = point before corner, b = point after corner, c = sharp corner
    if (r <= 0) { nodes.push(anchor(cx, cy)); return; }
    nodes.push({ x: ax, y: ay, ix: ax, iy: ay, ox: ax + (cx - ax) * (1 - k), oy: ay + (cy - ay) * (1 - k) });
    nodes.push({ x: bx, y: by, ix: bx + (cx - bx) * (1 - k), iy: by + (cy - by) * (1 - k), ox: bx, oy: by });
  };
  corner(tl, 0, tl, tl, 0, 0, 0);
  corner(tr, w - tr, 0, w, tr, w, 0);
  corner(br, w, h - br, w - br, h, w, h);
  corner(bl, bl, h, 0, h - bl, 0, h);
  return [{ closed: true, nodes }];
}

export function ellipsePath(w: number, h: number): PathData {
  const rx = w / 2, ry = h / 2, cx = rx, cy = ry, kx = rx * KAPPA, ky = ry * KAPPA;
  return [{
    closed: true,
    nodes: [
      { x: cx, y: 0, ix: cx - kx, iy: 0, ox: cx + kx, oy: 0, smooth: true },
      { x: w, y: cy, ix: w, iy: cy - ky, ox: w, oy: cy + ky, smooth: true },
      { x: cx, y: h, ix: cx + kx, iy: h, ox: cx - kx, oy: h, smooth: true },
      { x: 0, y: cy, ix: 0, iy: cy + ky, ox: 0, oy: cy - ky, smooth: true },
    ],
  }];
}

/** Circular arc as cubic anchors from angle a0 to a1 (radians, canvas orientation). */
export function arcAnchors(cx: number, cy: number, r: number, a0: number, a1: number): Anchor[] {
  const segs = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (Math.PI / 2)));
  const step = (a1 - a0) / segs;
  const k = (4 / 3) * Math.tan(step / 4) * r;
  const out: Anchor[] = [];
  for (let i = 0; i <= segs; i++) {
    const a = a0 + step * i;
    const x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    const tx = -Math.sin(a), ty = Math.cos(a);
    out.push({ x, y, ix: i === 0 ? x : x - tx * k, iy: i === 0 ? y : y - ty * k, ox: i === segs ? x : x + tx * k, oy: i === segs ? y : y + ty * k, smooth: i > 0 && i < segs });
  }
  return out;
}

// ───────────── flattening ─────────────

export interface Ring { pts: Vec[]; closed: boolean }

function flattenCubic(p0: Vec, c1: Vec, c2: Vec, p3: Vec, tol: number, out: Vec[], depth = 0) {
  const dx = p3.x - p0.x, dy = p3.y - p0.y;
  const d1 = Math.abs((c1.x - p3.x) * dy - (c1.y - p3.y) * dx);
  const d2 = Math.abs((c2.x - p3.x) * dy - (c2.y - p3.y) * dx);
  const len = Math.hypot(dx, dy);
  const flat = len > 1e-9 ? Math.max(d1, d2) / len : Math.max(Math.hypot(c1.x - p0.x, c1.y - p0.y), Math.hypot(c2.x - p0.x, c2.y - p0.y));
  if (depth > 14 || (flat <= tol && depth > 0)) {
    out.push(p3);
    return;
  }
  const m01 = mid(p0, c1), m12 = mid(c1, c2), m23 = mid(c2, p3);
  const a = mid(m01, m12), b = mid(m12, m23), m = mid(a, b);
  flattenCubic(p0, m01, a, m, tol, out, depth + 1);
  flattenCubic(m, b, m23, p3, tol, out, depth + 1);
}
const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export function flattenPath(d: PathData, tol = 0.2, m?: Mat): Ring[] {
  const src = m ? transformPath(d, m) : d;
  const rings: Ring[] = [];
  for (const sp of src) {
    if (!sp.nodes.length) continue;
    const pts: Vec[] = [{ x: sp.nodes[0].x, y: sp.nodes[0].y }];
    forEachSegment(sp, (p0, c1, c2, p3) => {
      if (isLine(p0, c1, c2, p3)) pts.push(p3);
      else flattenCubic(p0, c1, c2, p3, tol, pts);
    });
    if (sp.closed && pts.length > 1) {
      const a = pts[0], b = pts[pts.length - 1];
      if (Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9) pts.pop();
    }
    rings.push({ pts, closed: sp.closed });
  }
  return rings;
}

export function ringsToPath(rings: Vec[][]): PathData {
  return rings.filter((r) => r.length >= 3).map((r) => ({ closed: true, nodes: r.map((p) => anchor(p.x, p.y)) }));
}

export function polygonArea(pts: Vec[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x + pts[i].x) * (pts[j].y - pts[i].y);
  return a / 2;
}

// ───────────── editing helpers ─────────────

/** Split segment i of a subpath at t (de Casteljau), inserting a new smooth anchor. */
export function splitSegment(sp: SubPath, i: number, t: number) {
  const n = sp.nodes.length;
  const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
  const p0 = { x: a.x, y: a.y }, c1 = { x: a.ox, y: a.oy }, c2 = { x: b.ix, y: b.iy }, p3 = { x: b.x, y: b.y };
  if (isLine(p0, c1, c2, p3)) {
    const x = p0.x + (p3.x - p0.x) * t, y = p0.y + (p3.y - p0.y) * t;
    sp.nodes.splice(i + 1, 0, anchor(x, y));
    return;
  }
  const L = (u: Vec, v: Vec) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
  const q0 = L(p0, c1), q1 = L(c1, c2), q2 = L(c2, p3), r0 = L(q0, q1), r1 = L(q1, q2), s = L(r0, r1);
  a.ox = q0.x; a.oy = q0.y;
  b.ix = q2.x; b.iy = q2.y;
  sp.nodes.splice(i + 1, 0, { x: s.x, y: s.y, ix: r0.x, iy: r0.y, ox: r1.x, oy: r1.y, smooth: true });
}

/** Closest point on a path (in the path's own coordinates). */
export function nearestOnPath(d: PathData, p: Vec): { sub: number; seg: number; t: number; dist: number; pt: Vec } | null {
  let best: { sub: number; seg: number; t: number; dist: number; pt: Vec } | null = null;
  d.forEach((sp, si) => forEachSegment(sp, (p0, c1, c2, p3, i) => {
    let lo = 0, hi = 1, bt = 0, bd = Infinity;
    const N = 24;
    for (let k = 0; k <= N; k++) {
      const t = k / N, q = cubicAt(p0, c1, c2, p3, t), dd = Math.hypot(q.x - p.x, q.y - p.y);
      if (dd < bd) { bd = dd; bt = t; }
    }
    lo = Math.max(0, bt - 1 / N); hi = Math.min(1, bt + 1 / N);
    for (let it = 0; it < 20; it++) {
      const t1 = lo + (hi - lo) / 3, t2 = hi - (hi - lo) / 3;
      const d1 = Math.hypot(cubicAt(p0, c1, c2, p3, t1).x - p.x, cubicAt(p0, c1, c2, p3, t1).y - p.y);
      const d2 = Math.hypot(cubicAt(p0, c1, c2, p3, t2).x - p.x, cubicAt(p0, c1, c2, p3, t2).y - p.y);
      if (d1 < d2) hi = t2; else lo = t1;
    }
    bt = (lo + hi) / 2;
    const q = cubicAt(p0, c1, c2, p3, bt);
    bd = Math.hypot(q.x - p.x, q.y - p.y);
    if (!best || bd < best.dist) best = { sub: si, seg: i, t: bt, dist: bd, pt: q };
  }));
  return best;
}

/** Make an anchor smooth by aligning its handles along the neighbor direction. */
export function autoSmooth(sp: SubPath, i: number) {
  const n = sp.nodes.length, a = sp.nodes[i];
  const prev = sp.nodes[(i - 1 + n) % n], next = sp.nodes[(i + 1) % n];
  const hasPrev = sp.closed || i > 0, hasNext = sp.closed || i < n - 1;
  const p = hasPrev ? prev : a, q = hasNext ? next : a;
  let tx = q.x - p.x, ty = q.y - p.y;
  const len = Math.hypot(tx, ty) || 1;
  tx /= len; ty /= len;
  const dPrev = hasPrev ? Math.hypot(a.x - prev.x, a.y - prev.y) / 3 : 0;
  const dNext = hasNext ? Math.hypot(next.x - a.x, next.y - a.y) / 3 : 0;
  a.ix = a.x - tx * dPrev; a.iy = a.y - ty * dPrev;
  a.ox = a.x + tx * dNext; a.oy = a.y + ty * dNext;
  a.smooth = true;
}

export function retract(a: Anchor) { a.ix = a.x; a.iy = a.y; a.ox = a.x; a.oy = a.y; a.smooth = false; }

/** Part of an ellipse (Inkscape's arc): from `start` to `end` degrees clockwise, as a slice, an open arc or a chord. */
export function ellipseArcPath(w: number, h: number, start: number, end: number, type: 'slice' | 'arc' | 'chord'): PathData {
  const rx = w / 2, ry = h / 2, cx = rx, cy = ry;
  const t0 = (start * Math.PI) / 180;
  let sweep = (((end - start) % 360) + 360) % 360;
  if (sweep < 1e-6) return ellipsePath(w, h);
  sweep = (sweep * Math.PI) / 180;
  const n = Math.max(1, Math.ceil(sweep / (Math.PI / 2) - 1e-9)), dt = sweep / n, k = (4 / 3) * Math.tan(dt / 4);
  const P = (t: number) => ({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) });
  const T = (t: number) => ({ x: -rx * Math.sin(t), y: ry * Math.cos(t) });
  const nodes: Anchor[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + i * dt, p = P(t), d = T(t);
    nodes.push({ x: p.x, y: p.y, ix: i ? p.x - d.x * k : p.x, iy: i ? p.y - d.y * k : p.y, ox: i < n ? p.x + d.x * k : p.x, oy: i < n ? p.y + d.y * k : p.y, smooth: i > 0 && i < n });
  }
  if (type === 'slice') nodes.unshift({ x: cx, y: cy, ix: cx, iy: cy, ox: cx, oy: cy });
  return [{ closed: type !== 'arc', nodes }];
}
