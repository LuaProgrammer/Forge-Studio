import { apply, applyVec, invert, matrixToTransform, movePivot, multiply, transformToMatrix, translate, type Mat, type Rect } from './math/matrix';
import type { Store } from './model/store';
import { createNode, uid } from './model/factory';
import { isContainer, type BooleanOp, type ContainerNode, type PathData, type PathNode, type VNode } from './model/types';
import { localBounds, nodeGeometry, radialInstances, selectionBounds, worldBounds } from './geometry/compute';
import { clonePath, flattenPath, pathBounds, transformPath, translatePath } from './geometry/path';
import { engine } from './geometry/boolean';
import { fitRing } from './geometry/fit';

/** Commands operate on the store and commit one undo step each. */

export function topLevelSelection(store: Store, ids = store.selection): string[] {
  const set = new Set(ids);
  return ids.filter((id) => !store.ancestors(id).some((a) => set.has(a)));
}

/** Sort ids by paint order (bottom first). */
export function byPaintOrder(store: Store, ids: string[]): string[] {
  const order = new Map(store.orderedIds().map((id, i) => [id, i]));
  return [...ids].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
}

export function indexInParent(store: Store, id: string) {
  const n = store.get(id)!;
  return store.childrenOf(n.parent).indexOf(id);
}

/** Translate a node by a world-space delta. */
export function translateWorld(store: Store, id: string, dx: number, dy: number, silent = true) {
  const n = store.get(id);
  if (!n) return;
  const inv = invert(store.parentWorld(id));
  const d = applyVec(inv, { x: dx, y: dy });
  store.update(id, { transform: { x: n.transform.x + d.x, y: n.transform.y + d.y } }, silent);
}

/** Put the pivot at the centre of the local bounds without moving the node. */
export function centerPivot(store: Store, id: string) {
  const n = store.get(id);
  const b = localBounds(store, id);
  if (!n || !b) return;
  store.update(id, { transform: movePivot(n.transform, b.x + b.w / 2, b.y + b.h / 2) }, true);
}

/** Shift a path's geometry so its bounds start at (0,0), compensating in the transform. */
export function normalizePathOrigin(store: Store, id: string) {
  const n = store.get<PathNode>(id);
  if (!n || n.type !== 'path') return;
  const b = pathBounds(n.d);
  if (!b) return;
  const m: Mat = multiply(transformToMatrix(n.transform), translate(b.x, b.y));
  const t = matrixToTransform(m, 0, 0);
  const d = translatePath(n.d, -b.x, -b.y);
  store.update<PathNode>(id, { d, transform: movePivot(t, b.w / 2, b.h / 2) }, true);
}

export function cloneSubtree(store: Store, id: string, parent: string | null, index?: number): string {
  const map = new Map<string, string>();
  const collect = (nid: string) => { map.set(nid, uid()); for (const c of store.childrenOf(nid)) collect(c); };
  collect(id);
  const make = (nid: string, p: string | null): VNode => {
    const src = JSON.parse(JSON.stringify(store.get(nid))) as VNode;
    src.id = map.get(nid)!;
    src.parent = p;
    if (isContainer(src)) src.children = (src.children as string[]).map((c) => map.get(c)!);
    return src;
  };
  const rootNode = make(id, parent);
  const all: VNode[] = [rootNode];
  const walk = (nid: string) => { for (const c of store.childrenOf(nid)) { all.push(make(c, map.get(nid)!)); walk(c); } };
  walk(id);
  for (const n of all.slice(1)) store.doc.nodes[n.id] = n;
  store.insert(rootNode, parent, index);
  return rootNode.id;
}

export function duplicate(store: Store) {
  const ids = byPaintOrder(store, topLevelSelection(store));
  if (!ids.length) return;
  const out = ids.map((id) => cloneSubtree(store, id, store.get(id)!.parent, indexInParent(store, id) + 1));
  store.setSelection(out);
  store.commit('Duplicate');
}

export function deleteSelection(store: Store) {
  const ids = topLevelSelection(store);
  if (!ids.length) return;
  for (const id of ids) store.remove(id);
  store.setSelection([]);
  store.commit('Delete');
}

export function wrapSelection(store: Store, node: ContainerNode, ids = byPaintOrder(store, topLevelSelection(store))): string | null {
  if (!ids.length) return null;
  const top = ids[ids.length - 1];
  const parent = store.get(top)!.parent;
  const index = indexInParent(store, top) + 1;
  store.insert(node, parent, index);
  for (const id of ids) store.move(id, node.id);
  centerPivot(store, node.id);
  store.setSelection([node.id]);
  return node.id;
}

