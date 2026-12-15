// Inkscape's symbols: Object › Objects to Symbol turns the selection into a master kept outside the layers (like
// <defs><symbol>), leaving a clone in its place; the Symbols panel places more clones. Editing a master is done by
// unlinking a clone, changing it and turning it back into a symbol under the same name ("Replace").
import type { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import { byPaintOrder, topLevelSelection, translateWorld } from '@forge/drawing/commands';
import type { VNode } from '@forge/drawing/model/types';

export const symbolList = (s: Store) => (s.doc.symbols ?? []).filter((x) => s.get(x.id));

/** The selection becomes a symbol; a clone stays where it was. Returns the clone's id. */
export function objectsToSymbol(s: Store, name?: string, key?: string, ids = byPaintOrder(s, topLevelSelection(s))): string | null {
  if (!ids.length) return null;
  const b = selectionBounds(s, ids)!;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const parent = s.get(ids[ids.length - 1])!.parent, at = (parent ? (s.get(parent) as { children: string[] }).children : s.doc.root).indexOf(ids[ids.length - 1]);
  const master = createNode({ type: 'group', name: name ?? (ids.length === 1 ? s.get(ids[0])!.name : 'Symbol') });
  s.insert(master, null);
  for (const id of ids) s.move(id, master.id);
  // Center the content on the master's origin, so a placed symbol is centered on the pointer.
  for (const id of ids) translateWorld(s, id, -cx, -cy);
  s.stash(master.id);
  s.doc.symbols = [...symbolList(s), { id: master.id, name: master.name, key }];
  const clone = createNode({ type: 'clone', ref: master.id, name: master.name } as never) as VNode;
  clone.transform = { ...clone.transform, x: cx, y: cy };
  s.insert(clone, parent, Math.max(0, at - ids.length + 1));
  s.setSelection([clone.id]);
  return clone.id;
}

/** Place a symbol (a clone of its master) centered at a point. */
export function placeSymbol(s: Store, master: string, x: number, y: number): string | null {
  const m = s.get(master);
  if (!m) return null;
  const clone = createNode({ type: 'clone', ref: master, name: m.name } as never) as VNode;
  clone.transform = { ...clone.transform, x, y };
  s.insert(clone, s.insertionParent());
  s.setSelection([clone.id]);
  return clone.id;
}

/** Remove a symbol: its clones become plain objects first. */
export function deleteSymbol(s: Store, master: string) {
  s.doc.symbols = symbolList(s).filter((x) => x.id !== master);
  s.remove(master);
}
