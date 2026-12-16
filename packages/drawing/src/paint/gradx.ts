// More gradient kinds than SVG has: a linear paint with a `kind` is drawn here, as a picture over the object's local
// bounds (like mesh gradients). Every kind keeps the same data where it can (the line x1,y1 → x2,y2 and the stops),
// so switching kinds keeps your colors, and a file reader that only knows plain gradients still gets a fair one.
//   Line kinds (the line and the stops): linear, reflected (mirrored behind the start), repeating (the line is one
//   period; `mirror`: back and forth), hard-stop (bands, no blending: each stop's color holds halfway to the next), duotone (first and last stop, `mid` and
//   `sharp`), grainy (`grain` noise), conic (around the start, beginning toward the end), diamond (the end is a
//   corner; `ratio` the other corner's distance), stacked (the base line plus `layers`, each with its own line and
//   stops, drawn on top).
//   Point kinds (`pts`: free color points): freeform (Illustrator's: each point's color exact where it is, blended
//   by distance; `spread` the blend's falloff), diffusion (soft glows of `r` that melt into each other) and aurora
//   (glowing curtains: points stretched sideways and waved, on the first stop as the night sky).
import type { GradientStop, Paint } from '../model/types';
import { easedStops } from './gradops';

export type GradKind = 'linear' | 'reflected' | 'repeating' | 'hardstop' | 'duotone' | 'grainy' | 'diamond' | 'conic' | 'stacked' | 'freeform' | 'diffusion' | 'aurora';
export interface GradPoint { x: number; y: number; color: string; alpha: number; /** Reach (diffusion, aurora), local units. */ r?: number }
export interface GradLayer { x1: number; y1: number; x2: number; y2: number; stops: GradientStop[]; opacity?: number; /** Smoothness, 0…1. */ smooth?: number }
export type LinearPaint = Extract<Paint, { type: 'linear' }>;

/** Every kind the fill editor offers, in its order (radial and mesh are paints of their own). */
export const GRADIENT_KINDS: { id: GradKind | 'radial' | 'mesh'; name: string; hint: string }[] = [
  { id: 'linear', name: 'Linear', hint: 'Along a line' },
  { id: 'radial', name: 'Radial', hint: 'Out from a center' },
  { id: 'conic', name: 'Conic', hint: 'Around a center, like a color wheel' },
  { id: 'reflected', name: 'Reflected', hint: 'Along a line, mirrored behind its start' },
  { id: 'diamond', name: 'Diamond', hint: 'Out from a center in a diamond' },
  { id: 'mesh', name: 'Mesh', hint: 'A grid of color points that bend the flow' },
  { id: 'freeform', name: 'Freeform', hint: 'Free color points, each color exact where it sits' },
  { id: 'aurora', name: 'Aurora', hint: 'Glowing waved curtains over a night sky' },
  { id: 'diffusion', name: 'Diffusion', hint: 'Soft glows that melt into each other' },
  { id: 'repeating', name: 'Repeating', hint: 'The line is one period, repeated' },
  { id: 'stacked', name: 'Stacked', hint: 'Several gradients on top of each other' },
  { id: 'hardstop', name: 'Hard-stop', hint: 'Bands of solid color, no blending' },
  { id: 'duotone', name: 'Duotone', hint: 'Two colors with a movable middle and sharpness' },
  { id: 'grainy', name: 'Grainy', hint: 'A gradient with film grain' },
];
export const POINT_KINDS = new Set<GradKind>(['freeform', 'diffusion', 'aurora']);
export const kindOf = (p: Paint): GradKind | 'radial' | 'mesh' | null => (p.type === 'linear' ? p.kind ?? 'linear' : p.type === 'radial' ? 'radial' : p.type === 'mesh' ? 'mesh' : null);
/** Drawn here (not by the canvas' own gradients). */
export const isGradX = (p: Paint): p is LinearPaint & { kind: GradKind } => p.type === 'linear' && !!p.kind && p.kind !== 'linear';
export const isPointKind = (p: Paint): p is LinearPaint & { kind: GradKind; pts?: GradPoint[] } => p.type === 'linear' && !!p.kind && POINT_KINDS.has(p.kind);

