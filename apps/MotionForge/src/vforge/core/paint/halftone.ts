// Copied from VectorForge (src/core/paint/halftone.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Effect › Pixelate › Color Halftone (Illustrator's and Photoshop's, and then some): the object is drawn as a grid of
// dots per ink channel, each grid turned to its own screen angle, each dot as big as that channel's ink is strong.
//  • CMYK: cyan, magenta, yellow and black dots multiplied on white (printed look; black comes from gray component
//    replacement), default angles 108°, 162°, 90°, 45° (Illustrator's channel 1–4 defaults);
//  • RGB: red, green and blue light dots added on black;
//  • Mono: one channel of dots from the lightness — black on white, or any ink on any paper (screen print, riso);
//  • Color dots: one grid, each dot in the color under it (pop-art), sized by how dark that color is.
// Tone (brightness, contrast, gamma, invert, dot gain, smallest dot) shapes how much ink each dot gets; the screen can
// be a regular grid (AM), a grid with jitter, or stochastic (FM: same-size dots, more of them where it's darker).
// Dots can be round, square, diamond, ellipse, line, cross, triangle, hexagon, ring or star.
// Only the color sets a dot's size: a half-transparent part gets the same dots as an opaque one (transparency does
// not fade the effect away). Where the object has nothing at all there are no dots, and the result is clipped to the
// object's shape (hard-edged). The paper can be left out for dots only.
// Pure: works on RGBA pixels and draws into any 2D context (or any path sink, for Expand), so it can be tested.

export type HalftoneMode = 'cmyk' | 'rgb' | 'mono' | 'color';
export type HalftoneShape = 'round' | 'square' | 'diamond' | 'ellipse' | 'line' | 'cross' | 'triangle' | 'hexagon' | 'ring' | 'star';
export interface Halftone {
  /** Largest dot radius in document px (4–127 in Illustrator; any size from 1 here). */
  radius: number;
  mode: HalftoneMode;
  /** Screen angle per channel in degrees: C M Y K (or R G B, or the one mono / color channel). */
  angles: number[];
  shape?: HalftoneShape;
  /** Draw the paper under the dots. Off: the dots alone on transparency. Default on. */
  paper?: boolean;
  /** Mono: the ink and the paper (default black on white). */
  inkColor?: string;
  paperColor?: string;
  /** Tone, before the dots are sized: −100…100 each; gamma 0.2…5 (1 = as is). */
  brightness?: number;
  contrast?: number;
  gamma?: number;
  /** Swap light and dark (the dots grow in the light parts). */
  invert?: boolean;
  /** Dot gain, percent (−50…100): every dot grows (or shrinks) by this much ink. */
  gain?: number;
  /** Inks weaker than this (percent) get no dot: clean highlights. */
  minDot?: number;
  /** Distance between dots, as a multiple of the largest dot's diameter (1 = they just touch at full ink). */
  spacing?: number;
  /** Screen: regular grid (AM, default), or stochastic (FM). */
  screen?: 'am' | 'fm';
  /** Random offset of every dot, percent of a cell (0–100). Seeded: the same settings give the same dots. */
  jitter?: number;
  /** Turn each dot by this much on top of its screen angle (degrees). */
  dotRotation?: number;
  /** Ellipse dots: width to height. */
  aspect?: number;
  seed?: number;
}
export const HALFTONE_DEFAULT: Halftone = { radius: 8, mode: 'mono', angles: [45], shape: 'round', paper: true };
/** Each mode's screen angles by default (Illustrator's channel 1–4 for CMYK). */
export const HALFTONE_ANGLES: Record<HalftoneMode, number[]> = { cmyk: [108, 162, 90, 45], rgb: [108, 162, 90], mono: [45], color: [45] };

