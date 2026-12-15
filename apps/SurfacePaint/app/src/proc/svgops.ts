// Geometry for the SVG editor: shapes as polygons (document space), booleans (polygon-clipping), planar regions for
// the Shape builder and Division, outline stroke, offset, simplify, roughen, and Illustrator-style live corners
// (per-node radii kept beside the base path data).
import pc from 'polygon-clipping';
import { type Spline, type SNode, svgSplines } from './splines';
import { shapeToD, parseTransform as parseT } from './svgdoc';

export type M = [number, number, number, number, number, number];
type Pair = [number, number];
export type Ring = Pair[];
export type Poly = Ring[];
export type MPoly = Poly[];
const ap = (m: M, x: number, y: number): Pair => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const fmt = (v: number) => +v.toFixed(3);

// ---------------------------------------------------------------- curves → points
function bez(a: SNode, b: SNode, t: number): Pair {
  const u = 1 - t; return [u * u * u * a.x + 3 * u * u * t * a.ox + 3 * u * t * t * b.ix + t * t * t * b.x, u * u * u * a.y + 3 * u * u * t * a.oy + 3 * u * t * t * b.iy + t * t * t * b.y];
}
const isLine = (a: SNode, b: SNode) => Math.abs((b.x - a.x) * (a.oy - a.y) - (b.y - a.y) * (a.ox - a.x)) < 1e-6 && Math.abs((b.x - a.x) * (b.iy - a.y) - (b.y - a.y) * (b.ix - a.x)) < 1e-6;
/** One subpath as points (curves cut into pieces about `step` long, in the matrix's space). */
export function splinePts(sp: Spline, m: M, step: number): Ring {
  const out: Ring = []; const N = sp.n.length; if (!N) return out; const seg = sp.closed ? N : N - 1;
  out.push(ap(m, sp.n[0].x, sp.n[0].y));
  for (let i = 0; i < seg; i++) {
    const a = sp.n[i], b = sp.n[(i + 1) % N];
    if (isLine(a, b)) { out.push(ap(m, b.x, b.y)); continue; }
    const pa = ap(m, a.x, a.y), p1 = ap(m, a.ox, a.oy), p2 = ap(m, b.ix, b.iy), pb = ap(m, b.x, b.y);
    const L = Math.hypot(p1[0] - pa[0], p1[1] - pa[1]) + Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) + Math.hypot(pb[0] - p2[0], pb[1] - p2[1]);
    const k = Math.max(4, Math.min(96, Math.ceil(L / step)));
    for (let j = 1; j <= k; j++) out.push(ap(m, ...bez(a, b, j / k)));
  }
  if (sp.closed && out.length > 1) { const f = out[0], l = out[out.length - 1]; if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-9) out.pop(); }
  return out;
}
/** An element's subpaths (its own coordinates). Text and groups give none. */
export function elementSplines(e: Element): Spline[] {
  const d = e.tagName.toLowerCase() === 'path' ? e.getAttribute('d') : shapeToD(e); if (!d) return [];
  return svgSplines(d, { fit: false, margin: 0, flipY: false });
}
const area = (r: Ring) => { let s = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] + r[i][0]) * (r[j][1] - r[i][1]); return s / 2; };
export const mpArea = (g: MPoly) => g.reduce((s, p) => s + p.reduce((t, r, i) => t + (i ? -1 : 1) * Math.abs(area(r)), 0), 0);
const closeRing = (r: Ring): Ring => (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r);
const safe = (f: () => MPoly): MPoly => { try { return f() as MPoly; } catch { return []; } };
export const union = (...g: MPoly[]): MPoly => (g.length ? safe(() => pc.union(g[0] as any, ...(g.slice(1) as any)) as any) : []);
export const inter = (a: MPoly, b: MPoly): MPoly => safe(() => pc.intersection(a as any, b as any) as any);
export const diff = (a: MPoly, ...b: MPoly[]): MPoly => (b.length ? safe(() => pc.difference(a as any, ...(b as any)) as any) : a);
export const xor = (...g: MPoly[]): MPoly => (g.length ? safe(() => pc.xor(g[0] as any, ...(g.slice(1) as any)) as any) : []);

/** The filled area of an element in document space (`m` = its matrix). Fill rule: even-odd or nonzero (by orientation). */
export function fillArea(e: Element, m: M, step: number, rule = 'nonzero'): MPoly {
  const rings = elementSplines(e).map((s) => splinePts({ ...s, closed: true }, m, step)).filter((r) => r.length > 2).map(closeRing);
  if (!rings.length) return [];
  if (rule === 'evenodd') return xor(...rings.map((r) => [[r]] as MPoly));
  // nonzero, mostly right: rings turning like the biggest one add, the others cut
  const big = rings.reduce((a, b) => (Math.abs(area(b)) > Math.abs(area(a)) ? b : a)); const sg = Math.sign(area(big));
  const pos = rings.filter((r) => Math.sign(area(r)) === sg), neg = rings.filter((r) => Math.sign(area(r)) !== sg);
  const P = union(...pos.map((r) => [[r]] as MPoly)); return neg.length ? diff(P, union(...neg.map((r) => [[r]] as MPoly))) : P;
}
/** Polygons → path data. With `tol` the outlines are fitted back into curves (Schneider's fit: few nodes; turns sharper
 *  than ~30° stay corners). */
