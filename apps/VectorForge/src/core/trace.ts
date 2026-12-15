// Trace Bitmap: pixels → vector paths. The Rust engine (wasm-geometry/src/trace.rs) does the tracing when it is
// loaded: sub-pixel outlines (marching squares on the alpha / darkness / color coverage), corners found and kept
// sharp, Schneider cubic Béziers with few nodes, color layers stacked so neighbours never leave gaps or double
// edges, and every layer filled with the color sampled from the picture (white artwork stays #ffffff). The JS code
// below is the fallback, and still does center lines, pixel art and color quantization itself.
// Inkscape's modes (Brightness cutoff, Edge detection, Color quantization,
// Brightness steps / Colors / Grays as multiple scans, Pixel art) and VectorCraft's Image Trace extras (centerline
// strokes, ignore a color, remove only the background that touches the edges, snap curves to lines, presets).
// The dialog that reads an image's pixels is ui/tracedialog.ts.
import type { Vec } from '@forge/drawing/math/matrix';
import type { PathData, SubPath } from '@forge/drawing/model/types';
import { fitRing } from '@forge/drawing/geometry/fit';
import { engine } from '@forge/drawing/geometry/boolean';
import { anchor } from '@forge/drawing/geometry/path';
import { maskRings } from '@forge/drawing/geometry/maskrings';

export type TraceMode =
  | 'alpha' | 'brightness' | 'edges' | 'quantize' // one scan (Inkscape's single scan; alpha: by transparency)
  | 'steps' | 'colors' | 'grays'        // several scans
  | 'centerline'                        // lines as stroked center lines (VectorCraft's Strokes)
  | 'pixel';                            // pixel art: every pixel's edges kept (Inkscape's Pixel art)

export interface TraceOptions {
  mode: TraceMode;
  /** Brightness cutoff 0…1 (brightness, centerline). */
  threshold: number;
  /** Number of scans (steps / colors / grays), colors for quantize. */
  scans: number;
  invert: boolean;
  /** Ignore spots smaller than this many pixels. */
  speckles: number;
  /** Curve smoothness 0…1: how loosely the curves follow the pixels (higher = smoother, fewer nodes). */
  smooth: number;
  /** Corner threshold (degrees): a bend sharper than this stays a corner; lower = more corners. */
  corners?: number;
  /** Curve-fit tolerance in pixels. */
  optimize: number;
  /** Stack scans (each covers the ones above it, no gaps) — multiple scans. */
  stack: boolean;
  /** Leave out the background (the lightest scan, or the Ignore color). */
  removeBackground: boolean;
  /** Edge detection: how strong an edge must be, 0…1. */
  edge?: number;
  /** Blur the picture first (px): smoother outlines from noisy or photo pictures (Inkscape's Smooth). */
  blur?: number;
  /** The color left out with Remove background (`#rrggbb`); none = the lightest scan. */
  ignoreColor?: string | null;
  /** Remove only the background that reaches the picture's edges; the same color enclosed by others stays. */
  edgeBackground?: boolean;
  /** Nearly straight curves become lines, nearly level or upright lines exactly so. */
  snapLines?: boolean;
  /** Centerline: lines wider than this (px) are traced as outlines too. */
  maxStroke?: number;
  /** Pixel art: round the staircase into curves (Inkscape's Curves) instead of keeping every pixel corner. */
  pixelCurves?: boolean;
  /** Largest side of the picture traced, in px (more = more detail, slower). */
  resolution?: number;
}
export const TRACE_DEFAULTS: TraceOptions = {
  mode: 'brightness', threshold: 0.45, scans: 8, invert: false, speckles: 2, smooth: 0.5, optimize: 0.6, stack: true, removeBackground: true,
  edge: 0.25, blur: 0, ignoreColor: null, edgeBackground: false, snapLines: false, maxStroke: 12, pixelCurves: false, resolution: 900,
  corners: 60,
};

