// UV editor, tight packing: islands are packed by their real outlines, not their boxes, so small islands fill the
// gaps inside and around big ones. Each island is drawn into a bit mask (grown by half the margin), and placed
// largest first at the lowest free spot of an occupancy grid, trying four quarter turns when rotation is allowed.
// The largest common scale that fits is found by bisection (texel density between islands is kept). Pure.
import { Island, measure } from './topo';
import { transform, type Box, type PackOpts } from './ops';

interface Mask { w: number; h: number; words: number; bits: Uint32Array; rot: number }
const GRID = 256;

/** The island's corners turned by `rot` quarter turns around its box's corner, as cell coordinates at scale `s`. */
function cornersAt(uv: Float32Array, I: Island, rot: number, s: number, cell: number) {
  const n = I.tris.length * 3; const xs = new Float64Array(n), ys = new Float64Array(n); let j = 0;
  for (const t of I.tris) for (let k = 0; k < 3; k++) {
    const x = uv[(t * 3 + k) * 2] - I.minU, y = uv[(t * 3 + k) * 2 + 1] - I.minV; const w = I.maxU - I.minU, h = I.maxV - I.minV;
    let X = x, Y = y; if (rot === 1) { X = h - y; Y = x; } else if (rot === 2) { X = w - x; Y = h - y; } else if (rot === 3) { X = y; Y = w - x; }
    xs[j] = (X * s) / cell; ys[j] = (Y * s) / cell; j++;
  }
  return { xs, ys };
}
/** An island's mask: every cell its triangles touch, grown by `grow` cells. */
function maskOf(uv: Float32Array, I: Island, rot: number, s: number, cell: number, grow: number): Mask {
  const { xs, ys } = cornersAt(uv, I, rot, s, cell);
  const bw = rot & 1 ? I.maxV - I.minV : I.maxU - I.minU, bh = rot & 1 ? I.maxU - I.minU : I.maxV - I.minV;
  const iw = Math.max(1, Math.ceil((bw * s) / cell)), ih = Math.max(1, Math.ceil((bh * s) / cell));
  const w = iw + grow * 2, h = ih + grow * 2; const words = (w + 31) >>> 5; const raw = new Uint8Array(w * h);
  const mark = (x: number, y: number) => { const cx = Math.min(iw - 1, Math.max(0, Math.floor(x))), cy = Math.min(ih - 1, Math.max(0, Math.floor(y))); raw[(cy + grow) * w + cx + grow] = 1; };
  for (let q = 0; q < xs.length; q += 3) {
    const x0 = xs[q], y0 = ys[q], x1 = xs[q + 1], y1 = ys[q + 1], x2 = xs[q + 2], y2 = ys[q + 2];
    // corners and points along the edges (thin triangles cover no cell centers)
    for (const [ax, ay, bx, by] of [[x0, y0, x1, y1], [x1, y1, x2, y2], [x2, y2, x0, y0]]) { const n = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1; for (let i = 0; i <= n; i++) mark(ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n); }
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(area) < 1e-9) continue; const sg = area > 0 ? 1 : -1;
    const mx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), Mx = Math.min(iw - 1, Math.ceil(Math.max(x0, x1, x2))), my = Math.max(0, Math.floor(Math.min(y0, y1, y2))), My = Math.min(ih - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let py = my; py <= My; py++) for (let px = mx; px <= Mx; px++) {
      const cx = px + 0.5, cy = py + 0.5;
      if (sg * ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) < 0 || sg * ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) < 0 || sg * ((x0 - cx) * (y1 - cy) - (x1 - cx) * (y0 - cy)) < 0) continue;
      raw[(py + grow) * w + px + grow] = 1;
    }
  }
  const grown = grow ? dilate(raw, w, h, grow) : raw;
  const bits = new Uint32Array(words * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (grown[y * w + x]) bits[y * words + (x >>> 5)] |= 1 << (x & 31);
  return { w, h, words, bits, rot };
}
/** Grow a mask by `r` cells (a round brush). */
function dilate(a: Uint8Array, w: number, h: number, r: number) {
  const out = new Uint8Array(w * h); const offs: [number, number][] = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r + r) offs.push([dx, dy]);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!a[y * w + x]) continue;
    for (const [dx, dy] of offs) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) out[Y * w + X] = 1; }
  }
  return out;
}

/** The occupancy grid: one bit per cell, rows of `GW` words. */
const GW = GRID >>> 5;
function fits(G: Uint32Array, m: Mask, x: number, y: number) {
  const sh = x & 31, w0 = x >>> 5;
  for (let r = 0; r < m.h; r++) {
    const g = (y + r) * GW, mr = r * m.words;
    for (let k = 0; k < m.words; k++) {
      const bits = m.bits[mr + k]; if (!bits) continue;
      const lo = bits << sh, hi = sh ? bits >>> (32 - sh) : 0;
      if (G[g + w0 + k] & lo) return false;
      if (hi && w0 + k + 1 < GW && G[g + w0 + k + 1] & hi) return false;
    }
  }
  return true;
}
function put(G: Uint32Array, m: Mask, x: number, y: number) {
  const sh = x & 31, w0 = x >>> 5;
  for (let r = 0; r < m.h; r++) {
    const g = (y + r) * GW, mr = r * m.words;
    for (let k = 0; k < m.words; k++) { const bits = m.bits[mr + k]; if (!bits) continue; G[g + w0 + k] |= bits << sh; if (sh && w0 + k + 1 < GW) G[g + w0 + k + 1] |= bits >>> (32 - sh); }
  }
}
/** The lowest spot (then leftmost) where a mask fits, or null. */
function lowest(G: Uint32Array, m: Mask): { x: number; y: number } | null {
  if (m.w > GRID || m.h > GRID) return null;
  // the first row with any free cell, to skip full rows quickly
  for (let y = 0; y + m.h <= GRID; y++) {
    let full = true; for (let k = 0; k < GW; k++) if (G[y * GW + k] !== 0xffffffff) { full = false; break; }
    if (full) continue;
    for (let x = 0; x + m.w <= GRID; x++) if (fits(G, m, x, y)) return { x, y };
  }
  return null;
}