export function polysToD(g: MPoly, tol = 0): string {
  const o: string[] = [];
  for (const p of g) for (const r of p) {
    const q = r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r; if (q.length < 3) continue;
    o.push(tol > 0 ? fitLoopD(q, tol) : 'M' + q.map((v) => `${fmt(v[0])} ${fmt(v[1])}`).join(' L') + 'Z');
  }
  return o.join(' ');
}
type V = [number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1]], add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1]], scl = (a: V, k: number): V => [a[0] * k, a[1] * k];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1]; const nrmz = (a: V): V => { const l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; };
const bz = (c: V[], t: number): V => { const u = 1 - t; return [u * u * u * c[0][0] + 3 * u * u * t * c[1][0] + 3 * u * t * t * c[2][0] + t * t * t * c[3][0], u * u * u * c[0][1] + 3 * u * u * t * c[1][1] + 3 * u * t * t * c[2][1] + t * t * t * c[3][1]]; };
/** Fit cubic pieces through points (Philip J. Schneider, Graphics Gems 1990). */
function fitCubic(P: V[], t1: V, t2: V, err: number, out: V[][], depth = 0) {
  const n = P.length; if (n === 2) { const d = Math.hypot(P[1][0] - P[0][0], P[1][1] - P[0][1]) / 3; out.push([P[0], add(P[0], scl(t1, d)), add(P[1], scl(t2, d)), P[1]]); return; }
  let u = [0]; for (let i = 1; i < n; i++) u.push(u[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); const L = u[n - 1] || 1; u = u.map((x) => x / L);
  const gen = (u: number[]): V[] => {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let i = 0; i < n; i++) { const t = u[i], b = 1 - t; const a1 = scl(t1, 3 * t * b * b), a2 = scl(t2, 3 * t * t * b); c00 += dot(a1, a1); c01 += dot(a1, a2); c11 += dot(a2, a2);
      const tmp = sub(P[i], add(scl(P[0], b * b * b + 3 * t * b * b), scl(P[n - 1], t * t * t + 3 * t * t * b))); x0 += dot(a1, tmp); x1 += dot(a2, tmp); }
    const dt = c00 * c11 - c01 * c01; let al = dt ? (x0 * c11 - x1 * c01) / dt : 0, ar = dt ? (c00 * x1 - c01 * x0) / dt : 0; const seg = L;
    const chord = Math.hypot(P[n - 1][0] - P[0][0], P[n - 1][1] - P[0][1]);
    if (al < seg * 1e-6 || ar < seg * 1e-6 || al > seg || ar > seg || (chord > 1e-9 && (al > chord * 2 || ar > chord * 2))) { al = ar = Math.max(chord, seg * 0.5) / 3; }
    return [P[0], add(P[0], scl(t1, al)), add(P[n - 1], scl(t2, ar)), P[n - 1]];
  };
  const maxErr = (c: V[], u: number[]) => { let m = 0, at = Math.floor(n / 2); for (let i = 1; i < n - 1; i++) { const q = bz(c, u[i]); const d = (q[0] - P[i][0]) ** 2 + (q[1] - P[i][1]) ** 2; if (d > m) { m = d; at = i; } } return [m, at] as const; };
  // a fit whose handles run much longer than the points do loops or overshoots between them: not accepted
  const tame = (c: V[]) => Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) + Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]) + Math.hypot(c[3][0] - c[2][0], c[3][1] - c[2][1]) <= L * 1.25 + err;
  let c = gen(u); let [m, at] = maxErr(c, u);
  if (m < err * err && tame(c)) { out.push(c); return; }
  if (m < err * err * 16) for (let it = 0; it < 6; it++) {   // Newton steps on the parameters
    u = u.map((t, i) => { const q = bz(c, t); const d1: V[] = [scl(sub(c[1], c[0]), 3), scl(sub(c[2], c[1]), 3), scl(sub(c[3], c[2]), 3)]; const d2: V[] = [scl(sub(d1[1], d1[0]), 2), scl(sub(d1[2], d1[1]), 2)];
      const b = 1 - t; const q1: V = add(add(scl(d1[0], b * b), scl(d1[1], 2 * b * t)), scl(d1[2], t * t)); const q2: V = add(scl(d2[0], b), scl(d2[1], t)); const df = sub(q, P[i]);
      const den = dot(q1, q1) + dot(df, q2); return den ? Math.max(0, Math.min(1, t - dot(df, q1) / den)) : t; });
    for (let i = 1; i < n; i++) if (u[i] < u[i - 1]) u[i] = u[i - 1]; u[0] = 0; u[n - 1] = 1;
    c = gen(u); [m, at] = maxErr(c, u); if (m < err * err && tame(c)) { out.push(c); return; }
  }
  if (depth > 40 || n < 4) { if (tame(c)) out.push(c); else for (let i = 1; i < n; i++) out.push([P[i - 1], P[i - 1], P[i], P[i]]); return; }
  const tc = nrmz(sub(P[at - 1], P[at + 1]));
  fitCubic(P.slice(0, at + 1), t1, tc, err, out, depth + 1); fitCubic(P.slice(at), scl(tc, -1), t2, err, out, depth + 1);
}
/** A closed outline → path data: split at its corners, each run fitted with cubics. */
function fitLoopD(q: V[], tol: number): string {
  const N = q.length; const turn = (i: number) => { // the turn over a little neighborhood (≈ 2 tol either side)
    const b = q[i]; let a = q[(i - 1 + N) % N], c = q[(i + 1) % N];
    for (let k = 2; k < 6 && Math.hypot(a[0] - b[0], a[1] - b[1]) < tol * 2; k++) a = q[(i - k + N) % N];
    for (let k = 2; k < 6 && Math.hypot(c[0] - b[0], c[1] - b[1]) < tol * 2; k++) c = q[(i + k) % N];
    const u = Math.atan2(b[1] - a[1], b[0] - a[0]), v = Math.atan2(c[1] - b[1], c[0] - b[0]); let d = Math.abs(v - u); if (d > Math.PI) d = 2 * Math.PI - d; return d; };
  const tr = q.map((_, i) => turn(i)); const corners: number[] = [];
  // a corner: a big turn that beats the points close by (within 2 tol; ties go to the earlier one)
  for (let i = 0; i < N; i++) { if (tr[i] <= 0.55) continue; let ok = true;
    for (const dir of [-1, 1]) for (let k = 1; k < N && ok; k++) { const j = (i + dir * k + N * 4) % N; if (Math.hypot(q[j][0] - q[i][0], q[j][1] - q[i][1]) > tol * 2) break; if (tr[j] > tr[i] || (tr[j] === tr[i] && dir < 0)) ok = false; }
    if (ok) corners.push(i); }
  const cubics: V[][] = [];
  const run = (P: V[], t1?: V, t2?: V) => { const D: V[] = P.filter((p, i) => i === 0 || Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]) > 1e-9); if (D.length < 2) return; fitCubic(D, t1 || nrmz(sub(D[1], D[0])), t2 || nrmz(sub(D[D.length - 2], D[D.length - 1])), tol, cubics); };
  if (!corners.length) { // a smooth loop: two halves with matching tangents at the joins
    let far = 1, fd = -1; for (let i = 1; i < N; i++) { const d = Math.hypot(q[i][0] - q[0][0], q[i][1] - q[0][1]); if (d > fd) { fd = d; far = i; } }
    const tA = nrmz(sub(q[1], q[N - 1])), tB = nrmz(sub(q[(far + 1) % N], q[far - 1]));
    run(q.slice(0, far + 1), tA, scl(tB, -1)); run([...q.slice(far), q[0]], tB, scl(tA, -1));
  } else for (let k = 0; k < corners.length; k++) { const a = corners[k], b = corners[(k + 1) % corners.length]; run(b > a ? q.slice(a, b + 1) : [...q.slice(a), ...q.slice(0, b + 1)]); }
  if (!cubics.length) return '';
  let d = `M${fmt(cubics[0][0][0])} ${fmt(cubics[0][0][1])}`;
  for (const c of cubics) { const line = Math.abs((c[3][0] - c[0][0]) * (c[1][1] - c[0][1]) - (c[3][1] - c[0][1]) * (c[1][0] - c[0][0])) < 1e-6 && Math.abs((c[3][0] - c[0][0]) * (c[2][1] - c[0][1]) - (c[3][1] - c[0][1]) * (c[2][0] - c[0][0])) < 1e-6;
    d += line ? ` L${fmt(c[3][0])} ${fmt(c[3][1])}` : ` C${fmt(c[1][0])} ${fmt(c[1][1])} ${fmt(c[2][0])} ${fmt(c[2][1])} ${fmt(c[3][0])} ${fmt(c[3][1])}`; }
  return d + 'Z';
}

