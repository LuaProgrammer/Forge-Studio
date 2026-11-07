// Layer content effects: filters on a layer's own paint or fill (not its mask), applied before it is blended in.
// Stored on the layer as plain data (cfx), so undo, duplicate, projects and smart materials carry them like other settings.
import { keepLevelsInput } from './levelshist';
import * as THREE from 'three';
import { Ch, Layer } from '../core/state';
import { RES } from '../core/core';
import { makeRT, pass, HF, RT } from '../gl/gpu';
import { matCfx } from '../gl/shaders';
import { fillRT } from './layers';
import { hexToRgb } from '../util';
import { runTileFx, type TileFx } from '../gl/tilefx';

export type CfxType = 'hsl' | 'levels' | 'bc' | 'blur' | 'sharpen' | 'warp' | 'invert' | 'tint' | 'highpass' | 'posterize' | 'edge' | 'emboss' | 'grain' | 'threshold' | 'pixelate' | 'bevel' | 'stylize' | 'transform' | 'slopeblur' | 'pertile' | 'grow' | 'mirror';
export interface ContentFx { id: number; type: CfxType; on: boolean; p: Record<string, any> }
export const CFX_LABEL: Record<CfxType, string> = { hsl: 'Hue / saturation', levels: 'Levels', bc: 'Brightness / contrast', blur: 'Blur', sharpen: 'Sharpen', warp: 'Warp', invert: 'Invert', tint: 'Tint', highpass: 'High pass', posterize: 'Posterize', edge: 'Edge detect', emboss: 'Emboss', grain: 'Grain', threshold: 'Threshold', pixelate: 'Pixelate', bevel: 'Bevel', stylize: 'Stylization', transform: 'Transform', slopeblur: 'Slope blur', pertile: 'Per-tile variation', grow: 'Grow / shrink', mirror: 'Mirror' };
export const CFX_ORDER: CfxType[] = ['hsl', 'levels', 'bc', 'blur', 'sharpen', 'highpass', 'warp', 'invert', 'posterize', 'threshold', 'edge', 'emboss', 'grain', 'pixelate', 'bevel', 'stylize', 'transform', 'slopeblur', 'pertile', 'grow', 'mirror'];
export const CFX_DEFAULTS: Record<CfxType, () => Record<string, any>> = {
  hsl: () => ({ hue: 0, sat: 1, light: 0 }),
  levels: () => ({ inLo: 0, inHi: 1, gamma: 1, outLo: 0, outHi: 1, ch: 'all' }),
  bc: () => ({ bright: 0, contrast: 1, ch: 'all' }),
  blur: () => ({ radius: 4, ch: 'all' }),
  sharpen: () => ({ amount: 1, radius: 1.5, ch: 'all' }),
  warp: () => ({ amount: 0.02, scale: 8, seed: 1, ch: 'all' }),
  invert: () => ({ amount: 1, ch: 'color' }),
  tint: () => ({ amount: 1, color: '#ffffff' }),
  highpass: () => ({ radius: 8, amount: 1, mono: true, ch: 'all' }),
  posterize: () => ({ steps: 4, ch: 'all' }),
  edge: () => ({ amount: 2, radius: 1, invert: false, ch: 'all' }),
  emboss: () => ({ amount: 1, angle: 45, dist: 1.5, ch: 'all' }),
  grain: () => ({ amount: 0.15, size: 1, seed: 1, color: false, ch: 'all' }),
  threshold: () => ({ level: 0.5, soft: 0.05, ch: 'all' }),
  pixelate: () => ({ size: 8, ch: 'all' }),
  bevel: () => ({ dist: 12, round: 0.5, outward: false, ch: 'all' }),
  stylize: () => ({ radius: 6, tones: 0, amount: 1, ch: 'all' }),
  transform: () => ({ ox: 0, oy: 0, rot: 0, scale: 1, tile: true, ch: 'all' }),
  slopeblur: () => ({ dist: 24, samples: 16, mode: 0, from: 0, scale: 4, seed: 1, ch: 'all' }),
  pertile: () => ({ level: 0.5, mode: 0, bright: 0.2, grad: 0, hue: 0, seed: 1, ch: 'all' }),
  grow: () => ({ level: 0.5, amount: 4, outline: false, width: 2, soft: 0.75, ch: 'all' }),
  mirror: () => ({ mode: 0, seg: 6, rot: 0, flip: false, ch: 'all' }),
};
let nextId = 1;
export function newCfx(type: CfxType): ContentFx { return { id: Date.now() % 1e9 + nextId++, type, on: true, p: CFX_DEFAULTS[type]() }; }

