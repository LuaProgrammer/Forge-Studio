import type { GradientStop, ImagePaint, MeshPaint, Paint, PatternPaint, Style } from '../model/types';
import { strokeUnder } from '../model/paintorder';
import { meshPreview, rasterMesh } from '../paint/mesh';
import { gradxBox, gradxCanvas, gradxColors, gradxCss, isGradX, type LinearPaint } from '../paint/gradx';
import { easedStops } from '../paint/gradops';
import { patternCell, patternPlacement } from '../paint/patterns';
import { applyFx, blurPx, fxActive, pixelate, pixelBlock } from '../paint/imagefx';

export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '').trim();
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  const v = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(v)) return [0, 0, 0];
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
export const rgbToHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
export function rgba(hex: string, alpha: number) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${Math.max(0, Math.min(1, alpha))})`;
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type Box = { x: number; y: number; w: number; h: number };

/** What a paint needs besides itself: the object's local bounds (pattern / image placement) and the document's pictures. */
export interface PaintEnv {
  bounds?: Box | null;
  assets?: Record<string, string>;
}

// Pictures load asynchronously: whoever draws registers here and redraws when one is ready.
const readyHooks = new Set<() => void>();
/** Call `fn` whenever a pattern tile or image fill finishes loading (renderers redraw). Returns an unsubscribe. */
export function onPaintReady(fn: () => void) { readyHooks.add(fn); return () => readyHooks.delete(fn); }
const ready = () => readyHooks.forEach((f) => f());

/** The paint's own opacity (gradients, patterns and images; solid colors keep theirs in `alpha`). */
export const paintOpacity = (p: Paint) => (p.type === 'none' || p.type === 'solid' ? 1 : Math.max(0, Math.min(1, p.opacity ?? 1)));

/** Canvas fill/stroke style for a paint, in the current (local) coordinate system. */
export function paintStyle(ctx: Ctx, p: Paint, env: PaintEnv = {}): string | CanvasGradient | CanvasPattern | null {
  switch (p.type) {
    case 'none': return null;
    case 'solid': return rgba(p.color, p.alpha);
    case 'linear': {
      if (isGradX(p)) return gradxStyle(ctx, p, env.bounds ?? { x: 0, y: 0, w: 100, h: 100 });
      const g = ctx.createLinearGradient(p.x1, p.y1, p.x2, p.y2);
      for (const s of smoothStops(easedStops(p.stops, p.smooth), deviceLength(ctx, p.x2 - p.x1, p.y2 - p.y1))) g.addColorStop(s.offset, rgba(s.color, s.alpha));
      return g;
    }
    case 'radial': {
      const g = ctx.createRadialGradient(p.fx, p.fy, 0, p.cx, p.cy, Math.max(0.0001, p.r));
      for (const s of smoothStops(easedStops(p.stops, p.smooth), deviceLength(ctx, p.r, 0))) g.addColorStop(s.offset, rgba(s.color, s.alpha));
      return g;
    }
    case 'pattern': return patternStyle(ctx, p, env.bounds ?? { x: 0, y: 0, w: p.w, h: p.h });
    case 'image': return imageStyle(ctx, p, env.bounds ?? { x: 0, y: 0, w: 100, h: 100 }, env.assets ?? {});
    case 'mesh': return meshStyle(ctx, p, env.bounds ?? { x: 0, y: 0, w: 100, h: 100 });
  }
}

// ───────────── mesh gradients ─────────────
const meshCache = new Map<string, HTMLCanvasElement | OffscreenCanvas>();
/** The mesh drawn into a picture of W × H pixels (cached: a mesh only changes when it is edited). */
export function meshCanvas(p: MeshPaint, W: number, H: number): HTMLCanvasElement | OffscreenCanvas | null {
  const key = `${W}x${H}|${p.rows}|${p.cols}|${p.pts.join(';')}|${p.colors.join()}|${p.alphas.join()}`;
  const hit = meshCache.get(key);
  if (hit) return hit;
  const c = makeCanvas(W, H);
  const x = c?.getContext('2d') as Ctx | null;
  if (!c || !x || typeof ImageData === 'undefined') return null;
  x.putImageData(new ImageData(rasterMesh(p, W, H) as ImageData['data'], W, H), 0, 0);
  if (meshCache.size > 32) meshCache.clear();
  meshCache.set(key, c);
  return c;
}
function meshStyle(ctx: Ctx, p: MeshPaint, b: Box) {
  // Resolution: about one pixel per device pixel, at most 512 on a side (the colors are smooth, so it's plenty).
  const k = Math.min(deviceScale(ctx), 4);
  const W = Math.max(2, Math.min(512, Math.round(b.w * k))), H = Math.max(2, Math.min(512, Math.round(b.h * k)));
  const c = meshCanvas(p, W, H);
  if (!c) return null;
  const pat = ctx.createPattern(c as CanvasImageSource, 'no-repeat');
  if (!pat) return null;
  if (typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix([b.w / W, 0, 0, b.h / H, b.x, b.y]));
  return pat;
}

function gradxStyle(ctx: Ctx, p: LinearPaint, b: Box) {
  // About one pixel per device pixel, at most 640 on a side (grain wants detail, the rest is smooth).
  const box = gradxBox(b), k = Math.min(deviceScale(ctx), 4), cap = p.kind === 'grainy' || p.kind === 'hardstop' ? 900 : 640;
  const W = Math.max(2, Math.min(cap, Math.round(box.w * k))), H = Math.max(2, Math.min(cap, Math.round(box.h * k)));
  const c = gradxCanvas(p, box, W, H);
  if (!c) return null;
  const pat = ctx.createPattern(c as CanvasImageSource, 'no-repeat');
  if (!pat) return null;
  if (typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix([box.w / W, 0, 0, box.h / H, box.x, box.y]));
  return pat;
}

/** How long a local vector is on the screen (device pixels), for the current transform. */
function deviceLength(ctx: Ctx, dx: number, dy: number) {
  try { const m = ctx.getTransform(); return Math.hypot(m.a * dx + m.c * dy, m.b * dx + m.d * dy); } catch { return Math.hypot(dx, dy); }
}
/**
 * Stops at the same place make a hard edge, and canvases don't smooth gradient edges: zoomed in, a turned hard edge
 * shows stair steps. Stops that share a spot are spread over one screen pixel, which smooths the edge and is still
 * as sharp as the screen can show.
 */
export function smoothStops(stops: GradientStop[], lengthPx: number): GradientStop[] {
  const s = stops.map((x) => ({ ...x, offset: Math.max(0, Math.min(1, x.offset)) })).sort((a, b) => a.offset - b.offset);
  if (!(lengthPx > 1)) return s;
  const eps = 1 / lengthPx;
  for (let i = 0; i < s.length;) {
    let j = i; while (j + 1 < s.length && s[j + 1].offset - s[i].offset < 1e-9) j++;
    if (j > i) {
      const span = (j - i) * eps, start = Math.max(0, Math.min(1 - span, s[i].offset - span / 2));
      for (let k = i; k <= j; k++) s[k].offset = start + (k - i) * eps;
    }
    i = j + 1;
  }
  for (let i = 1; i < s.length; i++) if (s[i].offset < s[i - 1].offset) s[i].offset = s[i - 1].offset;
  return s;
}

// ───────────── pattern tiles ─────────────
const svgImages = new Map<string, HTMLImageElement | 'loading' | 'bad'>();
function svgImage(svg: string): HTMLImageElement | null {
  const got = svgImages.get(svg);
  if (got === 'loading' || got === 'bad') return null;
  if (got) return got;
  if (typeof Image === 'undefined') return null;
  svgImages.set(svg, 'loading');
  const img = new Image();
  img.onload = () => { svgImages.set(svg, img); ready(); };
  img.onerror = () => svgImages.set(svg, 'bad');
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return null;
}
const tileCache = new Map<string, HTMLCanvasElement | OffscreenCanvas>();
function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  if (typeof document !== 'undefined') return Object.assign(document.createElement('canvas'), { width: w, height: h });
  return null;
}
/** Device pixels per local unit for the context's current transform (power of two, so tiles cache well). */
function deviceScale(ctx: Ctx) {
  try { const m = ctx.getTransform(); const s = Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)) || 1; return 2 ** Math.round(Math.log2(s)); } catch { return 1; }
}

/** The repeating cell of a pattern drawn at `k` pixels per unit: one tile plus its gaps (two rows / columns when shifted). */
export function patternTile(p: PatternPaint, k: number) {
  const img = svgImage(p.svg);
  if (!img) return null;
  const { tw, th, cw, ch } = patternCell(p);
  const cap = 2048 / Math.max(cw * (p.tile === 'column' ? 2 : 1), ch * (p.tile === 'brick' ? 2 : 1), 1e-6);
  k = Math.min(k, cap);
  const key = `${p.svg.length}|${hash(p.svg)}|${p.tile}|${tw}|${th}|${cw}|${ch}|${k}`;
  let c = tileCache.get(key);
  if (c) return { canvas: c, k };
  const W = Math.max(1, Math.round(cw * k * (p.tile === 'column' ? 2 : 1))), H = Math.max(1, Math.round(ch * k * (p.tile === 'brick' ? 2 : 1)));
  c = makeCanvas(W, H) ?? undefined;
  if (!c) return null;
  const x = c.getContext('2d') as Ctx | null;
  if (!x) return null;
  const dw = tw * k, dh = th * k, cwk = cw * k, chk = ch * k;
  x.drawImage(img, 0, 0, dw, dh);
  if (p.tile === 'brick') { x.drawImage(img, cwk / 2, chk, dw, dh); x.drawImage(img, cwk / 2 - cwk, chk, dw, dh); }
  if (p.tile === 'column') { x.drawImage(img, cwk, chk / 2, dw, dh); x.drawImage(img, cwk, chk / 2 - chk, dw, dh); }
  if (tileCache.size > 64) tileCache.clear();
  tileCache.set(key, c);
  return { canvas: c, k };
}
function patternStyle(ctx: Ctx, p: PatternPaint, b: Box) {
  const t = patternTile(p, deviceScale(ctx) * 2);
  if (!t) return null;
  const pat = ctx.createPattern(t.canvas as CanvasImageSource, 'repeat');
  if (!pat) return null;
  const o = patternPlacement(p, b), c = Math.cos(o.angle) / t.k, s = Math.sin(o.angle) / t.k;
  if (typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix([c, s, -s, c, o.x, o.y]));
  return pat;
}

// ───────────── image fills ─────────────
const rawImages = new Map<string, HTMLImageElement | 'loading' | 'bad'>();
/** A loaded picture for a data URL (null while it loads). */
export function loadedImage(src: string): HTMLImageElement | null {
  const got = rawImages.get(src);
  if (got === 'loading' || got === 'bad') return null;
  if (got) return got;
  if (typeof Image === 'undefined' || !src) return null;
  rawImages.set(src, 'loading');
  const img = new Image();
  img.onload = () => { rawImages.set(src, img); ready(); };
  img.onerror = () => rawImages.set(src, 'bad');
  img.src = src;
  return null;
}
const fxCache = new Map<string, { canvas: HTMLCanvasElement | OffscreenCanvas; r: number }>();
/** The largest side a picture fill keeps, and how many pixels of them are held ready. The desktop app raises both. */
export const IMAGE_FILLS = { side: 2048, pixels: 24 * 2048 * 2048 };
/**
 * The picture as the fill uses it: cropped, adjusted and at most `IMAGE_FILLS.side` px on a side. `r` = processed pixels per source
 * pixel (Tile keeps the picture's natural size).
 */
export function processedImage(p: ImagePaint, assets: Record<string, string>) {
  const src = assets[p.asset];
  if (!src) return null;
  const img = loadedImage(src);
  if (!img) return null;
  const key = `${p.asset}|${JSON.stringify(p.crop)}|${JSON.stringify(p.fx)}`;
  const hit = fxCache.get(key);
  if (hit) return hit;
  const iw = img.naturalWidth, ih = img.naturalHeight;
  const sx = p.crop.x * iw, sy = p.crop.y * ih, sw = Math.max(1, p.crop.w * iw), sh = Math.max(1, p.crop.h * ih);
  const r = Math.min(1, IMAGE_FILLS.side / Math.max(sw, sh));
  const W = Math.max(1, Math.round(sw * r)), H = Math.max(1, Math.round(sh * r));
  const c = makeCanvas(W, H);
  const x = c?.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings) as Ctx | null;
  if (!c || !x) return null;
  const fx = p.fx ?? {};
  if (fx.blur) x.filter = `blur(${blurPx(fx.blur, Math.max(W, H)).toFixed(2)}px)`;
  x.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  x.filter = 'none';
  if (fxActive({ ...fx, blur: 0 })) {
    const d = x.getImageData(0, 0, W, H);
    if (fx.pixelate) pixelate(d.data, W, H, pixelBlock(fx.pixelate, Math.max(W, H)));
    applyFx(d.data, W, H, fx);
    x.putImageData(d, 0, 0);
  }
  // Oldest out first, until the new one fits.
  let held = W * H;
  for (const c of fxCache.values()) held += c.canvas.width * c.canvas.height;
  for (const [k, c] of fxCache) { if (held <= IMAGE_FILLS.pixels) break; held -= c.canvas.width * c.canvas.height; fxCache.delete(k); }
  const out = { canvas: c, r };
  fxCache.set(key, out);
  return out;
}
/** Where the processed picture lands in the bounds: [scaleX, scaleY, x, y] for one processed pixel, and whether it repeats. */
export function imagePlacement(p: ImagePaint, b: Box, W: number, H: number, r: number) {
  if (p.mode === 'tile') { const s = (p.scale / 100) / r; return { m: [s, s, b.x, b.y] as const, repeat: true }; }
  if (p.mode === 'crop') return { m: [b.w / W, b.h / H, b.x, b.y] as const, repeat: false };
  const s = p.mode === 'fill' ? Math.max(b.w / W, b.h / H) : Math.min(b.w / W, b.h / H);
  return { m: [s, s, b.x + (b.w - W * s) / 2, b.y + (b.h - H * s) / 2] as const, repeat: false };
}
function imageStyle(ctx: Ctx, p: ImagePaint, b: Box, assets: Record<string, string>) {
  const pic = processedImage(p, assets);
  if (!pic) return null;
  const { width: W, height: H } = pic.canvas;
  const pl = imagePlacement(p, b, W, H, pic.r);
  const pat = ctx.createPattern(pic.canvas as CanvasImageSource, pl.repeat ? 'repeat' : 'no-repeat');
  if (!pat) return null;
  const [a, d, e, f] = pl.m;
  if (typeof DOMMatrix !== 'undefined') pat.setTransform(new DOMMatrix([a, 0, 0, d, e, f]));
  return pat;
}

function hash(s: string) { let x = 2166136261; for (let i = 0; i < s.length; i++) { x ^= s.charCodeAt(i); x = Math.imul(x, 16777619); } return (x >>> 0).toString(36); }

/** Approximate CSS background for previews/swatches. */
export function paintPreview(p: Paint): string {
  if (p.type === 'none') return 'transparent';
  if (p.type === 'solid') return rgba(p.color, p.alpha);
  if (p.type === 'pattern') return `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(p.svg)}") 0 0 / ${Math.max(4, Math.min(16, p.w / 2))}px auto`;
  if (p.type === 'image') return p.thumb ? `url("${p.thumb}") center / cover no-repeat` : '#777';
  if (p.type === 'mesh') return meshPreview(p);
  if (isGradX(p)) return gradxCss(p);
  const stops = easedStops(p.stops, p.smooth).map((s) => `${rgba(s.color, s.alpha)} ${Math.round(s.offset * 1000) / 10}%`).join(',');
  return p.type === 'linear' ? `linear-gradient(90deg,${stops})` : `radial-gradient(circle,${stops})`;
}