/** Built-in presets (VectorCraft's / Illustrator's names), applied over the defaults. */
export const TRACE_PRESETS: { name: string; o: Partial<TraceOptions> }[] = [
  { name: 'Default', o: {} },
  { name: 'Transparent Icon (alpha)', o: { mode: 'alpha', threshold: 0.5, speckles: 4, smooth: 0.5, corners: 60 } },
  { name: 'Logo (colors)', o: { mode: 'colors', scans: 8, stack: true, speckles: 8, smooth: 0.5, corners: 60, removeBackground: false } },
  { name: 'Black and White Logo', o: { mode: 'brightness', threshold: 0.5, speckles: 5, smooth: 0.3, optimize: 0.4, snapLines: true } },
  { name: 'Sketched Art', o: { mode: 'brightness', threshold: 0.59, speckles: 20, smooth: 0.5, optimize: 0.6 } },
  { name: 'Silhouettes', o: { mode: 'brightness', threshold: 0.78, speckles: 90, smooth: 0.6, optimize: 1 } },
  { name: 'Line Art', o: { mode: 'brightness', threshold: 0.5, speckles: 20, smooth: 0.3, optimize: 0.6 } },
  { name: 'Technical Drawing', o: { mode: 'brightness', threshold: 0.5, speckles: 1, smooth: 0, optimize: 0.3, snapLines: true } },
  { name: 'Outline (center lines)', o: { mode: 'centerline', threshold: 0.5, speckles: 10, optimize: 0.8, maxStroke: 12 } },
  { name: 'Edges', o: { mode: 'edges', edge: 0.25, speckles: 8, blur: 1 } },
  { name: '3 Colors', o: { mode: 'colors', scans: 3, stack: true, speckles: 15, removeBackground: false } },
  { name: '6 Colors', o: { mode: 'colors', scans: 6, stack: true, speckles: 8, removeBackground: false } },
  { name: '16 Colors', o: { mode: 'colors', scans: 16, stack: true, speckles: 8, removeBackground: false } },
  { name: 'Low Fidelity Photo', o: { mode: 'colors', scans: 12, stack: true, speckles: 10, blur: 1.5, removeBackground: false, optimize: 1.2 } },
  { name: 'High Fidelity Photo', o: { mode: 'colors', scans: 32, stack: true, speckles: 3, blur: 0.5, removeBackground: false, optimize: 0.5, resolution: 1400 } },
  { name: 'Shades of Gray', o: { mode: 'grays', scans: 8, stack: true, speckles: 15 } },
  { name: 'Brightness Steps', o: { mode: 'steps', scans: 5, stack: true, speckles: 6 } },
  { name: 'Pixel Art', o: { mode: 'pixel', speckles: 0, pixelCurves: false, removeBackground: true } },
];

/** One traced layer: a fill (or, with `stroke`, a stroked center line that wide) in pixel space. */
export interface TraceLayer { color: string; d: PathData; stroke?: number }

const ringArea = (r: Vec[]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y); return a / 2; };
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
const parseHex = (c: string): [number, number, number] => { const v = c.replace('#', ''); const f = v.length === 3 ? v.split('').map((x) => x + x).join('') : v.padEnd(6, '0'); return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) || 0) as [number, number, number]; };

/** Straight runs of the pixel staircase → corner points, then smooth Béziers (like potrace, simpler). */
function smoothRing(r: Vec[], o: TraceOptions): SubPath | null {
  const pts: Vec[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) !== 0) pts.push(b);
  }
  if (pts.length < 3) return null;
  // Midpoints of the staircase edges trace the shape without the jaggies; long straight runs keep their ends.
  const mids: Vec[] = [];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    if (Math.hypot(q.x - p.x, q.y - p.y) > 2.5) mids.push(p, q);
    else mids.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  });
  const uniq = mids.filter((p, i) => { const q = mids[(i + 1) % mids.length]; return Math.hypot(q.x - p.x, q.y - p.y) > 1e-9; });
  const simple = engine().simplify(uniq, 0.35 + o.optimize * 0.6);
  if (simple.length < 3) return null;
  return fitRing(simple, true, 0.25 + o.optimize * (0.5 + o.smooth), o.corners ?? 60);
}

/** The staircase as it is: only its corners (pixel art keeps every pixel edge). */
function stairRing(r: Vec[]): SubPath | null {
  const pts: Vec[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) !== 0) pts.push(b);
  }
  return pts.length < 3 ? null : { closed: true, nodes: pts.map((p) => anchor(p.x, p.y)) };
}

