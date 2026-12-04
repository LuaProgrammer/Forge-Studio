import { clamp, lerp } from '../util';


/* ================= paths =================
   A path value: { c: closed, p: [[x, y, inX, inY, outX, outY], ...] }  (handles relative to vertex)
   A shape = array of path values (sub-paths)                              */
export const V = (x, y, ix = 0, iy = 0, ox = 0, oy = 0) => [x, y, ix, iy, ox, oy];
export function pathTo2D(subs, P = new Path2D()) {
  for (const s of subs) {
    const p = s.p; if (!p.length) continue;
    P.moveTo(p[0][0], p[0][1]);
    const n = p.length, segs = s.c ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = p[i], b = p[(i + 1) % n];
      if (!a[4] && !a[5] && !b[2] && !b[3]) P.lineTo(b[0], b[1]);
      else P.bezierCurveTo(a[0] + a[4], a[1] + a[5], b[0] + b[2], b[1] + b[3], b[0], b[1]);
    }
    if (s.c) P.closePath();
  }
  return P;
}
export function segPoint(a, b, t) {
  const x0 = a[0], y0 = a[1], x1 = a[0] + a[4], y1 = a[1] + a[5], x2 = b[0] + b[2], y2 = b[1] + b[3], x3 = b[0], y3 = b[1], u = 1 - t;
  return [u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3, u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3];
}
/* flatten into polylines with cumulative length */
export function flatten(subs) {
  const out: any[] = [];
  for (const s of subs) {
    const p = s.p; if (p.length < 2) continue;
    const n = p.length, segs = s.c ? n : n - 1, pts = [[p[0][0], p[0][1]]];
    for (let i = 0; i < segs; i++) {
      const a = p[i], b = p[(i + 1) % n];
      const straight = !a[4] && !a[5] && !b[2] && !b[3];
      if (straight) { pts.push([b[0], b[1]]); continue; }
      const approx = Math.hypot(a[4], a[5]) + Math.hypot(b[0] + b[2] - a[0] - a[4], b[1] + b[3] - a[1] - a[5]) + Math.hypot(b[2], b[3]);
      const N = clamp(Math.ceil(approx / 3), 6, 80);
      for (let k = 1; k <= N; k++) pts.push(segPoint(a, b, k / N));
    }
    const L = [0]; for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    out.push({ pts, L, len: L[L.length - 1] });
  }
  return out;
}
/* trimmed polylines: start/end in 0..1, offset in turns; sequential across sub-paths */
export function trimPolys(flat, s, e, off) {
  const total = flat.reduce((a, f) => a + f.len, 0);
  if (total <= 0) return [];
  let a = Math.min(s, e), b = Math.max(s, e);
  if (b - a >= 0.99999) return flat.map(f => f.pts);
  if (b - a <= 0) return [];
  off = off - Math.floor(off); a += off; b += off;
  const ranges: any[] = [];
  if (b <= 1) ranges.push([a, b]); else if (a >= 1) ranges.push([a - 1, b - 1]); else { ranges.push([a, 1]); ranges.push([0, b - 1]); }
  const res: any[] = [];
  for (const [ra, rb] of ranges) {
    const d0 = ra * total, d1 = rb * total; let acc = 0;
    for (const f of flat) {
      const lo = Math.max(d0 - acc, 0), hi = Math.min(d1 - acc, f.len);
      if (hi > lo) res.push(subPoly(f, lo, hi));
      acc += f.len;
    }
  }
  return res;
}
export function subPoly(f, lo, hi) {
  const { pts, L } = f, out: any[] = [];
  const at = d => { let i = 1; while (i < L.length - 1 && L[i] < d) i++; const seg = L[i] - L[i - 1] || 1, u = (d - L[i - 1]) / seg; return [[lerp(pts[i - 1][0], pts[i][0], u), lerp(pts[i - 1][1], pts[i][1], u)], i]; };
  const [p0, i0] = at(lo), [p1, i1] = at(hi);
  out.push(p0); for (let i = i0 as any; i < (i1 as any); i++) out.push(pts[i]); out.push(p1);
  return out;
}
export function subsBounds(subs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of flatten(subs)) for (const p of f.pts) { if (p[0] < x0) x0 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[0] > x1) x1 = p[0]; if (p[1] > y1) y1 = p[1]; }
  for (const s of subs) if (s.p.length === 1) { const p = s.p[0]; x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  return isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 };
}
/* split a cubic segment at t; returns updated vertices list (inserted after index i) */
export function splitSeg(path, i, t) {
  const p = path.p, n = p.length, a = p[i], b = p[(i + 1) % n];
  const P0 = [a[0], a[1]], P1 = [a[0] + a[4], a[1] + a[5]], P2 = [b[0] + b[2], b[1] + b[3]], P3 = [b[0], b[1]];
  const L = (u, v) => [lerp(u[0], v[0], t), lerp(u[1], v[1], t)];
  const A = L(P0, P1), B = L(P1, P2), C = L(P2, P3), D = L(A, B), E = L(B, C), M = L(D, E);
  const straight = !a[4] && !a[5] && !b[2] && !b[3];
  const na = a.slice(), nb = b.slice();
  let mid;
  if (straight) mid = V(M[0], M[1]);
  else { na[4] = A[0] - a[0]; na[5] = A[1] - a[1]; nb[2] = C[0] - b[0]; nb[3] = C[1] - b[1]; mid = V(M[0], M[1], D[0] - M[0], D[1] - M[1], E[0] - M[0], E[1] - M[1]); }
  const np = p.map(v => v.slice()); np[i] = na; np[(i + 1) % n] = nb; np.splice(i + 1, 0, mid);
  return { c: path.c, p: np };
}
