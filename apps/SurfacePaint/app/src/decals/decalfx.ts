// What a decal is made of: a sticker that can peel, tear, crease and fade, or embroidery sewn from threads. Both work on
// the decal's picture (an image or text) before it is projected, and give two pictures back: its colors with their
// shape, and its relief, roughness and metal (decals.ts lays those onto the layer's channels).
//
// The picture is read once on the CPU (`prepare`): how far every point is from the shape's edge, and for embroidery the
// few thread colors the picture comes down to. Everything the sliders change is one quick pass on the graphics card.
// Lengths are shares of the picture's shorter side, and randomness comes from the seed, so a decal looks the same at
// every texture size.
import * as THREE from 'three';
import { makeRT, pass, readRT, HF, RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';

export interface StickerFx {
  border: number; borderColor: string; backColor: string;
  foldIntensity: number; foldAngle: number; foldSpread: number;
  damage: number; damageIntensity: number; damageScale: number; damageEdges: number; scratches: number; tears: number;
  wrinkles: number; wrinkleScale: number; creases: number; creaseAngle: number; bubbles: number; bubbleSize: number;
  fade: number; yellow: number; dirt: number; thickness: number; rough: number; seed: number;
}
/** How the areas are sewn, and what runs along the edge of each color. */
export type Stitch = 'fill' | 'satin' | 'braid' | 'rope' | 'chain' | 'herring' | 'basket' | 'cross' | 'knots';
export type EdgeStitch = 'none' | 'satin' | 'braid' | 'rope' | 'chain';
export interface EmbroiderFx {
  /** Older embroidery has neither: filled rows with a satin edge. */
  stitch: Stitch; edge: EdgeStitch; edgeColor: string | null;
  thickness: number; length: number; angle: number; variety: number; satin: number; smooth: number; imperfections: number;
  relief: number; puff: number; twist: number; sheen: number; shade: number; fuzz: number;
  colors: number; cols: (string | null)[];
  backing: boolean; backColor: string; rim: number; rimColor: string; seed: number;
}
export interface DecalFx { kind: 'sticker' | 'embroider'; sticker?: StickerFx; embroider?: EmbroiderFx }

export const STICKER0: StickerFx = {
  border: 0.03, borderColor: '#f4f2ec', backColor: '#e9e6dd', foldIntensity: 0, foldAngle: 45, foldSpread: 0.5,
  damage: 0, damageIntensity: 0.5, damageScale: 0.5, damageEdges: 0.5, scratches: 0, tears: 0,
  wrinkles: 0, wrinkleScale: 0.5, creases: 0, creaseAngle: 20, bubbles: 0, bubbleSize: 0.5,
  fade: 0, yellow: 0, dirt: 0, thickness: 0.2, rough: 0.35, seed: 1,
};
export const EMBROIDER0: EmbroiderFx = {
  stitch: 'fill', edge: 'satin', edgeColor: null,
  thickness: 0.22, length: 0.5, angle: 20, variety: 0.5, satin: 0.3, smooth: 0, imperfections: 0.25, relief: 0.5, puff: 0.35, twist: 0.4, sheen: 0.45, shade: 0.6, fuzz: 0.15,
  colors: 6, cols: [], backing: false, backColor: '#2b2b33', rim: 0.04, rimColor: '#1c1c22', seed: 1,
};
/** One-click starting points. */
export const STICKER_PRESETS: { id: string; label: string; title: string; v: Partial<StickerFx> }[] = [
  { id: 'new', label: 'New', title: 'Freshly stuck on: flat and clean', v: {} },
  { id: 'used', label: 'Used', title: 'Some scratches, a few bubbles and worn edges', v: { damage: 0.25, damageIntensity: 0.35, damageEdges: 0.8, scratches: 0.35, wrinkles: 0.2, bubbles: 0.2, fade: 0.15, dirt: 0.15, rough: 0.45 } },
  { id: 'peel', label: 'Peeling', title: 'A corner coming off', v: { foldIntensity: 0.6, foldAngle: 45, foldSpread: 0.45, wrinkles: 0.25, creases: 0.3, damage: 0.15, damageEdges: 0.9 } },
  { id: 'torn', label: 'Torn', title: 'Half scraped off, down to the paper and the surface under it', v: { damage: 0.6, damageIntensity: 0.6, damageScale: 0.55, damageEdges: 0.4, scratches: 0.6, tears: 0.5, foldIntensity: 0.35, foldAngle: 212, wrinkles: 0.4, dirt: 0.4, fade: 0.25, yellow: 0.3, rough: 0.6 } },
  { id: 'old', label: 'Sun-bleached', title: 'Years outside: faded, yellow and cracked', v: { fade: 0.65, yellow: 0.45, creases: 0.5, wrinkles: 0.3, damage: 0.3, damageIntensity: 0.4, damageScale: 0.25, dirt: 0.3, rough: 0.7 } },
];
export const EMBROIDER_PRESETS: { id: string; label: string; title: string; v: Partial<EmbroiderFx> }[] = [
  { id: 'fill', label: 'Stitched', title: 'Rows of thread sewn straight onto the cloth, with a satin edge', v: {} },
  { id: 'satin', label: 'Satin', title: 'Columns of long shiny threads: letters and badges', v: { stitch: 'satin', length: 0.5, satin: 0.4, variety: 0.35, imperfections: 0.12, sheen: 0.75, puff: 0.6, thickness: 0.16 } },
  { id: 'braid', label: 'Braided', title: 'Three-strand braids side by side, with a braid along every edge', v: { stitch: 'braid', edge: 'braid', satin: 0.45, length: 0.5, variety: 0.2, puff: 0.5, relief: 0.65, thickness: 0.2 } },
  { id: 'rope', label: 'Rope', title: 'Twisted cord laid down in rows, with a rope edge', v: { stitch: 'rope', edge: 'rope', satin: 0.35, length: 0.4, variety: 0.25, puff: 0.5, relief: 0.65, thickness: 0.2 } },
  { id: 'chain', label: 'Chain stitch', title: 'Rows of linked loops, as on varsity jackets', v: { stitch: 'chain', edge: 'chain', satin: 0.3, length: 0.35, variety: 0.15, thickness: 0.26, relief: 0.6 } },
  { id: 'herring', label: 'Fishbone', title: 'Slanted threads meeting in a middle line', v: { stitch: 'herring', edge: 'rope', satin: 0.28, length: 0.45, variety: 0.3, sheen: 0.6, thickness: 0.2 } },
  { id: 'basket', label: 'Basket', title: 'Bundles of thread woven over and under', v: { stitch: 'basket', satin: 0.3, length: 0.4, variety: 0, thickness: 0.2, relief: 0.6 } },
  { id: 'cross', label: 'Cross stitch', title: 'One X for every square of the cloth', v: { stitch: 'cross', edge: 'none', length: 0.1, variety: 0, angle: 0, thickness: 0.13, backing: true, rim: 0.05, sheen: 0.2 } },
  { id: 'knots', label: 'French knots', title: 'Packed little knots, rough and dense', v: { stitch: 'knots', edge: 'rope', satin: 0.26, length: 0.35, variety: 0, sheen: 0.15, thickness: 0.22, relief: 0.6 } },
  { id: 'patch', label: 'Patch', title: 'On a cloth patch of its own with a thick sewn rim', v: { backing: true, rim: 0.06, puff: 0.5 } },
  { id: 'chunky', label: 'Chunky wool', title: 'Thick soft yarn', v: { thickness: 0.6, length: 0.3, twist: 0.9, sheen: 0.05, fuzz: 0.6, imperfections: 0.3, relief: 0.8 } },
  { id: 'worn', label: 'Worn', title: 'Old, with loose and missing threads', v: { imperfections: 0.9, fuzz: 0.5, sheen: 0.15, relief: 0.4 } },
];

// ---------------------------------------------------------------- the picture, read once
/** Room around the picture (share of its shorter side) for a border or a rim to grow into. */
const PAD = 0.2;
const SIZE = 1024;
interface Prep { pic: THREE.CanvasTexture; big?: THREE.Texture; field: THREE.DataTexture; along: THREE.DataTexture | null; W: number; H: number; pw: number; ph: number; palette: [number, number, number][] }
const preps = new Map<string, Prep>();
const ids = new WeakMap<object, number>(); let nextId = 1;
const idOf = (o: object) => { let i = ids.get(o); if (!i) ids.set(o, (i = nextId++)); return i; };

/** Distance to the nearest set cell for each cell (Felzenszwalb's exact transform), in cells. */
function distance(on: Uint8Array, W: number, H: number): Float32Array {
  const INF = 1e12, d = new Float32Array(W * H), n = Math.max(W, H), f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let i = 0; i < d.length; i++) d[i] = on[i] ? 0 : INF;
  const line = (at: number, step: number, len: number) => {
    let k = 0, any = false; for (let q = 0; q < len; q++) { f[q] = d[at + q * step]; if (f[q] < INF) any = true; }
    if (!any) return;
    v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    k = 0; for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const g = q - v[k]; d[at + q * step] = Math.min(INF, g * g + f[v[k]]); }
  };
  for (let x = 0; x < W; x++) line(x, W, H);
  for (let y = 0; y < H; y++) line(y * W, 1, W);
  for (let i = 0; i < d.length; i++) d[i] = Math.sqrt(d[i]);
  return d;
}

