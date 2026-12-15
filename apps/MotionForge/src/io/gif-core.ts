// The GIF encoder's parts, with no DOM so they run in workers and tests: a palette for the whole animation, frames as
// indexes into it (with ordered dithering, so still areas stay still and pack well), and LZW.

/** How many of each 5-bit color the pictures use, and the sums for their averages. */
export interface Histogram { n: Float64Array; r: Float64Array; g: Float64Array; b: Float64Array }
export const newHistogram = (): Histogram => ({ n: new Float64Array(32768), r: new Float64Array(32768), g: new Float64Array(32768), b: new Float64Array(32768) });
const bin = (r: number, g: number, b: number) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
export function count(H: Histogram, px: Uint8ClampedArray, step = 1) {
  for (let i = 0; i < px.length; i += 4 * step) { if (px[i + 3] < 128) continue; const k = bin(px[i], px[i + 1], px[i + 2]); H.n[k]++; H.r[k] += px[i]; H.g[k] += px[i + 1]; H.b[k] += px[i + 2]; }
}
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
/** The nearest palette entry for every 5-bit color, filled in as colors turn up. */
export function lookup(pal: Uint8Array) {
  const list: number[][] = []; for (let i = 0; i < pal.length; i += 3) list.push([pal[i], pal[i + 1], pal[i + 2]]);
  const map = new Int16Array(32768).fill(-1);
  return (k: number) => { const m = map[k]; return m >= 0 ? m : (map[k] = near(list, ((k >> 10) << 3) + 4, (((k >> 5) & 31) << 3) + 4, ((k & 31) << 3) + 4)); };
}
const BAYER = [0, 32, 8, 40, 2, 34, 10, 42, 48, 16, 56, 24, 50, 18, 58, 26, 12, 44, 4, 36, 14, 46, 6, 38, 60, 28, 52, 20, 62, 30, 54, 22, 3, 35, 11, 43, 1, 33, 9, 41, 51, 19, 59, 27, 49, 17, 57, 25, 15, 47, 7, 39, 13, 45, 5, 37, 63, 31, 55, 23, 61, 29, 53, 21].map((v) => v / 64 - 0.5);

/**
 * One frame as a GIF image block (its graphic control included). `clear`: the index that means see-through. `prev`: the
 * picture before, when what hasn't changed may be left as it is; without it the frame stands alone and is wiped after.
 */
export function frameBlock(px: Uint8ClampedArray, W: number, H: number, find: (k: number) => number, o: { clear: number; bits: number; delay: number; prev?: Uint8ClampedArray | null; dither: number; seeThrough: boolean }): Uint8Array {
  const a = new Uint32Array(px.buffer, px.byteOffset, W * H), p = o.prev ? new Uint32Array(o.prev.buffer, o.prev.byteOffset, W * H) : null;
  // Only the part that changed (or holds anything) is written.
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i++) if (p ? a[i] !== p[i] : o.seeThrough ? px[i * 4 + 3] >= 128 : true) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) { x0 = y0 = x1 = y1 = 0; }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, idx = new Uint8Array(w * h), amp = o.dither;
  for (let y = 0, n = 0; y < h; y++) for (let x = 0; x < w; x++, n++) {
    const q = (y + y0) * W + x + x0, i = q * 4;
    if ((p && a[q] === p[q]) || px[i + 3] < 128) { idx[n] = o.clear; continue; }
    const d = BAYER[((y + y0) & 7) * 8 + ((x + x0) & 7)] * amp; let r = px[i] + d, g = px[i + 1] + d, b = px[i + 2] + d;
    r = r < 0 ? 0 : r > 255 ? 255 : r; g = g < 0 ? 0 : g > 255 ? 255 : g; b = b < 0 ? 0 : b > 255 ? 255 : b;
    idx[n] = find(bin(r, g, b));
  }
  const data = lzw(idx, Math.max(2, o.bits)), out = new Uint8Array(8 + 10 + data.length);
  out.set([0x21, 0xf9, 4, ((o.seeThrough ? 2 : 1) << 2) | 1, o.delay & 255, o.delay >> 8, o.clear, 0, 0x2c, x0 & 255, x0 >> 8, y0 & 255, y0 >> 8, w & 255, w >> 8, h & 255, h >> 8, 0]);
  out.set(data, 18); return out;
}
/** GIF's LZW, in blocks of up to 255 bytes, with the code size first and an empty block last. */
export function lzw(idx: Uint8Array, min: number): Uint8Array {
  let out = new Uint8Array(Math.max(64, idx.length >> 1)), n = 1, block = 1; out[0] = min; n = 2;
  const CLEAR = 1 << min, keys = new Int32Array(16384).fill(-1), codes = new Uint16Array(16384);
  let size = min + 1, next = CLEAR + 2, acc = 0, have = 0;
  const byte = (v: number) => { if (n + 2 >= out.length) { const b = new Uint8Array(out.length * 2); b.set(out); out = b; } out[n++] = v; if (n - block === 256) { out[block] = 255; block = n++; } };
  const put = (c: number) => { acc |= c << have; have += size; while (have >= 8) { byte(acc & 255); acc >>>= 8; have -= 8; } };
  put(CLEAR); let cur = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const c = idx[i], key = (cur << 8) | c; let s = (Math.imul(key, 0x9e3779b1) >>> 18), hit = -1;
    while (keys[s] !== -1) { if (keys[s] === key) { hit = codes[s]; break; } s = (s + 1) & 16383; }
    if (hit >= 0) { cur = hit; continue; }
    put(cur);
    if (next < 4096) { if (next === 1 << size) size++; keys[s] = key; codes[s] = next++; }
    else { put(CLEAR); keys.fill(-1); size = min + 1; next = CLEAR + 2; }
    cur = c;
  }
  // The decoder has one more code by now, which may need a wider one.
  put(cur); if (next === 1 << size && size < 12) size++; put(CLEAR + 1); if (have > 0) byte(acc & 255);
  if (n - block > 1) { out[block] = n - block - 1; out = n >= out.length ? Uint8Array.from([...out, 0]) : out; out[n++] = 0; } else out[block] = 0;
  return out.slice(0, n);
}
export function gifHeader(W: number, H: number, pal: Uint8Array, bits: number, loops: number): Uint8Array {
  const table = new Uint8Array(3 * (1 << bits)); table.set(pal);
  const head = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, W & 255, W >> 8, H & 255, H >> 8, 0xf0 | (bits - 1), 0, 0];
  const loop = loops === 1 ? [] : [0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, loops & 255, loops >> 8, 0];
  return Uint8Array.from([...head, ...table, ...loop]);
}
