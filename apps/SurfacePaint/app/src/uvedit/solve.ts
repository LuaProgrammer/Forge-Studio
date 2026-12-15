// UV editor, solvers: ARAP (keeps sizes as well as angles, after LSCM), automatic cuts (open a closed part, cut where
// stretch is worst), straightening an island into a rectangle, and automatic seams. Pure functions over arrays.
import { welded, edgeKey, uvJoined } from './topo';

// ---------------------------------------------------------------- shared
/** How a triangle maps from 3D to UV: its strongest and weakest scale (null = degenerate). */
export function triScales(P: Float32Array, U: Float32Array, t: number): [number, number] | null {
  const p = t * 9, u = t * 6;
  const e1x = P[p + 3] - P[p], e1y = P[p + 4] - P[p + 1], e1z = P[p + 5] - P[p + 2], e2x = P[p + 6] - P[p], e2y = P[p + 7] - P[p + 1], e2z = P[p + 8] - P[p + 2];
  const l1 = Math.hypot(e1x, e1y, e1z); const A3 = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x) / 2;
  const s1u = U[u + 2] - U[u], s1v = U[u + 3] - U[u + 1], s2u = U[u + 4] - U[u], s2v = U[u + 5] - U[u + 1]; const AU = Math.abs(s1u * s2v - s1v * s2u) / 2;
  if (l1 < 1e-12 || A3 < 1e-14 || AU < 1e-14) return null;
  const q1x = l1, q2x = (e2x * e1x + e2y * e1y + e2z * e1z) / l1, q2y = (2 * A3) / l1, det = q1x * q2y;
  const j11 = (s1u * q2y) / det, j12 = (s2u * q1x - s1u * q2x) / det, j21 = (s1v * q2y) / det, j22 = (s2v * q1x - s1v * q2x) / det;
  const a = j11 * j11 + j21 * j21, b = j11 * j12 + j21 * j22, c = j12 * j12 + j22 * j22; const tr = a + c, dd = Math.sqrt(Math.max(0, (a - c) ** 2 + 4 * b * b));
  return [Math.sqrt((tr + dd) / 2), Math.sqrt(Math.max(1e-30, (tr - dd) / 2))];
}
/**
 * Stretch of a triangle against its island's texel density `dens` (UV units per model unit): how far its strongest
 * direction is above it or its weakest below it (1 = none). Counts squashing one way and parts of an island that are
 * bigger or smaller than the rest. −1 = degenerate.
 */
export function triStretch(P: Float32Array, U: Float32Array, t: number, dens = 0): number {
  const s = triScales(P, U, t); if (!s) return -1;
  if (!(dens > 0)) return s[0] / s[1];
  return Math.max(s[0] / dens, dens / s[1]);
}
/** The texel density of some triangles together (UV units per model unit). */
export function densityOf(P: Float32Array, U: Float32Array, tris: number[]) {
  let a3 = 0, au = 0;
  for (const t of tris) {
    const p = t * 9, u = t * 6;
    const ax = P[p + 3] - P[p], ay = P[p + 4] - P[p + 1], az = P[p + 5] - P[p + 2], bx = P[p + 6] - P[p], by = P[p + 7] - P[p + 1], bz = P[p + 8] - P[p + 2];
    a3 += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
    au += Math.abs((U[u + 2] - U[u]) * (U[u + 5] - U[u + 1]) - (U[u + 4] - U[u]) * (U[u + 3] - U[u + 1])) / 2;
  }
  return a3 > 0 ? Math.sqrt(au / a3) : 0;
}
/** Area-weighted mean stretch of some triangles (an island) against their own density. */
export function meanStretch(P: Float32Array, U: Float32Array, tris: number[]) {
  const d = densityOf(P, U, tris); let s = 0, a = 0;
  for (const t of tris) { const u = t * 6; const A = Math.abs((U[u + 2] - U[u]) * (U[u + 5] - U[u + 1]) - (U[u + 4] - U[u]) * (U[u + 3] - U[u + 1])) / 2; const st = triStretch(P, U, t, d); if (st < 0) continue; s += Math.min(st, 10) * A; a += A; }
  return a > 0 ? s / a : 1;
}