/**
 * Pack `isl` by their shapes. `boxesAround` are kept clear (locked islands, as boxes); `shapesAround` likewise, by
 * their real outlines. Returns false when they do not fit (at `keepSize`, or at all).
 */
export function packShapes(uv: Float32Array, pos: Float32Array, isl: Island[], o: PackOpts & { shapesAround?: Island[]; lowScale?: number }): boolean {
  if (!isl.length) return false;
  for (const I of isl) measure(I, pos, uv);
  const cell = 1 / GRID; const gap = o.margin / o.res, pad = o.padding / o.res;
  const grow = Math.max(1, Math.ceil(gap / 2 / cell));   // half the margin on every side (a cell more for rounding)
  const padC = Math.ceil(pad / cell);
  const base = new Uint32Array(GRID * GW);
  const fillRect = (x0: number, y0: number, x1: number, y1: number) => { for (let y = Math.max(0, y0); y < Math.min(GRID, y1); y++) for (let x = Math.max(0, x0); x < Math.min(GRID, x1); x++) base[y * GW + (x >>> 5)] |= 1 << (x & 31); };
  fillRect(0, 0, GRID, padC); fillRect(0, GRID - padC, GRID, GRID); fillRect(0, 0, padC, GRID); fillRect(GRID - padC, 0, GRID, GRID);
  for (const b of o.around || []) fillRect(Math.floor((b.minU - gap / 2) / cell), Math.floor((b.minV - gap / 2) / cell), Math.ceil((b.maxU + gap / 2) / cell), Math.ceil((b.maxV + gap / 2) / cell));
  for (const I of o.shapesAround || []) {
    measure(I, pos, uv); const m = maskOf(uv, I, 0, 1, cell, grow);
    const x = Math.floor(I.minU / cell) - grow, y = Math.floor(I.minV / cell) - grow;
    // clipped to the grid
    for (let r = 0; r < m.h; r++) for (let c = 0; c < m.w; c++) if (m.bits[r * m.words + (c >>> 5)] & (1 << (c & 31))) { const X = x + c, Y = y + r; if (X >= 0 && Y >= 0 && X < GRID && Y < GRID) base[Y * GW + (X >>> 5)] |= 1 << (X & 31); }
  }
  const order = isl.map((_, i) => i).sort((a, b) => isl[b].areaUV - isl[a].areaUV || (isl[b].maxU - isl[b].minU) * (isl[b].maxV - isl[b].minV) - (isl[a].maxU - isl[a].minU) * (isl[a].maxV - isl[a].minV));
  const rots = o.rotate ? [0, 1, 2, 3] : [0];
  const tryScale = (s: number) => {
    const G = base.slice(); const res: { x: number; y: number; rot: number }[] = new Array(isl.length);
    for (const i of order) {
      let best: { x: number; y: number; rot: number; top: number } | null = null;
      for (const r of rots) {
        const m = maskOf(uv, isl[i], r, s, cell, grow); const p = lowest(G, m); if (!p) continue;
        const top = p.y + m.h; if (!best || top < best.top || (top === best.top && p.x < best.x)) best = { ...p, rot: r, top };
      }
      if (!best) return null;
      put(G, maskOf(uv, isl[i], best.rot, s, cell, grow), best.x, best.y); res[i] = best;
    }
    return res;
  };
  let lo = 0, best: ReturnType<typeof tryScale> = null;
  if (o.keepSize) { best = tryScale(1); lo = 1; }
  else {
    let au = 0; for (const I of isl) au += I.areaUV;
    let hi = Math.sqrt((1 - 2 * pad) ** 2 / Math.max(1e-12, au)); lo = Math.min(o.lowScale || 0, hi);
    if (lo > 0) { best = tryScale(lo); if (!best) lo = 0; }
    for (let it = 0; it < 14; it++) { const mid = (lo + hi) / 2; const r = tryScale(mid); if (r) { lo = mid; best = r; } else hi = mid; if (hi - lo < hi * 0.004) break; }
  }
  if (!best) return false;
  isl.forEach((I, i) => {
    const p = best![i];
    if (p.rot) { transform(uv, [I], { rot: (p.rot * Math.PI) / 2, px: I.cx, py: I.cy }); measure(I, pos, uv); }
    transform(uv, [I], { sx: lo, sy: lo, px: I.minU, py: I.minV, dx: (p.x + grow) * cell - I.minU, dy: (p.y + grow) * cell - I.minV });
    measure(I, pos, uv);
  });
  return true;
}
export type { Box };
