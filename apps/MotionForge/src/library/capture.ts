// Saving things to a library: the selected layers (with their animation, groups and pictures), one layer's animation, its
// effects, its style, its color or its text style.
import { tangents } from '../anim/keyframes';
import { descendantsOf, isGroup, withSubtree } from '@forge/motion/core/groups';
import { evalPropBase } from '@forge/motion/core/model/interp';
import { extras } from '@forge/motion/core/model/paints';
import { P, newLayer } from '@forge/motion/core/model/project';
import { FX_DEFS } from '@forge/motion/core/model/layer-extras';
import { PD, TEXT_ANIM, layerPropNames } from '@forge/motion/core/model/schema';
import { freshLayers, shiftLayers } from '@forge/motion/core/refs';
import { deep } from '@forge/motion/core/util';
import type { AnimPreset, FxPreset, LayerBundle, LibItem } from '../io/library';
import { layerAssets, packAssets } from '../io/persistence';
import { packFonts } from '../io/project-fonts';
import { decompose, parentWorld } from '@forge/motion/render/geometry';
import { S, layerById } from '../state/app-state';
import { worldBox } from '../view/snap';

/** Does anything in these layers move by itself or by keyframes? */
export const isMoving = (layers: any[]) => layers.some((L) => L.type === 'particles' || L.in != null || Object.values<any>(L.props).some((p) => p.k?.length > 1) || Object.values<any>(L.mods || {}).some((m) => m.some((x) => !x.off)) || (L.fx && ['noise', 'displace'].some((k) => L.fx[k])));