/** Conjugate gradients for a symmetric positive (semi)definite system; `x` holds the start and the answer. */
export function cg(n: number, mul: (x: Float64Array, out: Float64Array) => void, b: Float64Array, x: Float64Array, maxIt: number, tol = 1e-10, diag?: Float64Array) {
  // Jacobi-preconditioned: each unknown scaled by its own diagonal
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), Ap = new Float64Array(n);
  const inv = new Float64Array(n); for (let i = 0; i < n; i++) inv[i] = diag && diag[i] > 1e-300 ? 1 / diag[i] : 1;
  mul(x, Ap); let rz = 0, bb = 0, rr = 0;
  for (let i = 0; i < n; i++) { r[i] = b[i] - Ap[i]; z[i] = r[i] * inv[i]; p[i] = z[i]; rz += r[i] * z[i]; bb += b[i] * b[i]; rr += r[i] * r[i]; }
  const stop = tol * Math.max(bb, 1e-30);
  for (let it = 0; it < maxIt && rr > stop; it++) {
    mul(p, Ap); let pAp = 0; for (let i = 0; i < n; i++) pAp += p[i] * Ap[i]; if (pAp <= 1e-300) break;
    const al = rz / pAp; let rzn = 0; rr = 0;
    for (let i = 0; i < n; i++) { x[i] += al * p[i]; r[i] -= al * Ap[i]; z[i] = r[i] * inv[i]; rzn += r[i] * z[i]; rr += r[i] * r[i]; }
    const be = rzn / rz; rz = rzn; for (let i = 0; i < n; i++) p[i] = z[i] + be * p[i];
  }
}

/** Each chart triangle laid flat in its own plane (x0 = 0, x1 on the x axis) and its cotangent weights. */
export function flatTris(pos: Float32Array, tris: number[], scale = 1) {
  const n = tris.length; const X = new Float64Array(n * 6), W = new Float64Array(n * 3);
  tris.forEach((t, q) => {
    const p = t * 9;
    const ex = pos[p + 3] - pos[p], ey = pos[p + 4] - pos[p + 1], ez = pos[p + 5] - pos[p + 2], fx = pos[p + 6] - pos[p], fy = pos[p + 7] - pos[p + 1], fz = pos[p + 8] - pos[p + 2];
    const l1 = Math.hypot(ex, ey, ez) || 1e-12; const x2 = (ex * fx + ey * fy + ez * fz) / l1; const y2 = Math.hypot(ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx) / l1;
    X.set([0, 0, l1 * scale, 0, x2 * scale, y2 * scale], q * 6);
    // cot of the angle at corner k (weight of the opposite edge), kept positive so the system stays well behaved
    for (let k = 0; k < 3; k++) {
      const a = k, b = (k + 1) % 3, c = (k + 2) % 3;
      const ux = X[q * 6 + b * 2] - X[q * 6 + a * 2], uy = X[q * 6 + b * 2 + 1] - X[q * 6 + a * 2 + 1], vx = X[q * 6 + c * 2] - X[q * 6 + a * 2], vy = X[q * 6 + c * 2 + 1] - X[q * 6 + a * 2 + 1];
      const cr = Math.abs(ux * vy - uy * vx); W[q * 3 + k] = Math.max(1e-3, Math.min(1e3, (ux * vx + uy * vy) / Math.max(cr, 1e-20))) / 2;
    }
  });
  return { X, W };
}
/** The cotangent Laplacian of a chart as rows (neighbors + weights) and the diagonal. */
export function laplacian(n: number, corner: Int32Array, W: Float64Array, nT: number) {
  const rows: Map<number, number>[] = Array.from({ length: n }, () => new Map());
  for (let q = 0; q < nT; q++) for (let k = 0; k < 3; k++) {
    const i = corner[q * 3 + ((k + 1) % 3)], j = corner[q * 3 + ((k + 2) % 3)], w = W[q * 3 + k];
    rows[i].set(j, (rows[i].get(j) || 0) + w); rows[j].set(i, (rows[j].get(i) || 0) + w);
  }
  const ptr = new Int32Array(n + 1); for (let i = 0; i < n; i++) ptr[i + 1] = ptr[i] + rows[i].size;
  const col = new Int32Array(ptr[n]), val = new Float64Array(ptr[n]), diag = new Float64Array(n);
  for (let i = 0; i < n; i++) { let o = ptr[i]; for (const [j, w] of rows[i]) { col[o] = j; val[o] = w; o++; diag[i] += w; } }
  return { ptr, col, val, diag };
}

