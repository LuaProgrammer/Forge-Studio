// Splines for Material Graph (Substance Designer's Spline & Path tools). A spline is a list of anchors, each with a
// position in the tile (0–1, y up), a height, a thickness and two Bézier handles; segments between anchors are cubic.
// While a graph is compiled, a spline output is a SplineVal (a "handle" number below SPL_BASE stands for it in the
// engine graph's slots). Splines are plain data: nodes that read a picture (Sample height, Mask to spline, Warp) do it
// when the graph runs, through `deps` (engine nodes whose pictures `get` receives). Drawing nodes (Render, Fill,
// Mapper, Scatter, Flow mapper, Bridge mapper, the preview) draw real geometry into the tile, 9 times over so lines
// crossing an edge come back on the other side.
import { cssFamily } from '../core/fonts';
import * as THREE from 'three';
import { renderer, makeRT, pass, readRT, type RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';
import type { Graph } from './engine';

export interface SNode { x: number; y: number; h: number; t: number; ix: number; iy: number; ox: number; oy: number }
export interface Spline { closed: boolean; n: SNode[] }
export interface SplineVal { sig: string; deps: number[]; get: (tex: THREE.Texture[]) => Spline[] }
/** One point of a Poly Quadratic / Point list: position, height, smoothness (0 sharp, 1 smooth), thickness. */
export interface PPt { x: number; y: number; h?: number; s?: number; t?: number }
/** One point of a Spline (Cubic): its handles are offsets from it. */
export interface CPt { x: number; y: number; h?: number; t?: number; ix?: number; iy?: number; ox?: number; oy?: number; brk?: boolean }

// ---------------------------------------------------------------- handles (what stands for a spline in the engine graph)
export const SPL_BASE = -1000;
const REG = new Map<number, SplineVal>(); let nextId = SPL_BASE;
export const isSpl = (v: number | undefined): v is number => v != null && v <= SPL_BASE;
export function splHandle(v: SplineVal): number { const id = nextId--; REG.set(id, v); if (REG.size > 6000) REG.delete(REG.keys().next().value!); return id; }
export const splOf = (id: number | undefined): SplineVal => (isSpl(id) && REG.get(id)) || EMPTY;
export const EMPTY: SplineVal = { sig: '0', deps: [], get: () => [] };
export const fixed = (sig: string, s: Spline[]): SplineVal => ({ sig, deps: [], get: () => s });
/** A spline value made from others (and from pictures `extra`): their deps first, in order, then the pictures. */
export function derive(srcs: SplineVal[], sig: string, extra: number[], fn: (inp: Spline[][], pics: THREE.Texture[]) => Spline[]): SplineVal {
  const deps = [...srcs.flatMap((s) => s.deps), ...extra];
  return { sig: sig + '(' + srcs.map((s) => s.sig).join(',') + ')', deps, get: (tex) => { let k = 0; const inp = srcs.map((s) => { const t = tex.slice(k, k + s.deps.length); k += s.deps.length; return s.get(t); }); return fn(inp, tex.slice(k)); } };
}

// ---------------------------------------------------------------- building splines
const node = (x: number, y: number, h = 1, t = 0.05): SNode => ({ x, y, h, t, ix: x, iy: y, ox: x, oy: y });
/** Straight handles (a third of the way to the neighbors) where a handle sits on its anchor. */
function straighten(sp: Spline) {
  const N = sp.n.length; const seg = sp.closed ? N : N - 1;
  for (let i = 0; i < seg; i++) {
    const a = sp.n[i], b = sp.n[(i + 1) % N];
    if (a.ox === a.x && a.oy === a.y) { a.ox = a.x + (b.x - a.x) / 3; a.oy = a.y + (b.y - a.y) / 3; }
    if (b.ix === b.x && b.iy === b.y) { b.ix = b.x + (a.x - b.x) / 3; b.iy = b.y + (a.y - b.y) / 3; }
  }
  return sp;
}
/** Designer's Spline (Poly Quadratic): each inner point is the control point of a quadratic curve between the middles
 *  of its two sides; its smoothness shrinks that curve toward the point (0: a sharp corner through it). */
export function polyQuad(pts: PPt[], closed: boolean, smoothAdd = 0): Spline {
  const P = pts.filter(Boolean); const N = P.length; if (N < 2) return { closed: false, n: P.map((p) => node(p.x, p.y, p.h ?? 1, p.t ?? 0.05)) };
  const out: SNode[] = []; const at = (i: number) => P[(i + N) % N];
  const lerp = (a: PPt, b: PPt, k: number): SNode => node(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, (a.h ?? 1) + ((b.h ?? 1) - (a.h ?? 1)) * k, (a.t ?? 0.05) + ((b.t ?? 0.05) - (a.t ?? 0.05)) * k);
  for (let i = 0; i < N; i++) {
    const p = P[i]; const inner = closed || (i > 0 && i < N - 1);
    const s = Math.max(0, Math.min(1, (p.s ?? 1) + smoothAdd));
    if (!inner || s < 1e-4) { out.push(node(p.x, p.y, p.h ?? 1, p.t ?? 0.05)); continue; }
    const A = lerp(p, at(i - 1), 0.5 * s), B = lerp(p, at(i + 1), 0.5 * s);
    // quadratic A → B with control p, split in two cubics at its middle M, which carries the point's own height and
    // thickness (so a point's height is reached on the curve, not only blended between the half-way anchors)
    const M = node(0.25 * A.x + 0.5 * p.x + 0.25 * B.x, 0.25 * A.y + 0.5 * p.y + 0.25 * B.y, p.h ?? 1, p.t ?? 0.05);
    const q1x = (A.x + p.x) / 2, q1y = (A.y + p.y) / 2, q2x = (p.x + B.x) / 2, q2y = (p.y + B.y) / 2;
    A.ox = A.x + (2 / 3) * (q1x - A.x); A.oy = A.y + (2 / 3) * (q1y - A.y); M.ix = M.x + (2 / 3) * (q1x - M.x); M.iy = M.y + (2 / 3) * (q1y - M.y);
    M.ox = M.x + (2 / 3) * (q2x - M.x); M.oy = M.y + (2 / 3) * (q2y - M.y); B.ix = B.x + (2 / 3) * (q2x - B.x); B.iy = B.y + (2 / 3) * (q2y - B.y);
    out.push(A, M, B);
  }
  // drop anchors on top of each other (smoothness 0 next to each other, or the closing point)
  const n: SNode[] = [];
  for (const q of out) { const l = n[n.length - 1]; if (l && Math.hypot(l.x - q.x, l.y - q.y) < 1e-7) { l.ox = q.ox; l.oy = q.oy; } else n.push(q); }
  if (closed && n.length > 1) { const a = n[0], b = n[n.length - 1]; if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-7) { a.ix = b.ix; a.iy = b.iy; n.pop(); } }
  return straighten({ closed, n });
}
/** Designer's Spline (Cubic): points with handles (offsets). A missing handle is drawn smooth (Catmull-Rom). */
export function cubic(pts: CPt[], closed: boolean): Spline {
  const N = pts.length;
  const n = pts.map((p, i) => {
    const prev = pts[closed ? (i - 1 + N) % N : Math.max(0, i - 1)], next = pts[closed ? (i + 1) % N : Math.min(N - 1, i + 1)];
    const dx = (next.x - prev.x) / 6, dy = (next.y - prev.y) / 6;
    return { x: p.x, y: p.y, h: p.h ?? 1, t: p.t ?? 0.05, ix: p.x + (p.ix ?? -dx), iy: p.y + (p.iy ?? -dy), ox: p.x + (p.ox ?? dx), oy: p.y + (p.oy ?? dy) };
  });
  return { closed, n };
}
/** Smooth spline through points (Catmull-Rom handles): for traced shapes and resampled splines. */
export function through(pts: { x: number; y: number; h?: number; t?: number }[], closed: boolean, smooth = 1): Spline {
  return cubic(pts.map((p, i) => {
    const N = pts.length; const prev = pts[closed ? (i - 1 + N) % N : Math.max(0, i - 1)], next = pts[closed ? (i + 1) % N : Math.min(N - 1, i + 1)];
    const dx = ((next.x - prev.x) / 6) * smooth, dy = ((next.y - prev.y) / 6) * smooth;
    return { x: p.x, y: p.y, h: p.h, t: p.t, ix: -dx, iy: -dy, ox: dx, oy: dy };
  }), closed);
}
/** Designer's Spline Circle: `count` anchors with circle handles; an arc when start/end are not a full turn. */
export function circle(o: { cx: number; cy: number; rx: number; ry: number; count: number; rot: number; a0?: number; a1?: number; h?: number; t?: number }): Spline {
  const a0 = (o.a0 ?? 0) * Math.PI / 180, a1 = (o.a1 ?? 360) * Math.PI / 180; const full = Math.abs(a1 - a0) >= Math.PI * 2 - 1e-6;
  const N = Math.max(full ? 3 : 2, Math.round(o.count)); const steps = full ? N : N - 1; const da = (a1 - a0) / steps; const k = (4 / 3) * Math.tan(da / 4);
  const r = (o.rot * Math.PI) / 180; const c = Math.cos(r), s = Math.sin(r);
  const P = (x: number, y: number) => [o.cx + c * x - s * y, o.cy + s * x + c * y];
  const n: SNode[] = [];
  for (let i = 0; i < N; i++) {
    const a = a0 + da * i; const x = Math.cos(a) * o.rx, y = Math.sin(a) * o.ry; const tx = -Math.sin(a) * o.rx * k, ty = Math.cos(a) * o.ry * k;
    const [px, py] = P(x, y), [ix, iy] = P(x - tx, y - ty), [ox, oy] = P(x + tx, y + ty);
    n.push({ x: px, y: py, h: o.h ?? 1, t: o.t ?? 0.05, ix, iy, ox, oy });
  }
  return { closed: full, n };
}

