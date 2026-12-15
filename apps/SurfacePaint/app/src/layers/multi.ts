// Several layers selected at once (Ctrl/Shift+click in the layer stack), like Substance: parameter edits on
// the active layer reach the others, and delete / duplicate / group / hide work on the whole selection.
// Layers added to several texture sets at once stay linked, so their edits reach the twins as well.
import { S, Layer, findLayer, allLayers, walk, PAINT_CH } from '../core/state';
import { mergeLayersInto } from './compositor';
import { multiHooks, deleteLayerSilently, insertRaw, cloneLayer, newFolder, disposeLayer, newPaintLayer } from './layers';
import { TS, linkedInOtherSets } from './sets';
import { markAll, layerRT } from '../core/core';
import { pushHistory, structEntry } from '../core/history';
import { bus } from '../util';
import { schedulePaths, hasPaths } from '../paths/paths';

export const LSel = { ids: new Set<number>(), anchor: null as number | null };

/** The selected layers (active one included), top to bottom as the stack shows them. */
export function selectedLayers(): Layer[] {
  const out: Layer[] = [];
  const ids = new Set(LSel.ids); if (S.active != null) ids.add(S.active);
  const rec = (ls: Layer[]) => { for (const L of [...ls].reverse()) { if (ids.has(L.id)) out.push(L); if (L.type === 'folder') rec(L.children); } };
  rec(S.layers); return out;
}
export const multiLayers = () => selectedLayers().length > 1;
export const isSelected = (L: Layer) => L.id === S.active || LSel.ids.has(L.id);

/** Rows in display order (visible ones), for Shift ranges. */
function displayOrder(): Layer[] {
  const out: Layer[] = [];
  const rec = (ls: Layer[]) => { for (const L of [...ls].reverse()) { out.push(L); if (L.type === 'folder' && L.open) rec(L.children); } };
  rec(S.layers); return out;
}
/** Click handling: plain = only this, Ctrl/Cmd = add or remove, Shift = range from the last clicked. */
export function clickSelect(L: Layer, e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) {
  if (e.shiftKey) {
    const rows = displayOrder(); const a = rows.findIndex((x) => x.id === (LSel.anchor ?? S.active)); const b = rows.findIndex((x) => x.id === L.id);
    if (a >= 0 && b >= 0) { LSel.ids = new Set(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id)); return true; }
  }
  if (e.ctrlKey || e.metaKey) {
    if (S.active != null) LSel.ids.add(S.active);
    if (LSel.ids.has(L.id) && LSel.ids.size > 1) {
      LSel.ids.delete(L.id);
      if (S.active === L.id) { const next = [...LSel.ids][LSel.ids.size - 1]; S.active = next ?? null; }
      bus.emit('layers'); bus.emit('layer-props'); return false; // stay on the current active layer
    }
    LSel.ids.add(L.id); LSel.anchor = L.id; return true;
  }
  LSel.ids = new Set([L.id]); LSel.anchor = L.id; return true;
}
export function clearLayerSelection() { LSel.ids.clear(); LSel.anchor = null; }
bus.on('texset-switch', clearLayerSelection);
bus.on('project', clearLayerSelection);
// drop ids of layers that no longer exist
bus.on('layers', () => { for (const id of [...LSel.ids]) if (!findLayer(id)) LSel.ids.delete(id); });

multiHooks.targets = (L: Layer) => {
  const out: { L: Layer; set: number | null }[] = [];
  const mine = isSelected(L) && multiLayers() ? selectedLayers().filter((x) => x !== L) : [];
  for (const X of mine) out.push({ L: X, set: null });
  for (const X of [L, ...mine]) for (const o of linkedInOtherSets(X)) out.push(o);
  return out;
};
multiHooks.selectOnly = (id: number | null) => { LSel.ids = id == null ? new Set() : new Set([id]); LSel.anchor = id; };
multiHooks.touchSet = (i: number) => { const t = TS.sets[i]; if (t && i !== TS.cur) t.stale = true; };

