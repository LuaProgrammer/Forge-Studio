import { WARP_TYPES } from '../core/model/layer-extras';
import { V, flatten } from '../core/geometry/path';
import { clamp, cx, lerp, scratch } from '../core/util';
import { _compG, drawKids, drawLayerContent, mArr } from './draw';
import { layerWorld, rawBounds } from './geometry';
import { makePaint } from './paint';
import { patchPoint } from '../vforge/core/geometry/envelope';
import { Prefs } from '../state/prefs';


/* ================= perspective warp + envelope =================
   ev.warp holds points in layer space. 8 numbers = perspective (TL, TR, BR, BL corners of the layer's own box).
   2·n·n numbers = envelope: an n×n grid of handles (row by row) that the box is bent through (smooth Catmull-Rom surface).
   33 numbers = VectorForge's Envelope Warp (see below). */
export { WARP_TYPES };
/* VectorForge's Envelope Warp is stored as its 16 Bézier control points followed by a marker, so it keyframes like
   the other warps and can't be mistaken for a 4 × 4 handle grid. */
export const BEZ_LEN = 33;
export const isBez = (w) => w.length === BEZ_LEN;
export const bezGrid = (w) => Array.from({ length: 16 }, (_, i) => ({ x: w[i * 2], y: w[i * 2 + 1] }));
export const bezPack = (g) => [...g.flatMap((p) => [p.x, p.y]), 3];
export function warpOn(L, ev) { return !!(L.warpOn && WARP_TYPES.includes(L.type) && ev && ev.warp && ev.warp.length >= 8 && (ev.warp.length === 8 || isBez(ev.warp) || Number.isInteger(Math.sqrt(ev.warp.length / 2)))); }
export function warpGridN(w) { return w.length === 8 ? 2 : isBez(w) ? 4 : Math.round(Math.sqrt(w.length / 2)); }
export function homography(q) {
  const [x0, y0, x1, y1, x2, y2, x3, y3] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  let a, b, c = x0, d, e, f = y0, g = 0, hh = 0;
  if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) { a = x1 - x0; b = x2 - x1; d = y1 - y0; e = y2 - y1; }
  else { const den = dx1 * dy2 - dx2 * dy1 || 1e-9; g = (dx3 * dy2 - dx2 * dy3) / den; hh = (dx1 * dy3 - dx3 * dy1) / den; a = x1 - x0 + g * x1; b = x3 - x0 + hh * x3; d = y1 - y0 + g * y1; e = y3 - y0 + hh * y3; }
  return (u, v) => { const w = g * u + hh * v + 1 || 1e-9; return [(a * u + b * v + c) / w, (d * u + e * v + f) / w]; };
}
/* smooth surface through an n×n grid of points */
export function envelope(w) {
  const n = warpGridN(w), P = (i, j) => [w[(j * n + i) * 2], w[(j * n + i) * 2 + 1]];
  const cr = (p0, p1, p2, p3, t) => { const t2 = t * t, t3 = t2 * t; return [0, 1].map(k => 0.5 * ((2 * p1[k]) + (-p0[k] + p2[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)); };
  const curve = (get, u) => { const x = clamp(u, 0, 1) * (n - 1), s = Math.min(n - 2, Math.floor(x)), t = x - s; const p1 = get(s), p2 = get(s + 1), p0 = s > 0 ? get(s - 1) : [2 * p1[0] - p2[0], 2 * p1[1] - p2[1]], p3 = s + 2 < n ? get(s + 2) : [2 * p2[0] - p1[0], 2 * p2[1] - p1[1]]; return cr(p0, p1, p2, p3, t); };
  return (u, v) => curve(j => curve(i => P(i, j), u), v);
}
export function warpUV(w) {
  if (isBez(w)) { const g = bezGrid(w); return (u, v) => { const p = patchPoint(g, u, v); return [p.x, p.y]; }; }
  return w.length === 8 ? homography(w) : envelope(w);
}
export function warpMap(b, w) { const H = warpUV(w), bw = b.w || 1, bh = b.h || 1; return (x, y) => H((x - b.x) / bw, (y - b.y) / bh); }
/* inverse (warped point -> original layer point) by Newton steps; good enough for handles and editing */
export function warpUnmap(b, w, X, Y) {
  const H = warpUV(w); let u = 0.5, v = 0.5;
  // coarse start: nearest sample
  let bd = Infinity; for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8; i++) { const p = H(i / 8, j / 8), d = (p[0] - X) ** 2 + (p[1] - Y) ** 2; if (d < bd) { bd = d; u = i / 8; v = j / 8; } }
  for (let it = 0; it < 12; it++) {
    const p = H(u, v), e = 1e-4, pu = H(u + e, v), pv = H(u, v + e);
    const a = (pu[0] - p[0]) / e, c = (pu[1] - p[1]) / e, bb = (pv[0] - p[0]) / e, d = (pv[1] - p[1]) / e, det = a * d - bb * c; if (Math.abs(det) < 1e-12) break;
    const rx = X - p[0], ry = Y - p[1]; u += (d * rx - bb * ry) / det; v += (-c * rx + a * ry) / det;
  }
  return [b.x + u * (b.w || 1), b.y + v * (b.h || 1)];
}
/* rectangle grid for a box: n = 2 -> 8 numbers in TL, TR, BR, BL order; n >= 3 -> row-major grid */
export function warpRect(b, n = 2) {
  if (n === 2) return [b.x, b.y, b.x + b.w, b.y, b.x + b.w, b.y + b.h, b.x, b.y + b.h];
  const o: any[] = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) o.push(b.x + b.w * i / (n - 1), b.y + b.h * j / (n - 1)); return o;
}
/* convert a warp to another grid size while keeping its look */
export function warpResample(b, w, n) {
  const M = warpMap(b, w);
  if (n === 'bez') {
    // The Bézier patch through the warped surface's points at thirds (rows first, then columns).
    const fit = (q) => { const [a, c, d, e] = q; return [a, (-5 * a + 18 * c - 9 * d + 2 * e) / 6, (2 * a - 9 * c + 18 * d - 5 * e) / 6, e]; };
    const S4 = [0, 1, 2, 3].map((j) => [0, 1, 2, 3].map((i) => M(b.x + b.w * i / 3, b.y + b.h * j / 3)));
    const rows = S4.map((r) => [fit(r.map((p) => p[0])), fit(r.map((p) => p[1]))]);
    const cols = [0, 1, 2, 3].map((i) => [fit(rows.map((r) => r[0][i])), fit(rows.map((r) => r[1][i]))]);
    const g = []; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) g.push({ x: cols[i][0][j], y: cols[i][1][j] });
    return bezPack(g);
  }
  if (n === 2) { const r = warpRect(b, 2), o: any[] = []; for (let i = 0; i < 4; i++) o.push(...M(r[i * 2], r[i * 2 + 1])); return o; } const o: any[] = []; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) o.push(...M(b.x + b.w * i / (n - 1), b.y + b.h * j / (n - 1))); return o; }