// ---------------------------------------------------------------- sampling
export interface Flat { x: Float32Array; y: Float32Array; h: Float32Array; t: Float32Array; len: Float32Array; total: number; closed: boolean; anchors: number[] }
const bez = (p0: number, c1: number, c2: number, p1: number, t: number) => { const u = 1 - t; return u * u * u * p0 + 3 * u * u * t * c1 + 3 * u * t * t * c2 + t * t * t * p1; };
/** The spline as a line of points (`per` points per segment), with the length along it. */
export function flatten(sp: Spline, per = 16): Flat {
  const N = sp.n.length; const seg = sp.closed ? N : N - 1; const M = Math.max(1, seg) * per + 1;
  const x = new Float32Array(M), y = new Float32Array(M), h = new Float32Array(M), t = new Float32Array(M), len = new Float32Array(M); const anchors: number[] = [];
  if (N === 0) return { x: x.subarray(0, 0), y: y.subarray(0, 0), h, t, len, total: 0, closed: false, anchors };
  if (N === 1) { x[0] = sp.n[0].x; y[0] = sp.n[0].y; h[0] = sp.n[0].h; t[0] = sp.n[0].t; return { x: x.subarray(0, 1), y: y.subarray(0, 1), h, t, len, total: 0, closed: false, anchors: [0] }; }
  let k = 0;
  for (let i = 0; i < seg; i++) {
    const a = sp.n[i], b = sp.n[(i + 1) % N]; anchors.push(k);
    for (let j = 0; j < per; j++) { const s = j / per; x[k] = bez(a.x, a.ox, b.ix, b.x, s); y[k] = bez(a.y, a.oy, b.iy, b.y, s); h[k] = a.h + (b.h - a.h) * s; t[k] = a.t + (b.t - a.t) * s; k++; }
  }
  const last = sp.closed ? sp.n[0] : sp.n[N - 1]; x[k] = last.x; y[k] = last.y; h[k] = last.h; t[k] = last.t; if (!sp.closed) anchors.push(k); k++;
  for (let i = 1; i < k; i++) len[i] = len[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]);
  return { x: x.subarray(0, k), y: y.subarray(0, k), h: h.subarray(0, k), t: t.subarray(0, k), len: len.subarray(0, k), total: len[k - 1], closed: sp.closed, anchors };
}
/** A point at normalized length u (0–1) along a flattened spline, with its direction. */
export function at(f: Flat, u: number) {
  const L = Math.max(0, Math.min(1, u)) * f.total; const n = f.x.length; if (n < 2) return { x: f.x[0] ?? 0.5, y: f.y[0] ?? 0.5, h: f.h[0] ?? 1, t: f.t[0] ?? 0.05, dx: 1, dy: 0 };
  let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (f.len[m] < L) lo = m; else hi = m; }
  const d = f.len[hi] - f.len[lo] || 1e-9; const k = (L - f.len[lo]) / d; const dx = f.x[hi] - f.x[lo], dy = f.y[hi] - f.y[lo]; const dl = Math.hypot(dx, dy) || 1;
  return { x: f.x[lo] + dx * k, y: f.y[lo] + dy * k, h: f.h[lo] + (f.h[hi] - f.h[lo]) * k, t: f.t[lo] + (f.t[hi] - f.t[lo]) * k, dx: dx / dl, dy: dy / dl };
}
/** Even points along a spline (count of them; a closed one does not repeat its start). */
export function resample(sp: Spline, count: number) {
  const f = flatten(sp, 24); const n = Math.max(2, Math.round(count)); const out = [];
  for (let i = 0; i < n; i++) out.push(at(f, sp.closed ? i / n : i / (n - 1)));
  return out;
}
export function reverse(sp: Spline): Spline { return { closed: sp.closed, n: sp.n.slice().reverse().map((a) => ({ ...a, ix: a.ox, iy: a.oy, ox: a.ix, oy: a.iy })) }; }
export function mapPts(sp: Spline, f: (x: number, y: number) => [number, number], ht?: (a: SNode) => { h: number; t: number }): Spline {
  return { closed: sp.closed, n: sp.n.map((a) => { const [x, y] = f(a.x, a.y), [ix, iy] = f(a.ix, a.iy), [ox, oy] = f(a.ox, a.oy); const q = ht ? ht(a) : a; return { x, y, ix, iy, ox, oy, h: q.h, t: q.t }; }) };
}
/** Part of a spline from u0 to u1 (normalized length), as a smooth spline through `res` points. */
export function trim(sp: Spline, u0: number, u1: number, res = 48): Spline {
  if (u0 <= 0 && u1 >= 1) return sp;
  const f = flatten(sp, 24); const pts = []; const n = Math.max(2, res);
  for (let i = 0; i < n; i++) pts.push(at(f, u0 + (u1 - u0) * (i / (n - 1))));
  return through(pts, false);
}

// ---------------------------------------------------------------- reading a picture (for nodes that sample one)
let readRT_: RT | null = null; let copyMat: THREE.ShaderMaterial | null = null;
const READ = 256;
/** A picture's colors (READ × READ), with a nearest, wrapping lookup in tile coordinates: [r, g, b] 0–1. */
export function rgbOf(tex: THREE.Texture | undefined): ((u: number, v: number) => [number, number, number]) | null {
  if (!tex) return null;
  if (!readRT_) readRT_ = makeRT(READ, READ);
  copyMat ||= passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(uA, vUv).rgb, 1.0); }`, { uA: { value: null } });
  copyMat.uniforms.uA.value = tex; pass(copyMat, readRT_); copyMat.uniforms.uA.value = null;
  const px = readRT(readRT_, READ, READ);
  return (u, v) => { const x = Math.floor((((u % 1) + 1) % 1) * READ) % READ, y = Math.floor((((v % 1) + 1) % 1) * READ) % READ; const i = (y * READ + x) * 4; return [px[i] / 255, px[i + 1] / 255, px[i + 2] / 255]; };
}
/** A picture as a gray table (READ × READ) and a bilinear, wrapping lookup in tile coordinates. */
export function grayOf(tex: THREE.Texture | undefined): ((u: number, v: number) => number) | null {
  if (!tex) return null;
  if (!readRT_) readRT_ = makeRT(READ, READ);
  copyMat ||= passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(uA, vUv).rgb, 1.0); }`, { uA: { value: null } });
  copyMat.uniforms.uA.value = tex; pass(copyMat, readRT_); copyMat.uniforms.uA.value = null;
  const px = readRT(readRT_, READ, READ); const g = new Float32Array(READ * READ);
  for (let i = 0; i < g.length; i++) g[i] = (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255;
  return (u, v) => {
    const fx = (((u % 1) + 1) % 1) * READ - 0.5, fy = (((v % 1) + 1) % 1) * READ - 0.5; const x0 = Math.floor(fx), y0 = Math.floor(fy); const ax = fx - x0, ay = fy - y0;
    const W = (x: number, y: number) => g[(((y % READ) + READ) % READ) * READ + (((x % READ) + READ) % READ)];
    return (W(x0, y0) * (1 - ax) + W(x0 + 1, y0) * ax) * (1 - ay) + (W(x0, y0 + 1) * (1 - ax) + W(x0 + 1, y0 + 1) * ax) * ay;
  };
}