export function group(store: Store) {
  if (!store.selection.length) return;
  if (wrapSelection(store, createNode({ type: 'group' }))) store.commit('Group');
}

export function ungroup(store: Store) {
  const out: string[] = [];
  for (const id of topLevelSelection(store)) {
    const n = store.get(id);
    if (!n || !(n.type === 'group' || n.type === 'boolean' || n.type === 'radial')) { out.push(id); continue; }
    const parent = n.parent;
    let idx = indexInParent(store, id);
    for (const c of [...n.children]) {
      store.move(c, parent, ++idx);
      const child = store.get(c)!;
      if (n.style.opacity < 1) store.update(c, { style: { opacity: child.style.opacity * n.style.opacity } }, true);
      out.push(c);
    }
    store.remove(id);
  }
  store.setSelection(out);
  store.commit('Ungroup');
}

export function createBoolean(store: Store, op: BooleanOp) {
  const ids = byPaintOrder(store, topLevelSelection(store));
  // Re-op an existing boolean when it's the only selection.
  if (ids.length === 1 && store.get(ids[0])?.type === 'boolean') {
    store.update(ids[0], { op } as Partial<VNode>);
    store.commit(`Boolean ${op}`);
    return;
  }
  if (ids.length < 2) { store.emit('status', 'Select two or more shapes for a boolean operation'); return; }
  const bottom = store.get(ids[0])!;
  const node = createNode({ type: 'boolean', op, name: op[0].toUpperCase() + op.slice(1), style: JSON.parse(JSON.stringify(bottom.style)) });
  node.style.fillRule = 'evenodd';
  wrapSelection(store, node, ids);
  store.commit(`Boolean ${op}`);
}

/** Replace a node with a path holding the given geometry (keeps id, transform, style, place). */
function replaceWithPath(store: Store, id: string, d: PathData, evenodd = false) {
  const n = store.get(id)!;
  for (const c of [...store.childrenOf(id)]) store.remove(c);
  const path: PathNode = {
    id, type: 'path', name: n.type === 'path' ? n.name : n.name.replace(/^(Rectangle|Ellipse|Boolean|Union|Subtract|Intersect|Exclude|Radial Array)$/, 'Path'),
    parent: n.parent, visible: n.visible, locked: n.locked, transform: { ...n.transform },
    style: { ...n.style, fillRule: evenodd ? 'evenodd' : n.style.fillRule }, rev: n.rev, d, slice: n.slice, exportScales: n.exportScales,
  };
  store.doc.nodes[id] = path;
  store.changed(id);
  store.emit('structure');
}

/** Polygon rings → clean editable Béziers. */
export function ringsToFittedPath(rings: { x: number; y: number }[][]): PathData {
  return rings.filter((r) => r.length >= 3).map((r) => fitRing(engine().simplify(r, 0.04), true, 0.35));
}

export function bakeNode(store: Store, id: string): boolean {
  const n = store.get(id);
  if (!n) return false;
  switch (n.type) {
    case 'rect': case 'ellipse': {
      replaceWithPath(store, id, clonePath(nodeGeometry(store, id) ?? []));
      return true;
    }
    case 'boolean': {
      const d = nodeGeometry(store, id) ?? [];
      replaceWithPath(store, id, ringsToFittedPath(d.map((s) => s.nodes.map((a) => ({ x: a.x, y: a.y })))), true);
      return true;
    }
    case 'radial': {
      if (n.params.mode === 'wedge') { replaceWithPath(store, id, clonePath(nodeGeometry(store, id) ?? [])); return true; }
      // Clone mode → expand into a group of real copies.
      const g = createNode({ type: 'group', name: n.name, transform: { ...n.transform }, style: { ...n.style } });
      const parent = n.parent, index = indexInParent(store, id);
      store.insert(g, parent, index);
      for (const inst of radialInstances(store, n)) for (const c of n.children) {
        const cid = cloneSubtree(store, c, g.id);
        const child = store.get(cid)!;
        const m = multiply(inst, transformToMatrix(child.transform));
        store.update(cid, { transform: matrixToTransform(m, child.transform.pivotX, child.transform.pivotY) }, true);
      }
      store.remove(id);
      store.setSelection([g.id], false);
      return true;
    }
    case 'group': case 'layer': {
      let any = false;
      for (const c of [...n.children]) any = bakeNode(store, c) || any;
      return any;
    }
    default: return false;
  }
}

export function bakeSelection(store: Store) {
  const ids = topLevelSelection(store);
  let any = false;
  for (const id of ids) any = bakeNode(store, id) || any;
  if (any) { store.setSelection(store.selection.filter((s) => store.get(s))); store.commit('Bake to Path'); }
  else store.emit('status', 'Nothing to bake (text and images stay as-is)');
}

