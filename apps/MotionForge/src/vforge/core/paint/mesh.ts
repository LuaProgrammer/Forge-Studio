// Copied from VectorForge (src/core/paint/mesh.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Mesh gradients (Illustrator's Mesh tool): a grid of points laid over the object's bounds, each with its own color.
// Colors blend smoothly between the points (Catmull-Rom across the grid, so there are no creases at the mesh lines);
// moving a point bends the color flow with it. Points are kept in 0…1 of the object's local bounds, so the mesh
// follows the object when it is resized. The outer points stay on the bounds: corners are fixed and edge points only
// slide along their edge, so the mesh always covers the whole object.
import type { MeshPaint } from '../model/types';
import { hexToRgb, rgbToHex } from '../renderer/paint';
import { engine } from '../geometry/boolean';

/** Index of grid point (row r, column c). */
export const mi = (m: Pick<MeshPaint, 'cols'>, r: number, c: number) => r * (m.cols + 1) + c;

/** A plain mesh (rows × cols patches) in one color. */
export function createMesh(rows: number, cols: number, color: string, alpha = 1): MeshPaint {
  const pts: [number, number][] = [];
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) pts.push([c / cols, r / rows]);
  return { type: 'mesh', rows, cols, pts, colors: pts.map(() => color), alphas: pts.map(() => alpha) };
}

export const cloneMesh = (m: MeshPaint): MeshPaint => ({ ...m, pts: m.pts.map((p) => [p[0], p[1]] as [number, number]), colors: [...m.colors], alphas: [...m.alphas] });

type V = { x: number; y: number };
const cross = (a: V, b: V) => a.x * b.y - a.y * b.x;

/** Inverse bilinear map: (s, t) of point p in the quad a (0,0), b (1,0), c (1,1), d (0,1); null when outside. */
export function invBilinear(p: V, a: V, b: V, c: V, d: V, slack = 1e-6): [number, number] | null {
  const e = { x: b.x - a.x, y: b.y - a.y }, f = { x: d.x - a.x, y: d.y - a.y }, g = { x: a.x - b.x + c.x - d.x, y: a.y - b.y + c.y - d.y }, h = { x: p.x - a.x, y: p.y - a.y };
  const k2 = cross(g, f), k1 = cross(e, f) + cross(h, g), k0 = cross(h, e);
  const solveU = (v: number) => {
    const dx = e.x + g.x * v, dy = e.y + g.y * v;
    return Math.abs(dx) > Math.abs(dy) ? (h.x - f.x * v) / dx : (h.y - f.y * v) / dy;
  };
  const ok = (u: number, v: number) => u >= -slack && u <= 1 + slack && v >= -slack && v <= 1 + slack;
  if (Math.abs(k2) < 1e-10) {
    if (Math.abs(k1) < 1e-12) return null;
    const v = -k0 / k1, u = solveU(v);
    return ok(u, v) ? [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))] : null;
  }
  let w = k1 * k1 - 4 * k0 * k2;
  if (w < 0) return null;
  w = Math.sqrt(w);
  for (const v of [(-k1 - w) / (2 * k2), (-k1 + w) / (2 * k2)]) {
    const u = solveU(v);
    if (ok(u, v)) return [Math.min(1, Math.max(0, u)), Math.min(1, Math.max(0, v))];
  }
  return null;
}

/** Which patch a point (0…1 of the bounds) is in, and where: row, column and (s, t) inside the patch. */
export function locate(m: MeshPaint, x: number, y: number): { r: number; c: number; s: number; t: number } | null {
  for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) {
    const P = (rr: number, cc: number) => { const q = m.pts[mi(m, rr, cc)]; return { x: q[0], y: q[1] }; };
    const st = invBilinear({ x, y }, P(r, c), P(r, c + 1), P(r + 1, c + 1), P(r + 1, c), 1e-4);
    if (st) return { r, c, s: st[0], t: st[1] };
  }
  return null;
}

/** Catmull-Rom weights for the four neighbors at t. */
function cr(t: number): [number, number, number, number] {
  const t2 = t * t, t3 = t2 * t;
  return [(-t3 + 2 * t2 - t) / 2, (3 * t3 - 5 * t2 + 2) / 2, (-3 * t3 + 4 * t2 + t) / 2, (t3 - t2) / 2];
}