// ---- along the outlines: what runs round an edge (satin, rope, braid, chain) needs to know how far along it is
interface Trace { x: number[]; y: number[]; s: number[]; next: number[]; prev: number[]; len: number[] }
/** Closed outlines of a mask, smoothed, with the length run so far at every point. */
function traceInto(T: Trace, on: Uint8Array, W: number, H: number, blur: number) {
  const C = W + 1, bits = new Uint8Array(C * (H + 1)), DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
  const starts: number[] = [], bit = (at: number, b: number) => { if (!bits[at]) starts.push(at); bits[at] |= b; };
  for (let y = 0; y < H; y++) {
    const R = y * W, B = y * C;
    for (let x = 0; x < W; x++) {
      const i = R + x; if (!on[i]) continue;
      if (y === 0 || !on[i - W]) bit(B + x, 1);
      if (x === W - 1 || !on[i + 1]) bit(B + x + 1, 2);
      if (y === H - 1 || !on[i + W]) bit(B + C + x + 1, 4);
      if (x === 0 || !on[i - 1]) bit(B + C + x, 8);
    }
  }
  for (const at of starts) while (bits[at]) {
    let x = at % C, y = (at / C) | 0, d = bits[at] & 1 ? 0 : bits[at] & 2 ? 1 : bits[at] & 4 ? 2 : 3; const px: number[] = [], py: number[] = [];
    for (;;) {
      bits[y * C + x] &= ~(1 << d); px.push(x + DX[d] / 2); py.push(y + DY[d] / 2); x += DX[d]; y += DY[d];
      const b = bits[y * C + x]; if (!b) break; const r = (d + 1) & 3, l = (d + 3) & 3; d = b & (1 << r) ? r : b & (1 << d) ? d : b & (1 << l) ? l : (d + 2) & 3;
    }
    const n = px.length; if (n < 40) continue;
    // three running averages round the loop come close to a soft (Gaussian) smoothing
    const rad = Math.max(1, Math.min(Math.round(blur), (n / 10) | 0));
    for (let k = 0; k < 3; k++) for (const a of [px, py]) { const o = a.slice(); let sum = 0; for (let q = -rad; q <= rad; q++) sum += o[(q + n) % n]; for (let q = 0; q < n; q++) { a[q] = sum / (2 * rad + 1); sum += o[(q + rad + 1) % n] - o[(q - rad + n) % n]; } }
    const base = T.x.length; let s = 0;
    for (let q = 0; q < n; q++) { const e = (q + 1) % n; T.x.push(px[q]); T.y.push(py[q]); T.s.push(s); T.next.push(base + e); T.prev.push(base + ((q - 1 + n) % n)); s += Math.hypot(px[e] - px[q], py[e] - py[q]); }
    for (let q = 0; q < n; q++) T.len.push(s);
  }
}
/** The nearest seed of every cell (its number, -1: none at all). */
function nearest(seed: Int32Array, W: number, H: number): Int32Array {
  const INF = 1e9, up = new Int32Array(W * H), out = new Int32Array(W * H).fill(-1), f = new Float64Array(W), v = new Int32Array(W), z = new Float64Array(W + 1);
  for (let x = 0; x < W; x++) {
    let last = -INF; for (let y = 0; y < H; y++) { if (seed[y * W + x] >= 0) last = y; up[y * W + x] = last; }
    last = INF; for (let y = H - 1; y >= 0; y--) { if (seed[y * W + x] >= 0) last = y; const a = up[y * W + x]; up[y * W + x] = y - a <= last - y ? a : last; }
  }
  for (let y = 0; y < H; y++) {
    const R = y * W; let k = -1;
    for (let q = 0; q < W; q++) {
      const g = up[R + q]; if (Math.abs(g) >= INF) continue; f[q] = (g - y) ** 2;
      let s = -Infinity; while (k >= 0 && (s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])) <= z[k]) k--;
      if (k < 0) s = -Infinity; k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
    }
    if (k < 0) continue;
    k = 0; for (let q = 0; q < W; q++) { while (z[k + 1] < q) k++; out[R + q] = seed[up[R + v[k]] * W + v[k]]; }
  }
  return out;
}
/** For every second pixel: how far along its color's outline, that outline's whole length, the distance to it, and the color.
 *  Colors lie on top of each other as they are sewn, the commonest lowest, so an edge belongs to the upper color only.
 *  Outside the shape it follows the shape grown a little (a patch's rim runs round there). */
function alongEdges(label: Uint8Array, colors: number, toSolid: Float32Array, W: number, H: number, unit: number): THREE.DataTexture {
  const GW = W >> 1, GH = H >> 1, out = new Float32Array(GW * GH * 4), lab = new Uint8Array(GW * GH);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const l = label[y * 2 * W + x * 2]; lab[y * GW + x] = l; out[((GH - 1 - y) * GW + x) * 4 + 3] = l; }
  const on = new Uint8Array(W * H), far = unit * 0.2;
  const run = (l: number, blur: number) => {
    const T: Trace = { x: [], y: [], s: [], next: [], prev: [], len: [] }; traceInto(T, on, W, H, blur); if (!T.x.length) return;
    const seed = new Int32Array(GW * GH).fill(-1); for (let i = 0; i < T.x.length; i++) { const x = Math.min(GW - 1, Math.max(0, (T.x[i] / 2) | 0)), y = Math.min(GH - 1, Math.max(0, (T.y[i] / 2) | 0)); seed[y * GW + x] = i; }
    const near = nearest(seed, GW, GH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const c = y * GW + x; if (lab[c] !== l) continue; let k = near[c]; if (k < 0) continue; const X = x * 2 + 0.5, Y = y * 2 + 0.5;
      // the cell only knows roughly: walk to the closest point of the line itself
      const d2 = (i: number) => (T.x[i] - X) ** 2 + (T.y[i] - Y) ** 2; let best = d2(k); if (best > far * far) continue;   // nothing is sewn that far from an edge
      for (const dir of [T.next, T.prev]) { let m = k, b = k; for (let q = 0; q < 5; q++) { m = dir[m]; const e = d2(m); if (e < best) { best = e; b = m; } } k = b; }
      let bd = Infinity, bs = 0;
      for (const a of [T.prev[k], k]) { const b = T.next[a], ex = T.x[b] - T.x[a], ey = T.y[b] - T.y[a], L = Math.hypot(ex, ey) || 1e-6, t = Math.max(0, Math.min(1, ((X - T.x[a]) * ex + (Y - T.y[a]) * ey) / (L * L))), q = Math.hypot(T.x[a] + ex * t - X, T.y[a] + ey * t - Y); if (q < bd) { bd = q; bs = T.s[a] + L * t; } }
      const o = ((GH - 1 - y) * GW + x) * 4; out[o] = bs / unit; out[o + 1] = T.len[k] / unit; out[o + 2] = bd / unit;
    }
  };
  const used = new Uint8Array(256); for (const l of label) used[l] = 1;
  for (let l = 0; l < colors; l++) if (used[l]) { for (let i = 0; i < on.length; i++) on[i] = label[i] >= l && label[i] !== 255 ? 1 : 0; run(l, 2); }
  const grown = unit * 0.075; for (let i = 0; i < on.length; i++) on[i] = toSolid[i] < grown ? 1 : 0; run(255, 5);
  const t = new THREE.DataTexture(out, GW, GH, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
}

