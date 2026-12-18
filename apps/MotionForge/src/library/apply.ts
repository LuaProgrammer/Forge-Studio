// Using library items: placing layers, and putting animations, effects, styles, colors and text styles on layers.
import { setValue } from '../anim/keyframes';
import { isGroup, normalizeOrder } from '@forge/motion/core/groups';
import { cloneEase } from '@forge/motion/core/easing';
import { evalPropBase } from '@forge/motion/core/model/interp';
import { Assets, P, newLayer } from '@forge/motion/core/model/project';
import { PD, ensurePaintDef, layerPropNames } from '@forge/motion/core/model/schema';
import { freshLayers, shiftLayers } from '@forge/motion/core/refs';
import { deep, uid } from '@forge/motion/core/util';
import type { AnimPreset, FxPreset, LayerBundle, LibItem } from '../io/library';
import { loadAssetsFrom } from '../io/persistence';
import { loadFonts } from '../io/project-fonts';
import { S, snapT, tf } from '../state/app-state';
import { fillColorOf } from '../ui/properties/asset-pickers';
import { STYLE_EXTRA, TEXT_EXTRA, isMoving } from './capture';

const round = (v: number) => Math.round(v * 100) / 100;
const each = (v: any, fn: (x: number, i: number) => number) => (Array.isArray(v) ? v.map((x, i) => round(fn(x, i))) : round(fn(v, 0)));
const pick = (v: any, i: number) => (Array.isArray(v) ? v[i] : v);

/** Put an animation on a layer from time `t0`. One that is longer than what is left of the composition is sped up to fit. */
/** Motion blur as it was saved (older items only say that it is on). */
function blurFrom(L: any, o: any) {
  if (!o.mblur) return;
  L.mblur = true;
  if (!o.mb) return;
  const { props, ...look } = deep(o.mb); if (Object.keys(look).length) L.mb = look;
  for (const n in props) L.props[n] = { v: props[n] };
}
/** A key's motion path handles at this layer's size, and whether the motion flows through it. */
const bend = (x: any, s: number) => { const o: any = {}; for (const p of ['to', 'ti']) if (x[p]) o[p] = x[p].map((v) => v * s); if (x.flow) o.flow = true; return o; };
export function applyAnim(L, a: AnimPreset, t0 = S.t, fit = true) {
  const size = Math.min(P.w, P.h) / 256, room = P.duration - t0, k = fit && a.duration > room && room >= tf(2) ? room / a.duration : 1;
  if (a.textAnim && L.type === 'text') L.textAnim = deep(a.textAnim);
  blurFrom(L, a);
  const names = new Set(layerPropNames(L));
  if (a.textAnim && L.type === 'text') for (const n in a.text) L.props[n] = { v: each(a.text[n], (v) => (n === 'taPos' && a.props.taStart?.px ? v * size : v)) };
  let done = 0;
  for (const n in a.props) {
    if (!names.has(n)) continue;
    const p = a.props[n], d = PD[n], own = evalPropBase(L, n, t0), s = p.px ? size : 1;
    const to = (v: any) => {
      if (p.how === 'set' || (d.type !== 'num' && d.type !== 'vec2')) return deep(v);
      return each(own, (o, i) => { const r = pick(p.ref, i), x = pick(v, i); let w = p.how === 'add' ? o + (x - r) * s : r ? o * x / r : x; if (d.min != null) w = Math.max(d.min, w); if (d.max != null) w = Math.min(d.max, w); return w; });
    };
    const made: any[] = [];
    for (const x of p.k) { const key = { id: uid('k'), t: snapT(t0 + x.t * k), v: to(x.v), e: cloneEase(x.e), ...bend(x, s) }; const at = made.findIndex((m) => Math.abs(m.t - key.t) < 1e-6); if (at >= 0) made[at] = key; else made.push(key); }
    const lo = made[0].t - 1e-6, hi = made[made.length - 1].t + 1e-6, old = (L.props[n]?.k || []).filter((x) => x.t < lo || x.t > hi);
    L.props[n] = { v: deep(made[0].v), k: [...old, ...made].sort((u, v) => u.t - v.t) };
    done++;
  }
  for (const n in a.mods || {}) {
    if (!names.has(n)) continue;
    L.mods = L.mods || {};
    L.mods[n] = [...(L.mods[n] || []).filter((m) => !a.mods![n].some((x) => x.type === m.type)), ...deep(a.mods![n]).map((m) => (n === 'position' && m.px ? { ...m, amount: round(m.amount * size) } : m))];
    done++;
  }
  return done;
}
export function applyFx(L, f: FxPreset, t0 = S.t) {
  L.fx = { ...(L.fx || {}), ...f.fx };
  for (const k in f.fx) if (L.fxOff) delete L.fxOff[k];
  Object.assign(L, deep(f.extra || {}));
  if (f.blend) L.blend = f.blend;
  blurFrom(L, f);
  for (const n in f.props) {
    const p = deep(f.props[n]);
    if (p.v === '@fill') p.v = fillColorOf(L, deep(PD[n].def));
    p.k?.forEach((k) => { k.id = uid('k'); k.t = snapT(k.t + t0); });
    L.props[n] = p;
  }
  for (const n of layerPropNames(L)) if (!L.props[n]) L.props[n] = { v: deep(PD[n].def) };
  return 1;
}
function applyStatic(L, o: { props: Record<string, any>; extra: Record<string, any> }, keys: string[]) {
  for (const k of keys) if (k in o.extra) { if (o.extra[k] == null) delete L[k]; else L[k] = deep(o.extra[k]); }
  for (const n in o.props) { ensurePaintDef(n); if (/^(fill|stroke|strokeWidth|trimStart|trimEnd|trimOffset)\d+$/.test(n)) L.props[n] = deep(o.props[n]); else if (L.props[n]) setValue(L, n, deep(o.props[n].v)); }
  return 1;
}
/** Put a (not graphic) item on a layer. False when it doesn't suit that layer. */
export function applyItem(L, it: LibItem, o: { stroke?: boolean; t?: number } = {}): boolean {
  if (it.kind === 'anim') return applyAnim(L, it.anim!, o.t ?? S.t) > 0;
  if (it.kind === 'fx') return !!applyFx(L, it.fx!, o.t ?? S.t);
  if (it.kind === 'style') return L.props.fill ? !!applyStatic(L, it.style!, STYLE_EXTRA) : false;
  if (it.kind === 'text') return L.type === 'text' ? !!applyStatic(L, it.text!, TEXT_EXTRA) : false;
  if (it.kind === 'color') { const n = o.stroke ? 'stroke' : 'fill'; if (!L.props[n]) return false; setValue(L, n, deep(it.paint)); return true; }
  return false;
}