/** Colors as [r, g, b, a] (0…255, a 0…1) per point, ready for blending. */
function colorTable(m: MeshPaint): number[][] { return m.colors.map((c, i) => [...hexToRgb(c), m.alphas[i] ?? 1]); }

/** The blended color at patch (r, c), (s, t): Catmull-Rom across the grid of point colors. */
function blend(m: MeshPaint, tab: number[][], r: number, c: number, s: number, t: number, out: number[]) {
  const ws = cr(s), wt = cr(t);
  out[0] = out[1] = out[2] = out[3] = 0;
  for (let j = 0; j < 4; j++) {
    const rr = Math.max(0, Math.min(m.rows, r - 1 + j));
    for (let i = 0; i < 4; i++) {
      const cc = Math.max(0, Math.min(m.cols, c - 1 + i)), w = ws[i] * wt[j], col = tab[mi(m, rr, cc)];
      out[0] += col[0] * w; out[1] += col[1] * w; out[2] += col[2] * w; out[3] += col[3] * w;
    }
  }
}

/** The color at a point of the bounds (0…1), as #rrggbb and alpha. */
export function meshColorAt(m: MeshPaint, x: number, y: number): { color: string; alpha: number } {
  const at = locate(m, x, y), o = [0, 0, 0, 0];
  if (!at) return { color: m.colors[0] ?? '#000000', alpha: m.alphas[0] ?? 1 };
  blend(m, colorTable(m), at.r, at.c, at.s, at.t, o);
  return { color: rgbToHex(o[0], o[1], o[2]), alpha: Math.max(0, Math.min(1, o[3])) };
}

/** Rasterize the mesh into W × H RGBA pixels covering the bounds. */
export function rasterMesh(m: MeshPaint, W: number, H: number): Uint8ClampedArray {
  // The Rust engine (wasm-geometry `mesh_raster`) does the same, pixel for pixel.
  const e = engine();
  if (e.meshRaster) {
    const n = (m.rows + 1) * (m.cols + 1), pts = new Float64Array(n * 2), cols = new Float64Array(n * 4), tab = colorTable(m);
    for (let i = 0; i < n; i++) { pts[i * 2] = m.pts[i][0]; pts[i * 2 + 1] = m.pts[i][1]; cols.set(tab[i], i * 4); }
    return new Uint8ClampedArray(e.meshRaster(pts, cols, m.rows, m.cols, W, H).buffer);
  }
  const px = new Uint8ClampedArray(W * H * 4), tab = colorTable(m), o = [0, 0, 0, 0];
  for (let r = 0; r < m.rows; r++) for (let c = 0; c < m.cols; c++) {
    const P = (rr: number, cc: number) => { const q = m.pts[mi(m, rr, cc)]; return { x: q[0] * W, y: q[1] * H }; };
    const a = P(r, c), b = P(r, c + 1), cc = P(r + 1, c + 1), d = P(r + 1, c);
    const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x, cc.x, d.x) - 1)), x1 = Math.min(W - 1, Math.ceil(Math.max(a.x, b.x, cc.x, d.x) + 1));
    const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y, cc.y, d.y) - 1)), y1 = Math.min(H - 1, Math.ceil(Math.max(a.y, b.y, cc.y, d.y) + 1));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const k = (y * W + x) * 4;
      if (px[k + 3]) continue;
      const st = invBilinear({ x: x + 0.5, y: y + 0.5 }, a, b, cc, d, 0.75 / Math.max(1, Math.min(W, H) / Math.max(m.rows, m.cols)));
      if (!st) continue;
      blend(m, tab, r, c, st[0], st[1], o);
      px[k] = o[0]; px[k + 1] = o[1]; px[k + 2] = o[2]; px[k + 3] = Math.max(1, Math.round(Math.max(0, Math.min(1, o[3])) * 255));
    }
  }
  return px;
}

/**
 * Add a mesh row and column through a point (0…1 of the bounds), Illustrator's click with the Mesh tool. The new
 * points take the colors there; returns the index of the new crossing point (or of an existing one when the point is
 * already on a line).
 */