/** Trace one mask to path data in pixel space. */
export function traceMask(mask: Uint8Array, w: number, h: number, o: TraceOptions, stairs = false): PathData {
  const e = engine();
  if (!stairs && e.traceField) {
    const d = e.traceField(Float32Array.from(mask), w, h, 0.5, o.corners ?? 60, o.smooth, o.speckles);
    return o.snapLines ? snapToLines(d) : d;
  }
  const rings = maskRings(mask, w, h).filter((r) => Math.abs(ringArea(r)) > o.speckles);
  const d = rings.map((r) => (stairs ? stairRing(r) : smoothRing(r, o))).filter((x): x is SubPath => !!x);
  return o.snapLines ? snapToLines(d) : d;
}

/** Curves whose handles hug the chord become lines; lines within 2.5° of level or upright become exactly so. */
export function snapToLines(d: PathData, tol = 0.6): PathData {
  return d.map((sp) => {
    const N = sp.nodes.map((a) => ({ ...a }));
    const segs = sp.closed ? N.length : N.length - 1;
    for (let i = 0; i < segs; i++) {
      const a = N[i], b = N[(i + 1) % N.length];
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
      const off = (px: number, py: number) => Math.abs((px - a.x) * dy - (py - a.y) * dx) / L;
      if (off(a.ox, a.oy) < tol && off(b.ix, b.iy) < tol) { a.ox = a.x; a.oy = a.y; b.ix = b.x; b.iy = b.y; }
    }
    for (let i = 0; i < segs; i++) {
      const a = N[i], b = N[(i + 1) % N.length];
      const straight = a.ox === a.x && a.oy === a.y && b.ix === b.x && b.iy === b.y;
      if (!straight) continue;
      const ang = Math.abs((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI) % 90;
      if (ang < 2.5 || ang > 87.5) {
        const level = Math.abs(b.y - a.y) < Math.abs(b.x - a.x);
        if (level) { const y = (a.y + b.y) / 2; const da = y - a.y, db = y - b.y; a.y = y; a.iy += da; a.oy += da; b.y = y; b.iy += db; b.oy += db; }
        else { const x = (a.x + b.x) / 2; const da = x - a.x, db = x - b.x; a.x = x; a.ix += da; a.ox += da; b.x = x; b.ix += db; b.ox += db; }
      }
    }
    return { closed: sp.closed, nodes: N };
  });
}

/**
 * Box blur (3 passes ≈ Gaussian) of RGBA: returns a new buffer. Blurs premultiplied color, so the (0, 0, 0)
 * of transparent pixels never bleeds a dark fringe into the edges of light artwork.
 */
function blurRGBA(px: Uint8ClampedArray, w: number, h: number, radius: number): Uint8ClampedArray {
  const r = Math.max(0, Math.round(radius));
  if (!r) return px;
  let a = new Float32Array(px.length), b = new Float32Array(px.length);
  for (let i = 0; i < px.length; i += 4) { const al = px[i + 3] / 255; a[i] = px[i] * al; a[i + 1] = px[i + 1] * al; a[i + 2] = px[i + 2] * al; a[i + 3] = px[i + 3]; }
  const pass = (src: Float32Array, dst: Float32Array, horiz: boolean) => {
    const n = horiz ? w : h, m = horiz ? h : w;
    for (let j = 0; j < m; j++) for (let c = 0; c < 4; c++) {
      let acc = 0;
      const idx = (i: number) => { const k = Math.max(0, Math.min(n - 1, i)); return ((horiz ? j * w + k : k * w + j) * 4) + c; };
      for (let i = -r; i <= r; i++) acc += src[idx(i)];
      for (let i = 0; i < n; i++) {
        dst[(horiz ? j * w + i : i * w + j) * 4 + c] = acc / (2 * r + 1);
        acc += src[idx(i + r + 1)] - src[idx(i - r)];
      }
    }
  };
  for (let k = 0; k < 3; k++) { pass(a, b, true); pass(b, a, false); }
  const out = new Uint8ClampedArray(px.length);
  for (let i = 0; i < px.length; i += 4) { const al = a[i + 3] / 255, k = al > 1e-6 ? 1 / al : 0; out[i] = a[i] * k; out[i + 1] = a[i + 1] * k; out[i + 2] = a[i + 2] * k; out[i + 3] = a[i + 3]; }
  return out;
}

/** Does the picture have transparent parts (more than a sliver of pixels under half alpha)? */
export function hasTransparency(px: Uint8ClampedArray | Uint8Array): boolean {
  let n = 0;
  const total = px.length / 4;
  for (let i = 3; i < px.length; i += 4) if (px[i] < 128 && ++n > total * 0.01) return true;
  return false;
}

/** Mean color of the mask's pixels (the ones away from its edge when there are any): what the traced shape is painted. */
export function sampledColor(px: Uint8ClampedArray, m: Uint8Array, w: number, h: number): string {
  const core = [0, 0, 0, 0], all = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!m[i]) continue;
    const a = px[i * 4 + 3] / 255;
    if (!a) continue;
    const inner = x > 0 && y > 0 && x < w - 1 && y < h - 1 && m[i - 1] && m[i + 1] && m[i - w] && m[i + w] && px[i * 4 + 3] >= 250;
    for (const t of inner ? [core, all] : [all]) { t[0] += px[i * 4] * a; t[1] += px[i * 4 + 1] * a; t[2] += px[i * 4 + 2] * a; t[3] += a; }
  }
  const t = core[3] ? core : all;
  return t[3] ? hex(t[0] / t[3], t[1] / t[3], t[2] / t[3]) : '#000000';
}