/** The few colors a picture comes down to (k-means from its most different ones, commonest first). */
function paletteOf(px: Uint8ClampedArray, alpha: Uint8Array, n: number): [number, number, number][] {
  // counted in 5-bit steps per channel, so it costs the same for any picture
  const count = new Map<number, [number, number, number, number]>();
  const step = Math.max(1, Math.floor(alpha.length / 60000));
  for (let i = 0; i < alpha.length; i += step) {
    if (alpha[i] < 200) continue; const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const c = count.get(k); if (c) { c[0] += r; c[1] += g; c[2] += b; c[3]++; } else count.set(k, [r, g, b, 1]);
  }
  const cells = [...count.values()].map(([r, g, b, w]) => ({ c: [r / w, g / w, b / w] as [number, number, number], w })).sort((a, b) => b.w - a.w).slice(0, 600);
  if (!cells.length) return [[255, 255, 255]];
  const d2 = (a: number[], b: number[]) => { const dr = a[0] - b[0], dg = a[1] - b[1], db = a[2] - b[2]; return 2 * dr * dr + 4 * dg * dg + 3 * db * db; };
  const total = cells.reduce((s, c) => s + c.w, 0);
  const out: [number, number, number][] = [cells[0].c];
  while (out.length < n) {
    // the next one: far from those there are, and common enough to matter (the soft edge between two colors isn't)
    let best = -1, bs = 0; cells.forEach((c, i) => { const s = Math.min(...out.map((o) => d2(o, c.c))) * Math.sqrt(c.w / total); if (s > bs) { bs = s; best = i; } });
    if (best < 0 || bs < 25) break; out.push(cells[best].c);
  }
  const weight = new Array(out.length).fill(0);
  for (let it = 0; it < 8; it++) {
    const sum = out.map(() => [0, 0, 0, 0]);
    for (const c of cells) { let b = 0, bd = Infinity; out.forEach((o, i) => { const q = d2(o, c.c); if (q < bd) { bd = q; b = i; } }); const s = sum[b]; s[0] += c.c[0] * c.w; s[1] += c.c[1] * c.w; s[2] += c.c[2] * c.w; s[3] += c.w; }
    sum.forEach((s, i) => { weight[i] = s[3]; if (s[3]) out[i] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  return out.map((c, i) => ({ c, w: weight[i] })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w).map((x) => x.c);
}

/** Read a picture: its colors, shape and distances. `alpha`: its transparency is the shape (else its brightness, or all of it). */
function prepare(tex: THREE.Texture, shape: 'alpha' | 'bright' | 'all', colors: number): Prep | null {
  const im = tex.image as CanvasImageSource & { width: number; height: number };
  if (!im?.width || !im?.height) return null;
  const key = `${idOf(tex)}:${(tex as any).version}:${shape}:${colors}`;
  const was = preps.get(key); if (was) { preps.delete(key); preps.set(key, was); return was; }
  const a = im.width / im.height, short = Math.min(1, 1 / a), pw = 1 + (2 * PAD * Math.min(1, a)) / a, ph = 1 + 2 * PAD * Math.min(1, a); void short;
  // the padded picture: pw × ph of the picture's own width and height
  const full = a * pw / ph, W = full >= 1 ? SIZE : Math.max(8, Math.round(SIZE * full)), H = full >= 1 ? Math.max(8, Math.round(SIZE / full)) : SIZE;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high'; // a picture loaded ready for the graphics card is kept bottom row first
  if (!tex.flipY) { g.translate(0, H); g.scale(1, -1); }
  g.drawImage(im, (W - W / pw) / 2, (H - H / ph) / 2, W / pw, H / ph); g.setTransform(1, 0, 0, 1, 0, 0);
  const img = g.getImageData(0, 0, W, H), px = img.data, N = W * H, alpha = new Uint8Array(N);
  const x0 = (W - W / pw) / 2, x1 = W - x0, y0 = (H - H / ph) / 2, y1 = H - y0;
  for (let i = 0; i < N; i++) {
    const x = i % W, y = (i / W) | 0, inside = x >= x0 - 0.5 && x < x1 - 0.5 && y >= y0 - 0.5 && y < y1 - 0.5;
    alpha[i] = shape === 'alpha' ? px[i * 4 + 3] : !inside ? 0 : shape === 'all' ? 255 : Math.round((px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3);
  }
  const unit = Math.min(W / pw, H / ph);   // pixels in the picture's shorter side
  const solid = new Uint8Array(N), open = new Uint8Array(N); for (let i = 0; i < N; i++) { solid[i] = alpha[i] > 127 ? 1 : 0; open[i] = 1 - solid[i]; }
  const toSolid = distance(solid, W, H), toOpen = distance(open, W, H);
  const palette: [number, number, number][] = colors > 0 ? paletteOf(px, alpha, colors) : [];
  let label = new Uint8Array(N); let region: Float32Array | null = null;
  if (colors > 0) {
    const near = new Map<number, number>();
    for (let i = 0; i < N; i++) {
      if (!solid[i]) { label[i] = 255; continue; }
      const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2], k = ((r >> 2) << 12) | ((gg >> 2) << 6) | (b >> 2);
      let l = near.get(k);
      if (l === undefined) { let bd = Infinity; l = 0; for (let j = 0; j < palette.length; j++) { const p = palette[j], q = 2 * (r - p[0]) ** 2 + 4 * (gg - p[1]) ** 2 + 3 * (b - p[2]) ** 2; if (q < bd) { bd = q; l = j; } } near.set(k, l); }
      label[i] = l;
    }
    // the commonest color around each point: clears the thin wrong-colored lines that soft edges leave
    if (palette.length > 2) {
      const out = label.slice(), tally = new Uint8Array(256);
      for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
        const i = y * W + x; if (label[i] === 255 || (label[i] === label[i - 1] && label[i] === label[i + 1] && label[i] === label[i - W] && label[i] === label[i + W])) continue;
        let best = label[i], bn = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const l = label[i + dy * W + dx]; if (l === 255) continue; if (++tally[l] > bn) { bn = tally[l]; best = l; } }
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) tally[label[i + dy * W + dx]] = 0;
        out[i] = best;
      }
      label = out;
    }
    const edge = new Uint8Array(N);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if ((x + 1 < W && label[i] !== label[i + 1]) || (y + 1 < H && label[i] !== label[i + W])) edge[i] = 1; }
    region = distance(edge, W, H);
  }
  const half = new Uint16Array(N * 4), F = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, o = ((H - 1 - y) * W + x) * 4, soft = (alpha[i] - 127.5) / 255;
    // at the edge itself the picture's own softness places it between two pixels
    const sd = solid[i] ? Math.max(0, toOpen[i] - 1) + Math.max(0, soft) : -(Math.max(0, toSolid[i] - 1) + Math.max(0, -soft));
    half[o] = F(sd / unit); half[o + 1] = F(region ? region[i] / unit : 0); half[o + 2] = F(label[i]); half[o + 3] = F(1);
  }
  const field = new THREE.DataTexture(half, W, H, THREE.RGBAFormat, THREE.HalfFloatType); field.minFilter = field.magFilter = THREE.LinearFilter; field.needsUpdate = true;
  // color without its transparency, so nothing dark creeps in at the edges: painted outward from the shape
  const flat = document.createElement('canvas'); flat.width = W; flat.height = H; const fg = flat.getContext('2d')!;
  for (const r of [12, 6, 3, 1.5]) { fg.filter = `blur(${r}px)`; fg.drawImage(c, 0, 0); }
  fg.filter = 'none'; fg.drawImage(c, 0, 0);
  const fi = fg.getImageData(0, 0, W, H); for (let i = 3; i < fi.data.length; i += 4) fi.data[i] = 255; fg.putImageData(fi, 0, 0);
  const pic = new THREE.CanvasTexture(flat); pic.colorSpace = THREE.NoColorSpace; pic.generateMipmaps = true; pic.minFilter = THREE.LinearMipmapLinearFilter;
  const along = colors > 0 ? alongEdges(label, palette.length, toSolid, W, H, unit) : null;
  const p = { pic, field, along, W, H, pw, ph, palette }; preps.set(key, p);
  if (preps.size > 6) { const [k, v] = preps.entries().next().value!; v.pic.dispose(); v.big?.dispose(); v.field.dispose(); v.along?.dispose(); preps.delete(k); }
  return p;
}