// ---------------------------------------------------------------- tracing (mask to spline, text to spline)
/** Outlines of the light parts of a gray table (w × h, row 0 at the top), as closed point loops in 0–1 (y up). Marching
 *  squares, joined into loops, simplified (Douglas–Peucker, `tol` in pixels). */
export function traceLoops(g: Float32Array, w: number, h: number, thr = 0.5, tol = 1, minPts = 4): { x: number; y: number }[][] {
  const V = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : g[y * w + x]);
  const segs = new Map<string, [number, number, number, number][]>(); const list: [number, number, number, number][] = [];
  const key = (x: number, y: number) => Math.round(x * 4) + ',' + Math.round(y * 4);
  const lerp = (a: number, b: number) => (Math.abs(b - a) < 1e-6 ? 0.5 : (thr - a) / (b - a));
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const a = V(x, y), b = V(x + 1, y), c = V(x + 1, y + 1), d = V(x, y + 1);
    const idx = (a > thr ? 1 : 0) | (b > thr ? 2 : 0) | (c > thr ? 4 : 0) | (d > thr ? 8 : 0); if (idx === 0 || idx === 15) continue;
    const T = [x + lerp(a, b), y], R = [x + 1, y + lerp(b, c)], B = [x + lerp(d, c), y + 1], L = [x, y + lerp(a, d)];
    const E: Record<number, number[][][]> = { 1: [[L, T]], 2: [[T, R]], 3: [[L, R]], 4: [[R, B]], 5: [[L, T], [R, B]], 6: [[T, B]], 7: [[L, B]], 8: [[B, L]], 9: [[B, T]], 10: [[T, R], [B, L]], 11: [[B, R]], 12: [[R, L]], 13: [[R, T]], 14: [[T, L]] };
    for (const [p, q] of E[idx]) { const s: [number, number, number, number] = [p[0], p[1], q[0], q[1]]; list.push(s); const k = key(p[0], p[1]); (segs.get(k) || segs.set(k, []).get(k)!).push(s); }
  }
  const used = new Set<any>(); const loops: { x: number; y: number }[][] = [];
  for (const s0 of list) {
    if (used.has(s0)) continue; used.add(s0); const loop = [[s0[0], s0[1]], [s0[2], s0[3]]]; let cur = s0;
    for (let guard = 0; guard < 200000; guard++) {
      const nx = (segs.get(key(cur[2], cur[3])) || []).find((s) => !used.has(s)); if (!nx) break; used.add(nx); loop.push([nx[2], nx[3]]); cur = nx;
    }
    if (loop.length < minPts) continue;
    // a loop ends where it starts: simplify its two halves (split at the point farthest from the start)
    if (Math.hypot(loop[0][0] - loop[loop.length - 1][0], loop[0][1] - loop[loop.length - 1][1]) < 1e-6) loop.pop();
    let far = 0, fd = -1; for (let k = 1; k < loop.length; k++) { const d = Math.hypot(loop[k][0] - loop[0][0], loop[k][1] - loop[0][1]); if (d > fd) { fd = d; far = k; } }
    const simp = [...dp(loop.slice(0, far + 1), tol).slice(0, -1), ...dp([...loop.slice(far), loop[0]], tol).slice(0, -1)]; if (simp.length < 3) continue;
    loops.push(simp.map(([x, y]) => ({ x: (x + 0.5) / w, y: 1 - (y + 0.5) / h })));
  }
  return loops;
}
function dp(pts: number[][], tol: number): number[][] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st: [number, number][] = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop()!; let md = 0, mi = -1; const [ax, ay] = pts[a], [bx, by] = pts[b]; const L = Math.hypot(bx - ax, by - ay) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  const out = pts.filter((_, i) => keep[i]); if (out.length > 2) { const f = out[0], l = out[out.length - 1]; if (Math.hypot(f[0] - l[0], f[1] - l[1]) < 1e-6) out.pop(); }
  return out;
}
/** Text drawn with the system's fonts, traced into closed splines (letters and their holes). */
export function textLoops(o: { text: string; font: string; bold?: boolean; italic?: boolean; size: number; x: number; y: number; align: number; spacing: number; lineH: number; rot: number; tol: number }): { x: number; y: number }[][] {
  const W = 1024; const c = document.createElement('canvas'); c.width = c.height = W; const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, W); ctx.fillStyle = '#fff';
  const px = Math.max(4, o.size * W); ctx.font = `${o.italic ? 'italic ' : ''}${o.bold ? 'bold ' : ''}${px}px ${cssFamily(o.font || 'sans-serif')}`;
  try { (ctx as any).letterSpacing = o.spacing * px + 'px'; } catch { /* older engines */ }
  ctx.textAlign = (['left', 'center', 'right'] as const)[o.align] || 'center'; ctx.textBaseline = 'middle';
  ctx.translate(o.x * W, (1 - o.y) * W); ctx.rotate((-o.rot * Math.PI) / 180);
  const lines = (o.text || ' ').split('\n'); const lh = px * o.lineH;
  lines.forEach((ln, i) => ctx.fillText(ln, 0, (i - (lines.length - 1) / 2) * lh));
  const d = ctx.getImageData(0, 0, W, W).data; const g = new Float32Array(W * W); for (let i = 0; i < g.length; i++) g[i] = d[i * 4] / 255;
  return traceLoops(g, W, W, 0.5, o.tol, 6);
}