/** Modes the Rust engine traces, by its code. */
const ENGINE_MODE: Partial<Record<TraceMode, number>> = { alpha: 0, brightness: 1, edges: 2, colors: 3, steps: 4, grays: 5 };

/** The Rust engine's settings for these options, or null for the modes it doesn't do (center lines, pixel art, quantize). */
export function engineParams(o: TraceOptions): Float64Array | null {
  const code = ENGINE_MODE[o.mode];
  if (code === undefined) return null;
  const ic = o.ignoreColor ? parseHex(o.ignoreColor) : null;
  return new Float64Array([code, o.threshold, o.edge ?? 0.25, o.scans, o.invert ? 1 : 0, o.speckles, o.corners ?? 60, o.smooth,
    o.stack ? 1 : 0, o.removeBackground ? 1 : 0, o.edgeBackground ? 1 : 0, ic ? ic[0] : -1, ic ? ic[1] : -1, ic ? ic[2] : -1, o.blur ?? 0]);
}
/** The engine's layers as the app's. */
export const fromEngine = (layers: { color: [number, number, number]; d: PathData }[], o: TraceOptions): TraceLayer[] =>
  layers.map((l) => ({ color: hex(l.color[0], l.color[1], l.color[2]), d: o.snapLines ? snapToLines(l.d) : l.d })).filter((l) => l.d.length);