// ---------------------------------------------------------------- the pass
const HEAD = `uniform sampler2D uPic, uField; uniform vec4 uWin; uniform vec2 uSz, uCells; uniform int uOut; uniform float uSeed; varying vec2 vUv;
// p: the point in shares of the picture's shorter side, from the middle; F(p): x inside distance (minus: outside), y distance to the next color, z which color
float h1(vec2 p){ p = fract(p*vec2(0.1031, 0.1030) + uSeed*0.0713); p += dot(p, p.yx + 33.33); return fract((p.x + p.y)*p.y*17.0); }
vec2 h2(vec2 p){ return vec2(h1(p), h1(p + 57.31)); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f); return mix(mix(h1(i), h1(i + vec2(1,0)), f.x), mix(h1(i + vec2(0,1)), h1(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for(int i = 0; i < 5; i++){ s += a*vn(p); p = mat2(1.6, 1.2, -1.2, 1.6)*p + 7.7; a *= 0.5; } return s/0.97; }
vec2 toUv(vec2 p){ return (p/uSz + 0.5 - uWin.xy)/uWin.zw; }
vec4 F(vec2 p){ return texture2D(uField, clamp(toUv(p), 0.0, 1.0)); }
float label(vec2 p){ ivec2 q = ivec2(clamp(toUv(p), 0.0, 0.9999)*uCells); return texelFetch(uField, q, 0).z; }
vec3 pic(vec2 p){ return texture2D(uPic, clamp(toUv(p), 0.0, 1.0)).rgb; }
vec2 turn(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(c*p.x + s*p.y, -s*p.x + c*p.y); }
`;
const STICKER = `${HEAD}
uniform vec3 uBorderC, uBackC; uniform float uBorder, uFoldI, uFoldA, uFoldS, uDmg, uDmgI, uDmgS, uDmgE, uScr, uTear, uWr, uWrS, uCr, uCrA, uBub, uBubS, uFade, uYel, uDirt, uThick, uRough, uReach, uPx;
/** The whole sticker's inside distance, border and all, with torn bites out of its edge. */
float body(vec2 p){
  float d = F(p).x + uBorder;
  if(uTear > 0.0){
    d -= uTear*0.05*max(0.0, fbm(p*9.0) - 0.42)*2.5;
    for(int i = 0; i < 4; i++){ float fi = float(i); vec2 r = h2(vec2(fi, 3.7)); float a = r.x*6.2832; vec2 n = vec2(cos(a), sin(a));
      // a rip running in from the edge: a thin wedge with a ragged side
      vec2 q = turn(p - n*uReach*(1.02 - 0.5*uTear*(0.4 + 0.6*r.y)), a); if(h1(vec2(fi, 9.1)) > uTear*1.3) continue;
      float w = max(0.0, q.x)*0.16 + (fbm(vec2(q.x*30.0, fi*5.0)) - 0.5)*0.02; if(q.x > 0.0) d = min(d, abs(q.y + (fbm(vec2(q.x*9.0, fi*3.0 + 2.0)) - 0.5)*0.08) - w); }
  }
  return d;
}
/** The face of the sticker: its color, and how high it stands (a); gone: where even the paper is torn off. */
vec4 surface(vec2 p, out float rough, out float gone, float shape){
  float b = F(p).x, aa = uPx; vec3 ink = pic(p); vec3 c = mix(uBorderC, ink, smoothstep(-aa, aa, b));
  rough = uRough; gone = 0.0; float h = 0.0;
  // wrinkles: long soft ridges where the paper didn't lie flat
  if(uWr > 0.0){ float s = mix(14.0, 3.0, uWrS); vec2 q = p*s; q += 1.6*vec2(fbm(q*0.5), fbm(q*0.5 + 9.0)); float r = 1.0 - abs(2.0*vn(q) - 1.0); r = pow(r, 5.0)*smoothstep(0.25, 0.7, fbm(p*s*0.4 + 3.0)); h += uWr*0.55*r; c *= 1.0 + uWr*0.12*(r - 0.4); }
  // creases: straight folds once pressed flat, with the print cracked along them
  float crack = 0.0;
  if(uCr > 0.0) for(int i = 0; i < 5; i++){ float fi = float(i); vec2 r = h2(vec2(fi, 21.3)); if(float(i) > uCr*5.0) break;
    vec2 q = turn(p, uCrA + (r.x - 0.5)*1.1 + (i == 2 ? 1.5708 : 0.0)); float y = q.y - (r.y - 0.5)*uReach*1.3 + (fbm(vec2(q.x*5.0, fi*7.0)) - 0.5)*0.03;
    float k = min(1.0, uCr*5.0 - fi); h += k*0.35*exp(-abs(y)*70.0)*(y > 0.0 ? 1.0 : -0.7); crack = max(crack, k*smoothstep(0.010, 0.0, abs(y))*smoothstep(0.35, 0.65, fbm(q*vec2(26.0, 60.0)))); }
  // air bubbles
  if(uBub > 0.0){ float s = mix(16.0, 4.0, uBubS); vec2 q = p*s, g = floor(q); for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){ vec2 o = g + vec2(float(x), float(y)), r = h2(o + 4.4); if(h1(o + 8.8) > uBub*0.75) continue;
      float R = 0.18 + 0.28*r.x; vec2 e = q - o - 0.5 - (r - 0.5)*0.5; e.x *= 1.0 + 0.35*(r.y - 0.5); float t = 1.0 - dot(e, e)/(R*R); if(t > 0.0){ h += 0.7*sqrt(t)*smoothstep(0.0, 0.3, t); rough -= 0.06*t; } } }
  // age: the sun takes the color, the paper turns yellow, dirt gathers in the low spots and at the edge
  float lum = dot(c, vec3(0.2126, 0.7152, 0.0722)); float un = mix(0.75, 1.15, fbm(p*3.0 + 5.0));
  c = mix(c, mix(vec3(lum), vec3(1.0), 0.35)*0.96, clamp(uFade*un, 0.0, 1.0)*0.8); c *= mix(vec3(1.0), vec3(1.0, 0.93, 0.74), uYel*un);
  // the damage: first the print goes (paper shows), then the paper (nothing is left)
  float s = mix(22.0, 4.0, uDmgS), n = fbm(p*s + 11.0)*0.72 + fbm(p*s*vec2(5.0, 4.4) + 2.0)*0.28; float near = exp(-max(shape, 0.0)/0.06);
  n -= near*uDmgE*0.30; n += (1.0 - near)*uDmgE*0.06;
  float scr = 0.0;
  if(uScr > 0.0) for(int i = 0; i < 3; i++){ float fi = float(i); vec2 q = turn(p, 0.5 + fi*1.35 + h1(vec2(fi, 2.0))); float row = floor(q.y*46.0), j = h1(vec2(row, fi*13.0)), L = 1.2 + 3.0*h1(vec2(row, fi + 5.0));
    float x = q.x*L + j*9.0, on = step(h1(vec2(floor(x), row + fi*31.0)), uScr*0.30), f = fract(x), t = abs(fract(q.y*46.0) - 0.5 + (vn(vec2(q.x*22.0, row)) - 0.5)*0.5); scr = max(scr, on*smoothstep(0.0, 0.35, f)*smoothstep(1.0, 0.6, f)*smoothstep(0.02 + 0.16*h1(vec2(row + floor(x), fi + 8.0)), 0.0, t)*smoothstep(0.18, 0.42, vn(vec2(q.x*70.0, row)))); }
  float deep = n - crack*0.5; float cut = uDmg*0.78 + 0.02, e = 0.018; float bare = uDmg > 0.0 ? 1.0 - smoothstep(cut - e, cut + e, deep) : 0.0; bare = max(bare, max(scr, crack*0.8));
  gone = uDmg > 0.0 ? 1.0 - smoothstep(cut*uDmgI - e*0.7, cut*uDmgI + e*0.7, deep + 0.015 - scr*0.12*uDmgI) : 0.0;
  vec3 paper = uBackC*(0.80 + 0.28*fbm(p*vec2(60.0, 75.0)))*mix(vec3(1.0), vec3(1.0, 0.93, 0.74), uYel); c = mix(c, paper, bare); rough = mix(rough, 0.92, bare); h -= bare*0.5*uThick;
  // a thin lifted lip of print around each bare patch
  if(uDmg > 0.0) h += 0.22*smoothstep(0.05, 0.0, abs(deep - cut - 0.025))*(1.0 - bare);
  float g = uDirt*smoothstep(0.35, 0.85, fbm(p*6.0 + 17.0) + near*0.35 + bare*0.18 - h*0.12); c = mix(c, c*vec3(0.42, 0.36, 0.28), g*0.85); rough = mix(rough, 0.88, g*0.8);
  return vec4(c, h);
}
void main(){
  vec2 p = (vUv - 0.5)*uWin2(); float aa = uPx; float shape = body(p); float rough, gone; vec4 s = surface(p, rough, gone, shape);
  float a = smoothstep(-aa, aa, shape)*(1.0 - gone), h = 1.0 + s.a, lift = 0.0; vec3 c = s.rgb;
  // the corner: everything past the fold line is turned back over the rest, its underside up
  if(uFoldI > 0.0){
    vec2 dir = vec2(cos(uFoldA), sin(uFoldA)); float T = uReach*mix(1.0, -0.15, uFoldI); float bend = mix(0.0, 0.9, uFoldS);
    float side = dot(p, vec2(-dir.y, dir.x)); float L = T + bend*side*side/uReach*0.6 + (fbm(vec2(side*4.0, 1.0)) - 0.5)*0.02; float x = dot(p, dir) - L;
    vec2 m = p - 2.0*x*dir; float flap = x <= 0.0 ? smoothstep(-aa, aa, body(m)) : 0.0;
    if(x > 0.0) a = 0.0;
    else {
      // the shadow the flap throws on the sticker under it
      float sh = smoothstep(-0.05, 0.02, body(p + dir*0.02 - 2.0*(dot(p + dir*0.02, dir) - L)*dir)); c *= 1.0 - 0.45*sh*(1.0 - flap)*step(0.001, sh);
      float curl = exp(x/(0.03 + 0.07*uFoldS)); vec3 under = uBackC*(0.90 + 0.10*fbm(p*40.0))*(0.72 + 0.28*smoothstep(0.0, 0.10, -x) + 0.22*curl*smoothstep(0.0, 0.02, -x));
      c = mix(c, under, flap); rough = mix(rough, 0.75, flap); lift = flap*(1.2 + 2.4*curl*(1.0 - 0.6*curl)); a = max(a, flap); h = mix(h, 1.0, flap);
    }
  }
  if(uOut == 0){ gl_FragColor = vec4(clamp(c, 0.0, 1.0), a); return; }
  gl_FragColor = vec4(clamp(0.5 + (uThick*0.12)*h + 0.06*lift*(0.4 + uThick), 0.0, 1.0), clamp(rough, 0.04, 1.0), 0.0, 1.0);
}`;
// Threads: every way of sewing answers the same questions about a point (T). m is the single thread under it, 0 at its
// side to 1 on its back; z how high the cord, column or knot it belongs to stands there (0 to 1) and wide how wide that is.
const THREADS = `${HEAD}
uniform highp sampler2D uAlong; uniform vec3 uCols[12]; uniform vec3 uClothC, uRimC, uEdgeC; uniform int uStitch, uEdge;
uniform float uTh, uLen, uAng, uVar, uSatin, uSmooth, uImp, uRel, uPuff, uTwist, uSheen, uShade, uFuzz, uBack, uRim, uPx, uEdgeOwn;
struct T { float m; float z; float wide; float k; float tone; float ang; vec2 at; };
const float PI = 3.14159265;
/** Along the outline of color lab: x how far, y its whole length (0: there is none), z the distance to it. */
vec3 along(vec2 p, float lab){
  vec2 q = clamp(toUv(p), 0.0, 0.9999)*uCells*0.5 - 0.5; ivec2 i = ivec2(floor(q)), top = ivec2(uCells*0.5) - 1; vec2 f = fract(q); vec4 a = vec4(0.0); float s = 0.0, d = 0.0, w = 0.0;
  for(int y = 0; y < 2; y++) for(int x = 0; x < 2; x++){
    vec4 b = texelFetch(uAlong, clamp(i + ivec2(x, y), ivec2(0), top), 0); if(b.y <= 0.0 || abs(b.w - lab) > 0.5) continue;
    float k = (x == 1 ? f.x : 1.0 - f.x)*(y == 1 ? f.y : 1.0 - f.y) + 1e-4; if(w == 0.0) a = b;
    // round the loop's start, and never across the line where two sides meet
    float e = b.x - a.x; e -= a.y*floor(e/a.y + 0.5); if(abs(b.y - a.y) > 1e-3 || abs(e) > 0.02) continue; s += e*k; d += b.z*k; w += k; }
  return w == 0.0 ? vec3(0.0) : vec3(a.x + s/w, a.y, d/w);
}
/** One thread: v across it (-1 to 1), u along it in thread widths. Round, with its plies twisted round each other. */
float strand(float v, float u){ float g = fract(u*0.42 + v*0.36), ply = smoothstep(0.0, 0.24, g)*smoothstep(1.0, 0.76, g); return sqrt(max(0.0, 1.0 - v*v))*(1.0 - uTwist*0.42*(1.0 - ply)); }
/** n threads side by side in a strand: v across the strand (-1 to 1). */
float threads(float v, float u, float n, out float no){ float x = (v*0.5 + 0.5)*n; no = min(floor(x), n - 1.0); return strand(fract(x)*2.0 - 1.0, u + no*0.37); }

/** Where a band fans out round a corner its threads would grow fat: there, twice (four times…) as many, as a sewer adds short stitches. */
float extra(vec2 p, float lab){ float e = uPx*2.0 + uTh*0.3; vec3 a = along(p + vec2(e, 0.0), lab), b = along(p - vec2(e, 0.0), lab), c = along(p + vec2(0.0, e), lab), d = along(p - vec2(0.0, e), lab); if(min(min(a.y, b.y), min(c.y, d.y)) <= 0.0) return 1.0;
  vec2 g = vec2(a.x - b.x, c.x - d.x); g -= a.y*floor(g/a.y + 0.5); float k = length(g)/(2.0*e); return exp2(clamp(floor(-log2(max(k, 0.03)) + 0.35), 0.0, 4.0)); }
// ---- cords: u along in half widths, v across (-1 to 1), n how many threads wide half a cord is
T rope(float u, float v, float n){
  T t; float ph = u*0.5 + v*0.62, k = floor(ph), f = fract(ph)*2.0 - 1.0, body = sqrt(max(0.0, 1.0 - v*v)), s = sqrt(max(0.0, 1.0 - f*f*0.94)), no;
  t.z = body*(0.50 + 0.50*s); t.m = threads(f, (v*1.4 - u*0.3)*n*0.8, max(2.0, floor(n*0.8 + 0.5)), no); t.m *= (0.35 + 0.65*s)*(0.30 + 0.70*smoothstep(0.0, 0.55, body)); t.tone = h1(vec2(k, 3.0)) + no*0.11; t.ang = atan(-0.5, 0.62); t.k = 1.0; t.wide = 1.0; t.at = vec2(0.0); return t; }
T braid(float u, float v, float n){
  // a flat plait: three strands swing from side to side, each passing over one and under the next
  T t; t.z = -1.0; t.m = 0.0; t.tone = 0.5; t.ang = 0.0; t.k = -1.0; t.wide = 1.0; t.at = vec2(0.0); const float P = 4.4, R = 0.44, A = 0.56;
  for(int i = 0; i < 3; i++){ float a = (u/P + float(i)/3.0)*2.0*PI, y = A*sin(a), dy = A*2.0*PI/P*cos(a), d = (v - y)/sqrt(1.0 + dy*dy)/R; if(abs(d) >= 1.0) continue;
    float dome = sqrt(1.0 - d*d), z = 0.62*dome + 0.30*sin(2.0*a) + 0.30; if(z <= t.z) continue; float no;
    t.z = z; t.m = threads(d, u*n*0.5, max(2.0, floor(n*R + 0.5)), no)*(0.45 + 0.55*dome); t.tone = h1(vec2(float(i), 7.0)) + no*0.13; t.ang = atan(dy, 1.0); t.k = 1.0; }
  t.z = max(t.z, 0.0); return t; }
T chain(float u, float v, float n){
  // loops, each coming up through the one before it
  T t; t.z = -1.0; t.m = 0.0; t.tone = 0.5; t.ang = 0.0; t.k = -1.0; t.wide = 1.0; t.at = vec2(0.0); const float P = 1.9; float c = floor(u/P);
  for(int i = -1; i <= 1; i++){ float id = c + float(i), x = (u - (id + 0.5)*P)/1.42, b = 0.69*(0.84 + 0.26*x); vec2 g = vec2(x, v/b); float e = length(g); vec2 gr = vec2(g.x/1.42, g.y/b); float d = (e*(e - 1.0))/max(length(gr), 1e-3)/0.28; if(abs(d) >= 1.0) continue;
    float dome = sqrt(1.0 - d*d), z = 0.66*dome - 0.30*clamp(x, -1.0, 1.0) + 0.28; if(z <= t.z) continue; float no;
    t.z = z; t.m = threads(d, atan(g.y, g.x)*n*0.55, max(1.0, floor(n*0.28 + 0.5)), no)*(0.45 + 0.55*dome); t.tone = h1(vec2(id, 11.0)) + no*0.2; t.ang = atan(gr.x, -gr.y); t.k = 1.0; }
  t.z = max(t.z, 0.0); return t; }

// ---- the ways to fill an area: q the point turned to the thread's direction
T fillRows(vec2 q, float len, float id){
  q.y += (vn(vec2(q.x/(uTh*9.0), id*3.1 + floor(q.y/uTh))) - 0.5)*uTh*uImp*0.5;
  float row = floor(q.y/uTh), f = fract(q.y/uTh)*2.0 - 1.0, off = fract(row*0.381966 + h1(vec2(row, id))*(0.05 + uImp*0.5)), s = q.x/len + off, k = floor(s), e = (0.5 - abs(fract(s) - 0.5))*len/uTh; vec2 r = h2(vec2(k + id*17.0, row));
  // each stitch comes up out of the cloth and goes down again through the next one's hole
  T t; float dip = smoothstep(0.0, 1.1, e); t.m = strand(f, q.x/uTh)*(0.20 + 0.80*dip); t.z = (0.45 + 0.55*dip)*(0.9 + 0.1*r.x); t.wide = uTh*0.5; t.tone = r.x; t.ang = 0.0;
  t.k = r.y; t.at = vec2(q.x + (r.y - 0.5)*uTh*uImp*1.5, (row + 0.5)*uTh); return t; }
T fillSatin(vec2 q, float size, float id){
  float W = uTh*mix(6.0, 26.0, size); float c = floor(q.y/W), X = fract(q.y/W)*2.0 - 1.0; q.x += h1(vec2(c, id))*uTh; q.x += X*X*uTh*0.6; float row = floor(q.x/uTh); vec2 r = h2(vec2(row, c + id*31.0));
  T t; t.z = pow(max(0.0, 1.0 - X*X), 0.42); t.m = strand(fract(q.x/uTh)*2.0 - 1.0, q.y/uTh)*(0.35 + 0.65*smoothstep(0.0, 0.3, 1.0 - abs(X))); t.wide = W*0.20; t.tone = r.x; t.ang = PI*0.5; t.k = r.y; t.at = vec2((row + 0.5)*uTh, q.y); return t; }
T fillCord(vec2 q, float size, float id){
  float n = floor(mix(2.5, 7.0, size) + 0.5), w = uTh*n*0.5*(uStitch == 4 ? 1.25 : 1.0), c = floor(q.y/(2.0*w)), v = fract(q.y/(2.0*w))*2.0 - 1.0, u = q.x/w + h1(vec2(c, id))*7.0;
  T t; if(uStitch == 2) t = braid(u, v, n); else if(uStitch == 3) t = rope(u, v, n); else t = chain(u, v, n); t.wide = w; t.at = q; return t; }
T fillHerring(vec2 q, float size, float id){
  float W = uTh*mix(6.0, 26.0, size), c = floor(q.y/W), X = fract(q.y/W)*2.0 - 1.0, sl = q.x + abs(X)*W*0.42, row = floor(sl/(uTh*1.25)), f = fract(sl/(uTh*1.25))*2.0 - 1.0; vec2 r = h2(vec2(row, c*2.0 + step(0.0, X) + id*31.0)); float over = mod(row, 2.0) > 0.5 ? 1.0 : -1.0; float mid = smoothstep(0.16, 0.0, abs(X + over*0.05));
  T t; float e = 1.0 - abs(X); t.z = pow(max(0.0, 1.0 - X*X), 0.5)*(0.86 + 0.14*mid); t.m = strand(f, q.y/uTh)*(0.4 + 0.6*smoothstep(0.0, 0.25, e))*(1.0 - 0.35*mid*step(over*X, 0.0)); t.wide = W*0.26; t.tone = r.x; t.ang = atan(1.0, -0.84*sign(X)); t.k = r.y; t.at = q; return t; }
T fillBasket(vec2 q, float size, float id){
  float n = floor(mix(3.0, 8.0, size) + 0.5), C = uTh*n; vec2 c = floor(q/C), g = fract(q/C); bool up = mod(c.x + c.y, 2.0) > 0.5; if(up) g = g.yx; float no, e = 1.0 - abs(g.x*2.0 - 1.0); vec2 r = h2(c + id*13.0);
  T t; float v = g.y*2.0 - 1.0; t.m = threads(v, g.x*n, n, no); float arch = sqrt(max(0.0, 1.0 - pow(1.0 - e, 2.6))); t.m *= 0.25 + 0.75*smoothstep(0.0, 0.35, e); t.z = arch*(0.8 + 0.2*sqrt(max(0.0, 1.0 - v*v))); t.wide = C*0.22; t.tone = h1(c*7.0 + no) ; t.ang = up ? PI*0.5 : 0.0; t.k = r.y; t.at = q; return t; }
T fillCross(vec2 q, float size, float id){
  float n = floor(mix(2.0, 5.0, size) + 0.5), C = uTh*n*1.75; vec2 c = floor(q/C), g = fract(q/C)*2.0 - 1.0, r = h2(c + 5.0); T t; t.z = 0.0; t.m = 0.0; t.k = -1.0; t.tone = r.x; t.ang = 0.0; t.wide = C*0.16; t.at = (c + 0.5)*C; float no;
  for(int i = 0; i < 2; i++){ float s = i == 0 ? 1.0 : -1.0, d = (g.x - s*g.y)*0.7071/0.46, a = (g.x + s*g.y)*0.7071, e = 1.34 - abs(a); if(abs(d) >= 1.0 || e <= 0.0) continue; float dome = sqrt(1.0 - d*d), end = smoothstep(0.0, 0.45, e);
    // the second thread lies over the first
    float lie = i == 1 ? 0.45*exp(-a*a*5.0) : 0.0; t.z = (0.20 + 0.40*dome)*end + lie; t.m = threads(d, a*n*1.2, n, no)*(0.3 + 0.7*end); t.k = 1.0; t.tone = h1(c + float(i)*9.0) + no*0.1; t.ang = s*PI*0.25; }
  return t; }
T fillKnots(vec2 q, float size, float id){
  float C = uTh*mix(2.2, 5.5, size); T t; t.z = -1.0; t.m = 0.0; t.k = -1.0; t.tone = 0.5; t.ang = 0.0; t.wide = C*0.62; t.at = q; vec2 b = floor(vec2(q.x/C - 0.5*mod(floor(q.y/(C*0.87)), 2.0), q.y/(C*0.87)));
  for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){ float ry = b.y + float(y); vec2 c = vec2(b.x + float(x) + 0.5 + 0.5*mod(ry, 2.0), ry + 0.5), r = h2(c + 3.0); vec2 m = c*vec2(C, C*0.87) + (r - 0.5)*C*0.30, d = (q - m)/(C*0.66); float l = length(d); if(l >= 1.0) continue;
    float z = sqrt(1.0 - l*l)*(0.8 + 0.2*r.x); if(z <= t.z) continue; t.z = z; float th = atan(d.y, d.x), tn = C*0.66/uTh, sp = l*tn - (th + r.x*6.283)/(2.0*PI); float hole = smoothstep(0.05, 0.28, l); t.m = strand(fract(sp)*2.0 - 1.0, th*l*tn)*(0.35 + 0.65*hole)*(0.35 + 0.65*z); t.z *= 0.72 + 0.28*hole; t.k = 1.0; t.tone = r.y; t.ang = th + PI*0.5; t.at = m; }
  t.z = max(t.z, 0.0); return t; }

void main(){
  vec2 p = (vUv - 0.5)*uWin2(); float aa = uPx;
  // stray fibers: the outline itself wavers a little
  vec2 w = (vec2(vn(p/uTh*1.3), vn(p/uTh*1.3 + 31.0)) - 0.5)*uTh*(0.18 + uFuzz*0.6);
  vec4 f = F(p); float lab = label(p + w); bool ink = lab < 200.0; float id = ink ? lab : 0.0; int ci = int(min(id, 11.0) + 0.5);
  float wide = uEdge > 0 ? 0.004 + uSatin*0.107 : 0.0; vec3 al = ink ? along(p, lab) : vec3(0.0); bool edge = ink && uEdge > 0 && al.y > 0.0 && al.z < wide;
  float ang = uAng + (h1(vec2(id, 5.5)) - 0.5)*PI*uVar; T t; vec2 q; vec3 c = vec3(0.0); float a = 0.0, geo = 0.0, hi = 0.0, rough = mix(0.90, 0.34, uSheen); bool on = ink; float missing = 0.2*pow(max(0.0, uImp - 0.3), 1.6);
  if(edge){
    // straight across the band, or a cord running along it; a whole number of turns fits the loop, so nothing shows where it closes
    float X = al.z/wide*2.0 - 1.0, hw = wide*0.5;
    if(uEdge == 1){ float n = max(8.0, floor(al.y/uTh + 0.5))*extra(p, lab), x = al.x/al.y*n + X*X*0.5, row = floor(x); vec2 r = h2(vec2(mod(row, n), id + 71.0)); t.m = strand(fract(x)*2.0 - 1.0, al.z/uTh)*(0.3 + 0.7*smoothstep(0.0, 1.2, al.z/uTh)); t.z = pow(max(0.0, 1.0 - X*X), 0.40); t.wide = wide*0.34; t.tone = r.x; t.k = r.y; t.ang = PI*0.5; }
    else { float per = uEdge == 2 ? 4.4 : uEdge == 3 ? 2.0 : 1.9, n = max(3.0, floor(al.y/(per*hw) + 0.5)), u = al.x/al.y*n*per, nt = clamp(wide/uTh, 2.0, 9.0); if(uEdge == 2) t = braid(u, X, nt); else if(uEdge == 3) t = rope(u, X, nt); else t = chain(u, X, nt); t.wide = hw; }
    float e = uPx*3.0 + uTh*0.5; vec3 gx = along(p + vec2(e, 0.0), lab), gx2 = along(p - vec2(e, 0.0), lab), gy = along(p + vec2(0.0, e), lab), gy2 = along(p - vec2(0.0, e), lab); vec2 g = vec2(gx.z - gx2.z, gy.z - gy2.z); ang = atan(g.y, g.x) - PI*0.5;
    c = uEdgeOwn > 0.5 ? uEdgeC : uCols[ci];
  } else {
    q = turn(p, ang); float size = uLen;
    if(uStitch == 1) t = fillSatin(q, size, id); else if(uStitch >= 2 && uStitch <= 4) t = fillCord(q, size, id); else if(uStitch == 5) t = fillHerring(q, size, id); else if(uStitch == 6) t = fillBasket(q, size, id);
    else if(uStitch == 7){ q = turn(p, uAng); ang = uAng; t = fillCross(q, size, 0.0); } else if(uStitch == 8) t = fillKnots(q, size, id); else t = fillRows(q, uTh*mix(3.0, 26.0, uLen*uLen), id);
    float l2 = lab;
    // a whole X or knot has one color; rows of thread change color in little steps, as sewn ones do, where no edge is sewn over it
    if(uStitch == 7 || (uEdge == 0 && (uStitch == 8 || uStitch <= 1))){ l2 = label(turn(t.at, -ang) + (uStitch >= 7 ? vec2(0.0) : w*0.5)); on = l2 < 200.0; }
    c = uCols[int(min(on ? l2 : 0.0, 11.0) + 0.5)];
  }
  if(on && (uStitch != 7 || edge || t.k > -0.5)){
    bool gap = t.k < 1.0 - 1e-5 && t.k > 1.0 - missing && (edge ? uEdge == 1 : uStitch <= 1 || uStitch == 5); bool hole = t.k < -0.5; float flat_ = uSmooth*(edge ? 0.5 : 1.0);
    float m = mix(hole ? 0.0 : t.m, 0.85, flat_), z = mix(hole ? 0.0 : t.z, 0.8, flat_*0.7); if(gap){ m *= 0.25; z *= 0.4; }
    float tone = 1.0 + (fract(t.tone) - 0.5)*(0.12 + 0.24*uImp);
    // dark where threads meet and deep between cords; a little lighter on their backs, more so where they catch the light
    float open = smoothstep(0.0, 0.75, m)*mix(0.45, 1.0, smoothstep(0.0, 0.7, z)); c *= tone*mix(1.0, mix(0.22, 1.10, open), uShade);
    float dir = ang + t.ang; c += uSheen*0.20*pow(m, 4.0)*z*(0.5 + 0.5*cos(2.0*(dir - 0.9)))*(0.35 + c);
    // the upper color's edge throws a soft shadow on what lies under it
    c *= mix(1.0, smoothstep(-uTh*0.6, uTh*1.6, f.y), edge ? 0.0 : 0.55*uShade);
    float puff = (1.0 - exp(-max(f.x, 0.0)/0.05))*uPuff;
    hi = 0.45 + (0.35*z + 0.25*m)*uRel*1.5 + puff*0.8 + (edge ? 0.22 : 0.0); geo = m*uTh*0.5 + z*t.wide*0.85 + (edge ? uTh*0.8 : 0.0) + puff*0.02; a = 1.0; rough += (1.0 - m)*0.14;
  }
  if(uBack > 0.5){ // the patch under it: twill cloth, and a rim sewn thickly over its edge
    float out_ = f.x + 0.045 + uRim, ac = smoothstep(-aa, aa, out_); vec2 k = p/(uTh*0.85); float row = fract((k.x + k.y)*0.5), tw = sqrt(max(0.0, 1.0 - pow(row*2.0 - 1.0, 2.0))), we = 0.5 + 0.5*sin((k.x - k.y)*PI);
    vec3 cl = uClothC*(0.55 + 0.5*tw)*(0.90 + 0.18*we)*(0.92 + 0.16*vn(p*70.0)); float ch = 0.10 + 0.10*tw, cg = uTh*0.22*(tw + 0.4*we*tw); cl *= mix(1.0, smoothstep(-uTh*2.5, 0.0, -abs(f.x)) < 0.0 ? 1.0 : 0.62 + 0.38*smoothstep(0.0, uTh*2.5, -f.x), uShade*(1.0 - a));
    float rw = uRim*1.12; vec3 ro = along(p, 255.0);
    if(out_ < rw && uRim > 0.001 && ro.y > 0.0){ float X = clamp(out_/rw*2.0 - 1.0, -1.0, 1.0), th = uTh*1.2, n = max(12.0, floor(ro.y/th + 0.5))*extra(p, 255.0), x = ro.x/ro.y*n + X*1.3, no = mod(floor(x), n), tn = h1(vec2(no, 40.0)), dome = pow(max(0.0, 1.0 - X*X), 0.45), m = strand(fract(x)*2.0 - 1.0, out_/th);
      cl = uRimC*(1.0 + (tn - 0.5)*(0.14 + 0.2*uImp))*mix(1.0, mix(0.22, 1.10, smoothstep(0.0, 0.75, m)), uShade)*(0.62 + 0.42*dome); cl += uSheen*0.12*pow(m, 4.0)*dome*(0.35 + cl); ch = 0.3 + 0.9*dome + 0.25*m*uRel; cg = dome*rw*0.42 + m*th*0.5; }
    c = mix(cl, c, a); hi = mix(ch, hi + 0.12, a); geo = mix(cg, geo + uTh*0.6, a); rough = mix(out_ < rw ? rough : 0.94, rough, a); a = max(a, ac);
  } else if(a < 0.5){
    float near = smoothstep(-uTh*2.2, 0.0, f.x);
    if(uFuzz > 0.0 && f.x > -uTh*1.4){ // loose fibers just outside the stitching
      vec2 k = turn(p, 0.9 + 2.0*vn(p/uTh*0.35)); float fib = smoothstep(0.80, 0.97, vn(vec2(k.x/uTh*0.9, k.y/uTh*7.0)))*smoothstep(-uTh*1.4, 0.0, f.x)*uFuzz; if(fib > 0.02){ vec2 n = normalize(vec2(F(p + vec2(0.01, 0.0)).x - F(p - vec2(0.01, 0.0)).x, F(p + vec2(0.0, 0.01)).x - F(p - vec2(0.0, 0.01)).x) + 1e-6); float ln = label(p + n*uTh*1.8); c = uCols[ln < 200.0 ? int(min(ln, 11.0) + 0.5) : 0]; a = fib*0.8; hi = 0.2; rough = 0.95; } }
    // the cloth it is sewn into, pulled in and in shadow along the edge
    float sh = near*near*0.55*uShade*(1.0 - a); if(sh > 0.004){ c = c*a/(a + sh); a += sh; hi = hi*a - 0.10*sh; rough = 0.9; }
  }
  if(uOut == 0){ gl_FragColor = vec4(clamp(c, 0.0, 1.0), a); return; }
  gl_FragColor = vec4(clamp(0.5 + 0.17*hi, 0.0, 1.0), clamp(rough, 0.04, 1.0), 0.0, geo);
}`;
// The threads' own normals, from how high they really stand (the detail's alpha, in the same units as the picture): the same
// slope at any decal size, so a small badge has as much relief as a big one.
const matFxNormal = passMat(`uniform sampler2D t; uniform vec2 uTexel; uniform float uPx, uK; varying vec2 vUv;
float H(vec2 o){ return texture2D(t, vUv + o*uTexel).a; }
void main(){
  vec2 g = vec2(H(vec2(1,0)) - H(vec2(-1,0)), H(vec2(0,1)) - H(vec2(0,-1)))*2.0 + vec2(H(vec2(1,1)) + H(vec2(1,-1)) - H(vec2(-1,1)) - H(vec2(-1,-1)), H(vec2(1,1)) + H(vec2(-1,1)) - H(vec2(1,-1)) - H(vec2(-1,-1)));
  g *= uK/(8.0*uPx); float l = length(g); g *= l > 0.0 ? (3.2*l/(l + 3.2))/l : 0.0;
  gl_FragColor = vec4(normalize(vec3(-g, 1.0))*0.5 + 0.5, 1.0);
}`, { t: { value: null }, uTexel: { value: new THREE.Vector2() }, uPx: { value: 0.001 }, uK: { value: 1 } });
const common = () => ({ uPic: { value: null as any }, uField: { value: null as any }, uWin: { value: new THREE.Vector4() }, uSz: { value: new THREE.Vector2() }, uCells: { value: new THREE.Vector2() }, uView: { value: new THREE.Vector2() }, uOut: { value: 0 }, uSeed: { value: 1 }, uPx: { value: 0.002 } });
const num = (names: string) => Object.fromEntries(names.split(' ').map((n) => [n, { value: 0 }]));
// the size of what is drawn, in shares of the picture's shorter side (the picture and its border or rim)
const size = (fs: string) => fs.replace('varying vec2 vUv;', 'varying vec2 vUv; uniform vec2 uView;').replace(/uWin2\(\)/g, 'uView');
const matSticker = passMat(size(STICKER), { ...common(), uBorderC: { value: new THREE.Color() }, uBackC: { value: new THREE.Color() }, ...num('uBorder uFoldI uFoldA uFoldS uDmg uDmgI uDmgS uDmgE uScr uTear uWr uWrS uCr uCrA uBub uBubS uFade uYel uDirt uThick uRough uReach') });
const matThreads = passMat(size(THREADS), { ...common(), uCols: { value: Array.from({ length: 12 }, () => new THREE.Vector3()) }, uClothC: { value: new THREE.Color() }, uRimC: { value: new THREE.Color() }, ...num('uTh uLen uAng uVar uSatin uSmooth uImp uRel uPuff uTwist uSheen uShade uFuzz uBack uRim uEdgeOwn'), uAlong: { value: null as any }, uEdgeC: { value: new THREE.Color() }, uStitch: { value: 0 }, uEdge: { value: 1 } });
const rgb = (c: THREE.Color, hex: string) => { const v = parseInt(hex.slice(1), 16); c.setRGB(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, THREE.LinearSRGBColorSpace); };