// ───────────── colors ─────────────
const hex3 = (h: string): [number, number, number] => {
  let v = h.replace('#', '');
  if (v.length === 3 || v.length === 4) v = v.slice(0, 3).split('').map((c) => c + c).join('');
  const n = parseInt(v.slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const sorted = (s: GradientStop[]) => [...s].sort((a, b) => a.offset - b.offset);

/** 256 entries of r, g, b, a (0…255, straight alpha) along the stops; `hard`: bands. */
function lut(stops: GradientStop[], hard = false): Float32Array {
  const s = sorted(stops), out = new Float32Array(256 * 4);
  if (!s.length) return out;
  const cols = s.map((x) => [...hex3(x.color), x.alpha * 255]);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let c: number[];
    if (t <= s[0].offset) c = cols[0];
    else if (t >= s[s.length - 1].offset) c = cols[s.length - 1];
    else {
      let k = 1; while (k < s.length - 1 && s[k].offset < t) k++;
      // Hard stops: each color holds up to halfway to the next stop (so every stop shows as a band).
      if (hard) c = t < (s[k - 1].offset + s[k].offset) / 2 ? cols[k - 1] : cols[k];
      else { const a = s[k - 1].offset, b = s[k].offset, u = b > a ? (t - a) / (b - a) : 1; c = cols[k - 1].map((v, j) => v + (cols[k][j] - v) * u); }
    }
    out.set(c, i * 4);
  }
  return out;
}

/** A small seeded hash → 0…1 per pixel (grain that stays put while you edit). */
const hash = (x: number, y: number, s: number) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 2246822519); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const fract = (v: number) => v - Math.floor(v);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Where along the gradient (0…1) a local point is, for the line kinds. */
function lineT(p: LinearPaint | GradLayer, kind: GradKind, ext: LinearPaint) {
  const dx = p.x2 - p.x1, dy = p.y2 - p.y1, L2 = dx * dx + dy * dy || 1, L = Math.sqrt(L2);
  return (x: number, y: number) => {
    const ox = x - p.x1, oy = y - p.y1, u = (ox * dx + oy * dy) / L2;
    switch (kind) {
      case 'reflected': return clamp01(Math.abs(u));
      case 'repeating': return ext.mirror ? 1 - Math.abs(1 - 2 * fract(u * 0.5)) : fract(u);
      case 'conic': {
        const a = Math.atan2(oy, ox) - Math.atan2(dy, dx);
        return fract(a / (2 * Math.PI));
      }
      case 'diamond': {
        const v = (ox * -dy + oy * dx) / L2, r = Math.max(0.05, ext.ratio ?? 1);
        return clamp01(Math.abs(u) + Math.abs(v) / r);
      }
      default: { void L; return clamp01(u); }
    }
  };
}