export function warpSubs(subs, b, q) {
  const M = warpMap(b, q), out: any[] = [], env = q.length > 8, step = Math.max(2, (b.w + b.h) / (env ? 120 : 40));
  for (const s of subs) { const f = flatten([s])[0]; if (!f) continue; let pts = f.pts; if (s.c && pts.length > 1) { const a = pts[0], z = pts[pts.length - 1]; if (Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-6) pts = pts.slice(0, -1); }
    const dense: any[] = []; for (let i = 0; i < pts.length; i++) { const a = pts[i]; dense.push(a); const z = pts[i + 1] || (s.c ? pts[0] : null); if (!z) continue; const n = Math.min(env ? 80 : 24, Math.floor(Math.hypot(z[0] - a[0], z[1] - a[1]) / step)); for (let k = 1; k < n; k++) dense.push([lerp(a[0], z[0], k / n), lerp(a[1], z[1], k / n)]); }
    out.push({ c: s.c, p: dense.map(p => { const m = M(p[0], p[1]); return V(m[0], m[1]); }) }); }
  return out;
}
/* draw image O (which covers box b at kx/ky px per unit, with a 1px border) through the warp, as a triangle mesh */
export function meshDraw(ctx, O, b, w, kx, ky, N?: any) {
  const M = warpMap(b, w), tr = ctx.getTransform(), grid: any[] = []; N = N || (w.length > 8 ? 20 : 12);
  for (let j = 0; j <= N; j++) { const row: any[] = []; for (let i = 0; i <= N; i++) { const x = b.x + b.w * i / N, y = b.y + b.h * j / N; row.push({ s: [1 + (x - b.x) * kx, 1 + (y - b.y) * ky], d: M(x, y) }); } grid.push(row); }
  const pad = 1.1 / Math.max(1e-3, Math.hypot(tr.a, tr.b));
  const tri = (A, B, C) => {
    const [sx0, sy0] = A.s, [sx1, sy1] = B.s, [sx2, sy2] = C.s, [dx0, dy0] = A.d, [dx1, dy1] = B.d, [dx2, dy2] = C.d;
    const den = (sx1 - sx0) * (sy2 - sy0) - (sx2 - sx0) * (sy1 - sy0); if (Math.abs(den) < 1e-9) return;
    const m11 = ((dx1 - dx0) * (sy2 - sy0) - (dx2 - dx0) * (sy1 - sy0)) / den, m12 = ((dx2 - dx0) * (sx1 - sx0) - (dx1 - dx0) * (sx2 - sx0)) / den;
    const m21 = ((dy1 - dy0) * (sy2 - sy0) - (dy2 - dy0) * (sy1 - sy0)) / den, m22 = ((dy2 - dy0) * (sx1 - sx0) - (dy1 - dy0) * (sx2 - sx0)) / den;
    const ex = dx0 - m11 * sx0 - m12 * sy0, ey = dy0 - m21 * sx0 - m22 * sy0;
    // push every edge outwards by `pad` (scale about the incenter) so neighbouring triangles overlap and no seams show
    const la = Math.hypot(dx2 - dx1, dy2 - dy1), lb = Math.hypot(dx2 - dx0, dy2 - dy0), lc = Math.hypot(dx1 - dx0, dy1 - dy0), per = la + lb + lc || 1, area = Math.abs((dx1 - dx0) * (dy2 - dy0) - (dx2 - dx0) * (dy1 - dy0)) / 2, rin = 2 * area / per;
    const cxm = (la * dx0 + lb * dx1 + lc * dx2) / per, cym = (la * dy0 + lb * dy1 + lc * dy2) / per, f = rin > 1e-9 ? (rin + pad) / rin : 1, grow = p => [cxm + (p[0] - cxm) * f, cym + (p[1] - cym) * f];
    const g0 = grow(A.d), g1 = grow(B.d), g2 = grow(C.d);
    ctx.save(); ctx.beginPath(); ctx.moveTo(g0[0], g0[1]); ctx.lineTo(g1[0], g1[1]); ctx.lineTo(g2[0], g2[1]); ctx.closePath(); ctx.clip();
    ctx.transform(m11, m21, m12, m22, ex, ey); ctx.drawImage(O, 0, 0); ctx.restore();
  };
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const a = grid[j][i], bb = grid[j][i + 1], c = grid[j + 1][i + 1], d = grid[j + 1][i]; tri(a, bb, c); tri(a, c, d); }
}
export function rasterFor(ctx, b, tag) {
  const tr = ctx.getTransform(), k = clamp(Math.max(Math.hypot(tr.a, tr.b), Math.hypot(tr.c, tr.d)) * 2, 0.5, 8), W = Math.min(2048, Math.ceil(b.w * k) + 2), H = Math.min(2048, Math.ceil(b.h * k) + 2), kx = (W - 2) / b.w, ky = (H - 2) / b.h;
  const O = scratch(tag, W, H), ox = cx(O); ox.setTransform(kx, 0, 0, ky, 1 - b.x * kx, 1 - b.y * ky); return { O, ox, kx, ky };
}
/* text / images / groups: render flat in layer space, then draw through the mesh */
export let _warpDepth = 0;
export function drawWarpedRaster(ctx, L, ev, t) {
  const b = rawBounds(L, ev); if (b.w < 1 || b.h < 1) return;
  const tag = 'warpSrc' + (++_warpDepth);
  try {
    const { O, ox, kx, ky } = rasterFor(ctx, b, tag);
    if (L.type === 'null') { ox.transform(...mArr(layerWorld(L, t, ev).inverse())); _compG.add(L.id); try { drawKids(ox, L.id, t); } finally { _compG.delete(L.id); } }
    else drawLayerContent(ox, L, ev, t, null, 1, true);
    meshDraw(ctx, O, b, ev.warp, kx, ky);
  } finally { _warpDepth--; }
}
/* gradients that bend with the warp (Preferences › Warp bends gradients) */
export const isGradPaint = p => p && ['linear', 'radial', 'angular', 'diamond'].includes(p.type);
export function warpGradOn(L, ev, paint) { return Prefs.warpGradients !== false && warpOn(L, ev) && isGradPaint(paint); }
export function gradientImage(ctx, paint, b) { const r = rasterFor(ctx, b, 'warpGrad'); const p = makePaint(r.ox, paint, b); r.ox.fillStyle = p; r.ox.fillRect(b.x - 1 / r.kx, b.y - 1 / r.ky, b.w + 2 / r.kx, b.h + 2 / r.ky); return r; }
export function warpFill(ctx, paint, b, w, path) { const r = gradientImage(ctx, paint, b); ctx.save(); ctx.clip(path, 'nonzero'); meshDraw(ctx, r.O, b, w, r.kx, r.ky); ctx.restore(); }
export function warpStroke(ctx, paint, b, w, strokeFn) {
  const W = ctx.canvas.width, H = ctx.canvas.height, Sx = scratch('warpStk', W, H), sx = cx(Sx), tr = ctx.getTransform();
  sx.setTransform(tr); const r = gradientImage(sx, paint, b); meshDraw(sx, r.O, b, w, r.kx, r.ky);
  sx.globalCompositeOperation = 'destination-in'; strokeFn(sx); sx.globalCompositeOperation = 'source-over';
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(Sx, 0, 0); ctx.restore();
}