// ---------------------------------------------------------------- SVG path data → splines
/** An SVG path's `d` (M L H V C S Q T A Z, absolute and relative) as cubic splines, fitted into the tile. */
export function svgSplines(d: string, o: { fit: boolean; margin: number; flipY: boolean } = { fit: true, margin: 0.05, flipY: true }): Spline[] {
  const tok = (d || '').match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || []; let i = 0;
  const num = () => parseFloat(tok[i++] as string); const isNum = () => i < tok.length && !/^[a-zA-Z]$/.test(tok[i]);
  const out: { closed: boolean; n: SNode[] }[] = []; let cur: SNode[] | null = null; let x = 0, y = 0, sx = 0, sy = 0, lc: [number, number] | null = null, lq: [number, number] | null = null; let cmd = '';
  const start = (px: number, py: number) => { cur = [node(px, py)]; out.push({ closed: false, n: cur }); sx = px; sy = py; };
  const cub = (c1x: number, c1y: number, c2x: number, c2y: number, px: number, py: number) => { if (!cur) start(x, y); const l = cur![cur!.length - 1]; l.ox = c1x; l.oy = c1y; const nn = node(px, py); nn.ix = c2x; nn.iy = c2y; cur!.push(nn); x = px; y = py; };
  const line = (px: number, py: number) => cub(x + (px - x) / 3, y + (py - y) / 3, x + (2 * (px - x)) / 3, y + (2 * (py - y)) / 3, px, py);
  while (i < tok.length) {
    if (!isNum()) cmd = tok[i++]; const rel = cmd === cmd.toLowerCase(); const C = cmd.toUpperCase(); const ox = rel ? x : 0, oy = rel ? y : 0;
    if (C === 'Z') { if (cur) { const s = out[out.length - 1]; const f = s.n[0], l = s.n[s.n.length - 1]; if (s.n.length > 1 && Math.hypot(f.x - l.x, f.y - l.y) < 1e-9) { f.ix = l.ix; f.iy = l.iy; s.n.pop(); } s.closed = true; } x = sx; y = sy; cur = null; lc = lq = null; continue; }
    if (!isNum()) { i++; continue; }
    if (C === 'M') { const px = num() + ox, py = num() + oy; start(px, py); x = px; y = py; cmd = rel ? 'l' : 'L'; lc = lq = null; continue; }
    if (C === 'L') { line(num() + ox, num() + oy); lc = lq = null; }
    else if (C === 'H') { line(num() + ox, y); lc = lq = null; }
    else if (C === 'V') { line(x, num() + oy); lc = lq = null; }
    else if (C === 'C') { const a = num() + ox, b = num() + oy, c = num() + ox, e = num() + oy, f = num() + ox, gg = num() + oy; cub(a, b, c, e, f, gg); lc = [c, e]; lq = null; }
    else if (C === 'S') { const a = lc ? 2 * x - lc[0] : x, b = lc ? 2 * y - lc[1] : y; const c = num() + ox, e = num() + oy, f = num() + ox, gg = num() + oy; cub(a, b, c, e, f, gg); lc = [c, e]; lq = null; }
    else if (C === 'Q' || C === 'T') {
      let qx: number, qy: number; if (C === 'Q') { qx = num() + ox; qy = num() + oy; } else { qx = lq ? 2 * x - lq[0] : x; qy = lq ? 2 * y - lq[1] : y; }
      const px = num() + ox, py = num() + oy; cub(x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), px + (2 / 3) * (qx - px), py + (2 / 3) * (qy - py), px, py); lq = [qx, qy]; lc = null;
    } else if (C === 'A') {
      const rx0 = num(), ry0 = num(), phi = (num() * Math.PI) / 180, fa = num(), fs = num(), px = num() + ox, py = num() + oy;
      arcTo(x, y, rx0, ry0, phi, !!fa, !!fs, px, py, cub); lc = lq = null;
    } else i++;
  }
  const sps = out.filter((s) => s.n.length > 1);
  if (!sps.length) return [];
  // fit into the tile (y flipped: SVG's y goes down)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of sps) for (const a of s.n) for (const [px, py] of [[a.x, a.y], [a.ix, a.iy], [a.ox, a.oy]]) { x0 = Math.min(x0, px); y0 = Math.min(y0, py); x1 = Math.max(x1, px); y1 = Math.max(y1, py); }
  const sc = o.fit ? (1 - 2 * o.margin) / Math.max(x1 - x0, y1 - y0, 1e-9) : 1; const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const f = (px: number, py: number): [number, number] => o.fit ? [0.5 + (px - cx) * sc, 0.5 + (o.flipY ? -1 : 1) * (py - cy) * sc] : [px, o.flipY ? 1 - py : py];
  return sps.map((s) => mapPts(s, f));
}
function arcTo(x1: number, y1: number, rx: number, ry: number, phi: number, fa: boolean, fs: boolean, x2: number, y2: number, cub: (...a: number[]) => void) {
  if (!rx || !ry) { cub(x1 + (x2 - x1) / 3, y1 + (y2 - y1) / 3, x1 + (2 * (x2 - x1)) / 3, y1 + (2 * (y2 - y1)) / 3, x2, y2); return; }
  rx = Math.abs(rx); ry = Math.abs(ry); const c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2; const xp = c * dx + s * dy, yp = -s * dx + c * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry); if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num_ = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp; const den = rx * rx * yp * yp + ry * ry * xp * xp;
  let k = Math.sqrt(Math.max(0, num_ / den)); if (fa === fs) k = -k;
  const cxp = (k * rx * yp) / ry, cyp = (-k * ry * xp) / rx; const cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry); let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI; else if (fs && dt < 0) dt += 2 * Math.PI;
  const segs = Math.ceil(Math.abs(dt) / (Math.PI / 2)); const d = dt / segs; const kk = (4 / 3) * Math.tan(d / 4);
  const P = (t: number) => [cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c];
  const D = (t: number) => [-rx * Math.sin(t) * c - ry * Math.cos(t) * s, -rx * Math.sin(t) * s + ry * Math.cos(t) * c];
  for (let i = 0; i < segs; i++) { const a = t1 + d * i, b = a + d; const [ax, ay] = P(a), [bx, by] = P(b), [dax, day] = D(a), [dbx, dby] = D(b); cub(ax + kk * dax, ay + kk * day, bx - kk * dbx, by - kk * dby, bx, by); }
}

// ---------------------------------------------------------------- shapes (pattern paths)
export const SHAPE_KINDS = ['Star', 'Polygon', 'Heart', 'Rounded rectangle', 'Wave', 'Zigzag', 'Spiral', 'Infinity', 'Flower', 'Gear', 'Arrow', 'Cross', 'Drop', 'Crescent', 'Lightning'];
/** Ready-made shapes: [closed, points (Poly Quadratic: x, y, smoothness)]. Centered on 0.5, about `r` across. */
export function shapePoints(kind: number, o: { n: number; inner: number; r: number; turns: number; amp: number; round: number }): { closed: boolean; pts: PPt[] } {
  const N = Math.max(3, Math.round(o.n)); const R = o.r; const P = (a: number, r: number, s = 0): PPt => ({ x: 0.5 + Math.cos(a) * r, y: 0.5 + Math.sin(a) * r, s });
  const pts: PPt[] = []; const rd = o.round;
  switch (kind) {
    case 0: for (let i = 0; i < N * 2; i++) pts.push(P(Math.PI / 2 + (i * Math.PI) / N, i % 2 ? R * o.inner : R, rd)); return { closed: true, pts };
    case 1: for (let i = 0; i < N; i++) pts.push(P(Math.PI / 2 + (i * 2 * Math.PI) / N, R, rd)); return { closed: true, pts };
    case 2: { for (let i = 0; i < 48; i++) { const t = (i / 48) * Math.PI * 2; const x = 16 * Math.pow(Math.sin(t), 3), y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t); pts.push({ x: 0.5 + (x / 34) * R * 2, y: 0.52 + (y / 34) * R * 2, s: 1 }); } return { closed: true, pts }; }
    case 3: { const w = R, hh = R * o.inner; for (const [x, y] of [[-w, -hh], [w, -hh], [w, hh], [-w, hh]]) pts.push({ x: 0.5 + x, y: 0.5 + y, s: rd }); return { closed: true, pts }; }
    case 4: { const n = N * 2; for (let i = 0; i <= n * 4; i++) { const u = i / (n * 4); pts.push({ x: 0.5 - R + u * 2 * R, y: 0.5 + Math.sin(u * Math.PI * n) * o.amp * R, s: 1 }); } return { closed: false, pts }; }
    case 5: { const n = N * 2; for (let i = 0; i <= n; i++) pts.push({ x: 0.5 - R + (i / n) * 2 * R, y: 0.5 + (i % 2 ? 1 : -1) * o.amp * R, s: rd }); return { closed: false, pts }; }
    case 6: { const n = Math.round(o.turns * 16); for (let i = 0; i <= n; i++) { const t = i / n; const a = t * o.turns * Math.PI * 2; pts.push(P(a, R * (o.inner * (1 - t) * 0.0 + t), 1)); } return { closed: false, pts }; }
    case 7: { for (let i = 0; i < 40; i++) { const t = (i / 40) * Math.PI * 2; const d = 1 + Math.sin(t) ** 2; pts.push({ x: 0.5 + (R * Math.cos(t)) / d, y: 0.5 + (R * Math.sin(t) * Math.cos(t)) / d, s: 1 }); } return { closed: true, pts }; }
    case 8: { for (let i = 0; i < N * 4; i++) { const a = (i / (N * 4)) * Math.PI * 2; pts.push(P(a, R * (o.inner + (1 - o.inner) * Math.abs(Math.cos((a * N) / 2))), 1)); } return { closed: true, pts }; }
    case 9: { for (let i = 0; i < N; i++) { const a = (i / N) * Math.PI * 2, d = Math.PI / N; for (const [aa, rr] of [[a - d * 0.45, R * o.inner], [a - d * 0.25, R], [a + d * 0.25, R], [a + d * 0.45, R * o.inner]]) pts.push(P(aa, rr, rd * 0.5)); } return { closed: true, pts }; }
    case 10: { const w = R * 0.3, hl = R * 0.6; for (const [x, y] of [[-R, -w], [R - hl, -w], [R - hl, -R * 0.7], [R, 0], [R - hl, R * 0.7], [R - hl, w], [-R, w]]) pts.push({ x: 0.5 + x, y: 0.5 + y, s: rd }); return { closed: true, pts }; }
    case 11: { const w = R * o.inner * 0.5; for (const [x, y] of [[-w, -R], [w, -R], [w, -w], [R, -w], [R, w], [w, w], [w, R], [-w, R], [-w, w], [-R, w], [-R, -w], [-w, -w]]) pts.push({ x: 0.5 + x, y: 0.5 + y, s: rd }); return { closed: true, pts }; }
    case 12: { pts.push({ x: 0.5, y: 0.5 + R, s: 0 }); for (let i = 0; i <= 12; i++) { const a = Math.PI * (1.15 + (i / 12) * 0.7 * 1) ; void a; } for (let i = 0; i < 20; i++) { const a = -Math.PI * 0.15 - (i / 19) * Math.PI * 0.7 - Math.PI * 0.0; void a; }
      for (let i = 0; i <= 16; i++) { const a = Math.PI * 0.15 - (i / 16) * Math.PI * 1.3; pts.push({ x: 0.5 + Math.cos(a) * R * 0.6, y: 0.5 - R * 0.25 + Math.sin(a) * R * 0.6, s: 1 }); } return { closed: true, pts }; }
    case 13: { for (let i = 0; i <= 16; i++) { const a = Math.PI / 2 + (i / 16) * Math.PI; pts.push(P(a, R, 1)); } for (let i = 16; i >= 0; i--) { const a = Math.PI / 2 + (i / 16) * Math.PI; pts.push({ x: 0.5 + R * 0.35 + Math.cos(a) * R * 0.8, y: 0.5 + Math.sin(a) * R, s: 1 }); } return { closed: true, pts }; }
    default: { for (const [x, y] of [[0.1, 1], [-0.45, -0.1], [0.05, -0.1], [-0.1, -1], [0.45, 0.15], [-0.05, 0.15]]) pts.push({ x: 0.5 + x * R, y: 0.5 + y * R, s: rd * 0.3 }); return { closed: true, pts }; }
  }
}