/** One local point's color (r, g, b, a 0…255) for any kind, made once per paint. */
export function sampler(p: LinearPaint): (x: number, y: number, px: number, py: number) => [number, number, number, number] {
  const kind = p.kind ?? 'linear';
  if (POINT_KINDS.has(kind)) return pointSampler(p);
  const out: [number, number, number, number] = [0, 0, 0, 0];
  const at = (tab: Float32Array, t: number, o: [number, number, number, number]) => { const i = Math.round(clamp01(t) * 255) * 4; o[0] = tab[i]; o[1] = tab[i + 1]; o[2] = tab[i + 2]; o[3] = tab[i + 3]; return o; };
  if (kind === 'duotone') {
    const s = sorted(p.stops), a = s[0] ?? { color: '#000000', alpha: 1 }, b = s[s.length - 1] ?? a;
    const tab = lut([{ offset: 0, color: a.color, alpha: a.alpha }, { offset: 1, color: b.color, alpha: b.alpha }]);
    const mid = clamp01(p.mid ?? 0.5), w = Math.max(0.002, 1 - clamp01(p.sharp ?? 0.3)), T = lineT(p, 'linear', p);
    return (x, y) => { const t = T(x, y), k = clamp01((t - mid) / w + 0.5); return at(tab, k * k * (3 - 2 * k), out); };
  }
  const tab = lut(kind === 'hardstop' ? p.stops : easedStops(p.stops, p.smooth), kind === 'hardstop'), T = lineT(p, kind === 'grainy' || kind === 'hardstop' || kind === 'stacked' ? 'linear' : kind, p);
  if (kind === 'grainy') {
    const g = clamp01(p.grain ?? 0.18), seed = p.seed ?? 7;
    return (x, y, px, py) => {
      const n = hash(px, py, seed) - 0.5;
      at(tab, T(x, y) + n * g * 0.35, out);
      const lum = n * g * 70;
      out[0] += lum; out[1] += lum; out[2] += lum;
      return out;
    };
  }
  if (kind === 'stacked') {
    const extra = (p.layers ?? []).map((L) => ({ tab: lut(easedStops(L.stops, L.smooth)), T: lineT(L, 'linear', p), op: L.opacity ?? 1 }));
    const tmp: [number, number, number, number] = [0, 0, 0, 0];
    return (x, y) => {
      at(tab, T(x, y), out);
      // Each layer over the ones below (straight-alpha "over").
      for (const L of extra) {
        at(L.tab, L.T(x, y), tmp);
        const sa = (tmp[3] / 255) * L.op, da = out[3] / 255, oa = sa + da * (1 - sa);
        if (oa <= 0) continue;
        for (let k = 0; k < 3; k++) out[k] = (tmp[k] * sa + out[k] * da * (1 - sa)) / oa;
        out[3] = oa * 255;
      }
      return out;
    };
  }
  return (x, y) => at(tab, T(x, y), out);
}

function pointSampler(p: LinearPaint): (x: number, y: number) => [number, number, number, number] {
  const kind = p.kind!, pts = (p.pts ?? []).map((q) => ({ ...q, c: hex3(q.color) }));
  const out: [number, number, number, number] = [0, 0, 0, 0];
  const size = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 100;
  if (!pts.length) return () => { out[0] = out[1] = out[2] = out[3] = 0; return out; };
  if (kind === 'freeform') {
    // Shepard blending: weight 1 / distance^spread, so each point's color is exact on it.
    const pw = Math.max(0.5, p.spread ?? 2.2) / 2;
    return (x, y) => {
      let r = 0, g = 0, b = 0, a = 0, ws = 0;
      for (const q of pts) {
        const d2 = (x - q.x) ** 2 + (y - q.y) ** 2;
        if (d2 < 1e-6) { out[0] = q.c[0]; out[1] = q.c[1]; out[2] = q.c[2]; out[3] = q.alpha * 255; return out; }
        const w = 1 / Math.pow(d2, pw);
        r += q.c[0] * w; g += q.c[1] * w; b += q.c[2] * w; a += q.alpha * w; ws += w;
      }
      out[0] = r / ws; out[1] = g / ws; out[2] = b / ws; out[3] = (a / ws) * 255;
      return out;
    };
  }
  const sky = sorted(p.stops)[0] ?? { color: '#000000', alpha: 1 }, sk = hex3(sky.color);
  if (kind === 'diffusion') {
    // Soft glows melted together: each weight falls off gently with distance measured in its own reach (a wide
    // reach spreads its color far), so the colors mix broadly with no hard seams anywhere.
    return (x, y) => {
      let r = 0, g = 0, b = 0, a = 0, ws = 0;
      for (const q of pts) {
        const R = q.r ?? size * 0.45, d2 = ((x - q.x) ** 2 + (y - q.y) ** 2) / (R * R);
        const w = 1 / ((0.35 + d2) * (0.35 + d2));
        r += q.c[0] * w; g += q.c[1] * w; b += q.c[2] * w; a += q.alpha * w; ws += w;
      }
      out[0] = r / ws; out[1] = g / ws; out[2] = b / ws; out[3] = (a / ws) * 255;
      return out;
    };
  }
  // Aurora: each point a curtain (wide, short), waved along its length, added as light over the sky.
  const wave = p.spread ?? 1, seed = p.seed ?? 3;
  return (x, y) => {
    let r = sk[0], g = sk[1], b = sk[2];
    pts.forEach((q, i) => {
      const R = q.r ?? size * 0.35, ph = seed * 1.7 + i * 2.3;
      const wy = y + Math.sin((x / R) * 2.2 + ph) * R * 0.28 * wave + Math.sin((x / R) * 5.1 + ph * 1.9) * R * 0.08 * wave;
      const dx = (x - q.x) / (R * 1.9), dy = (wy - q.y) / (R * 0.42);
      // Curtains fade upward more slowly than downward (rays hanging down from a bright lower edge).
      const up = dy < 0 ? dy * 0.55 : dy * 1.4;
      const k = Math.exp(-(dx * dx + up * up)) * q.alpha;
      r += q.c[0] * k; g += q.c[1] * k; b += q.c[2] * k;
    });
    out[0] = Math.min(255, r); out[1] = Math.min(255, g); out[2] = Math.min(255, b); out[3] = sky.alpha * 255;
    return out;
  };
}

