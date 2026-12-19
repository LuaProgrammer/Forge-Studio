// Variants (colorways): the same texture in several versions (red, blue, camo…). A variant remembers, for every layer
// of every texture set, whether it shows, its opacity per channel, its Color settings (original / grayscale / tint,
// hue, saturation, value) and a fill's base color and adjustments (hue, roughness…: older variants have none and leave them). Switching is one undo step; layers added after a variant was saved
// keep how they are. "Export all variants" writes one set of maps per variant, named after it.
import { S, Layer, CH, Ch, walk } from '../core/state';
import { markAll } from '../core/core';
import { M } from '../core/model';
import { setRecords, forEachSet } from './sets';
import { composite } from './compositor';
import { pushHistory, structEntry } from '../core/history';
import { bus } from '../util';

export interface LayerLook { v: boolean; o: Record<Ch, number>; t?: any; c?: string; a?: any }
export interface Variant { name: string; look: Record<number, LayerLook> }
/** The project's variants and the one shown last (saved in the project). */
export const VAR = { list: [] as Variant[], cur: null as string | null };

/** Every layer of every texture set. */
function everyLayer(): Layer[] { const out: Layer[] = []; for (const t of setRecords()) for (const { L } of walk(t.layers)) out.push(L); return out; }
function lookOf(L: Layer): LayerLook {
  const o: LayerLook = { v: L.visible, o: { ...L.cho } };
  if ((L as any).tone) o.t = JSON.parse(JSON.stringify((L as any).tone));
  if (L.type === 'fill') { o.c = L.fill.ch.color.v; o.a = JSON.parse(JSON.stringify(L.fill.adj)); }
  return o;
}
function setLook(L: Layer, k: LayerLook) {
  L.visible = k.v; for (const c of CH) if (k.o?.[c] !== undefined) L.cho[c] = k.o[c];
  (L as any).tone = k.t ? JSON.parse(JSON.stringify(k.t)) : undefined;
  if (L.type === 'fill' && k.c) { L.fill.ch.color.v = k.c; L.fillDirty = true; }
  if (L.type === 'fill' && k.a) { L.fill.adj = { ...L.fill.adj, ...JSON.parse(JSON.stringify(k.a)) }; L.fillDirty = true; }
  L.thumbDirty = true;
}
/** How every layer looks now. */
function capture(): Record<number, LayerLook> { const r: Record<number, LayerLook> = {}; for (const L of everyLayer()) r[L.id] = lookOf(L); return r; }
function apply(look: Record<number, LayerLook>) {
  for (const L of everyLayer()) { const k = look[L.id]; if (k) setLook(L, k); }
  markAll(); S.dirty = true; bus.emit('layers'); bus.emit('layer-props'); bus.emit('variants');
}

/** Save how the layers look now as a new variant (or over the one with that name). */
export function saveVariant(name: string) {
  const ex = VAR.list.find((v) => v.name === name);
  if (ex) ex.look = capture(); else VAR.list.push({ name, look: capture() });
  VAR.cur = name; S.dirty = true; bus.emit('variants');
}
/** Show a variant (one undo step). */
export function showVariant(name: string) {
  const v = VAR.list.find((x) => x.name === name); if (!v) return;
  const before = capture(); const prev = VAR.cur;
  const doIt = () => { apply(v.look); VAR.cur = name; bus.emit('variants'); };
  const undoIt = () => { apply(before); VAR.cur = prev; bus.emit('variants'); };
  doIt(); pushHistory(structEntry('show variant ' + name, doIt, undoIt));
}
export function renameVariant(from: string, to: string) { const v = VAR.list.find((x) => x.name === from); if (!v || VAR.list.some((x) => x.name === to)) return; v.name = to; if (VAR.cur === from) VAR.cur = to; S.dirty = true; bus.emit('variants'); }
export function deleteVariant(name: string) { VAR.list = VAR.list.filter((v) => v.name !== name); if (VAR.cur === name) VAR.cur = null; S.dirty = true; bus.emit('variants'); }
/** Does the stack look different from the variant shown (unsaved changes to it)? */
export function variantChanged(): boolean {
  const v = VAR.list.find((x) => x.name === VAR.cur); if (!v) return false;
  // (a variant saved before fills' adjustments were kept has none: they don't count for it)
  const now = capture(), as = (k: string) => { const n = now[+k]; if (n && v.look[+k] && !('a' in v.look[+k])) { const { a: _a, ...rest } = n; return rest; } return n; };
  return JSON.stringify(Object.keys(v.look).map((k) => [k, v.look[+k]])) !== JSON.stringify(Object.keys(v.look).map((k) => [k, as(k)]));
}

/** Run `fn` once per variant with that variant showing on every texture set (maps up to date), then put the layers
 *  back as they were. */
export async function forEachVariant(fn: (v: Variant) => Promise<void>) {
  if (!M.model || !VAR.list.length) return;
  const before = capture(); const prev = VAR.cur;
  try {
    for (const v of VAR.list) {
      apply(v.look); VAR.cur = v.name;
      await forEachSet(() => { markAll(); composite(); });   // every set's maps with this variant
      await fn(v);
    }
  } finally { apply(before); VAR.cur = prev; await forEachSet(() => { markAll(); composite(); }); bus.emit('variants'); }
}

/** For the project file. */
export const variantsJSON = () => ({ list: VAR.list, cur: VAR.cur });
/** From the project file; layers get new ids when a project opens, `idMap` takes the saved ones to them. */
export function variantsFromJSON(o: any, idMap?: Map<number, number>) {
  VAR.list = (Array.isArray(o?.list) ? o.list : []).map((v: Variant) => {
    const look: Record<number, LayerLook> = {};
    for (const [k, l] of Object.entries(v.look || {})) { const id = idMap ? idMap.get(+k) : +k; if (id != null) look[id] = l; }
    return { name: v.name, look };
  });
  VAR.cur = o?.cur ?? null; bus.emit('variants');
}
