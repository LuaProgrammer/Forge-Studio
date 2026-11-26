// Taking objects out of a document and putting them into one (the clipboard, the Library panel): every node of the
// picked objects as JSON, where each picked object sits in the world, and the pictures they use.
import type { Store } from './model/store';
import type { VNode } from './model/types';
import { invert, matrixToTransform, multiply, type Mat } from './math/matrix';
import { uid } from './model/factory';
import { isContainer } from './model/types';
import { selectionBounds } from './geometry/compute';
import { byPaintOrder, topLevelSelection, translateWorld } from './commands';

export interface NodeBundle { nodes: VNode[]; roots: { id: string; world: number[] }[]; assets: Record<string, string> }

/** A copy of objects (with everything inside them and the pictures they use). */
export function captureNodes(s: Store, ids = topLevelSelection(s)): NodeBundle {
  const roots = byPaintOrder(s, ids);
  const nodes: VNode[] = [];
  const assets: Record<string, string> = {};
  for (const id of roots) for (const nid of [id, ...s.descendants(id)]) {
    const n = JSON.parse(JSON.stringify(s.get(nid))) as VNode;
    nodes.push(n);
    if (n.type === 'image' && s.doc.assets[n.asset]) assets[n.asset] = s.doc.assets[n.asset];
    for (const p of [n.style.fill, n.style.stroke]) if (p.type === 'image' && s.doc.assets[p.asset]) assets[p.asset] = s.doc.assets[p.asset];
  }
  return { nodes, roots: roots.map((id) => ({ id, world: [...s.worldMatrix(id)] })), assets };
}

/** Put a copy of a bundle into the document (new ids, the insertion layer). With `center`, centered there. */
export function placeNodes(s: Store, b: NodeBundle, center?: { x: number; y: number }): string[] {
  Object.assign(s.doc.assets, b.assets);
  const map = new Map(b.nodes.map((n) => [n.id, uid()]));
  const parent = s.insertionParent();
  const pinv = invert(s.worldMatrix(parent));
  const created: string[] = [];
  for (const src of b.nodes) {
    const n = JSON.parse(JSON.stringify(src)) as VNode;
    n.id = map.get(src.id)!;
    if (isContainer(n)) n.children = n.children.map((ch) => map.get(ch)!);
    const root = b.roots.find((r) => r.id === src.id);
    if (root) {
      n.parent = parent;
      n.transform = matrixToTransform(multiply(pinv, root.world as Mat), n.transform.pivotX, n.transform.pivotY);
      s.doc.nodes[n.id] = n;
      s.childrenOf(parent).push(n.id);
      created.push(n.id);
    } else { n.parent = map.get(src.parent!) ?? null; s.doc.nodes[n.id] = n; }
  }
  // Placed objects come in folded in the Layers panel (their groups closed), however they were saved.
  for (const src of b.nodes) { const n = s.doc.nodes[map.get(src.id)!]; if (n && isContainer(n) && n.type !== 'layer') (n as { expanded?: boolean }).expanded = false; }
  for (const id of created) s.changed(id);
  s.emit('structure');
  if (center) {
    const bb = selectionBounds(s, created);
    if (bb) for (const id of created) translateWorld(s, id, Math.round(center.x - (bb.x + bb.w / 2)), Math.round(center.y - (bb.y + bb.h / 2)));
  }
  return created;
}