/** Ready-made looks: the settings they change (the radius stays the user's unless the look needs its own). */
export const HALFTONE_PRESETS: { id: string; name: string; ht: Partial<Halftone> }[] = [
  { id: 'newsprint', name: 'Newspaper', ht: { mode: 'mono', angles: [45], shape: 'round', inkColor: '#1d1d1b', paperColor: '#efeadf', gain: 18, contrast: 10, minDot: 4, screen: 'am', jitter: 0, invert: false } },
  { id: 'comic', name: 'Comic / pop art', ht: { mode: 'color', angles: [45], shape: 'round', paperColor: '#ffffff', contrast: 25, gain: 0, minDot: 8, screen: 'am', jitter: 0, invert: false } },
  { id: 'cmykprint', name: 'Four-color print', ht: { mode: 'cmyk', angles: [108, 162, 90, 45], shape: 'round', gain: 8, minDot: 0, screen: 'am', jitter: 0, contrast: 0, brightness: 0, invert: false } },
  { id: 'riso', name: 'Risograph', ht: { mode: 'mono', angles: [22.5], shape: 'round', inkColor: '#ff48b0', paperColor: '#f6f1e7', gain: 12, jitter: 12, screen: 'am', invert: false } },
  { id: 'screenprint', name: 'Screen print lines', ht: { mode: 'mono', angles: [30], shape: 'line', inkColor: '#202a44', paperColor: '#f4efe6', contrast: 20, jitter: 0, screen: 'am', invert: false } },
  { id: 'mezzotint', name: 'Mezzotint (stochastic)', ht: { mode: 'mono', angles: [0], shape: 'round', inkColor: '#111111', paperColor: '#ffffff', screen: 'fm', gamma: 1.2, jitter: 100, invert: false } },
  { id: 'crosshatch', name: 'Engraving crosses', ht: { mode: 'mono', angles: [45], shape: 'cross', inkColor: '#2b1d12', paperColor: '#f3e8d2', contrast: 15, gain: 10, screen: 'am', jitter: 0, invert: false } },
  { id: 'led', name: 'LED screen', ht: { mode: 'rgb', angles: [0, 0, 0], shape: 'square', gain: 10, screen: 'am', jitter: 0, invert: false } },
];

import { engine } from '../geometry/boolean';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** Where dot outlines go: a canvas context, or a collector for vector paths. */
export interface DotSink { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean): void; closePath(): void }

/** Ink of each channel (0–1) at an RGBA pixel, unpremultiplied colors. */
function inks(r: number, g: number, b: number, mode: HalftoneMode): number[] {
  if (mode === 'rgb') return [r / 255, g / 255, b / 255];
  if (mode === 'mono' || mode === 'color') return [1 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255];
  // Medium black generation (like a press's GCR): black takes 70 % of the gray the three inks share, so mixed colors
  // stay colorful and only real darks get big black dots.
  const c = 1 - r / 255, m = 1 - g / 255, y = 1 - b / 255, k = Math.min(c, m, y) * 0.7;
  return [c - k, m - k, y - k, k];
}
const COLORS: Record<HalftoneMode, string[]> = { cmyk: ['#00ffff', '#ff00ff', '#ffff00', '#000000'], rgb: ['#ff0000', '#00ff00', '#0000ff'], mono: ['#000000'], color: ['#000000'] };

/** The ink colors of a setting (mono uses its own ink color). */
export function halftoneInks(ht: Halftone): string[] { return ht.mode === 'mono' && ht.inkColor ? [ht.inkColor] : COLORS[ht.mode]; }
/** The paper under the dots. */
export function halftonePaper(ht: Halftone): string { return ht.paperColor ?? (ht.mode === 'rgb' ? '#000000' : '#ffffff'); }

/** True when the setting uses only what the Rust engine knows (it then places the dots). */
function plain(ht: Halftone) {
  return ht.mode !== 'color' && !ht.brightness && !ht.contrast && (ht.gamma ?? 1) === 1 && !ht.invert && !ht.gain && !ht.minDot && (ht.spacing ?? 1) === 1 && (ht.screen ?? 'am') === 'am' && !ht.jitter;
}

/** Tone curve on one ink (0–1): invert, brightness, contrast, gamma, gain, smallest dot. */
export function toneInk(ink: number, ht: Halftone) {
  let v = ink;
  if (ht.invert) v = 1 - v;
  if (ht.brightness) v -= ht.brightness / 100; // brighter = less ink
  if (ht.contrast) { const c = Math.max(-99, Math.min(100, ht.contrast)) / 100, f = c >= 0 ? 1 / (1 - c * 0.99) : 1 + c; v = (v - 0.5) * f + 0.5; }
  v = Math.max(0, Math.min(1, v));
  if ((ht.gamma ?? 1) !== 1) v = Math.pow(v, 1 / Math.max(0.05, ht.gamma ?? 1));
  if (ht.gain) v = v + (ht.gain / 100) * v * (1 - v) * 2;
  v = Math.max(0, Math.min(1, v));
  if (ht.minDot && v * 100 < ht.minDot) return 0;
  return v;
}