// ---------------------------------------------------------------- borders and a quick first layout
/** A chart's border loops (chart vertices in order), longest first. */
export function borderLoops(tris: number[], corner: Int32Array): number[][] {
  const has = new Set<number>(); const nT = tris.length; const K = (a: number, b: number) => a * 4294967296 + b;
  for (let q = 0; q < nT; q++) for (let k = 0; k < 3; k++) has.add(K(corner[q * 3 + k], corner[q * 3 + ((k + 1) % 3)]));
  const next = new Map<number, number>();
  for (let q = 0; q < nT; q++) for (let k = 0; k < 3; k++) { const a = corner[q * 3 + k], b = corner[q * 3 + ((k + 1) % 3)]; if (!has.has(K(b, a))) next.set(a, b); }
  const loops: number[][] = []; const seen = new Set<number>();
  for (const s0 of next.keys()) { if (seen.has(s0)) continue; const lp: number[] = []; let v = s0; while (!seen.has(v) && next.has(v)) { seen.add(v); lp.push(v); v = next.get(v)!; } if (lp.length > 2) loops.push(lp); }
  return loops.sort((a, b) => b.length - a.length);
}
/**
 * A fast first layout that never folds (Tutte): the longest border on a circle as long as it is in 3D, every inside
 * point at the weighted average of its neighbors. ARAP starts from it. Null when the chart has no border.
 */
export function circleInit(pos: Float32Array, tris: number[], corner: Int32Array, nv: number): Float32Array | null {
  const nT = tris.length; const loops = borderLoops(tris, corner); if (!loops.length) return null;
  const P3 = new Float64Array(nv * 3); tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { const v = corner[q * 3 + k]; P3[v * 3] = pos[t * 9 + k * 3]; P3[v * 3 + 1] = pos[t * 9 + k * 3 + 1]; P3[v * 3 + 2] = pos[t * 9 + k * 3 + 2]; } });
  const loop = loops[0]; const n = loop.length; const seg: number[] = []; let len = 0;
  for (let i = 0; i < n; i++) { const a = loop[i], b = loop[(i + 1) % n]; const d = Math.hypot(P3[a * 3] - P3[b * 3], P3[a * 3 + 1] - P3[b * 3 + 1], P3[a * 3 + 2] - P3[b * 3 + 2]); seg.push(d); len += d; }
  const R = len / (2 * Math.PI) || 1; const fixed = new Map<number, [number, number]>(); let acc = 0;
  loop.forEach((v, i) => { const a = (acc / (len || 1)) * Math.PI * 2; fixed.set(v, [R * Math.cos(a), R * Math.sin(a)]); acc += seg[i]; });
  // uniform weights keep it fold-free
  const nb: number[][] = Array.from({ length: nv }, () => []);
  for (let q = 0; q < nT; q++) for (let k = 0; k < 3; k++) { const a = corner[q * 3 + k], b = corner[q * 3 + ((k + 1) % 3)]; nb[a].push(b); nb[b].push(a); }
  const xs = new Float64Array(nv), ys = new Float64Array(nv), bx = new Float64Array(nv), by = new Float64Array(nv), dg = new Float64Array(nv);
  for (let i = 0; i < nv; i++) { const f = fixed.get(i); if (f) { xs[i] = bx[i] = f[0]; ys[i] = by[i] = f[1]; dg[i] = 1; continue; } dg[i] = nb[i].length || 1; for (const j of nb[i]) { const g = fixed.get(j); if (g) { bx[i] += g[0]; by[i] += g[1]; } } }
  const mul = (x: Float64Array, out: Float64Array) => { for (let i = 0; i < nv; i++) { if (fixed.has(i)) { out[i] = x[i]; continue; } let s2 = nb[i].length * x[i]; for (const j of nb[i]) if (!fixed.has(j)) s2 -= x[j]; out[i] = s2; } };
  const it = Math.min(2000, 60 + nv); cg(nv, mul, bx, xs, it, 1e-10, dg); cg(nv, mul, by, ys, it, 1e-10, dg);
  const out = new Float32Array(nv * 2); for (let i = 0; i < nv; i++) { out[i * 2] = xs[i]; out[i * 2 + 1] = ys[i]; } return out;
}

// ---------------------------------------------------------------- ARAP
/**
 * As-rigid-as-possible flattening (Liu et al. 2008): starting from `init` (LSCM), each triangle turns to its best fit,
 * then the vertices settle; repeated. The result keeps the 3D sizes (1 model unit = 1 UV unit).
 */
