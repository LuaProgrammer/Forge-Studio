// Generators and filters as Library assets (like Substance's): small JSON presets in Library/Presets/Generators,
// Library/Presets/Filters and their Custom Imports twins.
//
//   generator:  { kind: 'generator', version: 1, name, description, base: <generator type>, params: { …its controls } }
//   filter:     { kind: 'filter', version: 1, name, description, base: <filter name>,
//                 content?: { …layer effect settings },            usable as a layer (content) effect
//                 mask?: { type: 'filter' | 'levels', p: { … } } }  usable in a mask
//
// A preset only stores settings; the generator / filter code itself lives in the engine. "base" says which one.
import { library } from '../io/library';
import { api, type LibPreset } from '../io/api';
import { GEN_BY_ID, genDefaults, genName, migrateGen } from '../layers/generators';
import { CFX_DEFAULTS, CFX_LABEL, type CfxType } from '../layers/contentfx';
import { EFFECT_DEFAULTS } from '../layers/layers';
import type { MaskEffect } from '../core/state';
import { renderedThumb } from './fxthumbs';

export interface GeneratorDoc { kind: 'generator'; version: 1; name: string; description?: string; base: number; params: Record<string, any> }
export interface FilterDoc {
  kind: 'filter'; version: 1; name: string; description?: string; base: string;
  content?: Record<string, any>; mask?: { type: 'filter' | 'levels'; p: Record<string, any> };
}
export type FxTarget = 'mask' | 'content';

export const generatorAssets = (): LibPreset[] => (library.index?.generators || []).filter((a) => a.doc?.kind === 'generator' && GEN_BY_ID.has(+a.doc.base));
export const filterAssets = (target: FxTarget): LibPreset[] => (library.index?.filters || []).filter((a) => a.doc?.kind === 'filter' && !!a.doc[target] && (target === 'mask' || a.doc.content && (a.doc.base in CFX_DEFAULTS)));
export const findFxAsset = (id: string | null | undefined) => (id ? [...(library.index?.generators || []), ...(library.index?.filters || [])].find((a) => a.id === id) || null : null);

/** The picture for a preset: a .png saved beside it if there is one, else one the app renders on its preview shape
 *  (null until it is ready: 'fx-thumb' fires on the bus with the asset id). */
export function fxThumb(a: LibPreset | null | undefined): string | null {
  if (!a) return null;
  if (a.preview) return api.libUrl(a.preview);
  return renderedThumb(a);
}

// ---------------------------------------------------------------- generators
/** The generator effect settings a preset gives (its own values over the generator's defaults). */
export function generatorParams(a: LibPreset): Record<string, any> {
  const d = a.doc as GeneratorDoc;
  const p: Record<string, any> = { ...EFFECT_DEFAULTS.generator(), ...structuredClone(d.params || {}), type: +d.base, preset: a.id };
  for (const c of GEN_BY_ID.get(+d.base)?.ctls || []) if (c.k && c.def !== undefined && d.params?.[c.k] === undefined) p[c.k] = c.def;
  return genDefaults(migrateGen(p));
}
/** Put a generator preset on an existing generator effect (keeps nothing of the old settings, like Substance). */
export function applyGeneratorTo(e: MaskEffect, a: LibPreset) {
  e.p = generatorParams(a); e.name = a.name; e.srcDirty = true;
}
/** Save a generator effect's settings as a preset document. */
export function generatorDoc(e: MaskEffect, name: string, description = ''): GeneratorDoc {
  const p = migrateGen({ ...e.p }); const def = GEN_BY_ID.get(+p.type);
  const params: Record<string, any> = {};
  for (const c of def?.ctls || []) if (c.k && p[c.k] !== undefined) params[c.k] = structuredClone(p[c.k]);
  if (p.seed !== undefined) params.seed = p.seed;
  return { kind: 'generator', version: 1, name, description: description || def?.help || '', base: +p.type, params };
}
/** What the effect shows in the picker button: its preset's name, or the generator's. */
export function generatorLabel(e: MaskEffect) {
  const a = findFxAsset(e.p.preset); return a?.name || genName(+e.p.type);
}

// ---------------------------------------------------------------- filters
const MASK_FILTER_NAMES: Record<string, string> = { blur: 'Blur', threshold: 'Threshold', contrast: 'Contrast', invert: 'Invert', highpass: 'High pass', posterize: 'Posterize', edge: 'Edge detect', emboss: 'Emboss', grain: 'Grain', pixelate: 'Pixelate', sharpen: 'Sharpen', warp: 'Warp', bevel: 'Bevel', stylize: 'Stylization', transform: 'Transform' };
/** A mask filter or levels effect from a preset. */
export function applyMaskFilterTo(e: MaskEffect, a: LibPreset) {
  const m = (a.doc as FilterDoc).mask!; const type = m.type === 'levels' ? 'levels' : 'filter';
  e.type = type; e.p = { ...EFFECT_DEFAULTS[type](), ...structuredClone(m.p || {}), preset: a.id }; e.name = a.name; e.srcDirty = true;
}
/** Layer (content) effect settings from a preset. */
export function contentFilter(a: LibPreset): { type: CfxType; p: Record<string, any> } {
  const d = a.doc as FilterDoc; const type = d.base as CfxType;
  return { type, p: { ...CFX_DEFAULTS[type](), ...structuredClone(d.content || {}), preset: a.id } };
}
export function maskFilterDoc(e: MaskEffect, name: string): FilterDoc {
  const p = { ...e.p }; delete p.preset;
  return { kind: 'filter', version: 1, name, base: e.type === 'levels' ? 'levels' : p.kind, mask: { type: e.type === 'levels' ? 'levels' : 'filter', p } };
}
export function contentFilterDoc(type: CfxType, p0: Record<string, any>, name: string): FilterDoc {
  const p = { ...p0 }; delete p.preset;
  return { kind: 'filter', version: 1, name, base: type, content: p };
}
export function filterLabel(e: MaskEffect) {
  const a = findFxAsset(e.p.preset); if (a) return a.name;
  return e.type === 'levels' ? 'Levels' : MASK_FILTER_NAMES[e.p.kind] || 'Filter';
}
export const cfxLabel = (type: CfxType, p: Record<string, any>) => findFxAsset(p.preset)?.name || CFX_LABEL[type];