// ---------------------------------------------------------------- planar regions (Shape builder, Division)
/** Cut shapes (bottom first) into the regions their outlines make; each knows the topmost shape it lies in. */
export function planarRegions(shapes: MPoly[]): { g: Poly; src: number }[] {
  let regs: { g: MPoly; src: number }[] = [];
  shapes.forEach((S, i) => {
    if (!S.length) return; const next: typeof regs = [];
    for (const r of regs) { const a = inter(r.g, S), b = diff(r.g, S); if (mpArea(a) > 1e-6) next.push({ g: a, src: i }); if (mpArea(b) > 1e-6) next.push({ g: b, src: r.src }); }
    const rest = regs.length ? diff(S, ...regs.map((r) => r.g)) : S; if (mpArea(rest) > 1e-6) next.push({ g: rest, src: i });
    regs = next;
  });
  return regs.flatMap((r) => r.g.map((p) => ({ g: p, src: r.src })));
}
export function inPoly(p: Poly, x: number, y: number) {
  let c = false; for (const r of p) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, yi] = r[i], [xj, yj] = r[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) c = !c; }
  return c;
}

// ---------------------------------------------------------------- strokes as areas
const circle = (x: number, y: number, r: number, n: number): MPoly => [[closeRing(Array.from({ length: n }, (_, i) => [x + Math.cos((i / n) * Math.PI * 2) * r, y + Math.sin((i / n) * Math.PI * 2) * r] as Pair))]];
/** Cut a line into dashes (lengths in its own units). */
export function dashes(pts: Ring, closed: boolean, pat: number[], offset = 0): Ring[] {
  if (!pat.length || pat.every((v) => v <= 0)) return [closed ? [...pts, pts[0]] : pts];
  const P = closed ? [...pts, pts[0]] : pts; const out: Ring[] = []; let k = 0, left = pat[0], on = true, cur: Ring | null = [P[0]];
  let off = offset; while (off > 0) { const s = Math.min(off, left); off -= s; left -= s; if (left <= 1e-9) { k = (k + 1) % pat.length; left = pat[k]; on = !on; } }
  if (!on) cur = null;
  for (let i = 1; i < P.length; i++) {
    let [x0, y0] = P[i - 1]; const [x1, y1] = P[i]; let L = Math.hypot(x1 - x0, y1 - y0);
    while (L > 1e-9) {
      const s = Math.min(L, left); const t = s / L; const nx = x0 + (x1 - x0) * t, ny = y0 + (y1 - y0) * t;
      if (on) cur!.push([nx, ny]); L -= s; left -= s; x0 = nx; y0 = ny;
      if (left <= 1e-9) { if (on && cur!.length > 1) out.push(cur!); on = !on; k = (k + 1) % pat.length; left = pat[k] || 1e-3; cur = on ? [[x0, y0]] : null; }
    }
  }
  if (on && cur && cur.length > 1) out.push(cur);
  return out;
}
/** The area a stroke covers (width w; joins miter / round / bevel; caps butt / round / square). */
export function strokeArea(lines: { pts: Ring; closed: boolean }[], w: number, join = 'miter', cap = 'butt', miter = 4): MPoly {
  const r = w / 2; const n = Math.max(12, Math.min(48, Math.round(r * 2))); const pieces: MPoly[] = [];
  for (const { pts: raw, closed } of lines) {
    const pts = raw.filter((p, i) => i === 0 || Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) > r * 0.02 + 1e-9); if (pts.length < 2) { if (cap === 'round' && pts.length) pieces.push(circle(pts[0][0], pts[0][1], r, n)); continue; }
    const P = closed ? [...pts, pts[0]] : pts.slice(); const S = P.length - 1;
    if (!closed && cap === 'square') { const ext = (a: Pair, b: Pair): Pair => { const L = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; return [a[0] + ((a[0] - b[0]) / L) * r, a[1] + ((a[1] - b[1]) / L) * r]; }; P[0] = ext(P[0], P[1]); P[S] = ext(P[S], P[S - 1]); }
    const nrm = (a: Pair, b: Pair): Pair => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(-(b[1] - a[1]) / L) * r, ((b[0] - a[0]) / L) * r]; };
    for (let i = 0; i < S; i++) { const a = P[i], b = P[i + 1]; const [nx, ny] = nrm(a, b);
      pieces.push([[closeRing([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]])]]); }
    // joins
    for (let i = closed ? 0 : 1; i < S; i++) {
      const b = P[i], prev = closed ? P[(i - 1 + S) % S] : P[i - 1], c = P[i + 1];
      if (join === 'round') { pieces.push(circle(b[0], b[1], r, n)); continue; }
      const n1 = nrm(prev, b), n2 = nrm(b, c); const cross = (b[0] - prev[0]) * (c[1] - b[1]) - (b[1] - prev[1]) * (c[0] - b[0]); const s = cross > 0 ? -1 : 1;
      const p1: Pair = [b[0] + s * n1[0], b[1] + s * n1[1]], p2: Pair = [b[0] + s * n2[0], b[1] + s * n2[1]];
      let tri: Ring = [b, p1, p2];
      if (join === 'miter') { const mx = n1[0] + n2[0], my = n1[1] + n2[1]; const ml = Math.hypot(mx, my) || 1; const cosh = ml / (2 * r); const len = r / Math.max(cosh, 1e-6);
        if (len / r <= miter) tri = [b, p1, [b[0] + (s * mx / ml) * len, b[1] + (s * my / ml) * len], p2]; }
      pieces.push([[closeRing(tri)]]);
    }
    if (!closed && cap === 'round') { pieces.push(circle(P[0][0], P[0][1], r, n), circle(P[S][0], P[S][1], r, n)); }
  }
  // union in batches (faster than one long call)
  let acc: MPoly = []; for (let i = 0; i < pieces.length; i += 64) acc = union(acc, ...pieces.slice(i, i + 64));
  return acc;
}
/** Grow (d > 0) or shrink (d < 0) an area by |d| with round corners. */
export function offsetArea(g: MPoly, d: number): MPoly {
  if (!d) return g; const lines = g.flatMap((p) => p.map((r) => ({ pts: r.slice(0, -1) as Ring, closed: true })));
  const band = strokeArea(lines, Math.abs(d) * 2, 'round', 'round'); return d > 0 ? union(g, band) : diff(g, band);
}