// ---------------------------------------------------------------- drawing (custom engine nodes)
const cam = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1);
const scene = new THREE.Scene();
const OFFS = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];
type BlendKind = 'max' | 'add' | 'over';
function setBlend(m: THREE.ShaderMaterial, b: BlendKind) {
  m.transparent = true; m.depthTest = false; m.depthWrite = false; m.blending = THREE.CustomBlending;
  if (b === 'max') { m.blendEquation = THREE.MaxEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; }
  else if (b === 'add') { m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor; }
  else { m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; }
  m.blendEquationAlpha = THREE.MaxEquation; m.blendSrcAlpha = THREE.OneFactor; m.blendDstAlpha = THREE.OneFactor; m.needsUpdate = true;
}
const VS = `uniform vec2 uOff; varying vec2 vQ; attribute vec2 aQ; attribute vec4 aD; varying vec4 vD; attribute vec4 aE; varying vec4 vE; varying vec2 vPos;
  void main(){ vQ = aQ; vD = aD; vE = aE; vPos = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position.xy + uOff, 0.0, 1.0); }`;
const HASH = `float hash1(float n){ return fract(sin(n*127.1 + 311.7)*43758.5453); }`;
function mat(fs: string, uni: Record<string, any>, b: BlendKind) {
  const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: HASH + '\n' + fs, uniforms: { uOff: { value: new THREE.Vector2() }, ...uni }, side: THREE.DoubleSide });
  setBlend(m, b); return m;
}
/** Draw meshes into rt over what is there (9 times: the tile wraps). */
function drawTiled(rt: RT, meshes: THREE.Mesh[]) {
  const ac = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(rt);
  for (const m of meshes) { scene.add(m); m.frustumCulled = false; }
  for (const [ox, oy] of OFFS) { for (const m of meshes) ((m.material as THREE.ShaderMaterial).uniforms.uOff.value as THREE.Vector2).set(ox, oy); renderer.render(scene, cam); }
  for (const m of meshes) { scene.remove(m); m.geometry.dispose(); }
  renderer.autoClear = ac;
}
let bgMat: THREE.ShaderMaterial | null = null;
/** Start the target: the background picture (times `k`), or a flat value. */
function startWith(rt: RT, bg: THREE.Texture | undefined, k = 1, flat: [number, number, number] = [0, 0, 0]) {
  bgMat ||= passMat(`uniform sampler2D uA; uniform float uK, uHas; uniform vec3 uF; varying vec2 vUv; void main(){ gl_FragColor = vec4(uHas > 0.5 ? texture2D(uA, vUv).rgb*uK : uF, 1.0); }`, { uA: { value: null }, uK: { value: 1 }, uHas: { value: 0 }, uF: { value: new THREE.Vector3() } });
  bgMat.uniforms.uA.value = bg || null; bgMat.uniforms.uK.value = k; bgMat.uniforms.uHas.value = bg ? 1 : 0; (bgMat.uniforms.uF.value as THREE.Vector3).set(...flat);
  pass(bgMat, rt); bgMat.uniforms.uA.value = null;
}
const rnd = (a: number, b = 0) => { const s = Math.sin(a * 127.1 + b * 311.7 + 74.7) * 43758.5453; return s - Math.floor(s); };

/** A strip along each spline: per vertex position, aQ (across −1…1, along 0…1), aD (height, thickness, length, spline
 *  index), aE (tangent x, y, segment, random). `width(t)` gives the half width from the point's thickness. */