// ───────────── z-order ─────────────
export function zOrder(store: Store, mode: 'raise' | 'lower' | 'top' | 'bottom') {
  const ids = byPaintOrder(store, topLevelSelection(store));
  const list = mode === 'raise' || mode === 'top' ? [...ids].reverse() : ids;
  for (const id of list) {
    const n = store.get(id)!;
    const sib = store.childrenOf(n.parent);
    const i = sib.indexOf(id);
    const to = mode === 'raise' ? Math.min(sib.length - 1, i + 1) : mode === 'lower' ? Math.max(0, i - 1) : mode === 'top' ? sib.length - 1 : 0;
    if (to === i) continue;
    sib.splice(i, 1);
    sib.splice(to, 0, id);
    store.changed(id);
  }
  store.emit('structure');
  store.commit('Reorder');
}

// ───────────── align & distribute ─────────────
export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
export function align(store: Store, mode: AlignMode) {
  const ids = topLevelSelection(store);
  if (!ids.length) return;
  const target: Rect = ids.length === 1 ? { x: 0, y: 0, w: store.doc.width, h: store.doc.height } : selectionBounds(store, ids)!;
  for (const id of ids) {
    const b = worldBounds(store, id);
    if (!b) continue;
    let dx = 0, dy = 0;
    if (mode === 'left') dx = target.x - b.x;
    if (mode === 'hcenter') dx = target.x + target.w / 2 - (b.x + b.w / 2);
    if (mode === 'right') dx = target.x + target.w - (b.x + b.w);
    if (mode === 'top') dy = target.y - b.y;
    if (mode === 'vcenter') dy = target.y + target.h / 2 - (b.y + b.h / 2);
    if (mode === 'bottom') dy = target.y + target.h - (b.y + b.h);
    translateWorld(store, id, dx, dy);
  }
  store.emit('change');
  store.commit('Align');
}

export function distribute(store: Store, axis: 'x' | 'y') {
  const ids = topLevelSelection(store);
  if (ids.length < 3) return;
  const items = ids.map((id) => ({ id, b: worldBounds(store, id)! })).filter((i) => i.b);
  items.sort((a, b) => (axis === 'x' ? a.b.x - b.b.x : a.b.y - b.b.y));
  const first = items[0].b, last = items[items.length - 1].b;
  const span = axis === 'x' ? last.x + last.w - first.x : last.y + last.h - first.y;
  const total = items.reduce((s, i) => s + (axis === 'x' ? i.b.w : i.b.h), 0);
  const gap = (span - total) / (items.length - 1);
  let cur = axis === 'x' ? first.x : first.y;
  for (const it of items) {
    const pos = axis === 'x' ? it.b.x : it.b.y;
    translateWorld(store, it.id, axis === 'x' ? cur - pos : 0, axis === 'y' ? cur - pos : 0);
    cur += (axis === 'x' ? it.b.w : it.b.h) + gap;
  }
  store.emit('change');
  store.commit('Distribute');
}

export function flip(store: Store, axis: 'x' | 'y') {
  for (const id of topLevelSelection(store)) {
    const n = store.get(id)!;
    store.update(id, { transform: axis === 'x' ? { scaleX: -n.transform.scaleX } : { scaleY: -n.transform.scaleY } }, true);
  }
  store.emit('change');
  store.commit(axis === 'x' ? 'Flip horizontal' : 'Flip vertical');
}

/** Set pivot to a relative position (0..1) of the local bounds. */
export function setPivotRelative(store: Store, id: string, rx: number, ry: number) {
  const n = store.get(id);
  const b = localBounds(store, id);
  if (!n || !b) return;
  store.update(id, { transform: movePivot(n.transform, b.x + b.w * rx, b.y + b.h * ry) });
}

export function selectAll(store: Store) {
  const scope = store.scope ?? store.activeLayer;
  const ids = (scope ? store.childrenOf(scope) : store.doc.root).filter((id) => store.isVisible(id) && !store.isLocked(id));
  store.setSelection(ids);
}

export function addLayer(store: Store) {
  const count = store.doc.root.filter((id) => store.get(id)?.type === 'layer').length;
  const layer = createNode({ type: 'layer', name: `Layer ${count + 1}` });
  const idx = store.activeLayer ? store.doc.root.indexOf(store.activeLayer) + 1 : store.doc.root.length;
  store.insert(layer, null, idx);
  store.activeLayer = layer.id;
  store.setSelection([]);
  store.commit('Add layer');
}