export function arap(pos: Float32Array, tris: number[], corner: Int32Array, nv: number, init: Float32Array, iters = 6, o: { fixed?: Set<number>; scale?: number } = {}): Float32Array {
  const nT = tris.length; if (nv < 3 || !nT) return init.slice();
  const { X, W } = flatTris(pos, tris, o.scale ?? 1); const Lp = laplacian(nv, corner, W, nT);
  const u = Float64Array.from(init.subarray(0, nv * 2));
  // held vertices: the pins (they keep their place), else one vertex so the system has an answer
  const held = o.fixed && o.fixed.size ? o.fixed : new Set([corner[0]]); const isH = new Uint8Array(nv); for (const i of held) isH[i] = 1;
  const mul = (x: Float64Array, out: Float64Array) => { for (let i = 0; i < nv; i++) { if (isH[i]) { out[i] = x[i]; continue; } let s = Lp.diag[i] * x[i]; for (let o2 = Lp.ptr[i]; o2 < Lp.ptr[i + 1]; o2++) { const j = Lp.col[o2]; if (!isH[j]) s -= Lp.val[o2] * x[j]; } out[i] = s; } };
  const xs = new Float64Array(nv), ys = new Float64Array(nv), bx = new Float64Array(nv), by = new Float64Array(nv);
  const R = new Float64Array(nT * 2); const dg = Lp.diag.slice(); for (const i of held) dg[i] = 1;
  for (let it = 0; it < iters; it++) {
    arapRotations(u, X, W, corner, nT, R);
    // global: L u = Σ w R (x_i − x_j), with the held vertices kept
    bx.fill(0); by.fill(0);
    for (let q = 0; q < nT; q++) {
      const c = R[q * 2], s = R[q * 2 + 1];
      for (let k = 0; k < 3; k++) {
        const a = (k + 1) % 3, b = (k + 2) % 3; const i = corner[q * 3 + a], j = corner[q * 3 + b]; const w = W[q * 3 + k];
        const dx = X[q * 6 + a * 2] - X[q * 6 + b * 2], dy = X[q * 6 + a * 2 + 1] - X[q * 6 + b * 2 + 1]; const rx = c * dx - s * dy, ry = s * dx + c * dy;
        bx[i] += w * rx; by[i] += w * ry; bx[j] -= w * rx; by[j] -= w * ry;
      }
    }
    for (let i = 0; i < nv; i++) { xs[i] = u[i * 2]; ys[i] = u[i * 2 + 1]; }
    // held vertices: their row is x = current, and their known values move to the others' right side
    for (const p of held) for (let o2 = Lp.ptr[p]; o2 < Lp.ptr[p + 1]; o2++) { const j = Lp.col[o2]; if (isH[j]) continue; bx[j] += Lp.val[o2] * xs[p]; by[j] += Lp.val[o2] * ys[p]; }
    for (const p of held) { bx[p] = xs[p]; by[p] = ys[p]; }
    const maxIt = Math.min(250, 30 + nv);
    cg(nv, mul, bx, xs, maxIt, 1e-9, dg); cg(nv, mul, by, ys, maxIt, 1e-9, dg);
    for (let i = 0; i < nv; i++) { u[i * 2] = xs[i]; u[i * 2 + 1] = ys[i]; }
  }
  return Float32Array.from(u);
}
/** ARAP's local step: the best rotation of each triangle (cos, sin) from its flat shape `X` to the layout `u`. */
export function arapRotations(u: ArrayLike<number>, X: Float64Array, W: Float64Array, corner: Int32Array, nT: number, R: Float64Array, only?: Uint8Array) {
  for (let q = 0; q < nT; q++) {
    if (only && !only[q]) continue;
    let s00 = 0, s01 = 0, s10 = 0, s11 = 0;
    for (let k = 0; k < 3; k++) {
      const a = (k + 1) % 3, b = (k + 2) % 3; const i = corner[q * 3 + a], j = corner[q * 3 + b]; const w = W[q * 3 + k];
      const dux = u[i * 2] - u[j * 2], duy = u[i * 2 + 1] - u[j * 2 + 1], dxx = X[q * 6 + a * 2] - X[q * 6 + b * 2], dxy = X[q * 6 + a * 2 + 1] - X[q * 6 + b * 2 + 1];
      s00 += w * dux * dxx; s01 += w * dux * dxy; s10 += w * duy * dxx; s11 += w * duy * dxy;
    }
    const th = Math.atan2(s10 - s01, s00 + s11); R[q * 2] = Math.cos(th); R[q * 2 + 1] = Math.sin(th);
  }
}