function strips(list: Spline[], width: (t: number) => number, per: number, u0 = 0, u1 = 1) {
  const P: number[] = [], Q: number[] = [], D: number[] = [], E: number[] = [], I: number[] = [];
  list.forEach((sp, si) => {
    const f = flatten(sp, per); const n = f.x.length; if (n < 2 || f.total < 1e-7) return; const base = P.length / 3; const r = rnd(si + 1, 3.3);
    for (let i = 0; i < n; i++) {
      // the direction here: the average of the sides (a closed spline wraps round)
      const ip = i > 0 ? i - 1 : f.closed ? n - 2 : 0, inx = i < n - 1 ? i + 1 : f.closed ? 1 : n - 1;
      let tx = f.x[inx] - f.x[ip], ty = f.y[inx] - f.y[ip]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      // miter: longer across at sharp turns (capped)
      let mit = 1; if (i > 0 && i < n - 1) { const ax = f.x[i] - f.x[i - 1], ay = f.y[i] - f.y[i - 1]; const al = Math.hypot(ax, ay) || 1; const c = (ax / al) * tx + (ay / al) * ty; mit = 1 / Math.max(0.35, c); }
      const w = width(f.t[i]) * mit; const nx = -ty, ny = tx; const u = f.total > 0 ? f.len[i] / f.total : 0;
      for (const side of [-1, 1]) { P.push(f.x[i] + nx * w * side, f.y[i] + ny * w * side, 0); Q.push(side, u); D.push(f.h[i], f.t[i], f.len[i], si); E.push(tx, ty, Math.floor((i / per)), r); }
    }
    for (let i = 0; i < n - 1; i++) { const a = base + i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  });
  void u0; void u1;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aQ', new THREE.Float32BufferAttribute(Q, 2));
  g.setAttribute('aD', new THREE.Float32BufferAttribute(D, 4)); g.setAttribute('aE', new THREE.Float32BufferAttribute(E, 4)); g.setIndex(I); return g;
}

/** Push a code-drawn node into the engine graph: inputs = the spline deps (d0, d1…) then `pics`. */
function custom(g: Graph, val: SplineVal, pics: Record<string, number | undefined>, key: string, fn: (rt: RT, n: number, list: Spline[], pics: Record<string, THREE.Texture>) => void, hf = true) {
  const ins: Record<string, number> = {}; val.deps.forEach((d, i) => (ins['d' + i] = d)); for (const [k, v] of Object.entries(pics)) if (v != null) ins[k] = v;
  g.nodes.push({ op: 'custom', ins, u: {}, hf, key: 'spl|' + key + '|' + val.sig, fn: (rt, n, t) => {
    let list: Spline[] = []; try { list = val.get(val.deps.map((_, i) => t['d' + i])); } catch (e) { console.error('spline', e); }
    const p: Record<string, THREE.Texture> = {}; for (const k of Object.keys(pics)) if (t[k]) p[k] = t[k];
    fn(rt, n, list, p);
  } });
  return g.nodes.length - 1;
}
const pickList = (list: Spline[], o: Record<string, any>) => {
  const m = o.selMode ?? 0; if (m === 1) { const i = o.selIndex ?? 0; return list[i] ? [list[i]] : []; }
  if (m === 2) { const a = Math.max(0, o.selFrom ?? 0), b = o.selTo ?? 1e9; return list.slice(a, b + 1); } return list;
};
const trimAll = (list: Spline[], o: Record<string, any>) => (o.start ?? 0) > 0 || (o.end ?? 1) < 1 ? list.map((s) => trim(s, o.start ?? 0, o.end ?? 1, Math.max(16, (o.segs ?? 64)))) : list;

/** Spline Render: lines along the splines over the Background. */
export function renderSplines(g: Graph, val: SplineVal, bg: number | undefined, o: Record<string, any>) {
  return custom(g, val, { bg }, 'render' + JSON.stringify(o), (rt, n, list0, t) => {
    const list = trimAll(pickList(list0, o), o);
    startWith(rt, t.bg, o.bgK ?? 1);
    const px = 1 / n; const th = o.thMode === 1 ? (o.thPx ?? 2) * px : o.thMode === 2 ? null : o.th ?? 0.005;
    const geo = strips(list, (tt) => Math.max(px * 0.75, (th ?? tt * (o.thMul ?? 1))), Math.max(2, Math.round((o.segs ?? 64) / 4)));
    const m = mat(`uniform float uStyle, uColor, uLum, uProf, uCutS, uCutE, uSeed; varying vec2 vQ; varying vec4 vD, vE;
      void main(){
        float cut = mix(uCutS, uCutE, vQ.y); if(cut > 0.0 && hash1(vE.z + vD.w*131.0 + uSeed) < cut) discard;
        float a = abs(vQ.x); float aa = max(fwidth(vQ.x), 1e-4); float cov = clamp((1.0 - a)/aa, 0.0, 1.0);
        float prof = uProf < 0.5 ? 1.0 : uProf < 1.5 ? sqrt(max(0.0, 1.0 - a*a)) : uProf < 2.5 ? 0.5 + 0.5*cos(3.14159*a) : 1.0 - a;
        float c = uColor*(uStyle < 0.5 ? 1.0 : uStyle < 1.5 ? vQ.y : vD.x)*(1.0 - uLum*vE.w)*prof;
        gl_FragColor = vec4(vec3(c*cov), 1.0); }`,
      { uStyle: { value: o.style ?? 0 }, uColor: { value: o.color ?? 1 }, uLum: { value: o.lumRnd ?? 0 }, uProf: { value: o.prof ?? 0 }, uCutS: { value: o.cutS ?? 0 }, uCutE: { value: o.cutE ?? 0 }, uSeed: { value: o.seed ?? 0 } }, o.blend === 1 ? 'add' : 'max');
    drawTiled(rt, [new THREE.Mesh(geo, m)]); m.dispose();
  });
}

/** Spline Fill: the inside of closed splines (letters' holes cut out, nonzero or even-odd), or each on its own. */
let cntRT: RT | null = null; let fillComp: THREE.ShaderMaterial | null = null;
export function fillSplines(g: Graph, val: SplineVal, bg: number | undefined, o: Record<string, any>) {
  return custom(g, val, { bg }, 'fill' + JSON.stringify(o), (rt, n, list0, t) => {
    const list = pickList(list0, o).filter((s) => s.n.length > 1);
    startWith(rt, t.bg, o.bgK ?? 1);
    if (!cntRT || cntRT.width !== n) { cntRT?.dispose(); cntRT = makeRT(n, n, { type: THREE.HalfFloatType }); }
    fillComp ||= passMat(`uniform sampler2D uA; uniform float uRule, uV; varying vec2 vUv; void main(){ float c = texture2D(uA, vUv).r; float k = uRule < 0.5 ? step(0.5, abs(c)) : step(0.5, mod(abs(c) + 0.25, 2.0)); gl_FragColor = vec4(vec3(k*uV), 1.0); }`, { uA: { value: null }, uRule: { value: 0 }, uV: { value: 1 } });
    setBlend(fillComp, o.blend === 1 ? 'add' : 'max');
    const fan = (sps: Spline[]) => {
      const P: number[] = [], D: number[] = [];
      for (const sp of sps) { const f = flatten({ closed: true, n: sp.n }, Math.max(2, Math.round((o.segs ?? 64) / 4))); const N = f.x.length; for (let i = 1; i < N - 1; i++) {
        const ax = f.x[0], ay = f.y[0], bx = f.x[i], by = f.y[i], cx = f.x[i + 1], cy = f.y[i + 1]; const s = Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)); if (!s) continue;
        P.push(ax, ay, 0, bx, by, 0, cx, cy, 0); D.push(s, 0, 0, 0, s, 0, 0, 0, s, 0, 0, 0); } }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('aD', new THREE.Float32BufferAttribute(D, 4));
      const m = mat(`varying vec4 vD; void main(){ gl_FragColor = vec4(vD.x, 0.0, 0.0, 1.0); }`, {}, 'add');
      renderer.setRenderTarget(cntRT); renderer.setClearColor(0x000000, 0); renderer.clear(); drawTiled(cntRT!, [new THREE.Mesh(geo, m)]); m.dispose();
    };
    const value = (sp: Spline, i: number) => { const base = o.color ?? 1; const m = o.style ?? 0; const hh = sp.n.reduce((s, a) => s + a.h, 0) / Math.max(1, sp.n.length);
      return base * (m === 1 ? hh : m === 2 ? (list.length > 1 ? i / (list.length - 1) : 1) : 1) * (1 - (o.lumRnd ?? 0) * rnd(i + 1, 9.1 + (o.seed ?? 0))); };
    const ac = renderer.autoClear;
    if ((o.each ?? 0) === 0) { fan(list); fillComp.uniforms.uA.value = cntRT!.texture; fillComp.uniforms.uRule.value = o.rule ?? 0; fillComp.uniforms.uV.value = o.color ?? 1; renderer.autoClear = false; pass(fillComp, rt); }
    else list.forEach((sp, i) => { fan([sp]); fillComp!.uniforms.uA.value = cntRT!.texture; fillComp!.uniforms.uRule.value = o.rule ?? 0; fillComp!.uniforms.uV.value = value(sp, i); renderer.autoClear = false; pass(fillComp!, rt); });
    renderer.autoClear = ac; fillComp.uniforms.uA.value = null;
  });
}

/** Spline Mapper: a picture laid along each spline (uv: along × across), as a plane or a (half) cylinder. `out` 0 color,
 *  1 height, 2 uv, 3 id. */
