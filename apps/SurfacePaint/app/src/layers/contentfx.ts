// Layer content effects: filters on a layer's own paint or fill (not its mask), applied before it is blended in.
// Stored on the layer as plain data (cfx), so undo, duplicate, projects and smart materials carry them like other settings.
import * as THREE from 'three';
import { Ch, Layer } from '../core/state';
import { RES } from '../core/core';
import { makeRT, pass, HF, RT } from '../gl/gpu';
import { matCfx } from '../gl/shaders';
import { fillRT } from './layers';
import { hexToRgb } from '../util';

export type CfxType = 'hsl' | 'levels' | 'bc' | 'blur' | 'sharpen' | 'warp' | 'invert' | 'tint';
export interface ContentFx { id: number; type: CfxType; on: boolean; p: Record<string, any> }
export const CFX_LABEL: Record<CfxType, string> = { hsl: 'Hue / saturation', levels: 'Levels', bc: 'Brightness / contrast', blur: 'Blur', sharpen: 'Sharpen', warp: 'Warp', invert: 'Invert', tint: 'Tint' };
export const CFX_ORDER: CfxType[] = ['hsl', 'levels', 'bc', 'blur', 'sharpen', 'warp', 'invert'];
export const CFX_DEFAULTS: Record<CfxType, () => Record<string, any>> = {
  hsl: () => ({ hue: 0, sat: 1, light: 0 }),
  levels: () => ({ inLo: 0, inHi: 1, gamma: 1, outLo: 0, outHi: 1, ch: 'all' }),
  bc: () => ({ bright: 0, contrast: 1, ch: 'all' }),
  blur: () => ({ radius: 4, ch: 'all' }),
  sharpen: () => ({ amount: 1, radius: 1.5, ch: 'all' }),
  warp: () => ({ amount: 0.02, scale: 8, seed: 1, ch: 'all' }),
  invert: () => ({ amount: 1, ch: 'color' }),
  tint: () => ({ amount: 1, color: '#ffffff' }),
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
  const step = () => { const t = rt(k % 2, size); k++; pass(matCfx, t); cur = t.texture; };
  for (const e of cfxOf(L)) {
    if (!reaches(e, ch)) continue;
    const p = e.p; u.uSrc.value = cur;
    switch (e.type) {
      case 'hsl': u.uKind.value = 0; u.uP.value.set(p.hue, p.sat, p.light, 0); step(); break;
      case 'levels': u.uKind.value = 1; u.uP.value.set(p.inLo, p.inHi, p.gamma, 0); u.uQ.value.set(p.outLo, p.outHi, 0, 0); step(); break;
      case 'bc': u.uKind.value = 6; u.uP.value.set(p.bright, p.contrast, 0, 0); step(); break;
      case 'blur': u.uKind.value = 2; u.uP.value.set(p.radius, 0, 0, 0); u.uDir.value.set(1 / size, 0); step(); u.uSrc.value = cur; u.uDir.value.set(0, 1 / size); step(); break;
      case 'sharpen': u.uKind.value = 3; u.uP.value.set(p.amount, p.radius, 0, 0); step(); break;
      case 'warp': u.uKind.value = 4; u.uP.value.set(p.amount, p.scale, p.seed, 0); step(); break;
      case 'invert': u.uKind.value = 5; u.uP.value.set(p.amount, 0, 0, 0); step(); break;
      case 'tint': { const [r, g, b] = hexToRgb(p.color || '#ffffff'); u.uKind.value = 7; u.uP.value.set(p.amount ?? 1, 0, 0, 0); u.uQ.value.set(r, g, b, 0); step(); break; }
    }
  }
  // blur's second pass ping-pongs back into the first buffer; anything still pointing at the source is fine
  return cur;
}
/** A copy-safe list for undo snapshots and saving. */
export const cfxClone = (L: Layer) => userCfxOf(L).map((e) => ({ ...e, p: { ...e.p } }));
/** A fill layer's single value as a texture, so content effects can work on it. */
export function constTex(v: number[]): THREE.Texture { const t = rt(2); fillRT(t, v); return t.texture; }