/** A small seeded hash → 0…1 (the same cell always gets the same jitter). */
function hash(a: number, b: number, c: number, seed: number) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2246822519) ^ Math.imul(seed | 0, 3266489917);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** One dot: channel, center, ink (0–1), and in color mode its color. */
export interface Dot { ch: number; x: number; y: number; ink: number; color?: string }

/**
 * Where the dots go and how much ink each gets, from `src` (w × h RGBA, straight alpha). `radius` in pixels.
 */
export function halftoneDots(src: Uint8ClampedArray, w: number, h: number, ht: Halftone, radius: number): Dot[] {
  const R = Math.max(0.75, radius), mode = ht.mode, chans = halftoneInks(ht);
  const fm = ht.screen === 'fm';
  const cell = R * 2 * Math.max(0.25, ht.spacing ?? 1) * (fm ? 0.5 : 1);
  const at = (x: number, y: number) => { const xi = Math.max(0, Math.min(w - 1, x | 0)), yi = Math.max(0, Math.min(h - 1, y | 0)); return (yi * w + xi) * 4; };
  // Average over a few points of the cell (the center and four around it), weighted by coverage.
  const sample = (cx: number, cy: number) => {
    let r = 0, g = 0, b = 0, a = 0;
    const q = cell * 0.25;
    for (const [ox, oy] of [[0, 0], [-q, -q], [q, -q], [-q, q], [q, q]]) {
      const i = at(cx + ox, cy + oy), al = src[i + 3] / 255;
      r += src[i] * al; g += src[i + 1] * al; b += src[i + 2] * al; a += al;
    }
    return a > 0 ? { r: r / a, g: g / a, b: b / a, a: 1 } : { r: 0, g: 0, b: 0, a: 0 };
  };
  const out: Dot[] = [];
  // The plain settings: the Rust engine's `halftone_dots` when loaded (same placement, much faster).
  const e = engine();
  if (plain(ht) && e.halftoneDots) {
    const d = e.halftoneDots(src instanceof Uint8Array ? src : new Uint8Array(src.buffer, src.byteOffset, src.byteLength), w, h, mode === 'cmyk' ? 0 : mode === 'rgb' ? 1 : 2, R, new Float64Array(chans.map((_, i) => ht.angles[i] ?? 45)));
    for (let k = 0; k < d.length; k += 4) out.push({ ch: d[k], x: d[k + 1], y: d[k + 2], ink: d[k + 3] });
    return out;
  }
  const diag = Math.hypot(w, h), seed = ht.seed ?? 7, jit = Math.max(0, Math.min(100, ht.jitter ?? 0)) / 100;
  chans.forEach((_, ci) => {
    const ang = ((ht.angles[ci] ?? 45) * Math.PI) / 180, co = Math.cos(ang), si = Math.sin(ang);
    // Walk the turned grid over the whole picture (its diagonal covers every corner).
    const n = Math.ceil(diag / cell) + 1;
    for (let gy = -n; gy <= n; gy++) for (let gx = -n; gx <= n; gx++) {
      let u = gx * cell, v = gy * cell;
      if (jit) { u += (hash(gx, gy, ci, seed) - 0.5) * cell * jit; v += (hash(gy, gx, ci + 17, seed) - 0.5) * cell * jit; }
      const cx = w / 2 + u * co - v * si, cy = h / 2 + u * si + v * co;
      if (cx < -cell || cy < -cell || cx > w + cell || cy > h + cell) continue;
      const p = sample(cx, cy);
      if (p.a <= 0.01) continue;
      // The color alone sets the ink (not how transparent it is).
      let ink = toneInk(inks(p.r, p.g, p.b, mode)[ci], ht);
      if (fm) { if (hash(gx, gy, ci + 31, seed) >= ink) continue; ink = 0.6; }
      if (ink <= 0.004) continue;
      const dot: Dot = { ch: ci, x: cx, y: cy, ink };
      if (mode === 'color') dot.color = '#' + [p.r, p.g, p.b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('');
      out.push(dot);
    }
  });
  return out;
}

/** The outline of one dot into a sink. `R` is the cell's half size, `ink` 0–1, `ang` the screen angle (radians). */
export function dotOutline(o: DotSink, shape: HalftoneShape, cx: number, cy: number, R: number, ink: number, ang: number, ht: Halftone) {
  const ink1 = Math.min(1, ink), full = Math.PI / 4;
  // The dot covers as much of its cell as the ink asks for (area, not radius); past about 78 % the round dots touch
  // and grow on until the cell is covered at 100 %.
  const rr = ink1 <= full ? 2 * R * Math.sqrt(ink1 / Math.PI) : R * (1 + (Math.SQRT2 - 1) * ((ink1 - full) / (1 - full)));
  const a = ang + ((ht.dotRotation ?? 0) * Math.PI) / 180;
  const poly = (pts: [number, number][]) => { pts.forEach(([x, y], i) => { const X = cx + x * Math.cos(a) - y * Math.sin(a), Y = cy + x * Math.sin(a) + y * Math.cos(a); if (i) o.lineTo(X, Y); else o.moveTo(X, Y); }); o.closePath(); };
  const ring = (n: number, r: number, off = 0) => Array.from({ length: n }, (_, i) => { const t = off + (i * Math.PI * 2) / n; return [r * Math.cos(t), r * Math.sin(t)] as [number, number]; });
  switch (shape) {
    case 'square': { const s = rr * Math.SQRT1_2 * 1.1; poly([[-s, -s], [s, -s], [s, s], [-s, s]]); break; }
    case 'diamond': { const s = rr * 1.25; poly([[0, -s], [s, 0], [0, s], [-s, 0]]); break; }
    case 'line': { const t = Math.min(R * 2, R * 2 * ink1) / 2, L = R; poly([[-L, -t], [L, -t], [L, t], [-L, t]]); break; }
    case 'ellipse': {
      const k = Math.max(0.2, Math.min(5, ht.aspect ?? 1.6)), rx = rr * Math.sqrt(k), ry = rr / Math.sqrt(k);
      poly(Array.from({ length: 24 }, (_, i) => { const t = (i * Math.PI * 2) / 24; return [rx * Math.cos(t), ry * Math.sin(t)] as [number, number]; }));
      break;
    }
    case 'cross': {
      const L = Math.min(R * 1.4, rr * 1.35), t = Math.max(R * 0.08, rr * 0.42);
      poly([[-t, -L], [t, -L], [t, -t], [L, -t], [L, t], [t, t], [t, L], [-t, L], [-t, t], [-L, t], [-L, -t], [-t, -t]]);
      break;
    }
    case 'triangle': poly(ring(3, rr * 1.35, -Math.PI / 2)); break;
    case 'hexagon': poly(ring(6, rr * 1.06)); break;
    case 'star': poly(ring(10, 1).map(([x, y], i) => [x * rr * (i % 2 ? 0.62 : 1.45), y * rr * (i % 2 ? 0.62 : 1.45)] as [number, number]).map(([x, y]) => [x * Math.cos(-Math.PI / 2) - y * Math.sin(-Math.PI / 2), x * Math.sin(-Math.PI / 2) + y * Math.cos(-Math.PI / 2)] as [number, number])); break;
    case 'ring': {
      // A donut: the outer circle, then the hole the other way round (even-odd and nonzero both see the hole).
      const ro = Math.min(R * 1.2, rr * 1.15), ri = ro * Math.max(0, 1 - ink1) * 0.75;
      o.moveTo(cx + ro, cy); o.arc(cx, cy, ro, 0, Math.PI * 2);
      if (ri > 0.3) { o.moveTo(cx + ri, cy); o.arc(cx, cy, ri, Math.PI * 2, 0, true); }
      break;
    }
    default: o.moveTo(cx + rr, cy); o.arc(cx, cy, rr, 0, Math.PI * 2);
  }
}

/**
 * Turn `src` (w × h RGBA, straight alpha) into halftone dots drawn into `out` (same size). `radius` in pixels.
 */
export function drawHalftone(out: Ctx2D, src: Uint8ClampedArray, w: number, h: number, ht: Halftone, radius: number) {
  const R = Math.max(0.75, radius), mode = ht.mode, chans = halftoneInks(ht);
  const dots = halftoneDots(src, w, h, ht, R);
  const cellR = R * Math.max(0.25, ht.spacing ?? 1) * (ht.screen === 'fm' ? 0.5 : 1);
  out.save();
  out.setTransform(1, 0, 0, 1, 0, 0);
  out.globalCompositeOperation = 'source-over';
  if (ht.paper !== false) { out.fillStyle = halftonePaper(ht); out.fillRect(0, 0, w, h); }
  else out.clearRect(0, 0, w, h);
  // On paper the inks mix (multiply / add light); without paper, or for colored dots, they just overlap.
  out.globalCompositeOperation = ht.paper === false || mode === 'color' ? 'source-over' : mode === 'rgb' ? 'lighter' : 'multiply';
  const shape = ht.shape ?? 'round';
  const drawSet = (list: Dot[], ang: number) => { for (const d of list) dotOutline(out, shape, d.x, d.y, cellR, d.ink, ang, ht); };
  if (mode === 'color') {
    // Colored dots: one fill per color (many dots share a color in flat art).
    const ang = ((ht.angles[0] ?? 45) * Math.PI) / 180, by = new Map<string, Dot[]>();
    for (const d of dots) { const l = by.get(d.color!); if (l) l.push(d); else by.set(d.color!, [d]); }
    for (const [color, list] of by) { out.fillStyle = color; out.beginPath(); drawSet(list, ang); out.fill(); }
  } else {
    chans.forEach((color, ci) => {
      out.fillStyle = color;
      out.beginPath();
      drawSet(dots.filter((d) => d.ch === ci), ((ht.angles[ci] ?? 45) * Math.PI) / 180);
      out.fill();
    });
  }
  out.restore();
}

/** The object's coverage as a hard-edged mask (anything at all → fully on), in place on RGBA pixels. */
export function hardMask(px: Uint8ClampedArray) {
  const e = engine();
  if (e.hardMask) { e.hardMask(new Uint8Array(px.buffer, px.byteOffset, px.byteLength)); return; }
  for (let i = 3; i < px.length; i += 4) px[i] = px[i] > 4 ? 255 : 0;
}

// ───────────── Expand: the dots as vector paths ─────────────

type Pt = { x: number; y: number };
/** A sink that keeps the outlines as polygons and Bézier circles (anchors with handles), for path data. */
export function pathSink() {
  const subs: { closed: boolean; nodes: { x: number; y: number; ix: number; iy: number; ox: number; oy: number }[] }[] = [];
  let cur: (typeof subs)[number] | null = null;
  const node = (p: Pt) => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y });
  const K = 0.5522847498307936;
  return {
    subs,
    moveTo(x: number, y: number) { cur = { closed: true, nodes: [node({ x, y })] }; subs.push(cur); },
    lineTo(x: number, y: number) { cur?.nodes.push(node({ x, y })); },
    closePath() { /* every dot is closed */ },
    /** Full circles only (all the dots draw): four Bézier quarters; `ccw` runs the other way (a ring's hole). */
    arc(cx: number, cy: number, r: number, _a0: number, _a1: number, ccw = false) {
      if (!cur) return;
      const s = ccw ? -1 : 1, k = r * K;
      const pts = [[r, 0], [0, s * r], [-r, 0], [0, -s * r]].map(([x, y]) => ({ x: cx + x, y: cy + y }));
      cur.nodes = pts.map((p) => {
        // Tangent at each quarter point, scaled by the circle constant.
        const tx = (-(p.y - cy) / r) * s, ty = ((p.x - cx) / r) * s;
        return { x: p.x, y: p.y, ix: p.x - tx * k, iy: p.y - ty * k, ox: p.x + tx * k, oy: p.y + ty * k };
      });
    },
  };
}