// ---------------------------------------------------------------- cuts
/** Shortest paths over the welded mesh edges of some triangles (3D lengths). */
export function edgeGraph(pos: Float32Array, tris: number[]) {
  const { vid } = welded(pos); const adj = new Map<number, Map<number, number>>(); const at = new Map<number, number>();
  const link = (a: number, b: number, d: number) => { let m = adj.get(a); if (!m) adj.set(a, (m = new Map())); m.set(b, d); };
  for (const t of tris) for (let k = 0; k < 3; k++) {
    const a = vid[t * 3 + k], b = vid[t * 3 + ((k + 1) % 3)]; const pa = t * 9 + k * 3, pb = t * 9 + ((k + 1) % 3) * 3;
    const d = Math.hypot(pos[pa] - pos[pb], pos[pa + 1] - pos[pb + 1], pos[pa + 2] - pos[pb + 2]); link(a, b, d); link(b, a, d); at.set(a, pa);
  }
  return { adj, at, vid };
}
export function dijkstra(adj: Map<number, Map<number, number>>, src: number | Iterable<number>, stopAt?: Set<number>) {
  const srcs = typeof src === 'number' ? [src] : [...src];
  const dist = new Map<number, number>(srcs.map((v) => [v, 0])); const prev = new Map<number, number>(); const heap: [number, number][] = srcs.map((v) => [0, v]);
  const push = (e: [number, number]) => { heap.push(e); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0]; const last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  let hit = -1;
  while (heap.length) {
    const [d, v] = pop(); if (d > (dist.get(v) ?? Infinity)) continue;
    if (stopAt?.has(v) && dist.get(v)! > 0) { hit = v; break; }
    for (const [w, l] of adj.get(v) || []) { const nd = d + l; if (nd < (dist.get(w) ?? Infinity)) { dist.set(w, nd); prev.set(w, v); push([nd, w]); } }
  }
  return { dist, prev, hit };
}
export const pathKeys = (prev: Map<number, number>, from: number, to: number) => { const out: string[] = []; let v = to; while (v !== from && prev.has(v)) { const p = prev.get(v)!; out.push(edgeKey(p, v)); v = p; } return out; };
/** A seam that opens a closed part: the shortest path between its two farthest-apart points (a sphere becomes a disk). */
export function openingCut(pos: Float32Array, tris: number[]): string[] {
  const { adj } = edgeGraph(pos, tris); const v0 = adj.keys().next().value; if (v0 === undefined) return [];
  const far = (s: number) => { const r = dijkstra(adj, s); let best = s, d = -1; for (const [v, x] of r.dist) if (x > d) { d = x; best = v; } return { v: best, r }; };
  const a = far(v0).v; const b = far(a); return pathKeys(b.r.prev, a, b.v);
}
/**
 * Tubes and rings: a chart with a second border about as long as its first (a sleeve, a band, a torus cut once) gets
 * a seam joining them, so it opens into one sheet. Small holes (eyes, sockets) are left alone.
 */
export function tubeCuts(pos: Float32Array, tris: number[], corner: Int32Array, nv: number, ratio = 0.35): string[] {
  const loops = borderLoops(tris, corner); if (loops.length < 2) return [];
  const { vid } = welded(pos); const wv = new Int32Array(nv);
  tris.forEach((t, q) => { for (let k = 0; k < 3; k++) wv[corner[q * 3 + k]] = vid[t * 3 + k]; });
  const at = new Map<number, number>(); tris.forEach((t, q) => { for (let k = 0; k < 3; k++) at.set(corner[q * 3 + k], t * 9 + k * 3); });
  const len = (lp: number[]) => { let l = 0; for (let i = 0; i < lp.length; i++) { const a = at.get(lp[i])!, b = at.get(lp[(i + 1) % lp.length])!; l += Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]); } return l; };
  const L = loops.map(len); const order = loops.map((_, i) => i).sort((a, b) => L[b] - L[a]);
  const { adj } = edgeGraph(pos, tris); const tree = new Set(loops[order[0]].map((v) => wv[v])); const out: string[] = [];
  for (const i of order.slice(1)) {
    if (L[i] < L[order[0]] * ratio) continue;
    const target = new Set(loops[i].map((v) => wv[v])); if ([...target].some((v) => tree.has(v))) continue;
    const r = dijkstra(adj, tree, target); if (r.hit < 0) continue;
    out.push(...pathKeys(r.prev, -1, r.hit)); let v = r.hit; while (r.prev.has(v)) { v = r.prev.get(v)!; tree.add(v); }
    for (const x of target) tree.add(x);
  }
  return out;
}
/**
 * Parts with handles (a torus, a mug's handle) cannot lie flat even when open: the cut graph (tree-cotree) gives the
 * seams that make them one sheet. A shortest-path tree over the chart's vertices (from its borders), a tree of the
 * triangles across the remaining edges; the edges left over, with dangling branches pruned, are the cuts. Returns
 * nothing for a chart that is already a disk (or a disk with holes).
 */