/** A group standing in for the parents a layer is taken out of, so it stays where it is. */
function standIn(L) {
  const m = parentWorld(L, S.t); if (m.isIdentity) return null;
  const G = newLayer('null', { name: L.name }), d = decompose(m, [0, 0], { rotation: 0, scale: [100, 100] });
  for (const n of ['position', 'rotation', 'skew', 'scale'] as const) G.props[n] = { v: d[n] };
  return G;
}
/** These layers (and what they need: what is inside them, their masks, paths and link sources) as a bundle. */
export function bundleOf(tops: any[]): LayerBundle {
  const all = new Set(withSubtree(tops));
  for (const L of all) for (const id of [L.matte, L.follow?.path, L.pt?.layer, ...Object.values<any>(L.links || {}).map((k) => k.layer)]) { const s = id && layerById(id); if (s && !all.has(s)) for (const x of withSubtree([s])) all.add(x); }
  const list = P.layers.filter((l) => all.has(l)), inside = new Set(list.map((l) => l.id)), out: any[] = [];
  for (const L of list) {
    if (L.parent && !inside.has(L.parent)) { const G = standIn(L); const c = deep(L); c.parent = G?.id ?? null; if (G) out.push(G); out.push(c); } else out.push(deep(L));
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const L of tops) for (const l of isGroup(L) ? descendantsOf(L).filter((d) => !isGroup(d)) : [L]) { const b = worldBox(l); x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
  if (!isFinite(x0)) { x0 = y0 = 0; x1 = P.w; y1 = P.h; }
  const layers = freshLayers(out);
  for (const L of layers) delete L.lib;
  // Its first keyframe (or life bar) becomes its start.
  const times = layers.flatMap((L) => [...(L.in != null ? [L.in] : []), ...Object.values<any>(L.props).flatMap((p) => (p.k || []).map((k) => k.t))]);
  const t0 = times.length ? Math.min(...times) : 0; shiftLayers(layers, -t0);
  const ends = layers.flatMap((L) => [...(L.out != null ? [L.out] : []), ...Object.values<any>(L.props).flatMap((p) => (p.k || []).map((k) => k.t))]);
  const runs = layers.some((L) => L.type === 'particles' || L.mods || L.fx?.noise || L.fx?.displace);
  const fonts = packFonts(layers, false);
  return { w: P.w, h: P.h, fps: P.fps, duration: runs || !ends.length ? P.duration : Math.max(0.2, ...ends), layers, assets: packAssets(new Set(layers.flatMap(layerAssets))), ...(fonts.length ? { fonts } : {}), box: [x0, y0, x1 - x0, y1 - y0] };
}

const ADD = new Set(['position', 'anchor', 'rotation', 'rotX', 'rotY', 'tracking', 'phase', 'dashOffset']), MUL = new Set(['scale', 'size', 'fontSize', 'modelSize', 'outer', 'inner', 'strokeWidth']);
/** A layer's keyframes and motion helpers, kept relative to where each property rests (its last keyframe). */
export function animOf(L): AnimPreset | null {
  const names = Object.keys(L.props).filter((n) => L.props[n].k?.length && PD[n] && n !== 'path' && !PD[n].hidden), mods = deep(L.mods || {});
  for (const n in mods) { mods[n] = mods[n].filter((m) => !m.off); if (!mods[n].length) delete mods[n]; }
  if (!names.length && !Object.keys(mods).length) return null;
  const t0 = names.length ? Math.min(...names.flatMap((n) => L.props[n].k.map((k) => k.t))) : 0, t1 = names.length ? Math.max(...names.flatMap((n) => L.props[n].k.map((k) => k.t))) : t0;
  const props: AnimPreset['props'] = {};
  for (const n of names) { const k = L.props[n].k; props[n] = { how: ADD.has(n) ? 'add' : MUL.has(n) ? 'mul' : 'set', ref: deep(k[k.length - 1].v), k: k.map((x) => ({ t: x.t - t0, v: deep(x.v), e: deep(x.e), ...tangents(x) })) }; }
  const text = L.textAnim ? Object.fromEntries(TEXT_ANIM.filter((n) => L.props[n] && !L.props[n].k).map((n) => [n, deep(L.props[n].v)])) : undefined;
  return { props, ...(Object.keys(mods).length ? { mods } : {}), ...(L.textAnim ? { textAnim: deep(L.textAnim), text } : {}), duration: t1 - t0, ...(L.mblur ? { mblur: true, mb: deep({ ...(L.mb || {}), props: Object.fromEntries(['mbAngle', 'mbPhase', 'mbMix'].filter((n) => L.props[n] && !L.props[n].k).map((n) => [n, L.props[n].v])) }) } : {}) };
}
const FX_EXTRA = ['displace', 'noise', 'echo', 'halftone', 'rep', 'pathFx'];
export function fxOf(L): FxPreset | null {
  const fx: Record<string, boolean> = {}, props: Record<string, any> = {}, extra: Record<string, any> = {};
  for (const k in FX_DEFS) if (L.fx?.[k] && !L.fxOff?.[k]) { fx[k] = true; for (const n of FX_DEFS[k].props) if (L.props[n]) props[n] = deep(L.props[n]); }
  for (const k of FX_EXTRA) if (L[k] && (fx[k] || k === 'pathFx' || (k === 'rep' && L.rep.on))) extra[k] = deep(L[k]);
  if (extra.rep) for (const n of layerPropNames(L)) if (/^rep[A-Z]/.test(n)) props[n] = deep(L.props[n]);
  if (!Object.keys(fx).length && !Object.keys(extra).length) return null;
  const ts = Object.values<any>(props).flatMap((p) => (p.k || []).map((k) => k.t)), t0 = ts.length ? Math.min(...ts) : 0;
  for (const p of Object.values<any>(props)) p.k?.forEach((k) => { k.t -= t0; });
  return { fx, props, ...(Object.keys(extra).length ? { extra } : {}), ...(L.blend !== 'normal' ? { blend: L.blend } : {}), ...(L.mblur ? { mblur: true, mb: deep({ ...(L.mb || {}), props: Object.fromEntries(['mbAngle', 'mbPhase', 'mbMix'].filter((n) => L.props[n] && !L.props[n].k).map((n) => [n, L.props[n].v])) }) } : {}) };
}
export const STYLE_EXTRA = ['fills', 'strokes', 'fillFx', 'strokeFx', 'join', 'cap', 'miter', 'strokeAlign', 'strokeOver', 'dash', 'fillRule'];
const still = (L, n: string) => ({ v: deep(evalPropBase(L, n, S.t)) });
export function styleOf(L) {
  if (!L.props.fill) return null;
  const names = ['fill', 'stroke', 'strokeWidth', 'dashOffset', ...extras(L, 'fill').map((x) => `fill${x.id}`), ...extras(L, 'stroke').flatMap((x) => [`stroke${x.id}`, `strokeWidth${x.id}`, `trimStart${x.id}`, `trimEnd${x.id}`, `trimOffset${x.id}`])].filter((n) => L.props[n]);
  return { props: Object.fromEntries(names.map((n) => [n, still(L, n)])), extra: Object.fromEntries(STYLE_EXTRA.map((k) => [k, deep(L[k] ?? null)])) };
}
export const TEXT_EXTRA = ['font', 'weight', 'italic', 'align', 'lineHeight', 'lineSpacing'];
export function textOf(L) { return L.type !== 'text' ? null : { props: { fontSize: still(L, 'fontSize'), tracking: still(L, 'tracking'), fill: still(L, 'fill') }, extra: Object.fromEntries(TEXT_EXTRA.map((k) => [k, deep(L[k] ?? null)])) }; }

/** A new item of a kind from the selection, or why it can't be made. */
export function itemFrom(kind: LibItem['kind'], tops: any[]): Omit<LibItem, 'id' | 'created'> | string {
  const L = tops[0]; if (!L) return 'Select a layer first';
  if (kind === 'graphic') return { name: tops.length === 1 ? L.name : `${L.name} + ${tops.length - 1}`, kind, data: bundleOf(tops) };
  if (kind === 'anim') { const anim = animOf(L); return anim ? { name: `${L.name} animation`, kind, anim } : `“${L.name}” has no keyframes or motion helpers to save`; }
  if (kind === 'fx') { const fx = fxOf(L); return fx ? { name: `${L.name} effects`, kind, fx } : `“${L.name}” has no effects to save`; }
  if (kind === 'style') { const style = styleOf(L); return style ? { name: `${L.name} style`, kind, style } : 'Select a shape, path or text to save its style'; }
  if (kind === 'text') { const text = textOf(L); return text ? { name: `${String(L.font || 'Text').split(',')[0].replace(/["']/g, '')} ${Math.round(text.props.fontSize.v)}`, kind, text } : 'Select a text layer to save its text style'; }
  if (kind === 'color') { const p = L.props.fill && still(L, 'fill').v, q = L.props.stroke && still(L, 'stroke').v, paint = p && p.type !== 'none' ? p : q; return paint && paint.type !== 'none' && paint.type !== 'vf' ? { name: paint.type === 'solid' ? '#' + paint.color.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('').toUpperCase() : 'Gradient', kind, paint } : 'Select a layer with a fill or stroke color'; }
  return 'Save curves from the Easing panel';
}