/** Wrap selection (or create a wedge ring) as a parametric radial array. */
export function createRadial(store: Store) {
  const ids = topLevelSelection(store);
  if (ids.length) {
    const b = selectionBounds(store, ids)!;
    const node = createNode({ type: 'radial', name: 'Radial Array' });
    node.params = { ...node.params, mode: 'clone', radius: Math.max(40, Math.round(Math.max(b.w, b.h) * 1.5)) };
    node.style = { ...node.style, fill: { type: 'none' } };
    wrapSelection(store, node, byPaintOrder(store, ids));
    // The array's origin is its centre: place it where the template was.
    const o = apply(invert(store.parentWorld(node.id)), { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    store.update(node.id, { transform: { x: o.x, y: o.y, pivotX: 0, pivotY: 0, rotation: 0, scaleX: 1, scaleY: 1 } }, true);
    centerPivot(store, node.id);
  } else {
    const node = createNode({ type: 'radial', name: 'Radial Menu' });
    node.transform = { ...node.transform, x: Math.round(store.doc.width / 2), y: Math.round(store.doc.height / 2) };
    node.style = { ...node.style, fill: { type: 'solid', color: '#2b2f38', alpha: 0.92 }, stroke: { type: 'solid', color: '#4c8dff', alpha: 1 }, strokeWidth: 2, lineJoin: 'round' };
    store.insert(node, store.insertionParent());
    store.setSelection([node.id]);
  }
  store.commit('Radial array');
}

/** Offset (outset/inset) selected shapes by `distance` px, baking them to paths. */
export function offsetSelection(store: Store, distance: number) {
  for (const id of topLevelSelection(store)) {
    const n = store.get(id);
    if (!n || !(n.type === 'path' || n.type === 'rect' || n.type === 'ellipse' || n.type === 'boolean' || n.type === 'radial')) continue;
    const d = nodeGeometry(store, id);
    if (!d) continue;
    const rings = flattenPath(d, 0.1).filter((r) => r.closed && r.pts.length >= 3).map((r) => r.pts);
    const out = engine().offset(rings, n.style.fillRule === 'evenodd' || n.type === 'boolean' ? 1 : 0, distance);
    replaceWithPath(store, id, ringsToFittedPath(out), true);
  }
  store.commit(distance > 0 ? 'Outset' : 'Inset');
}

/** Combine selected shapes into one compound path (Inkscape Ctrl+K). */
export function combine(store: Store) {
  const ids = byPaintOrder(store, topLevelSelection(store)).filter((id) => nodeGeometry(store, id));
  if (ids.length < 2) return;
  const target = ids[ids.length - 1];
  const tInv = invert(store.worldMatrix(target));
  const parts: PathData = [];
  for (const id of ids) {
    const m = multiply(tInv, store.worldMatrix(id));
    parts.push(...transformPath(nodeGeometry(store, id)!, m));
  }
  replaceWithPath(store, target, parts);
  for (const id of ids) if (id !== target) store.remove(id);
  store.setSelection([target]);
  store.commit('Combine');
}

/** Split a compound path into one path per subpath (Inkscape Shift+Ctrl+K). */
export function breakApart(store: Store) {
  const out: string[] = [];
  for (const id of topLevelSelection(store)) {
    const n = store.get<PathNode>(id);
    if (!n || n.type !== 'path' || n.d.length < 2) { out.push(id); continue; }
    let idx = indexInParent(store, id);
    for (const sp of n.d) {
      const p = createNode({ type: 'path', name: n.name, d: [JSON.parse(JSON.stringify(sp))], transform: { ...n.transform }, style: JSON.parse(JSON.stringify(n.style)) });
      store.insert(p, n.parent, ++idx);
      normalizePathOrigin(store, p.id);
      out.push(p.id);
    }
    store.remove(id);
  }
  store.setSelection(out);
  store.commit('Break apart');
}


/** Fold non-unit scale of rect/ellipse/image into their width/height (crisp UI sizes, unscaled corner radii). */
export function normalizeScale(store: Store, id: string) {
  const n = store.get(id);
  if (!n || !(n.type === 'rect' || n.type === 'ellipse' || n.type === 'image')) return;
  const t = n.transform;
  const ax = Math.abs(t.scaleX), ay = Math.abs(t.scaleY);
  if (Math.abs(ax - 1) < 1e-9 && Math.abs(ay - 1) < 1e-9) return;
  if (ax < 1e-9 || ay < 1e-9) return;
  store.update(id, {
    w: n.w * ax, h: n.h * ay,
    transform: {
      x: t.x + t.pivotX - ax * t.pivotX, y: t.y + t.pivotY - ay * t.pivotY,
      pivotX: t.pivotX * ax, pivotY: t.pivotY * ay, scaleX: Math.sign(t.scaleX), scaleY: Math.sign(t.scaleY),
    },
  } as Partial<VNode>, true);
}