// ───────────── pictures ─────────────
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
const cache = new Map<string, AnyCanvas>();
const make = (w: number, h: number): AnyCanvas | null => (typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : null);

/** The area a picture covers: the bounds plus a margin (strokes and soft edges reach past them). */
export function gradxBox(b: { x: number; y: number; w: number; h: number }) {
  const m = Math.max(b.w, b.h) * 0.15 + 2;
  return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
}

/** RGBA pixels of the paint over `box` (local units), `W` × `H`. */
export function gradxPixels(p: LinearPaint, box: { x: number; y: number; w: number; h: number }, W: number, H: number): ImageData['data'] {
  const f = sampler(p), px = new Uint8ClampedArray(W * H * 4);
  const sx = box.w / W, sy = box.h / H;
  for (let j = 0, i = 0; j < H; j++) {
    const y = box.y + (j + 0.5) * sy;
    for (let k = 0; k < W; k++, i += 4) {
      const c = f(box.x + (k + 0.5) * sx, y, k, j);
      px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = c[3];
    }
  }
  return px;
}

/** The paint as a picture of W × H over `box`, cached until it changes. */
export function gradxCanvas(p: LinearPaint, box: { x: number; y: number; w: number; h: number }, W: number, H: number): AnyCanvas | null {
  const key = `${W}x${H}|${box.x.toFixed(2)},${box.y.toFixed(2)},${box.w.toFixed(2)},${box.h.toFixed(2)}|${JSON.stringify(p)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const c = make(W, H), x = c?.getContext('2d') as CanvasRenderingContext2D | null;
  if (!c || !x || typeof ImageData === 'undefined') return null;
  x.putImageData(new ImageData(gradxPixels(p, box, W, H), W, H), 0, 0);
  if (cache.size > 48) cache.clear();
  cache.set(key, c);
  return c;
}

/** CSS for chips and color boxes (close enough to tell the kinds apart). */
export function gradxCss(p: LinearPaint): string {
  if (p.smooth && p.kind !== 'hardstop') p = { ...p, stops: easedStops(p.stops, p.smooth) };
  const rgba = (c: string, a: number) => { const [r, g, b] = hex3(c); return `rgba(${r},${g},${b},${a})`; };
  const st = (s: GradientStop[], hard = false) => sorted(s).map((x, i, all) => (hard && i ? `${rgba(all[i - 1].color, all[i - 1].alpha)} ${Math.round(x.offset * 100)}%, ` : '') + `${rgba(x.color, x.alpha)} ${Math.round(x.offset * 100)}%`).join(',');
  switch (p.kind) {
    case 'conic': return `conic-gradient(from 90deg,${st(p.stops)})`;
    case 'reflected': return `linear-gradient(90deg,${st(sorted(p.stops).map((x) => ({ ...x, offset: 0.5 - x.offset / 2 })))},${st(sorted(p.stops).map((x) => ({ ...x, offset: 0.5 + x.offset / 2 })))})`;
    case 'repeating': return `repeating-linear-gradient(90deg,${sorted(p.stops).map((x) => `${rgba(x.color, x.alpha)} ${Math.round(x.offset * 25)}%`).join(',')})`;
    case 'hardstop': return `linear-gradient(90deg,${st(p.stops, true)})`;
    case 'diamond': return `radial-gradient(closest-side,${st(p.stops)})`;
    case 'freeform': case 'diffusion': case 'aurora': {
      const pts = p.pts ?? [];
      const sky = sorted(p.stops)[0];
      return [...pts.map((q, i) => `radial-gradient(circle at ${20 + ((i * 37) % 60)}% ${25 + ((i * 53) % 50)}%, ${rgba(q.color, q.alpha)}, transparent 60%)`), p.kind === 'aurora' && sky ? rgba(sky.color, sky.alpha) : rgba(pts[0]?.color ?? '#808080', 1)].join(',');
    }
    default: return `linear-gradient(90deg,${st(p.stops)})`;
  }
}

/** Every color in the paint (find / replace, recolor). */
export function gradxColors(p: LinearPaint): string[] {
  return [...p.stops.map((s) => s.color), ...(p.pts ?? []).map((q) => q.color), ...(p.layers ?? []).flatMap((L) => L.stops.map((s) => s.color))];
}
/** The paint with every color through `f`. */
export function gradxMap(p: LinearPaint, f: (c: string) => string): LinearPaint {
  return { ...p, stops: p.stops.map((s) => ({ ...s, color: f(s.color) })), ...(p.pts ? { pts: p.pts.map((q) => ({ ...q, color: f(q.color) })) } : {}), ...(p.layers ? { layers: p.layers.map((L) => ({ ...L, stops: L.stops.map((s) => ({ ...s, color: f(s.color) })) })) } : {}) };
}

/**
 * Switch a gradient to another kind, laid over the bounds `b`. The colors carry over: stops become color points and
 * back. Radial and mesh are made by the callers (they are other paints).
 */
export function toKind(g: Extract<Paint, { type: 'linear' | 'radial' }>, kind: GradKind, b: { x: number; y: number; w: number; h: number }): LinearPaint {
  const stops = g.stops.length ? g.stops : [{ offset: 0, color: '#000000', alpha: 1 }, { offset: 1, color: '#ffffff', alpha: 1 }];
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, R = Math.max(b.w, b.h) / 2 || 50;
  const keep = g.type === 'linear' ? g : null;
  const base: LinearPaint = { type: 'linear', x1: b.x, y1: cy, x2: b.x + b.w, y2: cy, stops, ...(g.opacity !== undefined ? { opacity: g.opacity } : {}), ...(g.smooth ? { smooth: g.smooth } : {}) };
  // A line kind coming from another line kind keeps its line.
  const line = keep && !POINT_KINDS.has(keep.kind ?? 'linear') ? { x1: keep.x1, y1: keep.y1, x2: keep.x2, y2: keep.y2 } : null;
  const centered = { x1: cx, y1: cy, x2: cx + R, y2: cy };
  const src: GradPoint[] = keep?.pts?.length ? keep.pts : [];
  const ptsFromStops = (n: number): GradPoint[] => {
    // Around the middle, colors from the stops in order.
    const s = sorted(stops);
    const N = Math.max(3, Math.min(n, 6));
    return Array.from({ length: N }, (_, i) => {
      const st = s[Math.round((i / Math.max(1, N - 1)) * (s.length - 1))];
      const a = (i / N) * Math.PI * 2 - Math.PI / 2;
      return { x: cx + Math.cos(a) * b.w * 0.3, y: cy + Math.sin(a) * b.h * 0.3, color: st.color, alpha: st.alpha };
    });
  };
  switch (kind) {
    case 'linear': return { ...base, ...(line ?? {}) };
    case 'conic': case 'diamond': return { ...base, ...(line && keep?.kind && ['conic', 'diamond'].includes(keep.kind) ? line : centered), kind, ...(kind === 'diamond' ? { ratio: keep?.ratio ?? 1 } : {}) };
    case 'reflected': return { ...base, ...(line && keep?.kind === 'reflected' ? line : { x1: cx, y1: cy, x2: b.x + b.w, y2: cy }), kind };
    case 'repeating': return { ...base, ...(line && keep?.kind === 'repeating' ? line : { x1: b.x, y1: cy, x2: b.x + b.w / 4, y2: cy }), kind, mirror: keep?.mirror };
    case 'hardstop': return { ...base, ...(line ?? {}), kind };
    case 'duotone': return { ...base, ...(line ?? {}), kind, mid: keep?.mid ?? 0.5, sharp: keep?.sharp ?? 0.3 };
    case 'grainy': return { ...base, ...(line ?? {}), kind, grain: keep?.grain ?? 0.18 };
    case 'stacked': return { ...base, ...(line ?? {}), kind, layers: keep?.layers?.length ? keep.layers : [{ x1: cx, y1: b.y, x2: cx, y2: b.y + b.h, stops: [{ offset: 0, color: '#ffffff', alpha: 0.65 }, { offset: 1, color: '#ffffff', alpha: 0 }] }] };
    case 'freeform': return { ...base, kind, pts: src.length ? src : ptsFromStops(stops.length + 1), spread: keep?.spread ?? 2.2 };
    case 'diffusion': return { ...base, kind, pts: (src.length ? src : ptsFromStops(stops.length + 1)).map((q) => ({ ...q, r: q.r ?? R * 0.7 })) };
    case 'aurora': {
      const s = sorted(stops);
      const night = s.find((x) => { const [r, gg, bb] = hex3(x.color); return r + gg + bb < 200; }) ?? { offset: 0, color: '#06101f', alpha: 1 };
      const auroraPts: GradPoint[] = src.length ? src.map((q) => ({ ...q, r: q.r ?? R * 0.7 })) : [
        { x: b.x + b.w * 0.3, y: b.y + b.h * 0.42, color: '#36f1a5', alpha: 1, r: R * 0.65 },
        { x: b.x + b.w * 0.68, y: b.y + b.h * 0.5, color: '#4d7cff', alpha: 0.9, r: R * 0.6 },
        { x: b.x + b.w * 0.5, y: b.y + b.h * 0.3, color: '#c04dff', alpha: 0.7, r: R * 0.55 },
      ];
      return { ...base, kind, stops: [{ offset: 0, color: night.color, alpha: night.alpha }, { offset: 1, color: night.color, alpha: night.alpha }], pts: auroraPts, spread: keep?.spread ?? 1, seed: keep?.seed ?? 3 };
    }
  }
}

/** The colors of a point gradient as stops (to go back to a line kind or radial). */
export function stopsOfPoints(p: LinearPaint): GradientStop[] {
  const pts = p.pts ?? [];
  if (pts.length < 2) return p.stops;
  return pts.map((q, i) => ({ offset: i / (pts.length - 1), color: q.color, alpha: q.alpha }));
}