/** The dots of a picture as path data per ink (pixel space): `{ color, subs }` in drawing order. */
export function halftonePaths(src: Uint8ClampedArray, w: number, h: number, ht: Halftone, radius: number) {
  const R = Math.max(0.75, radius), dots = halftoneDots(src, w, h, ht, R), chans = halftoneInks(ht);
  const cellR = R * Math.max(0.25, ht.spacing ?? 1) * (ht.screen === 'fm' ? 0.5 : 1), shape = ht.shape ?? 'round';
  const out: { color: string; subs: ReturnType<typeof pathSink>['subs'] }[] = [];
  if (ht.mode === 'color') {
    const ang = ((ht.angles[0] ?? 45) * Math.PI) / 180, by = new Map<string, ReturnType<typeof pathSink>>();
    for (const d of dots) { let s = by.get(d.color!); if (!s) { s = pathSink(); by.set(d.color!, s); } dotOutline(s, shape, d.x, d.y, cellR, d.ink, ang, ht); }
    for (const [color, s] of by) out.push({ color, subs: s.subs });
  } else {
    chans.forEach((color, ci) => {
      const s = pathSink(), ang = ((ht.angles[ci] ?? 45) * Math.PI) / 180;
      for (const d of dots) if (d.ch === ci) dotOutline(s, shape, d.x, d.y, cellR, d.ink, ang, ht);
      if (s.subs.length) out.push({ color, subs: s.subs });
    });
  }
  return out;
}