const matSee = passMat('uniform sampler2D t; varying vec2 vUv; void main(){ gl_FragColor = texture2D(t, vUv); }', { t: { value: null } });

export interface FxPicture { tex: THREE.Texture; detail: THREE.Texture; normal: THREE.Texture | null; aspect: number }
interface Made { color: RT; detail: RT; normal: RT | null; aspect: number; src: string }
const made = new Map<string, Made>(); const KEEP = 10;
const STITCHES: Stitch[] = ['fill', 'satin', 'braid', 'rope', 'chain', 'herring', 'basket', 'cross', 'knots'], EDGES: EdgeStitch[] = ['none', 'satin', 'braid', 'rope', 'chain'];
/** What each slot on screen holds while its settings change: the old pictures are drawn over instead of piling up. */
export const stickerOf = (fx?: DecalFx) => ({ ...STICKER0, ...fx?.sticker });
export const embroiderOf = (fx?: DecalFx) => ({ ...EMBROIDER0, ...fx?.embroider });
/** The thread colors the picture comes down to (for the color rows), or none while it loads. */
export function threadColors(tex: THREE.Texture | null, shape: 'alpha' | 'bright' | 'all', colors: number): string[] {
  const p = tex ? prepare(tex, shape, colors) : null;
  return p ? p.palette.map((c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')) : [];
}

/** A sticker's print for a large decal: the crisp picture over the small one, whose colors already reach past the edges. */
function bigPrint(p: Prep, tex: THREE.Texture): THREE.Texture {
  if (p.big) return p.big;
  const im = tex.image as CanvasImageSource & { width: number; height: number }, k = Math.min(3, Math.max(1, Math.max(im.width * p.pw / p.W, im.height * p.ph / p.H))), c = document.createElement('canvas'); c.width = Math.round(p.W * k); c.height = Math.round(p.H * k);
  const g = c.getContext('2d')!; g.imageSmoothingQuality = 'high'; g.drawImage(p.pic.image as CanvasImageSource, 0, 0, c.width, c.height); if (!tex.flipY) { g.translate(0, c.height); g.scale(1, -1); }
  g.drawImage(im, (c.width - c.width / p.pw) / 2, (c.height - c.height / p.ph) / 2, c.width / p.pw, c.height / p.ph);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = 4; return (p.big = t);
}
/** A decal's picture made into a sticker or embroidery. `px`: how many texels its long side covers. */
export function fxPicture(fx: DecalFx, tex: THREE.Texture, shape: 'alpha' | 'bright' | 'all', px = 0): FxPicture | null {
  const st = fx.kind === 'sticker' ? stickerOf(fx) : null, em = fx.kind === 'embroider' ? embroiderOf(fx) : null;
  const long = px > 1400 ? 3072 : 1536, src = `${idOf(tex)}:${(tex as any).version}:${shape}:${long}`, key = `${src}:${fx.kind}:${JSON.stringify(st ?? em)}`;
  const was = made.get(key); if (was) { made.delete(key); made.set(key, was); return { tex: was.color.texture, detail: was.detail.texture, normal: was.normal?.texture ?? null, aspect: was.aspect }; }
  const p = prepare(tex, shape, em ? Math.max(1, Math.min(12, Math.round(em.colors))) : 0); if (!p) return null;
  // the part of the padded picture that is drawn: the picture and whatever grows out of it
  const im = tex.image as { width: number; height: number }, a = im.width / im.height, sx = Math.max(1, a), sy = Math.max(1, 1 / a);
  const grow = Math.min(PAD - 0.01, st ? Math.max(0, st.border) + 0.005 : em!.backing ? 0.05 + em!.rim : 0.02 + em!.fuzz * 0.02);
  const vx = sx + 2 * grow, vy = sy + 2 * grow, aspect = vx / vy, W = aspect >= 1 ? long : Math.round(long * aspect), H = aspect >= 1 ? Math.round(long / aspect) : long;
  const m = st ? matSticker : matThreads, u = m.uniforms as any;
  u.uPic.value = st && long > 1536 ? bigPrint(p, tex) : p.pic; u.uField.value = p.field; u.uSz.value.set(sx, sy); u.uView.value.set(vx, vy); u.uCells.value.set(p.W, p.H); u.uPx.value = vx / W;
  // toUv: from shares of the picture to the padded texture
  u.uWin.value.set((1 - p.pw) / 2, (1 - p.ph) / 2, p.pw, p.ph); u.uSeed.value = (st ?? em)!.seed % 997;
  const set = (o: Record<string, number>) => { for (const [k, v] of Object.entries(o)) u[k].value = v; }, rad = THREE.MathUtils.degToRad;
  if (st) {
    rgb(u.uBorderC.value, st.borderColor); rgb(u.uBackC.value, st.backColor);
    set({ uBorder: st.border, uFoldI: st.foldIntensity, uFoldA: rad(st.foldAngle), uFoldS: st.foldSpread, uDmg: st.damage, uDmgI: st.damageIntensity, uDmgS: st.damageScale, uDmgE: st.damageEdges, uScr: st.scratches, uTear: st.tears, uWr: st.wrinkles, uWrS: st.wrinkleScale, uCr: st.creases, uCrA: rad(st.creaseAngle), uBub: st.bubbles, uBubS: st.bubbleSize, uFade: st.fade, uYel: st.yellow, uDirt: st.dirt, uThick: st.thickness, uRough: st.rough,
      // how far the sticker reaches towards the folded corner
      uReach: Math.abs(Math.cos(rad(st.foldAngle))) * sx / 2 + Math.abs(Math.sin(rad(st.foldAngle))) * sy / 2 + st.border });
  } else {
    const e = em!; p.palette.forEach((c, i) => { const hex = e.cols[i]; if (hex) { const v = parseInt(hex.slice(1), 16); u.uCols.value[i].set(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255); } else u.uCols.value[i].set(c[0] / 255, c[1] / 255, c[2] / 255); });
    u.uAlong.value = p.along; u.uStitch.value = Math.max(0, STITCHES.indexOf(e.stitch)); u.uEdge.value = Math.max(0, EDGES.indexOf(e.edge)); rgb(u.uEdgeC.value, e.edgeColor || '#ffffff');
    rgb(u.uClothC.value, e.backColor); rgb(u.uRimC.value, e.rimColor);
    set({ uTh: 0.004 + 0.026 * e.thickness * e.thickness + 0.006 * e.thickness, uLen: e.length, uAng: rad(e.angle), uVar: e.variety, uSatin: e.satin, uSmooth: e.smooth, uImp: e.imperfections, uRel: e.relief, uPuff: e.puff, uTwist: e.twist, uSheen: e.sheen, uShade: e.shade, uFuzz: e.fuzz, uBack: e.backing ? 1 : 0, uRim: e.rim, uEdgeOwn: e.edgeColor ? 1 : 0 });
  }
  // reuse the oldest pictures of the same size once there are enough
  let o: Made | null = null;
  // (by their pixels: a big one counts for four)
  let sum = W * H; for (const v of made.values()) sum += v.color.width * v.color.height;
  while (sum > KEEP * 1536 * 1536 && made.size > 1) { const [k, v] = made.entries().next().value!; made.delete(k); sum -= v.color.width * v.color.height; v.color.dispose(); v.detail.dispose(); v.normal?.dispose(); }
  if (made.size >= KEEP) { const [k, v] = made.entries().next().value!; made.delete(k); if (v.color.width === W && v.color.height === H && !!v.normal === !!em) o = v; else { v.color.dispose(); v.detail.dispose(); v.normal?.dispose(); } }
  o ??= { color: makeRT(W, H, { mip: true }), detail: makeRT(W, H, { mip: true, type: HF }), normal: em ? makeRT(W, H, { mip: true }) : null, aspect, src };
  o.aspect = aspect; o.src = src;
  u.uOut.value = 0; pass(m, o.color); u.uOut.value = 1; pass(m, o.detail);
  if (o.normal && em) { const n = matFxNormal.uniforms; n.t.value = o.detail.texture; n.uTexel.value.set(1 / W, 1 / H); n.uPx.value = vx / W; n.uK.value = 0.25 + 2.1 * em.relief; pass(matFxNormal, o.normal); }
  made.set(key, o);
  return { tex: o.color.texture, detail: o.detail.texture, normal: o.normal?.texture ?? null, aspect };
}
/** For the tests: the pixels of the newest picture made (colors, then relief / roughness). */
export function lastFxPixels(detail = false): { w: number; h: number; px: Uint8Array } | null {
  const o = [...made.values()].pop(); if (!o) return null;
  const w = o.color.width, h = o.color.height, px = new Uint8Array(w * h * 4), rt = makeRT(w, h);
  matSee.uniforms.t.value = (detail ? o.detail : o.color).texture; pass(matSee, rt); px.set(readRT(rt)); rt.dispose(); return { w, h, px };
}