/** Make a bundle's pictures, models and fonts available. */
export async function loadBundle(b: LayerBundle) {
  const need = Object.fromEntries(Object.entries(b.assets || {}).filter(([id]) => !Assets[id]));
  if (Object.keys(need).length) await loadAssetsFrom(need);
  if (b.fonts) await loadFonts(b.fonts);
}
/**
 * Place a graphic with its middle at `at`, starting at the playhead. One still layer is placed as it is; anything else comes
 * in a group. `linked`: the group follows the library item (library/links.ts). Returns the layer to select.
 */
export async function placeGraphic(it: LibItem, o: { at?: [number, number]; linked?: boolean; index?: number } = {}) {
  const b = it.data!; await loadBundle(b);
  const made = freshLayers(b.layers), tops = made.filter((l) => !l.parent), c = [b.box[0] + b.box[2] / 2, b.box[1] + b.box[3] / 2], at = o.at ?? [P.w / 2, P.h / 2], moving = isMoving(made);
  const L0 = tops[0], alone = tops.length === 1 && !o.linked && !L0.props.position.k && !L0.links?.position && !L0.follow;
  let top = L0;
  if (alone) L0.props.position.v = [round(L0.props.position.v[0] + at[0] - c[0]), round(L0.props.position.v[1] + at[1] - c[1])];
  else {
    top = newLayer('null', { name: it.name, collapsed: true });
    top.props.anchor.v = c.map(round); top.props.position.v = at.map(round);
    for (const l of tops) l.parent = top.id;
    made.unshift(top);
    if (o.linked) top.lib = { id: it.id, ver: it.ver ?? 1 };
  }
  if (moving && S.t > 0) { shiftLayers(made, S.t); if (top.in == null) top.in = S.t; }
  if (isGroup(top)) top.collapsed = true;
  P.layers.splice(o.index ?? 0, 0, ...made); normalizeOrder();
  return top;
}
