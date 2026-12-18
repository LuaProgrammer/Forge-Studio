// Linked copies (a reusable composition inside another, like After Effects' precomps): a group placed from a library item that
// follows it. Updating the item redraws what is inside every copy and keeps each copy's own transform, timing, effects and
// masks. Copies in other tabs and in projects opened later follow when they come to the front.
import { descendantsOf, isGroup, normalizeOrder } from '@forge/motion/core/groups';
import { P } from '@forge/motion/core/model/project';
import { freshLayers, shiftLayers } from '@forge/motion/core/refs';
import { findItem, updateItem, type LibItem } from '../io/library';
import { layerById } from '../state/app-state';
import { loadBundle } from './apply';
import { bundleOf } from './capture';

export const linkedCopies = (id?: string) => P.layers.filter((l) => l.lib && (!id || l.lib.id === id));
/** Put the item's layers into a copy again. */
export function refreshCopy(G, it: LibItem) {
  const old = new Set(descendantsOf(G)), made = freshLayers(it.data!.layers);
  for (const l of made) if (!l.parent) l.parent = G.id;
  shiftLayers(made, G.shift || 0);
  P.layers = P.layers.filter((l) => !old.has(l));
  P.layers.splice(P.layers.indexOf(G) + 1, 0, ...made); normalizeOrder();
  G.lib = { id: it.id, ver: it.ver ?? 1 };
}
/** Bring every copy that is behind its item up to date. Returns how many were. */
export async function syncCopies(): Promise<number> {
  const behind = linkedCopies().map((G) => ({ G, it: findItem(G.lib.id)?.item })).filter((x) => x.it?.data && (x.it.ver ?? 1) > (x.G.lib.ver ?? 1));
  if (!behind.length) return 0;
  const p = P; await Promise.all([...new Set<LibItem>(behind.map((x) => x.it!))].map((it) => loadBundle(it.data!)));
  if (P !== p) return 0;
  for (const x of behind) { const G = layerById(x.G.id); if (G) refreshCopy(G, x.it!); }
  return behind.length;
}
/** Make the item what these layers are now. From one of its copies: that copy's contents. */
export function bundleFor(it: LibItem, tops: any[]) {
  const G = tops.length === 1 && isGroup(tops[0]) && tops[0].lib?.id === it.id ? tops[0] : null;
  if (!G) {
    const b = bundleOf(tops), o = it.data!.box, dx = o[0] + o[2] / 2 - b.box[0] - b.box[2] / 2, dy = o[1] + o[3] / 2 - b.box[1] - b.box[3] / 2;
    // Keep the middle where it was, so copies don't jump.
    for (const L of b.layers) if (!L.parent) { const p = L.props.position; p.v = [p.v[0] + dx, p.v[1] + dy]; p.k?.forEach((k) => { k.v = [k.v[0] + dx, k.v[1] + dy]; }); }
    b.box[0] += dx; b.box[1] += dy; return b;
  }
  const kids = descendantsOf(G), was = it.data!, layers = freshLayers(kids);
  shiftLayers(layers, -(G.shift || 0));
  const full = bundleOf([G]);
  return { ...was, layers, assets: full.assets, fonts: full.fonts };
}
export function updateFrom(libId: string, it: LibItem, tops: any[]) {
  const src = tops.length === 1 && tops[0].lib?.id === it.id ? tops[0] : null, next = updateItem(libId, it.id, { data: bundleFor(it, tops), thumb: undefined });
  if (src && next) src.lib.ver = next.ver;
  return next;
}
export const unlinkCopies = (Gs: any[]) => { for (const G of Gs) delete G.lib; };