/** One representative color of any paint (markers, previews): the color, the first stop, a preset's ink. */
export function paintColor(p: Paint): string {
  if (p.type === 'solid') return p.color;
  if (p.type === 'linear' && p.pts?.length && isGradX(p)) return p.pts[0].color;
  if (p.type === 'linear' || p.type === 'radial') return p.stops[0]?.color ?? '#000000';
  if (p.type === 'pattern') return p.preset?.fg ?? '#808080';
  if (p.type === 'mesh') return p.colors[0] ?? '#808080';
  return '#808080';
}
/** The editable colors of a paint (Find / Replace): solid color, gradient stops. */
export const paintColors = (p: Paint): string[] => (p.type === 'solid' ? [p.color] : isGradX(p) ? gradxColors(p) : p.type === 'linear' || p.type === 'radial' ? p.stops.map((s) => s.color) : p.type === 'mesh' ? [...p.colors] : []);

/** True for paints made of several colors (anything but none / solid). */
export const isMultiPaint = (p: Paint) => p.type !== 'none' && p.type !== 'solid';

/** Parse any CSS color string (hex, rgb(), named) → hex + alpha. */
export function parseColor(input: string): { color: string; alpha: number } | null {
  const s = input.trim().toLowerCase();
  if (!s || s === 'none' || s === 'transparent') return null;
  let m = s.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    const h = m[1];
    if (h.length === 4) return { color: '#' + h.slice(0, 3).split('').map((c) => c + c).join(''), alpha: parseInt(h[3] + h[3], 16) / 255 };
    if (h.length === 8) return { color: '#' + h.slice(0, 6), alpha: parseInt(h.slice(6), 16) / 255 };
    return { color: rgbToHex(...hexToRgb(h)), alpha: 1 };
  }
  m = s.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const parts = m[1].split(/[\s,/]+/).filter(Boolean);
    const ch = (v: string) => (v.endsWith('%') ? (parseFloat(v) / 100) * 255 : parseFloat(v));
    const a = parts[3] !== undefined ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
    return { color: rgbToHex(ch(parts[0]), ch(parts[1]), ch(parts[2])), alpha: a };
  }
  if (NAMED[s]) return { color: NAMED[s], alpha: 1 };
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas').getContext('2d');
    if (c) { c.fillStyle = '#010203'; c.fillStyle = s; if (c.fillStyle !== '#010203') return parseColor(String(c.fillStyle)); }
  }
  return null;
}