const reaches = (e: ContentFx, ch: Ch) => e.on && ch !== 'normal' && (e.type === 'hsl' || e.type === 'tint' ? ch === 'color' : (e.p.ch || 'all') === 'all' || e.p.ch === ch);
/** A paint or fill layer's Color settings: grayscale or tinted, then hue / saturation / value (identity by default). */
export interface LayerTone { mode: 'original' | 'gray' | 'tint'; tint: string; hue: number; sat: number; val: number }
export const TONE0: LayerTone = { mode: 'original', tint: '#ffffff', hue: 0, sat: 1, val: 0 };
export const toneOf = (L: Layer): LayerTone => ({ ...TONE0, ...((L as any).tone || {}) });
/** The Color settings as effects that run first (before the layer's own content effects). */
function toneFx(L: Layer): ContentFx[] {
  const t = (L as any).tone as LayerTone | undefined; if (!t) return [];
  const out: ContentFx[] = [];
  if (t.mode !== 'original') out.push({ id: -1, type: 'tint', on: true, p: { amount: 1, color: t.mode === 'gray' ? '#ffffff' : t.tint } });
  if (t.hue || t.sat !== 1 || t.val) out.push({ id: -2, type: 'hsl', on: true, p: { hue: t.hue / 360, sat: t.sat, light: t.val } });
  return out;
}
export const cfxOf = (L: Layer): ContentFx[] => [...toneFx(L), ...(((L as any).cfx as ContentFx[] | undefined) || [])];
/** Only the effects the user added (the Color settings are not in this list). */
export const userCfxOf = (L: Layer): ContentFx[] => ((L as any).cfx as ContentFx[] | undefined) || [];
export function hasCfx(L: Layer, ch: Ch) { return cfxOf(L).some((e) => reaches(e, ch)); }

const pools = new Map<number, RT[]>();
function rt(i: number, size = RES) {
  let pool = pools.get(size); if (!pool) pools.set(size, pool = []);
  if (!pool[i] || pool[i].width !== size) { pool[i]?.dispose(); pool[i] = makeRT(size, size, { type: HF }); } return pool[i];
}
/** Run the layer's content effects for one channel over `src`; returns the filtered texture (valid until the next call).
 *  `size` is the working resolution (the document's, or smaller for previews). */
export function applyCfx(L: Layer, ch: Ch, src: THREE.Texture, size = RES): THREE.Texture {
  const u = matCfx.uniforms; u.uTexel.value.set(1 / size, 1 / size);
  let cur = src; let k = 0;
  const step = () => { const t = rt(k % 2, size); k++; pass(matCfx, t); cur = t.texture; lastOut = cur; };
  for (const e of cfxOf(L)) {
    if (!reaches(e, ch)) continue;
    const p = e.p; u.uSrc.value = cur;
    switch (e.type) {
      case 'hsl': u.uKind.value = 0; u.uP.value.set(p.hue, p.sat, p.light, 0); step(); break;
      case 'levels': if (size === RES) keepLevelsInput(e, cur); u.uKind.value = 1; u.uP.value.set(p.inLo, p.inHi, p.gamma, 0); u.uQ.value.set(p.outLo, p.outHi, ({ rgb: 0, r: 1, g: 2, b: 3 } as Record<string, number>)[p.comp || 'rgb'] ?? 0, 0); step(); break;
      case 'bc': u.uKind.value = 6; u.uP.value.set(p.bright, p.contrast, 0, 0); step(); break;
      case 'blur': u.uKind.value = 2; u.uP.value.set(p.radius, 0, 0, 0); u.uDir.value.set(1 / size, 0); step(); u.uSrc.value = cur; u.uDir.value.set(0, 1 / size); step(); break;
      case 'sharpen': u.uKind.value = 3; u.uP.value.set(p.amount, p.radius, 0, 0); step(); break;
      case 'warp': u.uKind.value = 4; u.uP.value.set(p.amount, p.scale, p.seed, 0); step(); break;
      case 'invert': u.uKind.value = 5; u.uP.value.set(p.amount, 0, 0, 0); step(); break;
      case 'tint': { const [r, g, b] = hexToRgb(p.color || '#ffffff'); u.uKind.value = 7; u.uP.value.set(p.amount ?? 1, 0, 0, 0); u.uQ.value.set(r, g, b, 0); step(); break; }
      default: cur = runFilter(e.type, p, cur, size, step, ch === 'color'); break;
    }
  }
  // blur's second pass ping-pongs back into the first buffer; anything still pointing at the source is fine
  return cur;
}
/** Settings of the newer filters, for the layer-effect and mask-filter panels (sliders, or on/off when `toggle`). */
export interface FilterCtl { k: string; label: string; min?: number; max?: number; step?: number; fmt?: (v: number) => string; toggle?: boolean; title?: string;
  /** A choice (drop-down) instead of a slider. */
  opts?: { v: number; l: string }[];
  /** Shown only when this is true for the settings (the panel is drawn again when a choice changes). */
  show?: (p: Record<string, any>) => boolean }