export function mapSplines(g: Graph, val: SplineVal, ins: { color?: number; height?: number; bg?: number }, o: Record<string, any>) {
  return custom(g, val, { cm: ins.color, hm: ins.height, bg: ins.bg }, 'map' + JSON.stringify(o), (rt, n, list0, t) => {
    const list = trimAll(pickList(list0, o), o); const out = o.out ?? 0;
    startWith(rt, t.bg, 1, out === 2 ? [0, 0, 0] : [0, 0, 0]);
    const thick = (tt: number) => Math.max(0.5 / n, (o.thMode ?? 1) === 0 ? o.th ?? 0.02 : tt * (o.thMul ?? 1));
    const geo = strips(list, thick, Math.max(2, Math.round((o.segs ?? 64) / 4)));
    const m = mat(`uniform sampler2D uC, uH; uniform float uHasC, uHasH, uOut, uShape, uAuto, uTwist, uCylK, uSplK, uInK, uCylOff; uniform vec2 uScale;
      varying vec2 vQ; varying vec4 vD, vE;
      void main(){
        float a = vQ.x; float aa = max(fwidth(a), 1e-4); float cov = clamp((1.0 - abs(a))/aa, 0.0, 1.0);
        float v = uShape < 0.5 ? a*0.5 + 0.5 : uShape < 1.5 ? asin(clamp(a, -1.0, 1.0))/3.14159265 + 0.5 : asin(clamp(a, -1.0, 1.0))/6.2831853 + 0.5;
        v += uTwist*vQ.y;
        float w = max(vD.y, 1e-4); float u = uAuto > 0.5 ? vD.z/(2.0*w*${'1.0'}) : vQ.y;
        vec2 uv = vec2(u*uScale.x, v*uScale.y);
        float cyl = uShape < 0.5 ? 0.0 : sqrt(max(0.0, 1.0 - a*a));
        vec3 col = uHasC > 0.5 ? texture2D(uC, fract(uv)).rgb : vec3(1.0);
        float hgt = (uHasH > 0.5 ? texture2D(uH, fract(uv)).r*uInK : 0.0) + vD.x*uSplK + (cyl*uCylK - uCylOff);
        vec3 o = uOut < 0.5 ? col : uOut < 1.5 ? vec3(hgt) : uOut < 2.5 ? vec3(fract(uv), 0.0) : vec3(vE.w);
        gl_FragColor = vec4(o, cov); }`,
      { uC: { value: t.cm || null }, uH: { value: t.hm || null }, uHasC: { value: t.cm ? 1 : 0 }, uHasH: { value: t.hm ? 1 : 0 }, uOut: { value: out }, uShape: { value: o.shape ?? 0 }, uAuto: { value: o.auto === false ? 0 : 1 },
        uTwist: { value: o.twist ?? 0 }, uCylK: { value: o.cylK ?? 1 }, uSplK: { value: o.splK ?? 0 }, uInK: { value: o.inK ?? 1 }, uCylOff: { value: o.cylOff ?? 0 }, uScale: { value: new THREE.Vector2(o.ux ?? 1, o.uy ?? o.ux ?? 1) } }, out === 1 ? 'max' : 'over');
    // the uv along: in units of the strip's width when Auto scale is on
    const D = geo.getAttribute('aD') as THREE.BufferAttribute; for (let i = 0; i < D.count; i++) D.setY(i, thick(D.getY(i)));
    drawTiled(rt, [new THREE.Mesh(geo, m)]); m.dispose();
  });
}

/** Spline Flow Mapper: the splines' direction as a vector map (red across, green up, 0.5 still), fading out across. */
export function flowSplines(g: Graph, val: SplineVal, o: Record<string, any>) {
  return custom(g, val, {}, 'flow' + JSON.stringify(o), (rt, n, list0) => {
    const list = pickList(list0, o); startWith(rt, undefined, 1, [0.5, 0.5, 0.5]);
    const geo = strips(list, (tt) => Math.max(1 / n, (o.thMode ?? 0) === 0 ? o.th ?? 0.05 : tt * (o.thMul ?? 1)), 8);
    const m = mat(`uniform float uFall, uK; varying vec2 vQ; varying vec4 vE; void main(){ float a = abs(vQ.x); float w = pow(max(0.0, 1.0 - a), uFall); vec2 d = vE.xy*uK*0.5;
      gl_FragColor = vec4(0.5 + d.x, 0.5 + d.y, 0.5, w); }`, { uFall: { value: o.fall ?? 1 }, uK: { value: o.k ?? 1 } }, 'over');
    drawTiled(rt, [new THREE.Mesh(geo, m)]); m.dispose();
  });
}

/** Scatter on Spline: patterns (built-in shapes or the Pattern inputs) placed along the splines. */
export function scatterSplines(g: Graph, val: SplineVal, ins: { pats: (number | undefined)[]; bg?: number }, o: Record<string, any>, color = false) {
  const pics: Record<string, number | undefined> = { bg: ins.bg }; ins.pats.forEach((p, i) => (pics['p' + i] = p));
  return custom(g, val, pics, 'scat' + (color ? 'C' : 'G') + JSON.stringify(o), (rt, n, list0, t) => {
    const list = pickList(list0, o); startWith(rt, t.bg, 1);
    const P: number[] = [], Q: number[] = [], D: number[] = []; const pats = ins.pats.map((_, i) => t['p' + i]).filter(Boolean) as THREE.Texture[];
    const seed = o.seed ?? 0; let gi = 0;
    list.forEach((sp, si) => {
      const f = flatten(sp, 24); if (f.total < 1e-6) return;
      const s0 = o.start ?? 0, s1 = o.end ?? 1;
      const count = (o.mode ?? 0) === 0 ? Math.max(1, Math.round(o.amount ?? 16)) : Math.max(1, Math.floor(((s1 - s0) * f.total) / Math.max(1e-4, o.spacing ?? 0.05)) + 1);
      for (let k = 0; k < count; k++, gi++) {
        const r = (j: number) => rnd(gi + 1 + si * 977, j + seed * 13.1);
        if ((o.maskRnd ?? 0) > 0 && r(1) < o.maskRnd) continue;
        let u = count === 1 ? (s0 + s1) / 2 : sp.closed && s0 <= 0 && s1 >= 1 ? k / count : s0 + ((s1 - s0) * k) / (count - 1);
        u += (o.offU ?? 0) + (r(2) - 0.5) * 2 * (o.offURnd ?? 0); u = sp.closed ? ((u % 1) + 1) % 1 : Math.max(0, Math.min(1, u));
        const q = at(f, u); const nx = -q.dy, ny = q.dx;
        // ends get smaller (start / end attenuation)
        const att = Math.min(1, (o.attS ?? 0) > 0 ? u / o.attS : 1, (o.attE ?? 0) > 0 ? (1 - u) / o.attE : 1);
        let sx = (o.sx ?? 0.05) * (o.scale ?? 1), sy = (o.sy ?? o.sx ?? 0.05) * (o.scale ?? 1);
        const sr = 1 - (o.scaleRnd ?? 0) * r(3); sx *= sr * (1 - (o.sxRnd ?? 0) * r(4)) * att; sy *= sr * (1 - (o.syRnd ?? 0) * r(5)) * att;
        if ((o.sizeMode ?? 0) === 1) { const th = q.t * (o.thK ?? 10); const aff = o.thAff ?? 0; if (aff !== 2) sx *= th; if (aff !== 1) sy *= th; }
        let ang = (o.align === false ? 0 : Math.atan2(q.dy, q.dx)) + ((o.rot ?? 0) + (r(6) - 0.5) * 2 * (o.rotRnd ?? 0) * 180) * Math.PI / 180;
        if ((o.flipRnd ?? false) && r(7) < 0.5) ang += Math.PI;
        const lo = (o.offT ?? 0) + (r(8) - 0.5) * 2 * (o.offTRnd ?? 0), ln = (o.offN ?? 0) + (r(9) - 0.5) * 2 * (o.offNRnd ?? 0);
        const dupN = Math.max(1, Math.round(o.dup ?? 1));
        for (let d = 0; d < dupN; d++) {
          const dn = dupN > 1 ? (d - (dupN - 1) / 2) * (o.dupGap ?? 0.03) : 0;
          const cx = q.x + q.dx * lo + nx * (ln + dn), cy = q.y + q.dy * lo + ny * (ln + dn);
          const c = Math.cos(ang), s = Math.sin(ang);
          const lum = (o.color ?? 1) * (1 - (o.lumRnd ?? 0) * r(10)) * ((o.hK ?? 0) > 0 ? 1 - o.hK + o.hK * q.h : 1) * ((o.idxK ?? 0) > 0 ? 1 - o.idxK + o.idxK * (count > 1 ? k / (count - 1) : 1) : 1);
          const pi = pats.length && (o.pattern ?? 2) === 0 ? ((o.dist ?? 0) === 0 ? Math.floor(r(11) * pats.length) : (o.dist ?? 0) === 1 ? Math.min(pats.length - 1, Math.floor(u * pats.length)) : (o.dist ?? 0) === 2 ? k % pats.length : si % pats.length) : -1;
          const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
          for (const [qx, qy] of corners) { const lx = qx * sx, ly = qy * sy; P.push(cx + c * lx - s * ly, cy + s * lx + c * ly, 0); Q.push(qx, qy); D.push(lum, pi, q.h, 0); }
        }
      }
    });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('aQ', new THREE.Float32BufferAttribute(Q, 2)); geo.setAttribute('aD', new THREE.Float32BufferAttribute(D, 4));
    const uni: Record<string, any> = { uShape: { value: o.pattern ?? 2 }, uSpec: { value: o.spec ?? 0.2 }, uColorOut: { value: color ? 1 : 0 } };
    for (let i = 0; i < 4; i++) uni['uP' + i] = { value: pats[i] || pats[0] || null };
    const m = mat(SHAPE_FN + `uniform sampler2D uP0, uP1, uP2, uP3; uniform float uShape, uSpec, uColorOut; varying vec2 vQ; varying vec4 vD;
      void main(){
        vec4 c; vec2 tq = vQ*0.5 + 0.5;
        if(vD.y > -0.5){ c = vD.y < 0.5 ? texture2D(uP0, tq) : vD.y < 1.5 ? texture2D(uP1, tq) : vD.y < 2.5 ? texture2D(uP2, tq) : texture2D(uP3, tq); }
        else c = vec4(vec3(shp(uShape, vQ, uSpec)), 1.0);
        vec3 o = uColorOut > 0.5 ? c.rgb*vD.x : vec3(dot(c.rgb, vec3(0.299, 0.587, 0.114))*vD.x);
        gl_FragColor = vec4(o, 1.0); }`, uni, o.blend === 1 ? 'add' : 'max');
    drawTiled(rt, [new THREE.Mesh(geo, m)]); m.dispose();
  }, true);
}
// the built-in patterns (the same list as the Tile generator's: 1 square … 15 cone, 16 hemisphere)
const SHAPE_FN = `float shp(float k, vec2 q, float s){
  float r = length(q), m = max(abs(q.x), abs(q.y)); float soft = max(0.02, s*0.5);
  if(m > 1.0) return 0.0;
  if(k < 1.5) return clamp((1.0 - m)/soft, 0.0, 1.0);
  if(k < 2.5) return clamp((1.0 - r)/0.04, 0.0, 1.0);
  if(k < 3.5) return max(0.0, 1.0 - r*r);
  if(k < 4.5) return r < 1.0 ? pow(0.5 + 0.5*cos(3.14159265*r), 1.0 + s*3.0) : 0.0;
  if(k < 5.5) return r < 1.0 ? exp(-r*r*(3.0 + s*12.0)) : 0.0;
  if(k < 6.5) return pow(max(0.0, 1.0 - r), 2.0 + s*6.0);
  if(k < 7.5) return 1.0 - m;
  if(k < 8.5) return clamp((1.0 - m)/(0.04 + s*0.6), 0.0, 1.0);
  if(k < 9.5) return pow(q.x*0.5 + 0.5, 1.0 + s*4.0);
  if(k < 10.5) return 0.5 + 0.5*cos(3.14159265*q.x*(1.0 + floor(s*9.0)));
  if(k < 11.5) return 0.5 + 0.5*cos(3.14159265*q.y);
  if(k < 12.5) return pow(1.0 - abs(q.y), 1.5 + s*4.0);
  if(k < 13.5){ float a = clamp((1.0 - r)/0.04, 0.0, 1.0); float b = clamp((0.92 - length(q - vec2(0.0, 0.25 + s*0.6)))/0.04, 0.0, 1.0); return a*(1.0 - b); }
  if(k < 14.5){ float L = 0.15 + s*0.6, R = 1.0 - L; float d = length(vec2(max(abs(q.x) - L, 0.0), q.y)); return clamp((R - d)/0.04, 0.0, 1.0); }
  if(k < 15.5) return max(0.0, 1.0 - r);
  return sqrt(max(0.0, 1.0 - r*r));
}
`;