export function addMeshLines(m: MeshPaint, x: number, y: number): { mesh: MeshPaint; point: number } | null {
  const at = locate(m, x, y);
  if (!at) return null;
  let out = cloneMesh(m), row = at.r, col = at.c;
  const eps = 0.02;
  // A new column through the patch at s (unless it's right at a line), then a new row at t.
  if (at.s > eps && at.s < 1 - eps) { out = insertColumn(out, at.c, at.s); col = at.c + 1; } else col = at.s >= 1 - eps ? at.c + 1 : at.c;
  if (at.t > eps && at.t < 1 - eps) { out = insertRow(out, at.r, at.t); row = at.r + 1; } else row = at.t >= 1 - eps ? at.r + 1 : at.r;
  return { mesh: out, point: mi(out, row, col) };
}

function insertColumn(m: MeshPaint, c: number, s: number): MeshPaint {
  const out: MeshPaint = { ...m, cols: m.cols + 1, pts: [], colors: [], alphas: [] };
  const tab = colorTable(m), o = [0, 0, 0, 0];
  for (let r = 0; r <= m.rows; r++) for (let cc = 0; cc <= m.cols; cc++) {
    const k = mi(m, r, cc);
    out.pts.push(m.pts[k]); out.colors.push(m.colors[k]); out.alphas.push(m.alphas[k]);
    if (cc === c) {
      const a = m.pts[k], b = m.pts[mi(m, r, c + 1)];
      out.pts.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]);
      blend(m, tab, Math.min(r, m.rows - 1), c, s, r === m.rows ? 1 : 0, o);
      out.colors.push(rgbToHex(o[0], o[1], o[2])); out.alphas.push(Math.max(0, Math.min(1, o[3])));
    }
  }
  return out;
}

function insertRow(m: MeshPaint, r: number, t: number): MeshPaint {
  const out: MeshPaint = { ...m, rows: m.rows + 1, pts: [], colors: [], alphas: [] };
  const tab = colorTable(m), o = [0, 0, 0, 0];
  for (let rr = 0; rr <= m.rows; rr++) {
    for (let c = 0; c <= m.cols; c++) { const k = mi(m, rr, c); out.pts.push(m.pts[k]); out.colors.push(m.colors[k]); out.alphas.push(m.alphas[k]); }
    if (rr === r) for (let c = 0; c <= m.cols; c++) {
      const a = m.pts[mi(m, r, c)], b = m.pts[mi(m, r + 1, c)];
      out.pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      blend(m, tab, r, Math.min(c, m.cols - 1), c === m.cols ? 1 : 0, t, o);
      out.colors.push(rgbToHex(o[0], o[1], o[2])); out.alphas.push(Math.max(0, Math.min(1, o[3])));
    }
  }
  return out;
}

/** Remove the (inner) row and column through point `k` (Alt+click a point). Outer lines stay. Null when nothing to remove. */
export function removeMeshLines(m: MeshPaint, k: number): MeshPaint | null {
  const r = Math.floor(k / (m.cols + 1)), c = k % (m.cols + 1);
  const dropRow = r > 0 && r < m.rows, dropCol = c > 0 && c < m.cols;
  if (!dropRow && !dropCol) return null;
  const out: MeshPaint = { ...m, rows: m.rows - (dropRow ? 1 : 0), cols: m.cols - (dropCol ? 1 : 0), pts: [], colors: [], alphas: [] };
  for (let rr = 0; rr <= m.rows; rr++) {
    if (dropRow && rr === r) continue;
    for (let cc = 0; cc <= m.cols; cc++) {
      if (dropCol && cc === c) continue;
      const q = mi(m, rr, cc);
      out.pts.push(m.pts[q]); out.colors.push(m.colors[q]); out.alphas.push(m.alphas[q]);
    }
  }
  return out;
}

/** Move point k to (x, y) (0…1 of the bounds), keeping the outline points on the bounds. */
export function moveMeshPoint(m: MeshPaint, k: number, x: number, y: number) {
  const r = Math.floor(k / (m.cols + 1)), c = k % (m.cols + 1);
  const p = m.pts[k];
  const cl = (v: number) => Math.max(0, Math.min(1, v));
  const fixX = c === 0 || c === m.cols, fixY = r === 0 || r === m.rows;
  m.pts[k] = [fixX ? p[0] : cl(x), fixY ? p[1] : cl(y)];
}

/** A rough CSS preview (swatches, color boxes): the four corner colors. */
export function meshPreview(m: MeshPaint): string {
  const c = (r: number, cc: number) => m.colors[mi(m, r, cc)];
  return `linear-gradient(to bottom, transparent, ${c(m.rows, 0)}), linear-gradient(to right, ${c(0, 0)}, ${c(0, m.cols)})`;
}