const px = (v: number) => v.toFixed(1) + ' px';
export const FILTER_CTLS: Record<string, FilterCtl[]> = {
  highpass: [{ k: 'radius', label: 'Radius', min: 0.5, max: 64, step: 0.5, fmt: px, title: 'Detail larger than this is flattened to grey' }, { k: 'amount', label: 'Strength', min: 0.1, max: 8, step: 0.05, fmt: (v) => v.toFixed(2) }, { k: 'mono', label: 'Grey only', toggle: true }],
  posterize: [{ k: 'steps', label: 'Steps', min: 2, max: 32, step: 1, fmt: (v) => String(Math.round(v)) }],
  edge: [{ k: 'amount', label: 'Strength', min: 0.1, max: 10, step: 0.05, fmt: (v) => v.toFixed(2) }, { k: 'radius', label: 'Width', min: 0.5, max: 8, step: 0.1, fmt: px }, { k: 'invert', label: 'Dark edges on white', toggle: true }],
  emboss: [{ k: 'amount', label: 'Strength', min: 0.1, max: 8, step: 0.05, fmt: (v) => v.toFixed(2) }, { k: 'angle', label: 'Light angle', min: 0, max: 360, step: 1, fmt: (v) => Math.round(v) + '°' }, { k: 'dist', label: 'Depth', min: 0.5, max: 8, step: 0.1, fmt: px }],
  grain: [{ k: 'amount', label: 'Amount', min: 0, max: 1, step: 0.01, fmt: (v) => Math.round(v * 100) + '' }, { k: 'size', label: 'Grain size', min: 1, max: 16, step: 0.5, fmt: px }, { k: 'seed', label: 'Seed', min: 0, max: 100, step: 1, fmt: (v) => String(v) }, { k: 'color', label: 'Coloured grain', toggle: true }],
  threshold: [{ k: 'level', label: 'Level', min: 0, max: 1, step: 0.005, fmt: (v) => Math.round(v * 100) + '' }, { k: 'soft', label: 'Softness', min: 0, max: 1, step: 0.005, fmt: (v) => Math.round(v * 100) + '' }],
  pixelate: [{ k: 'size', label: 'Block size', min: 1, max: 128, step: 1, fmt: (v) => Math.round(v) + ' px' }],
  warp: [{ k: 'amount', label: 'Intensity', min: 0, max: 0.2, step: 0.001, fmt: (v) => (v * 100).toFixed(1) }, { k: 'scale', label: 'Noise scale', min: 1, max: 60, step: 0.5, fmt: (v) => v.toFixed(1) }, { k: 'seed', label: 'Seed', min: 0, max: 100, step: 1, fmt: (v) => String(v) }],
  bevel: [{ k: 'dist', label: 'Distance', min: 0.5, max: 128, step: 0.5, fmt: px, title: 'How far in from the edge of a white shape the slope runs' }, { k: 'round', label: 'Corner roundness', min: 0, max: 1, step: 0.01, fmt: (v) => Math.round(v * 100) + '', title: '0: a straight chamfer; 1: a rounded fillet' }, { k: 'outward', label: 'Bevel outwards', toggle: true }],
  stylize: [{ k: 'radius', label: 'Brush size', min: 1, max: 32, step: 0.5, fmt: px, title: 'Size of the flat patches, like brush strokes' }, { k: 'tones', label: 'Tones', min: 0, max: 16, step: 1, fmt: (v) => (v < 2 ? 'All' : String(Math.round(v))), title: 'Fewer tones for a poster look (All keeps every tone)' }, { k: 'amount', label: 'Amount', min: 0, max: 1, step: 0.01, fmt: (v) => Math.round(v * 100) + '' }],
  transform: [{ k: 'ox', label: 'Offset X', min: -1, max: 1, step: 0.001, fmt: (v) => v.toFixed(3) }, { k: 'oy', label: 'Offset Y', min: -1, max: 1, step: 0.001, fmt: (v) => v.toFixed(3) }, { k: 'rot', label: 'Rotation', min: -180, max: 180, step: 0.5, fmt: (v) => v.toFixed(1) + '°' }, { k: 'scale', label: 'Scale', min: 0.05, max: 8, step: 0.01, fmt: (v) => v.toFixed(2) + '×' }, { k: 'tile', label: 'Tile', toggle: true, title: 'Repeat the picture; off leaves black outside it' }],
  sharpen: [{ k: 'amount', label: 'Amount', min: 0, max: 4, step: 0.05, fmt: (v) => v.toFixed(2) }, { k: 'radius', label: 'Radius', min: 0.5, max: 6, step: 0.1, fmt: px }],
  slopeblur: [
    { k: 'from', label: 'Slope from', opts: [{ v: 0, l: 'Itself' }, { v: 1, l: 'A noise' }], title: 'What it runs downhill on: its own light and dark, or a cloudy noise' },
    { k: 'dist', label: 'Distance', min: 1, max: 256, step: 0.5, fmt: px, title: 'How far it smears' },
    { k: 'mode', label: 'Mode', opts: [{ v: 0, l: 'Blur' }, { v: 1, l: 'Darkest (erode)' }, { v: 2, l: 'Lightest (grow)' }] },
    { k: 'samples', label: 'Quality', min: 2, max: 48, step: 1, fmt: (v) => String(Math.round(v)), title: 'Steps along the way: more is smoother and slower' },
    { k: 'scale', label: 'Noise scale', min: 1, max: 32, step: 1, fmt: (v) => String(Math.round(v)), show: (p) => p.from === 1 },
    { k: 'seed', label: 'Seed', min: 0, max: 100, step: 1, fmt: (v) => String(v), show: (p) => p.from === 1 }],
  pertile: [
    { k: 'mode', label: 'Output', opts: [{ v: 0, l: 'Vary each shape' }, { v: 1, l: 'Random grey per shape' }, { v: 2, l: 'Random gradient per shape' }], title: 'Shapes are the separate light areas: tiles, planks, stones' },
    { k: 'level', label: 'Shapes above', min: 0.01, max: 0.99, step: 0.01, fmt: (v) => Math.round(v * 100) + '', title: 'What counts as inside a shape (lighter than this)' },
    { k: 'bright', label: 'Brightness variation', min: 0, max: 1, step: 0.01, fmt: (v) => Math.round(v * 100) + '', show: (p) => !p.mode },
    { k: 'grad', label: 'Tilt variation', min: 0, max: 1, step: 0.01, fmt: (v) => Math.round(v * 100) + '', title: 'Each shape gets a slope in a random direction (tilted tiles in the height)', show: (p) => !p.mode },
    { k: 'hue', label: 'Hue variation', min: 0, max: 1, step: 0.01, fmt: (v) => Math.round(v * 100) + '', title: 'Base colour only', show: (p) => !p.mode },
    { k: 'seed', label: 'Seed', min: 0, max: 100, step: 1, fmt: (v) => String(v) }],
  grow: [
    { k: 'amount', label: 'Grow (− shrinks)', min: -64, max: 64, step: 0.5, fmt: px, title: 'Makes the light shapes thicker, or thinner below 0' },
    { k: 'outline', label: 'Outline instead', toggle: true, title: 'A line along the shapes’ edges' },
    { k: 'width', label: 'Line width', min: 0.5, max: 32, step: 0.5, fmt: px, show: (p) => !!p.outline },
    { k: 'soft', label: 'Edge softness', min: 0.5, max: 16, step: 0.25, fmt: px },
    { k: 'level', label: 'Shapes above', min: 0.01, max: 0.99, step: 0.01, fmt: (v) => Math.round(v * 100) + '' }],
  mirror: [
    { k: 'mode', label: 'Mirror', opts: [{ v: 0, l: 'Left onto right' }, { v: 1, l: 'Top onto bottom' }, { v: 2, l: 'Four ways' }, { v: 3, l: 'Kaleidoscope' }] },
    { k: 'flip', label: 'Keep the other half', toggle: true, show: (p) => p.mode !== 3 },
    { k: 'seg', label: 'Segments', min: 2, max: 24, step: 1, fmt: (v) => String(Math.round(v)), show: (p) => p.mode === 3 },
    { k: 'rot', label: 'Rotation', min: -180, max: 180, step: 0.5, fmt: (v) => v.toFixed(1) + '°', show: (p) => p.mode === 3 }],
};
/** The filters drawn by gl/tilefx (shared with Material Lab). */
const TILE_FX: Record<string, TileFx> = { slopeblur: 'slopeblur', pertile: 'pertile', grow: 'grow', mirror: 'mirror' };
let tfxFlip = 0;
/** The newer filters (shared by layer effects and mask filters): one effect over `cur`, written with `step`. */
function runFilter(type: CfxType, p: Record<string, any>, cur: THREE.Texture, size: number, step: () => void, color = false): THREE.Texture {
  if (TILE_FX[type]) { const t = rt(8 + (tfxFlip++ % 2), size); runTileFx(TILE_FX[type], p, cur, t, size, { ref: RES, color }); lastOut = t.texture; return t.texture; }
  const u = matCfx.uniforms; u.uSrc.value = cur;
  switch (type) {
    case 'highpass': {
      // blur into two spare buffers, then the original minus the blur
      const a = rt(4, size), b = rt(5, size); const r = Math.max(0.5, p.radius ?? 8) * (size / RES);
      u.uKind.value = 2; u.uP.value.set(r, 0, 0, 0); u.uDir.value.set(1 / size, 0); pass(matCfx, a);
      u.uSrc.value = a.texture; u.uDir.value.set(0, 1 / size); pass(matCfx, b);
      u.uKind.value = 8; u.uSrc.value = b.texture; u.uSrc2.value = cur; u.uP.value.set(p.amount ?? 1, p.mono === false ? 0 : 1, 0, 0); break;
    }
    case 'sharpen': u.uKind.value = 3; u.uP.value.set(p.amount ?? 1, Math.max(0.5, (p.radius ?? 1.5) * (size / RES)), 0, 0); break;
    case 'posterize': u.uKind.value = 9; u.uP.value.set(Math.round(p.steps ?? 4), 0, 0, 0); break;
    case 'edge': u.uKind.value = 10; u.uP.value.set(p.amount ?? 2, (p.radius ?? 1) * (size / RES) || 1, p.invert ? 1 : 0, 0); break;
    case 'emboss': u.uKind.value = 11; u.uP.value.set(p.amount ?? 1, THREE.MathUtils.degToRad(p.angle ?? 45), Math.max(0.5, (p.dist ?? 1.5) * (size / RES)), 0); break;
    case 'grain': u.uKind.value = 12; u.uP.value.set(p.amount ?? 0.15, Math.max(1, (p.size ?? 1) * (size / RES)), p.seed ?? 1, p.color ? 1 : 0); break;
    case 'threshold': u.uKind.value = 13; u.uP.value.set(p.level ?? 0.5, p.soft ?? 0.05, 0, 0); break;
    case 'warp': u.uKind.value = 4; u.uP.value.set(p.amount ?? 0.02, p.scale ?? 8, p.seed ?? 1, 0); break;
    case 'bevel': {
      const a = rt(4, size), b = rt(5, size); const r = Math.max(0.5, (p.dist ?? 12) * 2) * (size / RES);
      u.uKind.value = 2; u.uP.value.set(r, 0, 0, 0); u.uDir.value.set(1 / size, 0); pass(matCfx, a);
      u.uSrc.value = a.texture; u.uDir.value.set(0, 1 / size); pass(matCfx, b);
      u.uKind.value = 15; u.uSrc.value = b.texture; u.uSrc2.value = cur; u.uP.value.set(p.round ?? 0.5, p.outward ? 1 : 0, 0, 0); break;
    }
    case 'stylize': u.uKind.value = 16; u.uP.value.set(Math.max(1, (p.radius ?? 6) * (size / RES)), Math.round(p.tones ?? 0), p.amount ?? 1, 0); break;
    case 'transform': u.uKind.value = 17; u.uP.value.set(p.ox ?? 0, p.oy ?? 0, THREE.MathUtils.degToRad(p.rot ?? 0), p.scale ?? 1); u.uQ.value.set(p.tile === false ? 0 : 1, 0, 0, 0); break;
    case 'pixelate': u.uKind.value = 14; u.uP.value.set(Math.max(1, (p.size ?? 8) * (size / RES)), 0, 0, 0); break;
    default: return cur;
  }
  step(); u.uSrc2.value = null; return lastOut;
}
let lastOut: THREE.Texture = null as any;
/** One filter over any texture (mask filters, thumbnails): the result is valid until the next filter runs. */
export function filterTexture(type: CfxType, p: Record<string, any>, src: THREE.Texture, size = RES): THREE.Texture {
  const u = matCfx.uniforms; u.uTexel.value.set(1 / size, 1 / size);
  let k = 0; const step = () => { const t = rt(6 + (k++ % 2), size); pass(matCfx, t); lastOut = t.texture; };
  return runFilter(type, p, src, size, step);
}
/** A copy-safe list for undo snapshots and saving. */
export const cfxClone = (L: Layer) => userCfxOf(L).map((e) => ({ ...e, p: { ...e.p } }));
/** A fill layer's single value as a texture, so content effects can work on it. */
export function constTex(v: number[]): THREE.Texture { const t = rt(2); fillRT(t, v); return t.texture; }
