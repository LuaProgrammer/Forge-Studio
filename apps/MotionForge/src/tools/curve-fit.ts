import { V } from '@forge/motion/core/geometry/path';
import { clamp } from '@forge/motion/core/util';


/* ================= curve fitting (Schneider) ================= */
export const Fit = {
  rdp(pts, tol) {
    if (pts.length < 3) return pts.slice();
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const st = [[0, pts.length - 1]];
    while (st.length) {
      const [a, b] = st.pop(); let md = 0, mi = -1; const ax = pts[a][0], ay = pts[a][1], dx = pts[b][0] - ax, dy = pts[b][1] - ay, L = Math.hypot(dx, dy) || 1;
      for (let i = a + 1; i < b; i++) { const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L; if (d > md) { md = d; mi = i; } }
      if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
    }
    return pts.filter((_, i) => keep[i]);
  },
  add: (a, b) => [a[0] + b[0], a[1] + b[1]], sub: (a, b) => [a[0] - b[0], a[1] - b[1]], mul: (a, s) => [a[0] * s, a[1] * s], dot: (a, b) => a[0] * b[0] + a[1] * b[1],
  norm(a) { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; },
  bez(b, t) { const u = 1 - t; return [u * u * u * b[0][0] + 3 * u * u * t * b[1][0] + 3 * u * t * t * b[2][0] + t * t * t * b[3][0], u * u * u * b[0][1] + 3 * u * u * t * b[1][1] + 3 * u * t * t * b[2][1] + t * t * t * b[3][1]]; },
  /* fit a list of points with cubic segments; returns [[p0,p1,p2,p3],...] */
  fit(pts, err, t1?: any, t2?: any) {
    if (pts.length < 2) return [];
    if (!t1) t1 = this.norm(this.sub(pts[1], pts[0])); if (!t2) t2 = this.norm(this.sub(pts[pts.length - 2], pts[pts.length - 1]));
    const out: any[] = []; this.fitCubic(pts, 0, pts.length - 1, t1, t2, err * err, out, 0); return out;
  },
  fitCubic(d, first, last, t1, t2, err2, out, depth) {
    if (last - first === 1) { const dist = Math.hypot(d[last][0] - d[first][0], d[last][1] - d[first][1]) / 3; out.push([d[first], this.add(d[first], this.mul(t1, dist)), this.add(d[last], this.mul(t2, dist)), d[last]]); return; }
    let u = this.chordLen(d, first, last), bez = this.gen(d, first, last, u, t1, t2), [me, split] = this.maxErr(d, first, last, bez, u);
    if (me < err2) { out.push(bez); return; }
    if (me < err2 * 4) { for (let i = 0; i < 6; i++) { u = this.reparam(d, first, last, u, bez); bez = this.gen(d, first, last, u, t1, t2); [me, split] = this.maxErr(d, first, last, bez, u); if (me < err2) { out.push(bez); return; } } }
    if (depth > 30) { out.push(bez); return; }
    const tc = this.norm(this.sub(d[split - 1], d[split + 1]));
    this.fitCubic(d, first, split, t1, tc, err2, out, depth + 1);
    this.fitCubic(d, split, last, this.mul(tc, -1), t2, err2, out, depth + 1);
  },
  chordLen(d, f, l) { const u = [0]; for (let i = f + 1; i <= l; i++) u.push(u[u.length - 1] + Math.hypot(d[i][0] - d[i - 1][0], d[i][1] - d[i - 1][1])); const T = u[u.length - 1] || 1; return u.map(x => x / T); },
  gen(d, f, l, u, t1, t2) {
    const p0 = d[f], p3 = d[l]; let C00 = 0, C01 = 0, C11 = 0, X0 = 0, X1 = 0;
    for (let i = 0; i < u.length; i++) {
      const t = u[i], v = 1 - t, b1 = 3 * t * v * v, b2 = 3 * t * t * v, A1 = this.mul(t1, b1), A2 = this.mul(t2, b2);
      C00 += this.dot(A1, A1); C01 += this.dot(A1, A2); C11 += this.dot(A2, A2);
      const tmp = this.sub(d[f + i], this.add(this.mul(p0, v * v * v + b1), this.mul(p3, b2 + t * t * t)));
      X0 += this.dot(A1, tmp); X1 += this.dot(A2, tmp);
    }
    const det = C00 * C11 - C01 * C01; let a1 = 0, a2 = 0;
    if (Math.abs(det) > 1e-12) { a1 = (X0 * C11 - X1 * C01) / det; a2 = (C00 * X1 - C01 * X0) / det; }
    const seg = Math.hypot(p3[0] - p0[0], p3[1] - p0[1]), eps = 1e-6 * seg;
    if (a1 < eps || a2 < eps) { a1 = a2 = seg / 3; }
    return [p0, this.add(p0, this.mul(t1, a1)), this.add(p3, this.mul(t2, a2)), p3];
  },
  maxErr(d, f, l, b, u) { let m = 0, s = Math.floor((l - f + 1) / 2) + f; for (let i = f + 1; i < l; i++) { const p = this.bez(b, u[i - f]), e = (p[0] - d[i][0]) ** 2 + (p[1] - d[i][1]) ** 2; if (e >= m) { m = e; s = i; } } return [m, Math.max(f + 1, Math.min(l - 1, s))]; },
  reparam(d, f, l, u, b) {
    return u.map((t, i) => {
      const p = d[f + i], q = this.bez(b, t), q1 = [0, 1].map(k => 3 * ((1 - t) ** 2 * (b[1][k] - b[0][k]) + 2 * (1 - t) * t * (b[2][k] - b[1][k]) + t * t * (b[3][k] - b[2][k]))), q2 = [0, 1].map(k => 6 * ((1 - t) * (b[2][k] - 2 * b[1][k] + b[0][k]) + t * (b[3][k] - 2 * b[2][k] + b[1][k])));
      const num = (q[0] - p[0]) * q1[0] + (q[1] - p[1]) * q1[1], den = q1[0] * q1[0] + q1[1] * q1[1] + (q[0] - p[0]) * q2[0] + (q[1] - p[1]) * q2[1];
      return den ? clamp(t - num / den, 0, 1) : t;
    });
  },
  /* bezier segments -> path vertices */
  toVerts(segs, closed) {
    if (!segs.length) return [];
    const vs = [V(segs[0][0][0], segs[0][0][1])];
    for (const s of segs) { const a = vs[vs.length - 1]; a[4] = s[1][0] - s[0][0]; a[5] = s[1][1] - s[0][1]; vs.push(V(s[3][0], s[3][1], s[2][0] - s[3][0], s[2][1] - s[3][1])); }
    if (closed && vs.length > 1) { const f = vs[0], l = vs.pop(); f[2] = l[2]; f[3] = l[3]; }
    return vs;
  },
  /* closed polygon -> smooth path with sharp corners kept */
  ring(pts, err = 0.6, cornerDeg = 40) {
    let far = 0, fd = -1; for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]); if (d > fd) { fd = d; far = i; } }
    if (pts.length < 3) return null;
    const A = this.rdp(pts.slice(0, far + 1), 0.2), Bh = this.rdp([...pts.slice(far), pts[0]], 0.2);
    let r = [...A.slice(0, -1), ...Bh.slice(0, -1)]; const n = r.length; if (n < 3) return null;
    const corners: any[] = [];
    for (let i = 0; i < n; i++) { const a = r[(i - 1 + n) % n], b = r[i], c = r[(i + 1) % n], u = this.norm(this.sub(b, a)), v = this.norm(this.sub(c, b)); const ang = Math.acos(clamp(this.dot(u, v), -1, 1)) * 180 / Math.PI; if (ang > cornerDeg) corners.push(i); }
    if (!corners.length) corners.push(0);
    const verts: any[] = [];
    for (let k = 0; k < corners.length; k++) {
      const a = corners[k], b = corners[(k + 1) % corners.length]; const run: any[] = []; let i = a; do { run.push(r[i]); i = (i + 1) % n; } while (i !== b); run.push(r[b]);
      let segs;
      if (run.length <= 2) segs = [[run[0], run[0], run[run.length - 1], run[run.length - 1]]];
      else segs = this.fit(run, err);
      const vv = this.toVerts(segs, false); if (verts.length) { const last = verts[verts.length - 1]; const f = vv.shift(); last[4] = f[4]; last[5] = f[5]; } verts.push(...vv);
    }
    const f = verts[0], l = verts[verts.length - 1]; if (verts.length > 1 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-6) { f[2] = l[2]; f[3] = l[3]; verts.pop(); }
    for (const v of verts) { if (Math.hypot(v[2], v[3]) < 0.05) v[2] = v[3] = 0; if (Math.hypot(v[4], v[5]) < 0.05) v[4] = v[5] = 0; }
    return { c: true, p: verts };
  },
};