/** Trace RGBA pixels into one or more layers (bottom → top). */
export function traceImage(px0: Uint8ClampedArray, w: number, h: number, o0: TraceOptions): TraceLayer[] {
  const o: TraceOptions = { ...TRACE_DEFAULTS, ...o0 };
  const e = engine(), params = engineParams(o);
  if (e.traceBitmap && params && w > 0 && h > 0) return fromEngine(e.traceBitmap(new Uint8Array(px0.buffer, px0.byteOffset, px0.byteLength), w, h, params), o);
  const px = o.blur ? blurRGBA(px0, w, h, o.blur) : px0;
  const N = w * h;
  const lum = new Float32Array(N), alpha = new Float32Array(N);
  for (let i = 0; i < N; i++) { const a = px[i * 4 + 3] / 255; alpha[i] = a; lum[i] = ((0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255) * a + (1 - a); }
  // Transparent pixels are composited onto white (never read as black); every shape gets its sampled color.
  const ink = (m: Uint8Array) => sampledColor(px, m, w, h);
  const one = (m: Uint8Array): TraceLayer[] => { const d = traceMask(m, w, h, o); return d.length ? [{ color: ink(m), d }] : []; };

  if (o.mode === 'alpha') {
    const m = new Uint8Array(N);
    for (let i = 0; i < N; i++) m[i] = (alpha[i] > o.threshold) !== o.invert ? 1 : 0;
    if (!o.invert) return one(m);
    const d = traceMask(m, w, h, o), all = new Uint8Array(N);
    for (let i = 0; i < N; i++) all[i] = alpha[i] > 0.5 ? 1 : 0;
    return d.length ? [{ color: ink(all), d }] : [];
  }
  if (o.mode === 'brightness') {
    const m = new Uint8Array(N);
    // Inverted: the light parts of the picture, not its transparent surroundings.
    for (let i = 0; i < N; i++) m[i] = (o.invert ? lum[i] >= o.threshold && alpha[i] >= 0.5 : lum[i] < o.threshold) ? 1 : 0;
    return one(m);
  }
  if (o.mode === 'edges') {
    // Sobel on the brightness; edges stronger than the cutoff become thin filled outlines (Inkscape's Edge detection).
    const m = new Uint8Array(N), thr = Math.max(0.01, o.edge ?? 0.25) * 4;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const L = (dx: number, dy: number) => lum[(y + dy) * w + x + dx];
      const gx = L(1, -1) + 2 * L(1, 0) + L(1, 1) - L(-1, -1) - 2 * L(-1, 0) - L(-1, 1);
      const gy = L(-1, 1) + 2 * L(0, 1) + L(1, 1) - L(-1, -1) - 2 * L(0, -1) - L(1, -1);
      m[y * w + x] = (Math.hypot(gx, gy) > thr) !== o.invert ? 1 : 0;
    }
    return one(m);
  }
  if (o.mode === 'centerline') return centerline(lum, w, h, o, px);
  if (o.mode === 'pixel') return pixelArt(px, alpha, w, h, o);

  // Palettes: evenly spaced grays / brightness steps, or k-means colors (quantize too).
  const n = Math.max(2, Math.min(64, Math.round(o.scans)));
  let centers: number[][];
  const gray = o.mode === 'grays' || o.mode === 'steps';
  if (gray) centers = [...Array(n)].map((_, i) => { const v = (i / (n - 1)) * 255; return [v, v, v]; });
  else {
    centers = kmeans(px, alpha, N, n);
    if (!centers.length) return [];
  }
  // Lightest first (at the bottom), so stacked scans cover from light to dark.
  centers.sort((a, b) => b[0] + b[1] + b[2] - (a[0] + a[1] + a[2]));
  const label = new Int16Array(N).fill(-1);
  for (let i = 0; i < N; i++) {
    if (alpha[i] < 0.5) continue;
    const p = gray ? [lum[i] * 255, lum[i] * 255, lum[i] * 255] : [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
    let bi = 0, bd = Infinity;
    centers.forEach((c, k) => { const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2; if (d < bd) { bd = d; bi = k; } });
    label[i] = bi;
  }
  if (o.mode === 'quantize') {
    // Inkscape's Color quantization: every other color (by brightness) is ink, so neighboring areas tell apart.
    const m = new Uint8Array(N);
    for (let i = 0; i < N; i++) m[i] = label[i] >= 0 && ((label[i] % 2 === 1) !== o.invert) ? 1 : 0;
    return one(m);
  }
  // The background: the scan nearest the Ignore color, or the lightest; only where it reaches the edges, if asked.
  let bg = -1;
  if (o.removeBackground) {
    if (o.ignoreColor) {
      const ic = parseHex(o.ignoreColor);
      let bd = Infinity;
      centers.forEach((c, k) => { const d = (c[0] - ic[0]) ** 2 + (c[1] - ic[1]) ** 2 + (c[2] - ic[2]) ** 2; if (d < bd) { bd = d; bg = k; } });
      if (bd > 60 * 60 * 3) bg = -1;
    } else bg = 0;
    if (bg >= 0 && o.edgeBackground) { floodFromEdges(label, w, h, bg); bg = -2; }
  }
  const out: TraceLayer[] = [];
  centers.forEach((c, k) => {
    if (k === bg) return;
    const m = new Uint8Array(N);
    for (let i = 0; i < N; i++) m[i] = label[i] >= 0 && (o.stack ? label[i] >= k : label[i] === k) ? 1 : 0;
    const d = traceMask(m, w, h, o);
    if (d.length) out.push({ color: hex(c[0], c[1], c[2]), d });
  });
  return out;
}

/** Pixels of the background label connected to the edges become empty (−1); enclosed ones stay. */
function floodFromEdges(label: Int16Array, w: number, h: number, bg: number) {
  const st: number[] = [];
  const push = (i: number) => { if (label[i] === bg) { label[i] = -1; st.push(i); } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (st.length) {
    const i = st.pop()!, x = i % w, y = (i / w) | 0;
    if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (y > 0) push(i - w); if (y < h - 1) push(i + w);
  }
}

/** k-means colors of the opaque pixels (sampled), seeded along brightness. */
function kmeans(px: Uint8ClampedArray, alpha: Float32Array, N: number, n: number): number[][] {
  const sample: number[][] = [];
  const step = Math.max(1, Math.floor(N / 30000));
  for (let i = 0; i < N; i += step) if (alpha[i] > 0.5) sample.push([px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]);
  if (!sample.length) return [];
  sample.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  let centers = [...Array(n)].map((_, i) => [...sample[Math.min(sample.length - 1, Math.floor(((i + 0.5) / n) * sample.length))]]);
  for (let it = 0; it < 10; it++) {
    const acc = centers.map(() => [0, 0, 0, 0]);
    for (const p of sample) { let bi = 0, bd = Infinity; centers.forEach((c, k) => { const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2; if (d < bd) { bd = d; bi = k; } }); const a = acc[bi]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++; }
    centers = centers.map((c, k) => (acc[k][3] ? [acc[k][0] / acc[k][3], acc[k][1] / acc[k][3], acc[k][2] / acc[k][3]] : c));
  }
  // Colors that ended up (almost) the same count once.
  const out: number[][] = [];
  for (const c of centers) if (!out.some((q) => (q[0] - c[0]) ** 2 + (q[1] - c[1]) ** 2 + (q[2] - c[2]) ** 2 < 9)) out.push(c);
  return out;
}

/**
 * Pixel art (Inkscape's): each exact color is its own layer with every pixel corner kept (or rounded with Curves).
 * Pictures with many colors are reduced to 64 first. Transparent pixels and, with Remove background, the color
 * covering the corners stay empty.
 */
function pixelArt(px: Uint8ClampedArray, alpha: Float32Array, w: number, h: number, o: TraceOptions): TraceLayer[] {
  const N = w * h, idx = new Int32Array(N).fill(-1), colors: number[] = [], map = new Map<number, number>();
  for (let i = 0; i < N; i++) {
    if (alpha[i] < 0.5) continue;
    const key = (px[i * 4] << 16) | (px[i * 4 + 1] << 8) | px[i * 4 + 2];
    let k = map.get(key);
    if (k === undefined) { if (colors.length >= 256) break; k = colors.length; map.set(key, k); colors.push(key); }
    idx[i] = k;
  }
  let pal = colors.map((c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255]);
  if (colors.length >= 256) {
    pal = kmeans(px, alpha, N, 64);
    for (let i = 0; i < N; i++) {
      if (alpha[i] < 0.5) { idx[i] = -1; continue; }
      let bi = 0, bd = Infinity;
      pal.forEach((c, k) => { const d = (c[0] - px[i * 4]) ** 2 + (c[1] - px[i * 4 + 1]) ** 2 + (c[2] - px[i * 4 + 2]) ** 2; if (d < bd) { bd = d; bi = k; } });
      idx[i] = bi;
    }
  }
  let bg = -1;
  if (o.removeBackground) {
    const corners = [idx[0], idx[w - 1], idx[N - w], idx[N - 1]].filter((k) => k >= 0);
    if (corners.length >= 3 && corners.every((k) => k === corners[0])) bg = corners[0];
  }
  const out: TraceLayer[] = [];
  const opt = { ...o, speckles: Math.min(o.speckles, 0.5) };
  pal.forEach((c, k) => {
    if (k === bg) return;
    const m = new Uint8Array(N);
    let any = false;
    for (let i = 0; i < N; i++) if (idx[i] === k) { m[i] = 1; any = true; }
    if (!any) return;
    const d = traceMask(m, w, h, opt, !o.pixelCurves);
    if (d.length) out.push({ color: hex(c[0], c[1], c[2]), d });
  });
  return out;
}

/**
 * Center lines (VectorCraft's Strokes): dark lines are thinned to one pixel (Zhang–Suen), followed from end to end
 * or junction to junction, simplified and fitted as open curves, stroked as wide as the lines were on average.
 * Areas wider than Max stroke width are traced as filled outlines underneath.
 */
function centerline(lum: Float32Array, w: number, h: number, o: TraceOptions, px: Uint8ClampedArray): TraceLayer[] {
  const N = w * h, ink = new Uint8Array(N);
  for (let i = 0; i < N; i++) ink[i] = (o.invert ? lum[i] >= o.threshold && px[i * 4 + 3] >= 128 : lum[i] < o.threshold) ? 1 : 0;
  const color = sampledColor(px, ink, w, h);
  // Distance to the nearest paper pixel (two-pass chamfer): twice it is the line's width there.
  const dist = new Float32Array(N);
  for (let i = 0; i < N; i++) dist[i] = ink[i] ? 1e9 : 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!ink[i]) continue; let d = dist[i]; if (x) d = Math.min(d, dist[i - 1] + 1); if (y) d = Math.min(d, dist[i - w] + 1); if (x && y) d = Math.min(d, dist[i - w - 1] + 1.414); if (y && x < w - 1) d = Math.min(d, dist[i - w + 1] + 1.414); if (!x || !y || x === w - 1 || y === h - 1) d = Math.min(d, 1); dist[i] = d; }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; if (!ink[i]) continue; let d = dist[i]; if (x < w - 1) d = Math.min(d, dist[i + 1] + 1); if (y < h - 1) d = Math.min(d, dist[i + w] + 1); if (x < w - 1 && y < h - 1) d = Math.min(d, dist[i + w + 1] + 1.414); if (y < h - 1 && x) d = Math.min(d, dist[i + w - 1] + 1.414); dist[i] = d; }
  const maxW = Math.max(1, o.maxStroke ?? 12);
  // Wide areas: filled outlines (thick blobs aren't lines).
  const wide = new Uint8Array(N);
  let anyWide = false;
  for (let i = 0; i < N; i++) if (ink[i] && dist[i] * 2 > maxW) { wide[i] = 1; anyWide = true; }
  if (anyWide) {
    // Grow the wide cores back to their full extent: every ink pixel within the core's distance.
    const grow = new Uint8Array(N);
    for (let i = 0; i < N; i++) if (wide[i]) grow[i] = 1;
    for (let pass = 0; pass < maxW / 2 + 1; pass++) for (let i = 0; i < N; i++) if (ink[i] && !grow[i]) { const x = i % w; if ((x && grow[i - 1]) || (x < w - 1 && grow[i + 1]) || (i >= w && grow[i - w]) || (i + w < N && grow[i + w])) grow[i] = 2; }
    for (let i = 0; i < N; i++) if (grow[i]) { wide[i] = 1; ink[i] = 0; }
  }
  // Zhang–Suen thinning.
  const im = ink.slice();
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? im[y * w + x] : 0);
  for (let changed = true, guard = 0; changed && guard < 200; guard++) {
    changed = false;
    for (const step of [0, 1]) {
      const del: number[] = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!im[y * w + x]) continue;
        const p = [at(x, y - 1), at(x + 1, y - 1), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1), at(x - 1, y + 1), at(x - 1, y), at(x - 1, y - 1)];
        const B = p.reduce((a, b) => a + b, 0);
        if (B < 2 || B > 6) continue;
        let A = 0; for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) A++;
        if (A !== 1) continue;
        if (step === 0 ? p[0] * p[2] * p[4] || p[2] * p[4] * p[6] : p[0] * p[2] * p[6] || p[0] * p[4] * p[6]) continue;
        del.push(y * w + x);
      }
      for (const i of del) im[i] = 0;
      if (del.length) changed = true;
    }
  }
  // Follow the skeleton: from ends and junctions along runs of two-neighbor pixels; leftover loops after.
  const nb = (i: number) => { const x = i % w, y = (i / w) | 0, out: number[] = []; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { if (!dx && !dy) continue; const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h && im[Y * w + X]) out.push(Y * w + X); } return out; };
  const deg = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (im[i]) deg[i] = nb(i).length;
  const usedEdge = new Set<string>();
  const ek = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const lines: { pts: Vec[]; width: number }[] = [];
  const walk = (start: number, next: number) => {
    const path = [start];
    let prev = start, cur = next;
    usedEdge.add(ek(prev, cur));
    for (;;) {
      path.push(cur);
      if (deg[cur] !== 2) break;
      const n2 = nb(cur).filter((q) => q !== prev && !usedEdge.has(ek(cur, q)));
      if (!n2.length) break;
      prev = cur; cur = n2[0]; usedEdge.add(ek(prev, cur));
      if (cur === start) { path.push(cur); break; }
    }
    if (path.length < 2) return;
    let wsum = 0; for (const i of path) wsum += dist[i] * 2;
    lines.push({ pts: path.map((i) => ({ x: (i % w) + 0.5, y: ((i / w) | 0) + 0.5 })), width: wsum / path.length });
  };
  for (let i = 0; i < N; i++) if (im[i] && deg[i] !== 2) for (const q of nb(i)) if (!usedEdge.has(ek(i, q))) walk(i, q);
  for (let i = 0; i < N; i++) if (im[i] && deg[i] === 2) for (const q of nb(i)) if (!usedEdge.has(ek(i, q))) walk(i, q);
  const minLen = Math.max(2, Math.sqrt(o.speckles) * 2);
  const subs: SubPath[] = [];
  let wAll = 0, wN = 0;
  for (const l of lines) {
    let len = 0; for (let k = 1; k < l.pts.length; k++) len += Math.hypot(l.pts[k].x - l.pts[k - 1].x, l.pts[k].y - l.pts[k - 1].y);
    if (len < minLen) continue;
    const closed = l.pts.length > 3 && l.pts[0].x === l.pts[l.pts.length - 1].x && l.pts[0].y === l.pts[l.pts.length - 1].y;
    const pts = rdp(closed ? l.pts.slice(0, -1) : l.pts, 0.5 + o.optimize * 0.5, closed);
    if (pts.length < 2) continue;
    subs.push(pts.length > 2 ? fitRing(pts, closed, 0.3 + o.optimize, 25 + o.smooth * 90) : { closed: false, nodes: pts.map((p) => anchor(p.x, p.y)) });
    wAll += l.width * len; wN += len;
  }
  const out: TraceLayer[] = [];
  if (anyWide) { const d = traceMask(wide, w, h, o); if (d.length) out.push({ color, d }); }
  if (subs.length) out.push({ color, d: o.snapLines ? snapToLines(subs) : subs, stroke: Math.max(0.5, Math.round((wN ? wAll / wN : 1) * 10) / 10) });
  return out;
}

/** Douglas–Peucker for an open (or closed) polyline. */
function rdp(pts: Vec[], tol: number, closed: boolean): Vec[] {
  if (pts.length < 3) return pts;
  if (closed) { const half = pts.length >> 1; const a = rdp(pts.slice(0, half + 1), tol, false), b = rdp([...pts.slice(half), pts[0]], tol, false); return [...a.slice(0, -1), ...b.slice(0, -1)]; }
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st: [number, number][] = [[0, pts.length - 1]];
  while (st.length) {
    const [i, j] = st.pop()!;
    const a = pts[i], b = pts[j], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1;
    let bi = -1, bd = tol;
    for (let k = i + 1; k < j; k++) { const d = Math.abs((pts[k].x - a.x) * dy - (pts[k].y - a.y) * dx) / L; if (d > bd) { bd = d; bi = k; } }
    if (bi > 0) { keep[bi] = 1; st.push([i, bi], [bi, j]); }
  }
  return pts.filter((_, k) => keep[k]);
}