const NAMED: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff',
  gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080', lime: '#00ff00', navy: '#000080', silver: '#c0c0c0', maroon: '#800000', teal: '#008080', olive: '#808000',
};

/** Every stroke paint of a style, bottom to top: the main stroke, then the visible extra strokes (Figma's). */
export function strokePaints(st: Style): Paint[] {
  const out: Paint[] = [st.stroke];
  for (const x of st.strokes ?? []) if (!x.hidden && x.paint.type !== 'none') out.push(x.paint);
  return out;
}

/** Every fill paint of a style, bottom to top: the main fill, then the visible extra fills (Figma's). */
export function fillPaints(st: Style): Paint[] {
  const out: Paint[] = [st.fill];
  for (const x of st.fills ?? []) if (!x.hidden && x.paint.type !== 'none') out.push(x.paint);
  return out;
}

/** A fill or stroke as drawn: its paint and its own effects. */
export interface PaintLayer {
  paint: Paint; fx?: import('../paint/paintfx').PaintFx[];
  /** A stroke's settings: its own, or the object's. */
  width?: number; align?: 'center' | 'inside' | 'outside'; cap?: CanvasLineCap; join?: CanvasLineJoin; miter?: number; under?: boolean; main?: boolean;
}
/** Every fill, bottom to top (main first), with its effects; hidden ones and None are left out (the main one stays). */
export function fillLayers(st: Style): PaintLayer[] {
  return [{ paint: st.fill, fx: st.fillFx }, ...(st.fills ?? []).filter((x) => !x.hidden && x.paint.type !== 'none').map((x) => ({ paint: x.paint, fx: x.fx }))];
}
/** Every stroke, bottom to top, each with its settings filled in (an extra stroke's own, else the object's). */
export function strokeLayers(st: Style): PaintLayer[] {
  const base = { width: st.strokeWidth, align: st.strokeAlign ?? 'center', cap: st.lineCap, join: st.lineJoin, miter: st.miterLimit };
  return [{ paint: st.stroke, fx: st.strokeFx, ...base, under: strokeUnder(st.paintOrder), main: true },
    ...(st.strokes ?? []).filter((x) => !x.hidden && x.paint.type !== 'none').map((x) => ({ paint: x.paint, fx: x.fx, width: x.width ?? base.width, align: x.align ?? base.align, cap: x.cap ?? base.cap, join: x.join ?? base.join, miter: x.miter ?? base.miter, under: x.under ?? strokeUnder(st.paintOrder) }))];
}