export function cutGraph(pos: Float32Array, tris: number[], corner: Int32Array, nv: number): string[] {
  const nT = tris.length; const { vid } = welded(pos);
  // the chart's edges and which triangles share them
  const idx = new Map<number, number>(); const ea: number[] = [], eb: number[] = [], t1: number[] = [], t2: number[] = []; const triE = new Int32Array(nT * 3);
  for (let q = 0; q < nT; q++) for (let k = 0; k < 3; k++) {
    let a = corner[q * 3 + k], b = corner[q * 3 + ((k + 1) % 3)]; if (a > b) [a, b] = [b, a];
    const key = a * nv + b; let e = idx.get(key);
    if (e === undefined) { e = ea.length; idx.set(key, e); ea.push(a); eb.push(b); t1.push(q); t2.push(-1); } else if (t2[e] < 0) t2[e] = q;
    triE[q * 3 + k] = e;
  }
  const nE = ea.length; const loops = borderLoops(tris, corner);
  const chi = nv - nE + nT; const genus = (2 - loops.length - chi) / 2; if (genus < 0.5) return [];
  // 3D position per chart vertex, welded id per chart vertex
  const P3 = new Float64Array(nv * 3), wv = new Int32Array(nv);
  tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { const v = corner[q * 3 + k]; P3[v * 3] = pos[t * 9 + k * 3]; P3[v * 3 + 1] = pos[t * 9 + k * 3 + 1]; P3[v * 3 + 2] = pos[t * 9 + k * 3 + 2]; wv[v] = vid[t * 3 + k]; } });
  const vAdj: number[][] = Array.from({ length: nv }, () => []); for (let e = 0; e < nE; e++) { vAdj[ea[e]].push(e); vAdj[eb[e]].push(e); }
  const isB = (e: number) => t2[e] < 0;
  // primal tree: Dijkstra from the border (or vertex 0 on a closed chart)
  const dist = new Float64Array(nv).fill(Infinity); const inT = new Uint8Array(nE); const done = new Uint8Array(nv);
  const src: number[] = []; for (const lp of loops) src.push(...lp); if (!src.length) src.push(0);
  const heap: [number, number, number][] = []; // dist, vertex, edge
  const push = (x: [number, number, number]) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0]; const last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  for (const v of src) { dist[v] = 0; push([0, v, -1]); }
  while (heap.length) {
    const [d, v, e] = pop(); if (done[v]) continue; done[v] = 1; if (e >= 0) inT[e] = 1;
    for (const f of vAdj[v]) { if (isB(f)) continue; const w = ea[f] === v ? eb[f] : ea[f]; if (done[w]) continue; const l = d + Math.hypot(P3[v * 3] - P3[w * 3], P3[v * 3 + 1] - P3[w * 3 + 1], P3[v * 3 + 2] - P3[w * 3 + 2]); if (l < dist[w]) { dist[w] = l; push([l, w, f]); } }
  }
  // dual tree: triangles joined across inside edges that are not in the primal tree
  const inC = new Uint8Array(nE); const seen = new Uint8Array(nT); const st = [0]; seen[0] = 1;
  while (st.length) { const q = st.pop()!; for (let k = 0; k < 3; k++) { const e = triE[q * 3 + k]; if (isB(e) || inT[e]) continue; const o = t1[e] === q ? t2[e] : t1[e]; if (o < 0 || seen[o]) continue; seen[o] = 1; inC[e] = 1; st.push(o); } }
  // the cut graph: every edge the dual tree does not cross; prune branches that end inside
  const cut = new Uint8Array(nE); const deg = new Int32Array(nv);
  for (let e = 0; e < nE; e++) if (!inC[e]) { cut[e] = 1; deg[ea[e]]++; deg[eb[e]]++; }
  const leaves: number[] = []; for (let v = 0; v < nv; v++) if (deg[v] === 1) leaves.push(v);
  while (leaves.length) {
    const v = leaves.pop()!; if (deg[v] !== 1) continue;
    const e = vAdj[v].find((f) => cut[f]); if (e === undefined || isB(e)) continue;
    cut[e] = 0; deg[ea[e]]--; deg[eb[e]]--; const w = ea[e] === v ? eb[e] : ea[e]; if (deg[w] === 1) leaves.push(w);
  }
  const out: string[] = []; for (let e = 0; e < nE; e++) if (cut[e] && !isB(e)) out.push(edgeKey(wv[ea[e]], wv[eb[e]]));
  return out;
}
/** The welded vertices on a chart's border (open in UV, at a seam, or the mesh's own edge). */
export function borderVerts(pos: Float32Array, uv: Float32Array, tris: number[], seams: Set<string>) {
  const { nb, vid } = welded(pos); const inSet = new Set(tris); const out = new Set<number>();
  for (const t of tris) for (let e = 0; e < 3; e++) {
    const o = nb[t * 3 + e]; const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)];
    if (o < 0 || !inSet.has(o) || seams.has(edgeKey(a, b)) || !uvJoined(uv, vid, t, e, o)) { out.add(a); out.add(b); }
  }
  return out;
}
/** A seam from the most stretched spot of some triangles to their nearest border: lets that area spread out. */
export function stretchCut(pos: Float32Array, uv: Float32Array, tris: number[], seams: Set<string>): string[] {
  const border = borderVerts(pos, uv, tris, seams); if (!border.size) return [];
  const { adj, vid } = edgeGraph(pos, tris);
  // the worst triangle's corner farthest from the border
  const dn = densityOf(pos, uv, tris); let worst = -1, ws = 0; for (const t of tris) { const s = triStretch(pos, uv, t, dn); if (s > ws) { ws = s; worst = t; } }
  if (worst < 0) return [];
  const toBorder = (v: number) => dijkstra(adj, v, border);
  let best: { keys: string[]; d: number } | null = null;
  for (let k = 0; k < 3; k++) {
    const v = vid[worst * 3 + k]; if (border.has(v)) continue; const r = toBorder(v); if (r.hit < 0) continue;
    const d = r.dist.get(r.hit)!; if (!best || d > best.d) best = { keys: pathKeys(r.prev, v, r.hit), d };
  }
  return best?.keys || [];
}

