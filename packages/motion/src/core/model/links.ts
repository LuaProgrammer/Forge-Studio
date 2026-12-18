// Property links (After Effects' pick whip): a property that takes its value from another one, so several can be driven by
// one or a few. Kept on the layer that follows:
//   L.links = { opacity: { layer, prop, from?, to?, mul?, add?, delay?, mode?, off? } }
// value = source × mul + add, read `delay` frames earlier (follow-through); mode 'add' puts it on top of the property's own
// value instead of replacing it. `from` is the source axis and `to` the axis that follows, for X / Y properties.
import { P } from './project';
import { evalPropBase } from './interp';
import { evalProp } from './motion';
import { PD, ensurePaintDef } from './schema';

export interface PropLink { layer: string; prop: string; from?: 'x' | 'y'; to?: 'x' | 'y'; mul?: number; add?: number; delay?: number; mode?: 'set' | 'add'; off?: boolean }
const typeOf = (name: string) => (PD[name] || ensurePaintDef(name))?.type;
const NUMERIC = new Set(['num', 'vec2']), INK = new Set(['color', 'paint']);
/** Can a property of type `to` follow one of type `from`? */
export function linkable(from: string, to: string) { return from === to || (NUMERIC.has(from) && NUMERIC.has(to)) || (INK.has(from) && INK.has(to)); }
export const isNumericProp = (name: string) => NUMERIC.has(typeOf(name));
export const linkOf = (L, name: string): PropLink | null => L.links?.[name] || null;

/** The properties being worked out right now: a link that comes back to one of them keeps that one's own value. */
const busy = new Set<string>();
/** A property's value before motion helpers: its keyframes, or what it is linked to. */
export function linkedBase(L, name: string, t: number) {
  const lk = L.links && L.links[name], own = evalPropBase(L, name, t);
  if (!lk || lk.off) return own;
  const src = P.layers.find((l) => l.id === lk.layer), from = typeOf(lk.prop), to = typeOf(name), key = L.id + '|' + name;
  if (!src || !from || !linkable(from, to) || busy.has(key) || (src === L && lk.prop === name)) return own;
  busy.add(key);
  let v; try { v = evalProp(src, lk.prop, t - (lk.delay || 0) / P.fps); } finally { busy.delete(key); }
  if (v == null) return own;
  if (!NUMERIC.has(to)) {
    if (from === to) return v;
    if (to === 'paint') return { ...own, type: 'solid', color: v };
    return v.type === 'none' ? own : v.type === 'solid' ? v.color : v.stops?.[0]?.[1] ?? own;
  }
  const mul = lk.mul ?? 1, add = lk.add || 0, plus = lk.mode === 'add';
  const at = (i: number) => (from === 'vec2' ? v[lk.from ? +(lk.from === 'y') : i] : v) * mul + add;
  const limit = (n: number) => { const d = PD[name]; if (d.min != null) n = Math.max(d.min, n); if (d.max != null) n = Math.min(d.max, n); return d.int ? Math.round(n) : n; };
  if (to === 'num') return limit(at(0) + (plus ? own : 0));
  return [0, 1].map((i) => (lk.to && +(lk.to === 'y') !== i ? own[i] : limit(at(i) + (plus ? own[i] : 0))));
}
/** Would `L.name` following `src.prop` come back to itself? */
export function linkLoops(L, name: string, src, prop: string) {
  let a = src, n = prop;
  for (let i = 0; a && i < 64; i++) { if (a.id === L.id && n === name) return true; const lk = linkOf(a, n); if (!lk) return false; a = P.layers.find((l) => l.id === lk.layer); n = lk.prop; }
  return false;
}