// ---------------------------------------------------------------- point lists → smooth paths
/** Douglas–Peucker. */
export function simplifyPts(pts: Ring, tol: number): Ring {
  if (pts.length < 3) return pts; const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st: [number, number][] = [[0, pts.length - 1]];
  while (st.length) { const [a, b] = st.pop()!; let md = 0, mi = -1; const A = pts[a], B = pts[b]; const L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((B[0] - A[0]) * (A[1] - pts[i][1]) - (A[0] - pts[i][0]) * (B[1] - A[1])) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); } }
  return pts.filter((_, i) => keep[i]);
}
/** Points → a smooth path through them (Catmull-Rom; corners sharper than `corner` radians stay corners). */
export function smoothPathD(pts: Ring, closed: boolean, corner = 1.2): string {
  const N = pts.length; if (N < 2) return ''; const at = (i: number) => pts[closed ? (i + N) % N : Math.max(0, Math.min(N - 1, i))];
  const sharp = (i: number) => { if (!closed && (i === 0 || i === N - 1)) return true; const a = at(i - 1), b = at(i), c = at(i + 1); const u = Math.atan2(b[1] - a[1], b[0] - a[0]), v = Math.atan2(c[1] - b[1], c[0] - b[0]); let d = Math.abs(v - u); if (d > Math.PI) d = 2 * Math.PI - d; return d > corner; };
  let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}`; const seg = closed ? N : N - 1;
  for (let i = 0; i < seg; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2); const s1 = sharp(i) ? 0 : 1, s2 = sharp(i + 1) ? 0 : 1;
    d += ` C${fmt(p1[0] + ((p2[0] - p0[0]) / 6) * s1)} ${fmt(p1[1] + ((p2[1] - p0[1]) / 6) * s1)} ${fmt(p2[0] - ((p3[0] - p1[0]) / 6) * s2)} ${fmt(p2[1] - ((p3[1] - p1[1]) / 6) * s2)} ${fmt(p2[0])} ${fmt(p2[1])}`;
  }
  return d + (closed ? 'Z' : '');
}
/** Inkscape's Roughen: cut every piece into bits about `len` long and push each point sideways at random. */
export function roughPts(pts: Ring, closed: boolean, len: number, amount: number, seed = 1): Ring {
  let s = seed * 9301 + 49297; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280) * 2 - 1;
  const P = closed ? [...pts, pts[0]] : pts; const out: Ring = [];
  for (let i = 0; i < P.length - 1; i++) { const [x0, y0] = P[i], [x1, y1] = P[i + 1]; const L = Math.hypot(x1 - x0, y1 - y0); const k = Math.max(1, Math.round(L / len));
    for (let j = 0; j < k; j++) { const t = j / k; out.push([x0 + (x1 - x0) * t + rnd() * amount, y0 + (y1 - y0) * t + rnd() * amount]); } }
  if (!closed) out.push(P[P.length - 1]);
  return out;
}

// ---------------------------------------------------------------- live corners
/** Split a cubic at t: [left, right] control points. */
function split(p: Pair[], t: number): [Pair[], Pair[]] {
  const L = (a: Pair, b: Pair): Pair => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const a = L(p[0], p[1]), b = L(p[1], p[2]), c = L(p[2], p[3]), d = L(a, b), e = L(b, c), f = L(d, e);
  return [[p[0], a, d, f], [f, e, c, p[3]]];
}
const segOf = (a: SNode, b: SNode): Pair[] => [[a.x, a.y], [a.ox, a.oy], [b.ix, b.iy], [b.x, b.y]];
const ptAt = (p: Pair[], t: number): Pair => { const u = 1 - t; return [u * u * u * p[0][0] + 3 * u * u * t * p[1][0] + 3 * u * t * t * p[2][0] + t * t * t * p[3][0], u * u * u * p[0][1] + 3 * u * u * t * p[1][1] + 3 * u * t * t * p[2][1] + t * t * t * p[3][1]]; };
/** Where on a segment the distance from one end reaches `d` (fromEnd: measured from p[3]). */
function paramAt(p: Pair[], d: number, fromEnd: boolean) {
  const o = fromEnd ? p[3] : p[0]; let prev = fromEnd ? 1 : 0;
  for (let k = 1; k <= 64; k++) { const t = fromEnd ? 1 - k / 64 : k / 64; const q = ptAt(p, t); if (Math.hypot(q[0] - o[0], q[1] - o[1]) >= d) { // refine
      let lo = prev, hi = t; for (let it = 0; it < 20; it++) { const m = (lo + hi) / 2; const r = ptAt(p, m); if ((Math.hypot(r[0] - o[0], r[1] - o[1]) >= d) === true) hi = m; else lo = m; } return (lo + hi) / 2; }
    prev = t; }
  return fromEnd ? 0 : 1;
}
const segLen = (p: Pair[]) => { let L = 0, q = p[0]; for (let k = 1; k <= 16; k++) { const r = ptAt(p, k / 16); L += Math.hypot(r[0] - q[0], r[1] - q[1]); q = r; } return L; };
const unit = (x: number, y: number): Pair => { const L = Math.hypot(x, y); return L < 1e-9 ? [0, 0] : [x / L, y / L]; };
/** A corner's geometry: the directions out of node i along both sides, the angle between them (0…π). */
export function cornerInfo(sp: Spline, i: number) {
  const N = sp.n.length; if (!sp.closed && (i === 0 || i === N - 1)) return null; const a = sp.n[i], pv = sp.n[(i - 1 + N) % N], nx = sp.n[(i + 1) % N];
  const dIn = Math.hypot(a.ix - a.x, a.iy - a.y) > 1e-6 ? unit(a.ix - a.x, a.iy - a.y) : unit(pv.x - a.x, pv.y - a.y);
  const dOut = Math.hypot(a.ox - a.x, a.oy - a.y) > 1e-6 ? unit(a.ox - a.x, a.oy - a.y) : unit(nx.x - a.x, nx.y - a.y);
  const th = Math.acos(Math.max(-1, Math.min(1, dIn[0] * dOut[0] + dIn[1] * dOut[1])));
  return { dIn, dOut, th, lenIn: segLen(segOf(pv, a)), lenOut: segLen(segOf(a, nx)) };
}
/** The biggest radius a corner can take (half of each side's length). */
export function maxRadius(sp: Spline, i: number) { const c = cornerInfo(sp, i); if (!c || c.th < 0.02 || c.th > Math.PI - 0.02) return 0; return Math.min(c.lenIn, c.lenOut) * 0.5 * Math.tan(c.th / 2); }
/** Round corners: `radii` keyed "subpath:node". Returns new splines (the arcs are cubic quarter-circle fits). */
export function roundCorners(sps: Spline[], radii: Record<string, number>): Spline[] {
  return sps.map((sp, si) => {
    const N = sp.n.length; const cut = sp.n.map((_, i) => {
      const r = radii[si + ':' + i] || 0; if (r <= 0) return null; const c = cornerInfo(sp, i); if (!c || c.th < 0.02 || c.th > Math.PI - 0.02) return null;
      const t = Math.min(r / Math.tan(c.th / 2), c.lenIn * 0.5, c.lenOut * 0.5); const rr = t * Math.tan(c.th / 2); return { t, r: rr, phi: Math.PI - c.th };
    });
    if (cut.every((x) => !x)) return sp;
    const seg = sp.closed ? N : N - 1; const trimmed: Pair[][] = [];
    for (let j = 0; j < seg; j++) {
      const a = sp.n[j], b = sp.n[(j + 1) % N]; let p = segOf(a, b);
      const s0 = cut[j] ? paramAt(p, cut[j]!.t, false) : 0; const s1 = cut[(j + 1) % N] ? paramAt(p, cut[(j + 1) % N]!.t, true) : 1;
      if (s1 < 1) p = split(p, s1)[0]; if (s0 > 0) p = split(p, s0 / Math.max(s1, 1e-9))[1];
      trimmed.push(p);
    }
    const nodes: SNode[] = []; const mk = (x: number, y: number, ix: number, iy: number, ox: number, oy: number, src: SNode): SNode => ({ ...src, x, y, ix, iy, ox, oy });
    for (let i = 0; i < N; i++) {
      const a = sp.n[i]; const pin = i > 0 || sp.closed ? trimmed[(i - 1 + seg) % seg] : null; const pout = i < seg ? trimmed[i] : null; const c = cut[i];
      if (!c || !pin || !pout) { nodes.push(mk(a.x, a.y, pin ? pin[2][0] : a.ix, pin ? pin[2][1] : a.iy, pout ? pout[1][0] : a.ox, pout ? pout[1][1] : a.oy, a)); continue; }
      const A = pin[3], B = pout[0]; const k = c.r * (4 / 3) * Math.tan(c.phi / 4);
      const dA = unit(pin[3][0] - pin[2][0], pin[3][1] - pin[2][1]), dB = unit(pout[0][0] - pout[1][0], pout[0][1] - pout[1][1]);
      const dAx = dA[0] || unit(a.x - A[0], a.y - A[1])[0], dAy = dA[1] || unit(a.x - A[0], a.y - A[1])[1], dBx = dB[0] || unit(a.x - B[0], a.y - B[1])[0], dBy = dB[1] || unit(a.x - B[0], a.y - B[1])[1];
      nodes.push(mk(A[0], A[1], pin[2][0], pin[2][1], A[0] + dAx * k, A[1] + dAy * k, a), mk(B[0], B[1], B[0] + dBx * k, B[1] + dBy * k, pout[1][0], pout[1][1], a));
    }
    return { closed: sp.closed, n: nodes };
  });
}

// ---------------------------------------------------------------- brushed strokes (Illustrator's width profiles and pattern brushes)
/** A custom stroke: a width profile (thickness along the stroke, 0…1 at 0…1 of its length) or a pattern (filled
 *  shapes in a box x 0…1 along, y −0.5…0.5 across, repeated along the stroke). */
export interface Brush { kind: 'profile' | 'pattern'; name?: string; prof?: number[]; motif?: Ring[]; aspect?: number; gap?: number; stretch?: boolean }
const lerpProf = (p: number[], t: number) => { const x = Math.max(0, Math.min(1, t)) * (p.length - 1); const i = Math.floor(x), f = x - i; return p[i] * (1 - f) + (p[Math.min(p.length - 1, i + 1)] ?? p[i]) * f; };
/** Points with their distance along the line. */
function measure(pts: Ring, closed: boolean) { const P = closed ? [...pts, pts[0]] : pts; const d = [0]; for (let i = 1; i < P.length; i++) d.push(d[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1])); return { P, d, L: d[d.length - 1] }; }
/** Position and normal at distance s. */
function along(m: ReturnType<typeof measure>, s: number): { x: number; y: number; nx: number; ny: number } {
  const { P, d, L } = m; s = Math.max(0, Math.min(L, s)); let lo = 0, hi = d.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (d[mid] <= s) lo = mid; else hi = mid; }
  const a = P[lo], b = P[hi]; const seg = d[hi] - d[lo] || 1e-9; const f = (s - d[lo]) / seg; const tx = (b[0] - a[0]) / seg, ty = (b[1] - a[1]) / seg;
  return { x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, nx: -ty, ny: tx };
}
/** The filled shape of a line drawn with a width profile (width w at the profile's 1). */
export function profileStroke(pts: Ring, closed: boolean, w: number, prof: number[]): MPoly {
  const m = measure(pts, closed); if (m.L < 1e-9) return []; const n = Math.max(24, Math.min(1200, Math.ceil(m.L / (w * 0.15 + 1e-9)))); const Lf: Ring = [], Rt: Ring = [];
  for (let i = 0; i <= n; i++) { const s = (m.L * i) / n; const p = along(m, s); const hw = (w / 2) * lerpProf(prof, i / n); Lf.push([p.x + p.nx * hw, p.y + p.ny * hw]); Rt.push([p.x - p.nx * hw, p.y - p.ny * hw]); }
  if (closed) { const a = [...Lf, Lf[0]], b = [...Rt, Rt[0]]; return xor([[a]], [[b]]); }
  const ring = [...Lf, ...Rt.reverse()]; ring.push(ring[0]); return union([[ring]]);
}
/** A motif repeated along a line, each copy bent to follow it (height w across the line). */
export function patternStroke(pts: Ring, closed: boolean, w: number, b: Brush): MPoly {
  const m = measure(pts, closed); if (m.L < 1e-9 || !b.motif?.length) return []; const len = w * (b.aspect || 1), gap = w * (b.gap || 0);
  let n = Math.max(1, Math.floor((m.L + gap) / (len + gap))); if (closed) n = Math.max(1, Math.round(m.L / (len + gap)));
  const unit = closed || b.stretch ? m.L / n : len + gap; const sc = closed || b.stretch ? (unit - gap) / len : 1; const out: MPoly = [];
  for (let k = 0; k < n; k++) for (const r of b.motif) {
    const q: Ring = r.map(([x, y]) => { const p = along(m, k * unit + x * len * sc); return [p.x + p.nx * y * w, p.y + p.ny * y * w] as [number, number]; });
    if (q.length > 2) out.push([closeRingX(q)]);
  }
  return out;
}
const closeRingX = (r: Ring): Ring => (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r);
const circ = (cx: number, cy: number, rx: number, ry = rx, n = 20): Ring => Array.from({ length: n }, (_, i) => [cx + Math.cos((i / n) * Math.PI * 2) * rx, cy + Math.sin((i / n) * Math.PI * 2) * ry] as [number, number]);
const prof = (f: (t: number) => number) => Array.from({ length: 33 }, (_, i) => +Math.max(0, f(i / 32)).toFixed(3));
/** Ready-made custom strokes. */
export const BRUSHES: Brush[] = [
  { kind: 'profile', name: 'Taper both ends', prof: prof((t) => Math.sin(Math.PI * t) ** 0.6) },
  { kind: 'profile', name: 'Taper end', prof: prof((t) => (1 - t) ** 0.7) },
  { kind: 'profile', name: 'Taper start', prof: prof((t) => t ** 0.7) },
  { kind: 'profile', name: 'Bulge', prof: prof((t) => 0.35 + 0.65 * Math.sin(Math.PI * t)) },
  { kind: 'profile', name: 'Teardrop', prof: prof((t) => Math.sin(Math.PI * Math.min(1, t * 1.6)) * (t < 0.31 ? 1 : 1 - (t - 0.31) * 0.9)) },
  { kind: 'profile', name: 'Ink', prof: prof((t) => (0.65 + 0.35 * Math.sin(t * 23) * Math.cos(t * 7)) * Math.min(1, t * 8, (1 - t) * 8)) },
  { kind: 'profile', name: 'Pinched', prof: prof((t) => 0.25 + 0.75 * Math.abs(Math.cos(Math.PI * t))) },
  { kind: 'pattern', name: 'Dots', motif: [circ(0.5, 0, 0.35, 0.35)], aspect: 1, gap: 0.6 },
  { kind: 'pattern', name: 'Dashes (rounded)', motif: [[...circ(0.2, 0, 0.2, 0.2).slice(5, 16), ...circ(0.8, 0, 0.2, 0.2).slice(15), ...circ(0.8, 0, 0.2, 0.2).slice(0, 6)]], aspect: 3, gap: 0.8 },
  { kind: 'pattern', name: 'Chevrons', motif: [[[0, -0.5], [0.45, -0.5], [1, 0], [0.45, 0.5], [0, 0.5], [0.55, 0]]], aspect: 0.8, gap: 0.3 },
  { kind: 'pattern', name: 'Zigzag', motif: [[[0, 0.1], [0.5, -0.5], [1, 0.1], [1, 0.5], [0.5, -0.1], [0, 0.5]]], aspect: 1.2, gap: 0, stretch: true },
  { kind: 'pattern', name: 'Wave', motif: [[...Array.from({ length: 17 }, (_, i) => [i / 16, Math.sin((i / 16) * Math.PI * 2) * 0.32 - 0.12] as [number, number]), ...Array.from({ length: 17 }, (_, i) => [(16 - i) / 16, Math.sin(((16 - i) / 16) * Math.PI * 2) * 0.32 + 0.12] as [number, number])]], aspect: 2, gap: 0, stretch: true },
  { kind: 'pattern', name: 'Stitches', motif: [[[0.1, -0.12], [0.9, -0.12], [0.9, 0.12], [0.1, 0.12]]], aspect: 2.2, gap: 0.9 },
  { kind: 'pattern', name: 'Cross stitch', motif: [[[0, -0.42], [0.12, -0.5], [1, 0.42], [0.88, 0.5]], [[0.88, -0.5], [1, -0.42], [0.12, 0.5], [0, 0.42]]], aspect: 1, gap: 0.25 },
  { kind: 'pattern', name: 'Chain', motif: [[...circ(0.5, 0, 0.5, 0.36, 24)], [...circ(0.5, 0, 0.3, 0.16, 24).reverse()]], aspect: 1.6, gap: -0.2 },
  { kind: 'pattern', name: 'Arrows', motif: [[[0, -0.12], [0.6, -0.12], [0.6, -0.4], [1, 0], [0.6, 0.4], [0.6, 0.12], [0, 0.12]]], aspect: 1.6, gap: 0.5 },
  { kind: 'pattern', name: 'Hearts', motif: [[...Array.from({ length: 28 }, (_, i) => { const t = (i / 28) * Math.PI * 2; const x = 16 * Math.sin(t) ** 3, y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t); return [0.5 + x / 36, -y / 36] as [number, number]; })]], aspect: 1, gap: 0.4 },
];
/** A brushed stroke's filled shape (in the line's own space). */
export function brushStroke(pts: Ring, closed: boolean, w: number, b: Brush): MPoly { return b.kind === 'profile' ? profileStroke(pts, closed, w, b.prof || [1, 1]) : patternStroke(pts, closed, w, b); }

/** An SVG (a whole document or just path data) as filled outlines in a unit box (x, y 0…1) plus its width / height,
 *  for pattern brushes. Shapes with a stroke and no fill become their stroke's outline. */
export function svgMotif(text: string): { rings: Ring[]; aspect: number } | null {
  let t = text.trim(); if (!t) return null;
  if (!/<svg[\s>]/i.test(t)) { if (/^[mM][\s\d.,-]/.test(t)) t = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${t.replace(/"/g, '')}"/></svg>`; else return null; }
  const doc = new DOMParser().parseFromString(t.slice(t.search(/<svg[\s>]/i)), 'image/svg+xml'); if (doc.querySelector('parsererror')) return null;
  const root = doc.documentElement;
  const inh = (e: Element, k: string) => { for (let x: Element | null = e; x; x = x.parentElement) { const m = (x.getAttribute('style') || '').match(new RegExp('(?:^|;)\\s*' + k + '\\s*:\\s*([^;]+)')); const v = (m ? m[1] : x.getAttribute(k) || '').trim(); if (v) return v; if (x === root) break; } return ''; };
  const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const parts: MPoly[] = [];
  for (const e of Array.from(root.querySelectorAll('path,rect,circle,ellipse,polygon,polyline,line'))) {
    if (e.closest('defs,clipPath,mask,marker,pattern,symbol') || inh(e, 'display') === 'none') continue;
    let m: M = [1, 0, 0, 1, 0, 0]; for (let x: Element | null = e; x && x !== root; x = x.parentElement) m = mul(parseT(x.getAttribute('transform')), m);
    const fill = inh(e, 'fill'), stroke = inh(e, 'stroke'); const tag = e.tagName.toLowerCase();
    const filled = fill !== 'none' && tag !== 'line' && tag !== 'polyline';
    if (filled) { const g = fillArea(e, m, 0.5, inh(e, 'fill-rule') || 'nonzero'); if (g.length) parts.push(g); }
    if (stroke && stroke !== 'none') { const w = (parseFloat(inh(e, 'stroke-width') || '1') || 1) * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
      const lines = elementSplines(e).map((sp) => ({ pts: splinePts(sp, m, Math.max(0.2, w * 0.2)), closed: sp.closed })).filter((l) => l.pts.length > 1);
      const g = strokeArea(lines, w, inh(e, 'stroke-linejoin') || 'miter', inh(e, 'stroke-linecap') || 'butt'); if (g.length) parts.push(g); }
  }
  if (!parts.length) return null;
  const all = union(...parts); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of all) for (const r of p) for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const w = Math.max(x1 - x0, 1e-6), hh = Math.max(y1 - y0, 1e-6); const tol = Math.max(w, hh) * 0.002;
  const rings: Ring[] = []; for (const p of all) for (const r of p) { const q = simplifyLoop(r, tol).map(([x, y]) => [(x - x0) / w, (y - y0) / hh] as [number, number]); if (q.length > 2) rings.push(q); }
  return { rings, aspect: w / hh };
}

/** Douglas–Peucker on a closed ring (split at its farthest point first: the plain version keeps nothing when the
 *  ends coincide). The result has no repeated closing point. */
export function simplifyLoop(r: Ring, tol: number): Ring {
  const q = r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r; if (q.length < 4) return q;
  let far = 1, fd = -1; for (let i = 1; i < q.length; i++) { const d = Math.hypot(q[i][0] - q[0][0], q[i][1] - q[0][1]); if (d > fd) { fd = d; far = i; } }
  return [...simplifyPts(q.slice(0, far + 1), tol).slice(0, -1), ...simplifyPts([...q.slice(far), q[0]], tol).slice(0, -1)];
}