/** Spline Bridge Mapper: a picture laid across a list of splines in order (u along them, v from the first to the last). */
export function bridgeMap(g: Graph, val: SplineVal, ins: { color?: number; height?: number }, o: Record<string, any>) {
  return custom(g, val, { cm: ins.color, hm: ins.height }, 'bmap' + JSON.stringify(o), (rt, _n, list0, t) => {
    const list = pickList(list0, o); const out = o.out ?? 0; startWith(rt, undefined);
    if (list.length < 2) return;
    const M = Math.max(4, Math.round(o.segs ?? 64)); const rows = list.map((s) => { const f = flatten(s, 24); return Array.from({ length: M }, (_, j) => at(f, j / (M - 1))); });   // closed ones come back to their start
    const P: number[] = [], Q: number[] = [], I: number[] = []; const L = list.length;
    rows.forEach((row, i) => row.forEach((p, j) => { P.push(p.x, p.y, 0); Q.push(j / (row.length - 1), i / (L - 1)); }));
    const W = M; for (let i = 0; i < L - 1; i++) for (let j = 0; j < W - 1; j++) { const a = i * W + j, b = a + W; I.push(a, a + 1, b, a + 1, b + 1, b); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('aQ', new THREE.Float32BufferAttribute(Q, 2)); geo.setIndex(I);
    const m = mat(`uniform sampler2D uC, uH; uniform float uHasC, uHasH, uOut; uniform vec2 uScale; varying vec2 vQ;
      void main(){ vec2 uv = vQ*uScale; vec3 col = uHasC > 0.5 ? texture2D(uC, fract(uv)).rgb : vec3(1.0); float h = uHasH > 0.5 ? texture2D(uH, fract(uv)).r : 1.0;
        gl_FragColor = vec4(uOut < 0.5 ? col : uOut < 1.5 ? vec3(h) : vec3(fract(uv), 0.0), 1.0); }`,
      { uC: { value: t.cm || null }, uH: { value: t.hm || null }, uHasC: { value: t.cm ? 1 : 0 }, uHasH: { value: t.hm ? 1 : 0 }, uOut: { value: out }, uScale: { value: new THREE.Vector2(o.ux ?? 1, o.uy ?? o.ux ?? 1) } }, 'over');
    drawTiled(rt, [new THREE.Mesh(geo, m)]); m.dispose();
  });
}

/** The Preview output: thin lines, the anchors as dots, the thickness envelope (as Designer's spline nodes show). */
export function previewSplines(g: Graph, val: SplineVal, o: { points?: boolean; envelope?: boolean; px?: number } = {}) {
  return custom(g, val, {}, 'prev' + JSON.stringify(o), (rt, n, list) => {
    startWith(rt, undefined);
    const px = 1 / n; const lw = (o.px ?? 2) * px * 0.5 * Math.max(1, n / 512);
    const meshes: THREE.Mesh[] = [];
    const line = mat(`uniform float uV; varying vec2 vQ; void main(){ float aa = max(fwidth(vQ.x), 1e-4); gl_FragColor = vec4(vec3(uV*clamp((1.0 - abs(vQ.x))/aa, 0.0, 1.0)), 1.0); }`, { uV: { value: 1 } }, 'max');
    meshes.push(new THREE.Mesh(strips(list, () => lw, 12), line));
    if (o.envelope) {
      const env = mat(`varying vec2 vQ; void main(){ float aa = max(fwidth(vQ.x), 1e-4); float e = clamp(1.0 - abs(abs(vQ.x) - 1.0)/(aa*1.5), 0.0, 1.0); gl_FragColor = vec4(vec3(0.45*e), 1.0); }`, {}, 'max');
      meshes.push(new THREE.Mesh(strips(list, (t) => Math.max(t, lw * 2), 12), env));
    }
    if (o.points !== false) {
      const P: number[] = [], Q: number[] = []; const r = lw * 3;
      for (const sp of list) for (const a of sp.n) for (const [qx, qy] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { P.push(a.x + qx * r, a.y + qy * r, 0); Q.push(qx, qy); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('aQ', new THREE.Float32BufferAttribute(Q, 2));
      meshes.push(new THREE.Mesh(geo, mat(`varying vec2 vQ; void main(){ float r = length(vQ); if(r > 1.0) discard; gl_FragColor = vec4(vec3(r > 0.55 ? 1.0 : 0.35), 1.0); }`, {}, 'max')));
    }
    drawTiled(rt, meshes); for (const m of meshes) (m.material as THREE.Material).dispose();
  });
}