// ---------------------------------------------------------------- straight rectangles
/**
 * Straighten a chart into a rectangle: its border's four sharpest turns become the corners, each side is laid along an
 * edge of the rectangle by its 3D length, and the inside settles evenly between them. For strips (belts, treads,
 * trims). Returns null for a chart with holes or too few border points.
 */
export function rectify(pos: Float32Array, uv: Float32Array, tris: number[], corner: Int32Array, nv: number): Float32Array | null {
  const nT = tris.length; const loops = borderLoops(tris, corner);
  if (loops.length !== 1) return null;
  const loop = loops[0]; const n = loop.length; if (n < 4) return null;
  // positions per chart vertex: 3D (side lengths) and current UV (to find the corners)
  const P3 = new Float64Array(nv * 3), U2 = new Float64Array(nv * 2);
  tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { const v = corner[q * 3 + k]; P3.set([pos[t * 9 + k * 3], pos[t * 9 + k * 3 + 1], pos[t * 9 + k * 3 + 2]], v * 3); U2.set([uv[(t * 3 + k) * 2], uv[(t * 3 + k) * 2 + 1]], v * 2); } });
  // corners: the four sharpest turns in UV, at least an eighth of the loop apart
  const turn = loop.map((v, i) => {
    const a = loop[(i + n - 1) % n], c = loop[(i + 1) % n];
    const x1 = U2[v * 2] - U2[a * 2], y1 = U2[v * 2 + 1] - U2[a * 2 + 1], x2 = U2[c * 2] - U2[v * 2], y2 = U2[c * 2 + 1] - U2[v * 2 + 1];
    return Math.abs(Math.atan2(x1 * y2 - y1 * x2, x1 * x2 + y1 * y2));
  });
  // a clean outline turns sharply at exactly four points (a strip's short ends may be one edge long, so they can be
  // neighbors); otherwise take the four sharpest turns spread around the loop
  const order = loop.map((_, i) => i).sort((a, b) => turn[b] - turn[a]); let pick: number[] = order.filter((i) => turn[i] > Math.PI / 4);
  if (pick.length !== 4) {
    pick = []; const gap = Math.max(1, Math.floor(n / 8));
    for (const i of order) { if (pick.every((j) => Math.min(Math.abs(i - j), n - Math.abs(i - j)) >= gap)) pick.push(i); if (pick.length === 4) break; }
  }
  if (pick.length < 4) return null; pick.sort((a, b) => a - b);
  // sides by 3D length
  const d3 = (a: number, b: number) => Math.hypot(P3[a * 3] - P3[b * 3], P3[a * 3 + 1] - P3[b * 3 + 1], P3[a * 3 + 2] - P3[b * 3 + 2]);
  const sides = [0, 1, 2, 3].map((s) => { const out: number[] = []; for (let i = pick[s]; ; i = (i + 1) % n) { out.push(loop[i]); if (i === pick[(s + 1) % 4]) break; } return out; });
  const len = sides.map((sd) => { let l = 0; for (let i = 1; i < sd.length; i++) l += d3(sd[i - 1], sd[i]); return l || 1e-9; });
  // the loop runs counterclockwise (the mesh's facing), so sides go bottom, right, top, left
  const Wd = (len[0] + len[2]) / 2, H = (len[1] + len[3]) / 2;
  const ends: [number, number][] = [[0, 0], [Wd, 0], [Wd, H], [0, H]];
  const fixed = new Map<number, [number, number]>();
  sides.forEach((sd, s) => { const [x0, y0] = ends[s], [x1, y1] = ends[(s + 1) % 4]; let acc = 0; sd.forEach((v, i) => { if (i) acc += d3(sd[i - 1], v); const f = acc / len[s]; fixed.set(v, [x0 + (x1 - x0) * f, y0 + (y1 - y0) * f]); }); });
  // the inside: harmonic (each point at the weighted average of its neighbors)
  const { W } = flatTris(pos, tris); const Lp = laplacian(nv, corner, W, nT);
  const xs = new Float64Array(nv), ys = new Float64Array(nv), bx = new Float64Array(nv), by = new Float64Array(nv);
  for (let i = 0; i < nv; i++) { const f = fixed.get(i); if (f) { xs[i] = bx[i] = f[0]; ys[i] = by[i] = f[1]; } else { xs[i] = Wd / 2; ys[i] = H / 2; } }
  for (let i = 0; i < nv; i++) { if (fixed.has(i)) continue; for (let o = Lp.ptr[i]; o < Lp.ptr[i + 1]; o++) { const f = fixed.get(Lp.col[o]); if (f) { bx[i] += Lp.val[o] * f[0]; by[i] += Lp.val[o] * f[1]; } } }
  const mul = (x: Float64Array, out: Float64Array) => { for (let i = 0; i < nv; i++) { if (fixed.has(i)) { out[i] = x[i]; continue; } let s = Lp.diag[i] * x[i]; for (let o = Lp.ptr[i]; o < Lp.ptr[i + 1]; o++) { const j = Lp.col[o]; if (!fixed.has(j)) s -= Lp.val[o] * x[j]; } out[i] = s; } };
  const dg = Lp.diag.slice(); for (const i of fixed.keys()) dg[i] = 1;
  const it = Math.min(3000, 50 + nv * 2); cg(nv, mul, bx, xs, it, 1e-14, dg); cg(nv, mul, by, ys, it, 1e-14, dg);
  const out = new Float32Array(nv * 2); for (let i = 0; i < nv; i++) { out[i * 2] = xs[i]; out[i * 2 + 1] = ys[i]; }
  // mirrored (the loop ran the other way): flip across
  let neg = 0; for (let q = 0; q < nT; q++) { const a = corner[q * 3], b = corner[q * 3 + 1], c = corner[q * 3 + 2]; if ((out[b * 2] - out[a * 2]) * (out[c * 2 + 1] - out[a * 2 + 1]) - (out[c * 2] - out[a * 2]) * (out[b * 2 + 1] - out[a * 2 + 1]) < 0) neg++; }
  if (neg > nT / 2) for (let i = 0; i < nv; i++) out[i * 2 + 1] = H - out[i * 2 + 1];
  return out;
}