// ---------------------------------------------------------------- whole-selection commands
/** Selected layers without the ones inside a selected folder (they go along with it). */
function topSelected(): Layer[] {
  const sel = selectedLayers(); const ids = new Set(sel.map((x) => x.id));
  return sel.filter((L) => { let p = findLayer(L.id)?.parent; while (p) { if (ids.has(p.id)) return false; p = findLayer(p.id)?.parent || null; } return true; });
}
export function deleteSelection() {
  const ls = topSelected(); if (!ls.length) return;
  const recs = ls.map((L) => { const f = findLayer(L.id)!; return { L, list: f.list, index: f.index }; });
  const doIt = () => { for (const r of recs) deleteLayerSilently(r.L); S.active = null; const top = S.layers[S.layers.length - 1]; S.active = top ? top.id : null; clearLayerSelection(); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  const undoIt = () => { for (const r of recs) r.list.splice(Math.min(r.index, r.list.length), 0, r.L); for (const r of recs) for (const { L: X } of walk([r.L])) if (X.type === 'fill') X.fillDirty = true; S.active = recs[0].L.id; LSel.ids = new Set(recs.map((r) => r.L.id)); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  // put back lowest index first so every layer lands where it was
  recs.sort((a, b) => a.index - b.index);
  doIt(); pushHistory(structEntry(`delete ${recs.length} layers`, doIt, undoIt, () => { for (const r of recs) if (!findLayer(r.L.id)) disposeLayer(r.L); }));
}
export function duplicateSelection() {
  const ls = topSelected(); if (!ls.length) return;
  const made: { C: Layer; list: Layer[]; after: Layer }[] = ls.map((L) => ({ C: cloneLayer(L), list: findLayer(L.id)!.list, after: L }));
  const doIt = () => { for (const m of made) insertRaw(m.C, m.list, m.list.indexOf(m.after) + 1); S.active = made[0].C.id; LSel.ids = new Set(made.map((m) => m.C.id)); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  const undoIt = () => { for (const m of made) { const i = m.list.indexOf(m.C); if (i >= 0) m.list.splice(i, 1); } S.active = ls[0].id; LSel.ids = new Set(ls.map((x) => x.id)); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry(`duplicate ${made.length} layers`, doIt, undoIt, () => { for (const m of made) if (!findLayer(m.C.id)) disposeLayer(m.C); }));
}
/** Put the selected layers in a new folder where the topmost one was. */
export function groupSelectionIntoFolder() {
  const ls = topSelected(); if (!ls.length) return;
  const recs = ls.map((L) => { const f = findLayer(L.id)!; return { L, list: f.list, index: f.index }; });
  const host = recs[0]; const F = newFolder('Folder'); F.open = true;
  const doIt = () => {
    const at = host.list.indexOf(host.L);
    for (const r of recs) { const i = r.list.indexOf(r.L); if (i >= 0) r.list.splice(i, 1); }
    F.children = [...recs].reverse().map((r) => r.L); // bottom to top
    const idx = Math.min(at - recs.filter((r) => r.list === host.list && r.index < host.index).length, host.list.length);
    host.list.splice(Math.max(0, idx), 0, F); S.active = F.id; clearLayerSelection(); markAll(); bus.emit('layers'); bus.emit('layer-props');
  };
  const undoIt = () => {
    const i = host.list.indexOf(F); if (i >= 0) host.list.splice(i, 1); F.children = [];
    for (const r of [...recs].sort((a, b) => a.index - b.index)) r.list.splice(Math.min(r.index, r.list.length), 0, r.L);
    S.active = host.L.id; LSel.ids = new Set(recs.map((r) => r.L.id)); markAll(); bus.emit('layers'); bus.emit('layer-props');
  };
  doIt(); pushHistory(structEntry(`group ${recs.length} layers`, doIt, undoIt));
}
/** Show or hide every selected layer (and their twins in other selected sets) as one step. */
export function setSelectionVisible(v: boolean, only?: Layer[]) {
  const ls = only || selectedLayers(); const all: { L: Layer; set: number | null }[] = ls.map((L) => ({ L, set: null }));
  for (const L of ls) all.push(...linkedInOtherSets(L));
  const before = all.map((o) => o.L.visible);
  const apply = (vals: boolean[]) => { all.forEach((o, i) => { o.L.visible = vals[i]; if (o.set != null) multiHooks.touchSet(o.set); }); markAll(); bus.emit('layers'); };
  const after = all.map(() => v); apply(after);
  pushHistory(structEntry(v ? 'show layers' : 'hide layers', () => apply(after), () => apply(before)));
}
/**
 * Alt+click on an eye (Substance): show only this layer; Alt+click again brings the others back.
 * The layer's folders stay visible, and so does what is inside it.
 */
export function soloLayer(L: Layer) {
  const keep = new Set<number>([L.id]);
  for (const { L: X } of walk([L])) keep.add(X.id);
  let p = findLayer(L.id)?.parent || null; while (p) { keep.add(p.id); p = findLayer(p.id)?.parent || null; }
  const layers = allLayers(); const before = layers.map((X) => X.visible);
  const soloNow = layers.every((X) => keep.has(X.id) ? X.visible : !X.visible);
  const saved: Map<number, boolean> | undefined = (S as any)._soloSaved;
  const after = layers.map((X) => (soloNow ? (saved?.get(X.id) ?? true) : keep.has(X.id)));
  if (!soloNow) (S as any)._soloSaved = new Map(layers.map((X) => [X.id, X.visible]));
  const apply = (vals: boolean[]) => { layers.forEach((X, i) => (X.visible = vals[i])); markAll(); bus.emit('layers'); };
  apply(after); pushHistory(structEntry(soloNow ? 'show all layers' : 'solo ' + L.name, () => apply(after), () => apply(before)));
}

// ---------------------------------------------------------------- copy / paste layers (also between texture sets)
const clip: { layers: Layer[]; from: string } = { layers: [], from: '' };
/** Clone layers, keeping compare masks that point inside the copied group pointing at the copies. */
function cloneGroup(ls: Layer[]): Layer[] {
  const out = ls.map(cloneLayer); const map = new Map<number, number>();
  const pair = (a: Layer, b: Layer) => { map.set(a.id, b.id); if (a.type === 'folder' && b.type === 'folder') a.children.forEach((c, i) => pair(c, b.children[i])); };
  ls.forEach((L, i) => pair(L, out[i]));
  for (const { L } of walk(out)) for (const e of L.mask?.effects || []) if (e.type === 'compare' && map.has(e.p.layer)) e.p.layer = map.get(e.p.layer);
  for (const { L } of walk(out)) { delete (L as any).link; L.name = L.name.replace(/ copy$/, ''); }
  return out;
}
export const clipboardInfo = () => (clip.layers.length ? `${clip.layers.length} layer${clip.layers.length === 1 ? '' : 's'} from ${clip.from}` : '');
/** Copy the selected layers (or every layer of a texture set). */
export function copyLayers(ls: Layer[] = topSelected(), from = TS.sets[TS.cur]?.name || 'this set') {
  if (!ls.length) return 0;
  for (const L of clip.layers) disposeLayer(L);
  clip.layers = cloneGroup([...ls].reverse()); clip.from = from; bus.emit('clipboard'); // kept bottom to top, like the stack
  return clip.layers.length;
}
/** Paste above the selection (or on top), as one undo step. `replace` swaps out the whole stack. */
export function pasteLayers(replace = false) {
  if (!clip.layers.length) return 0;
  const made = cloneGroup(clip.layers);
  const f = findLayer(S.active); const list = replace || !f ? S.layers : f.list; const at = replace || !f ? S.layers.length : f.index + 1;
  const old = replace ? [...S.layers] : [];
  const prev = S.active;
  const doIt = () => { if (replace) S.layers.splice(0, S.layers.length); list.splice(Math.min(at - (replace ? old.length : 0), list.length), 0, ...made); S.active = made[made.length - 1].id; LSel.ids = new Set(made.map((x) => x.id)); for (const { L } of walk(made)) { if (L.type === 'fill') L.fillDirty = true; if (hasPaths(L)) schedulePaths(L); } markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  const undoIt = () => { for (const m of made) { const i = list.indexOf(m); if (i >= 0) list.splice(i, 1); } if (replace) S.layers.push(...old); S.active = prev; clearLayerSelection(); for (const { L } of walk(S.layers)) if (L.type === 'fill') L.fillDirty = true; markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  doIt();
  pushHistory(structEntry(replace ? 'replace layers' : `paste ${made.length} layer${made.length === 1 ? '' : 's'}`, doIt, undoIt, () => { for (const m of made) if (!findLayer(m.id)) disposeLayer(m); }));
  return made.length;
}

/** Take the layers out of the selected folders (Ctrl+Shift+G) and remove the folders, as one step. */
export function ungroupSelection() {
  const folders = selectedLayers().filter((L) => L.type === 'folder') as any[];
  const one = folders.length ? folders : (() => { const f = findLayer(S.active); return f?.parent ? [f.parent] : []; })();
  if (!one.length) return 0;
  const recs = one.map((F) => { const f = findLayer(F.id)!; return { F, list: f.list, index: f.index, kids: [...F.children] }; });
  const doIt = () => { for (const r of recs) { const i = r.list.indexOf(r.F); if (i < 0) continue; r.list.splice(i, 1, ...r.kids); r.F.children = []; } S.active = recs[0].kids[recs[0].kids.length - 1]?.id ?? null; LSel.ids = new Set(recs.flatMap((r) => r.kids.map((k: Layer) => k.id))); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  const undoIt = () => { for (const r of [...recs].reverse()) { const i = r.list.indexOf(r.kids[0]); if (i < 0) continue; r.list.splice(i, r.kids.length, r.F); r.F.children = [...r.kids]; } S.active = recs[0].F.id; LSel.ids = new Set([recs[0].F.id]); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry(recs.length > 1 ? `ungroup ${recs.length} folders` : 'ungroup', doIt, undoIt));
  return recs.length;
}

/** Merge layers into one paint layer that looks the same (masks, effects, blend modes and opacity baked in), like
 *  Photoshop's merge. With several layers selected (side by side in one list) they are merged; with one, it merges
 *  down into the layer below it. Returns a message when it cannot. */
export function mergeSelection(): string | null {
  let ls = topSelected();
  if (ls.length < 2) {
    const A = ls[0] || allLayers().find((x) => x.id === S.active); if (!A) return 'Select the layers to merge';
    const f = findLayer(A.id)!; if (f.index === 0) return 'There is no layer below ' + A.name + ' to merge it into';
    ls = [f.list[f.index - 1], A];
  }
  const recs = ls.map((L) => { const f = findLayer(L.id)!; return { L, list: f.list, index: f.index }; });
  if (recs.some((r) => r.list !== recs[0].list)) return 'Only layers in the same folder can be merged';
  recs.sort((a, b) => a.index - b.index); // bottom to top
  const list = recs[0].list; const top = recs[recs.length - 1];
  const out = newPaintLayer(top.L.name);
  // normals too, when any of the layers has some (painted, decal normal maps, or a fill's normal map)
  const hasN = recs.some((r) => [...walk([r.L])].some(({ L: X }) => X.visible && (X.type === 'paint' ? !!X.rt.normal || !!X.prt?.normal : X.type === 'fill' && X.fill.ch.normal?.on)));
  if (hasN) out.rt.normal = layerRT('normal');
  mergeLayersInto(recs.map((r) => r.L), out, hasN ? [...PAINT_CH, 'normal'] : PAINT_CH);
  out.thumbDirty = true;
  const at = top.index - (recs.length - 1); // where the topmost lands once the others are gone
  const doIt = () => { for (const r of recs) { const i = list.indexOf(r.L); if (i >= 0) list.splice(i, 1); } insertRaw(out, list, at); S.active = out.id; S.target = 'content'; S.effect = null; LSel.ids = new Set([out.id]); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  const undoIt = () => { const i = list.indexOf(out); if (i >= 0) list.splice(i, 1); for (const r of recs) list.splice(Math.min(r.index, list.length), 0, r.L); for (const r of recs) for (const { L: X } of walk([r.L])) if (X.type === 'fill') X.fillDirty = true; S.active = top.L.id; LSel.ids = new Set(recs.map((r) => r.L.id)); markAll(); bus.emit('layers'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry(`merge ${recs.length} layers`, doIt, undoIt, () => { if (!findLayer(out.id)) disposeLayer(out); else for (const r of recs) if (!findLayer(r.L.id)) disposeLayer(r.L); }));
  return null;
}
