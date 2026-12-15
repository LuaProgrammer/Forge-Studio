// The GIF encoder's parts, with no DOM so they run in workers and tests: a palette for the whole animation here, and the
// heavy work (frames as indexes into it, dithering, LZW) in the Rust engine (wasm-engine/src/gif.rs).
import { GifFrames, gif_count, gif_lzw } from '../engine/pkg/wasm_engine';

const bytes = (px: Uint8ClampedArray) => new Uint8Array(px.buffer, px.byteOffset, px.byteLength);

/** How many of each 5-bit color the pictures use, and the sums for their averages (`n`, `r`, `g`, `b` one after another). */
export interface Histogram { all: Float64Array; n: Float64Array; r: Float64Array; g: Float64Array; b: Float64Array }
export function newHistogram(): Histogram { const all = new Float64Array(4 * 32768), part = (i: number) => all.subarray(i * 32768, (i + 1) * 32768); return { all, n: part(0), r: part(1), g: part(2), b: part(3) }; }
export const count = (H: Histogram, px: Uint8ClampedArray, step = 1) => gif_count(H.all, bytes(px), step);
/** At most `max` colors: median cut, then a few rounds of moving each color to the middle of what it stands for. */
export function palette(H: Histogram, max: number): Uint8Array {
  const used: number[] = []; for (let k = 0; k < 32768; k++) if (H.n[k]) used.push(k);
  if (!used.length) return new Uint8Array(3);
  const col = used.map((k) => [H.r[k] / H.n[k], H.g[k] / H.n[k], H.b[k] / H.n[k], H.n[k]]);
  // Rare colors count for more than their share, so a small bright spark keeps its color.
  const w = col.map((c) => Math.pow(c[3], 0.6));
  let boxes: number[][] = [col.map((_, i) => i)];
  const spread = (b: number[]) => { let best = 0, ax = 0; for (let a = 0; a < 3; a++) { let lo = 255, hi = 0; for (const i of b) { const v = col[i][a]; if (v < lo) lo = v; if (v > hi) hi = v; } const s = (hi - lo) * [0.9, 1.2, 0.7][a]; if (s > best) { best = s; ax = a; } } return [best, ax]; };
  const score = (b: number[]) => (b.length < 2 ? 0 : spread(b)[0] * Math.sqrt(b.reduce((s, i) => s + w[i], 0)));
  const scores = [score(boxes[0])];
  while (boxes.length < max) {
    let at = -1, top = 0; scores.forEach((s, i) => { if (s > top) { top = s; at = i; } }); if (at < 0) break;
    const b = boxes[at], ax = spread(b)[1]; b.sort((p, q) => col[p][ax] - col[q][ax]);
    const half = b.reduce((s, i) => s + w[i], 0) / 2; let s = 0, cut = 1; for (let i = 0; i < b.length - 1; i++) { s += w[b[i]]; cut = i + 1; if (s >= half) break; }
    const c = b.splice(cut); boxes.push(c); scores[at] = score(b); scores.push(score(c));
  }
  let pal = boxes.map((b) => { let r = 0, g = 0, bl = 0, n = 0; for (const i of b) { r += col[i][0] * w[i]; g += col[i][1] * w[i]; bl += col[i][2] * w[i]; n += w[i]; } return [r / n, g / n, bl / n]; });
  for (let round = 0; round < 3 && used.length > pal.length; round++) {
    const sum = pal.map(() => [0, 0, 0, 0]);
    col.forEach((c, i) => { const s = sum[near(pal, c[0], c[1], c[2])]; s[0] += c[0] * w[i]; s[1] += c[1] * w[i]; s[2] += c[2] * w[i]; s[3] += w[i]; });
    pal = pal.map((p, i) => (sum[i][3] ? [sum[i][0] / sum[i][3], sum[i][1] / sum[i][3], sum[i][2] / sum[i][3]] : p));
  }
  const out = new Uint8Array(pal.length * 3); pal.forEach((p, i) => { out[i * 3] = Math.round(p[0]); out[i * 3 + 1] = Math.round(p[1]); out[i * 3 + 2] = Math.round(p[2]); });
  return out;
}
function near(pal: number[][], r: number, g: number, b: number) { let best = 0, bd = Infinity; for (let i = 0; i < pal.length; i++) { const p = pal[i], x = p[0] - r, y = p[1] - g, z = p[2] - b, d = x * x * 3 + y * y * 4 + z * z * 2; if (d < bd) { bd = d; best = i; } } return best; }
export interface FrameOptions { W: number; H: number; /** The index that means see-through. */ clear: number; bits: number; dither: number; seeThrough: boolean }
/**
 * Frames as GIF image blocks (graphic control included). `prev`: the picture before, when what hasn't changed may be left
 * as it is; without it the frame stands alone and is wiped after.
 */
export function frameMaker(pal: Uint8Array, o: FrameOptions) {
  const f = new GifFrames(pal, o.W, o.H, o.clear, o.bits, o.dither, o.seeThrough);
  return (px: Uint8ClampedArray, delay: number, prev: Uint8ClampedArray | null = null) => f.frame(bytes(px), prev ? bytes(prev) : new Uint8Array(0), delay);
}
export const lzw = (idx: Uint8Array, min: number) => gif_lzw(idx, min);
export function gifHeader(W: number, H: number, pal: Uint8Array, bits: number, loops: number): Uint8Array {
  const table = new Uint8Array(3 * (1 << bits)); table.set(pal);
  const head = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, W & 255, W >> 8, H & 255, H >> 8, 0xf0 | (bits - 1), 0, 0];
  const loop = loops === 1 ? [] : [0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, loops & 255, loops >> 8, 0];
  return Uint8Array.from([...head, ...table, ...loop]);
}