// ---------------------------------------------------------------- automatic seams
/** Seams where the surface folds sharper than `deg` degrees. */
export function sharpSeams(pos: Float32Array, start: number, count: number, deg: number): string[] {
  const { nb, vid } = welded(pos); const cosT = Math.cos((deg * Math.PI) / 180); const out: string[] = [];
  const nrm = (t: number) => { const p = t * 9; const ax = pos[p + 3] - pos[p], ay = pos[p + 4] - pos[p + 1], az = pos[p + 5] - pos[p + 2], bx = pos[p + 6] - pos[p], by = pos[p + 7] - pos[p + 1], bz = pos[p + 8] - pos[p + 2]; const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  for (let t = start; t < start + count; t++) {
    const n1 = nrm(t);
    for (let e = 0; e < 3; e++) { const o = nb[t * 3 + e]; if (o <= t || o < start || o >= start + count) continue; const n2 = nrm(o); if (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] < cosT) out.push(edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)])); }
  }
  return out;
}
/** Seams between the mesh's parts (objects it was made of). */
export function partSeams(pos: Float32Array, part: Uint16Array | undefined, start: number, count: number): string[] {
  if (!part) return []; const { nb, vid } = welded(pos); const out: string[] = [];
  for (let t = start; t < start + count; t++) for (let e = 0; e < 3; e++) { const o = nb[t * 3 + e]; if (o > t && o < start + count && part[o] !== part[t]) out.push(edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)])); }
  return out;
}
