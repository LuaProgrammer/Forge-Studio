// Linked Library items (Illustrator's linked library graphics, Inkscape's symbols): a placed item is one group that
// remembers the item it came from (`GroupNode.libLink`). Its children are the item's objects, centered on the group's
// origin, so the group's own move, turn and scale stay when the item is updated and the children are swapped.
import { Store } from '@forge/drawing/model/store';
import type { GroupNode, VNode } from '@forge/drawing/model/types';
import { createNode } from '@forge/drawing/model/factory';
import { placeNodes, captureNodes, type NodeBundle } from '@forge/drawing/placement';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import { apply, invert, translate } from '@forge/drawing/math/matrix';

/** What a linked copy needs from a Library item. */
export interface LinkSource { id: string; name: string; ver?: number; data: NodeBundle }

const isLinked = (n: VNode | undefined): n is GroupNode & { libLink: NonNullable<GroupNode['libLink']> } => !!n && n.type === 'group' && !!n.libLink;

/** The middle of a bundle's objects, where they were saved (worked out in a scratch document). */
export function bundleCenter(b: NodeBundle): { x: number; y: number } {
  const s = new Store();
  const ids = placeNodes(s, b);
  const bb = selectionBounds(s, ids);
  return bb ? { x: bb.x + bb.w / 2, y: bb.y + bb.h / 2 } : { x: 0, y: 0 };
}

/** Fill a linked group with the item's objects, centered on the group's origin. */
function fill(s: Store, g: GroupNode, src: LinkSource) {
  const c = bundleCenter(src.data);
  return placeNodes(s, src.data, undefined, { parent: g.id, offset: translate(-c.x, -c.y) });
}

/** Place a linked copy of an item, centered on a world point. Returns the group's id. */
export function placeLinked(s: Store, src: LinkSource, at: { x: number; y: number }, parent = s.insertionParent()): string {
  const g = createNode({ type: 'group', name: src.name }) as GroupNode;
  g.libLink = { item: src.id, ver: src.ver ?? 1, name: src.name };
  g.expanded = false;
  const p = apply(invert(s.worldMatrix(parent)), at);
  g.transform = { ...g.transform, x: p.x, y: p.y, pivotX: 0, pivotY: 0 };
  s.insert(g, parent);
  fill(s, g, src);
  s.changed(g.id);
  return g.id;
}

/** Every linked copy of an item in this document (all items when `item` is left out). */
export function linkedCopies(s: Store, item?: string): string[] {
  return Object.values(s.doc.nodes).filter((n) => isLinked(n) && (!item || n.libLink.item === item) && attached(s, n.id)).map((n) => n.id);
}
/** In the layer tree (not a stashed symbol master or a removed leftover). */
function attached(s: Store, id: string) {
  let n = s.get(id);
  while (n?.parent) n = s.get(n.parent);
  return !!n && s.doc.root.includes(n.id);
}

/** Swap a linked copy's children for the item's current objects (its own transform, style and name stay). */
export function refreshCopy(s: Store, id: string, src: LinkSource) {
  const g = s.get(id);
  if (!isLinked(g)) return;
  const wasSel = s.selection.includes(id);
  for (const ch of [...g.children]) s.remove(ch);
  fill(s, g, src);
  g.libLink = { ...g.libLink, ver: src.ver ?? 1, name: src.name };
  s.changed(id);
  if (wasSel && !s.selection.includes(id)) s.setSelection([...s.selection, id]);
}

/** Refresh every copy of an item in this document; returns how many there were. */
export function refreshItem(s: Store, src: LinkSource): number {
  const ids = linkedCopies(s, src.id);
  for (const id of ids) refreshCopy(s, id, src);
  return ids.length;
}

/** Copies older than their item (an item updated while this document was closed or in another tab). */
export function staleCopies(s: Store, find: (item: string) => LinkSource | undefined): { id: string; src: LinkSource }[] {
  const out: { id: string; src: LinkSource }[] = [];
  for (const id of linkedCopies(s)) {
    const g = s.get(id) as GroupNode, src = find(g.libLink!.item);
    if (src && (src.ver ?? 1) > g.libLink!.ver) out.push({ id, src });
  }
  return out;
}

/** Make linked copies plain groups (they stop following the item). */
export function unlink(s: Store, ids: string[]) {
  let n = 0;
  for (const id of ids) { const g = s.get(id); if (isLinked(g)) { delete (g as GroupNode).libLink; s.changed(id); n++; } }
  return n;
}

/** The linked group an object is (or is inside), if any. */
export function linkedGroupOf(s: Store, id: string): string | null {
  for (let n = s.get(id); n; n = n.parent ? s.get(n.parent) : undefined) if (isLinked(n)) return n.id;
  return null;
}

/**
 * The objects to save for an item from a selection. A lone linked copy gives its children (so editing a copy and
 * updating the item from it does not nest the item in itself); links to the item being updated are dropped.
 */
export function captureForItem(s: Store, ids: string[], itemId?: string): NodeBundle {
  const one = ids.length === 1 ? s.get(ids[0]) : undefined;
  const pick = isLinked(one) ? one.children : ids;
  const b = captureNodes(s, pick);
  if (itemId) for (const n of b.nodes) if (n.type === 'group' && n.libLink?.item === itemId) delete n.libLink;
  return b;
}
