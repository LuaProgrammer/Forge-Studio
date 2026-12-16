import { nextLayerColor } from './model/layers';
import { apply, applyVec, identity, invert, matrixToTransform, movePivot, multiply, normAngle, transformToMatrix, translate, type Mat, type Rect } from './math/matrix';
import { Store } from './model/store';
import { createNode, solid, uid } from './model/factory';
import { textGlyphs } from './geometry/textglyphs';
import { textOutlines } from './geometry/textoutline';
import { isContainer, type BooleanOp, type ContainerNode, type PathData, type PathNode, type Style, type SubPath, type VNode } from './model/types';
import { leafCurves, localBounds, metaballOf, metaballRingsOf, metaballStyle, nodeGeometry, radialInstances, selectionBounds, worldBounds } from './geometry/compute';
import { CurveSource, rebuildRing } from './geometry/curve-keep';
import { liveShape, shapeNode } from './geometry/shapes';
import { anchor, clonePath, flattenPath, pathBounds, polygonArea, transformPath, translatePath } from './geometry/path';
import { offsetPathStructural } from './geometry/pathoffset';
import { applyLiveCorners, hasLiveCorners, rectCorner, starPath } from './geometry/corners';
import { engine } from './geometry/boolean';
import { hasGradient, refitStyle } from './paint/refit';
import { fitRing } from './geometry/fit';
import { ownPatches } from './cloneown';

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

/** Put the pivot at the center of the local bounds without moving the node. */
export function centerPivot(store: Store, id: string) {
  const n = store.get(id);
  const b = localBounds(store, id);
  if (!n || !b) return;
  store.update(id, { transform: movePivot(n.transform, b.x + b.w / 2, b.y + b.h / 2) }, true);
}

/**
 * Give objects that were just made (by an extension, the 3D importer, Trace Bitmap…) their rotation center in their
 * middle when they have none of their own (still at their origin, 0,0) — groups and shapes alike. Radial menus keep
 * theirs: their origin is the menu's center.
 */
export function centerNewPivots(store: Store, ids: string[]) {
  for (const id of ids) {
    const n = store.get(id);
    if (!n || n.type === 'layer' || (n.type === 'group' && n.radialMenu) || n.generated === 'radial') continue;
    if (n.transform.pivotX === 0 && n.transform.pivotY === 0) centerPivot(store, id);
  }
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

/**
 * Where duplicates go (Preferences › Editing › Duplicates go): 'top' = the top of their own layer or group (above
 * everything there, the default), 'above' = right above each original. Set by the app from the preferences.
 */
export const duplicateSettings = { place: 'top' as 'top' | 'above' };

/** Copy objects (in paint order, so they keep their order among themselves) where duplicates go. Returns the copies. */
export function duplicateIds(store: Store, ids: string[]): string[] {
  return byPaintOrder(store, ids).map((id) => {
    const parent = store.get(id)!.parent;
    const at = duplicateSettings.place === 'above' ? indexInParent(store, id) + 1 : store.childrenOf(parent).length;
    return cloneSubtree(store, id, parent, at);
  });
}

export function duplicate(store: Store) {
  const ids = topLevelSelection(store);
  if (!ids.length) return;
  const out = duplicateIds(store, ids);
  store.setSelection(out);
  store.commit('Duplicate');
}

// ───────────── clones (Inkscape) ─────────────
/** Edit › Clone › Create Clone (Alt+D): a live copy right above each selected object. */
export function cloneSelection(store: Store) {
  const ids = byPaintOrder(store, topLevelSelection(store));
  if (!ids.length) return;
  const out = ids.map((id) => {
    const o = store.get(id)!;
    const c = createNode({ type: 'clone', ref: id, name: `${o.name} (clone)` } as never) as VNode;
    c.transform = { ...o.transform };
    store.insert(c, o.parent, indexInParent(store, id) + 1);
    return c.id;
  });
  store.setSelection(out);
  store.commit('Clone');
}

/** Replace a clone with a plain copy of its original (in the clone's place). Returns the copy's id. */
export function unlinkClone(store: Store, id: string): string | null {
  const c = store.get(id);
  if (c?.type !== 'clone' || !store.get(c.ref)) return null;
  const copy = cloneSubtree(store, c.ref, c.parent, indexInParent(store, id));
  const n = store.get(copy)!;
  n.transform = { ...c.transform };
  n.name = c.name.replace(/ \(clone\)$/, '');
  // The properties the clone kept for itself stay as they showed (on every shape: fill and stroke; on the top: blur,
  // opacity); a replicated opacity still fades with the clone's own.
  const { leaf, top } = ownPatches(c);
  for (const d of store.descendants(copy)) { const k = store.get(d); if (k) k.style = { ...k.style, ...leaf }; }
  n.style = { ...n.style, ...top };
  if (!c.own?.includes('opacity') && c.style.opacity < 1) n.style = { ...n.style, opacity: n.style.opacity * c.style.opacity };
  store.changed(copy);
  store.remove(id);
  return copy;
}

/** Edit › Clone › Unlink Clone (Alt+Shift+D). */
export function unlinkSelection(store: Store) {
  const out: string[] = [];
  for (const id of topLevelSelection(store)) out.push(unlinkClone(store, id) ?? id);
  store.setSelection(out.filter((id) => store.get(id)));
  store.commit('Unlink clone');
}

/** Edit › Clone › Select Original (Shift+D). */
export function selectOriginal(store: Store) {
  const refs = store.selection.map((id) => store.get(id)).filter((n): n is Extract<VNode, { type: 'clone' }> => n?.type === 'clone').map((n) => n.ref).filter((r) => store.get(r));
  if (refs.length) store.setSelection([...new Set(refs)]);
}

/** Deleting an original turns its clones into plain copies first (Inkscape's default). */
Store.beforeRemove = (store, id) => {
  const gone = new Set([id, ...store.descendants(id)]);
  for (const n of Object.values(store.doc.nodes)) if (n.type === 'clone' && gone.has(n.ref) && !gone.has(n.id)) unlinkClone(store, n.id);
};

export function deleteSelection(store: Store) {
  const ids = topLevelSelection(store);
  // Nothing selected on the canvas: Delete removes the layers picked in the Layers panel.
  if (!ids.length) { const layers = layersIn(store, [...store.layerPicks]); if (layers.length) deleteLayers(store, layers); return; }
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

export function createBoolean(store: Store, op: BooleanOp, live = false) {
  const ids = byPaintOrder(store, topLevelSelection(store));
  // Re-op an existing boolean when it's the only selection.
  if (ids.length === 1 && store.get(ids[0])?.type === 'boolean') {
    store.update(ids[0], { op } as Partial<VNode>);
    store.commit(`Boolean ${op}`);
    return;
  }
  if (ids.length < 2) { store.emit('status', 'Select two or more shapes for a boolean operation'); return; }
  const why = booleanBlocked(store, ids);
  if (why) { store.emit('status', why); store.emit('notice', why); return; }
  const bottom = store.get(ids[0])!;
  const node = createNode({ type: 'boolean', op, name: op[0].toUpperCase() + op.slice(1), style: JSON.parse(JSON.stringify(bottom.style)) });
  node.style.fillRule = 'evenodd';
  wrapSelection(store, node, ids);
  // Inkscape: the result is one plain path right away (style of the bottom object), not a live compound shape.
  if (!live) { bakeNode(store, node.id); store.setSelection([node.id]); }
  store.commit(`${{ union: 'Union', subtract: 'Difference', intersect: 'Intersection', exclude: 'Exclusion' }[op]}`);
}

/**
 * Path operations work on shapes, never on groups (no Illustrator-style compound of groups, and nothing vanishes):
 * a group in the selection, or a shape that covers no area (text, a stroke-only open path), stops the operation with
 * a message instead.
 */
export function booleanBlocked(store: Store, ids: string[]): string | null {
  for (const id of ids) {
    const n = store.get(id);
    if (!n) continue;
    if (n.type === 'group' || n.type === 'layer') return `“${n.name}” is a group: ungroup it (Ctrl+Shift+G) to use path operations on its shapes`;
    if (n.type === 'text') return `“${n.name}” is text: convert it to a path first (Ctrl+Shift+C)`;
    if (n.type === 'path' && n.d.every((sp) => !sp.closed) && n.style.fill.type === 'none') return `“${n.name}” is an open line without a fill: it has no area to combine (Stroke to Path makes one)`;
  }
  return null;
}

/** Replace a node with a path holding the given geometry (keeps id, transform, style, place). */
function replaceWithPath(store: Store, id: string, d: PathData, evenodd = false, style?: Style, keepEffects = false) {
  const n = store.get(id)!;
  const st = style ? JSON.parse(JSON.stringify(style)) as Style : n.style;
  for (const c of [...store.childrenOf(id)]) store.remove(c);
  const path: PathNode = {
    id, type: 'path', name: n.type === 'path' ? n.name : n.name.replace(/^(Rectangle|Ellipse|Boolean|Union|Subtract|Intersect|Exclude|Radial Array)$/, 'Path'),
    parent: n.parent, visible: n.visible, locked: n.locked, transform: { ...n.transform },
    style: { ...st, fillRule: evenodd ? 'evenodd' : st.fillRule }, rev: n.rev, d, slice: n.slice, exportScales: n.exportScales,
  };
  // What the object carries besides its shape stays with it: its data, color tag, weave and where it came from, and
  // (when the shape alone becomes a path, e.g. a turned rectangle resized into a parallelogram) its path effects.
  if (n.data) path.data = n.data;
  if (n.tag) path.tag = n.tag;
  if (n.weave) path.weave = n.weave;
  if (n.generated) path.generated = n.generated;
  if (keepEffects && n.effects?.length) path.effects = n.effects;
  store.doc.nodes[id] = path;
  store.changed(id);
  store.emit('structure');
}

/** Polygon rings → clean editable Béziers. */
/**
 * A boolean result back as a path. With the source curves (in the rings' space) every piece keeps its original
 * Bézier, cut where the shapes cross; without them (or for rings that don't come from them) curves are fitted.
 */
export function ringsToFittedPath(rings: { x: number; y: number }[][], src?: CurveSource | null): PathData {
  return rings.filter((r) => r.length >= 3).map((r) => (src && rebuildRing(r, src)) || fitRing(engine().simplify(r, 0.04), true, 0.35));
}

/**
 * Turn an object into a plain path. With `shapeOnly`, only the shape becomes a path (a rectangle's or star's corners
 * become live corners on it) and its path effects stay live: used when a resize or skew makes a shape something its
 * own type can't hold, so nothing about its look is lost.
 */
export function bakeNode(store: Store, id: string, shapeOnly = false): boolean {
  const n = store.get(id);
  if (!n) return false;
  if (shapeOnly) {
    if (n.type === 'path') return false;
    if (n.type === 'rect' || n.type === 'star' || n.type === 'ellipse') {
      const fx = n.effects;
      n.effects = undefined;
      try { if (!bakeNode(store, id)) return false; } finally { if (store.get(id) === n) n.effects = fx; }
      const p = store.get(id)!;
      if (fx?.length) p.effects = fx;
      return true;
    }
  }
  // A metaball group: one path, painted like its bottom shape, its shapes' own curves kept where the outline
  // runs along them.
  const mb = metaballOf(n);
  if (mb && n.type === 'group') {
    const fx = n.effects!, rest = fx.slice(fx.indexOf(mb) + 1).filter((e) => e.on);
    const d = nodeGeometry(store, id) ?? [];
    const src = new CurveSource(n.children.flatMap((c) => leafCurves(store, c, identity())));
    const out = rest.length ? clonePath(d) : ringsToFittedPath(metaballRingsOf(store, id), src);
    replaceWithPath(store, id, out.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map(({ r: _r, cs: _c, ...a }) => a) })), false, metaballStyle(store, id));
    return true;
  }
  // Path effects: the result becomes the outline (Inkscape's Object to Path).
  if (n.effects?.some((e) => e.on) && n.type !== 'clone') {
    const d = nodeGeometry(store, id);
    if (d) { replaceWithPath(store, id, clonePath(d).map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map(({ r: _r, cs: _c, ...a }) => a) }))); return true; }
  }
  switch (n.type) {
    case 'rect': {
      // Keep corner radii as editable live corners on the new path.
      const pts = [anchor(0, 0), anchor(n.w, 0), anchor(n.w, n.h), anchor(0, n.h)];
      pts.forEach((p, i) => { if (n.radius[i] > 0) { p.r = n.radius[i]; p.cs = rectCorner(n, i); } });
      replaceWithPath(store, id, [{ closed: true, nodes: pts }]);
      return true;
    }
    case 'star': {
      const raw = starPath(n.points, n.outer, n.inner, n.star, 0);
      if (n.corner > 0) raw[0].nodes.forEach((p) => { p.r = n.corner; p.cs = n.cornerStyle ?? 'round'; });
      replaceWithPath(store, id, raw);
      return true;
    }
    case 'path': {
      if (!hasLiveCorners(n.d)) return false;
      replaceWithPath(store, id, applyLiveCorners(n.d).map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map(({ r: _r, cs: _c, ...a }) => a) })));
      return true;
    }
    case 'ellipse': {
      replaceWithPath(store, id, clonePath(nodeGeometry(store, id) ?? []));
      return true;
    }
    case 'boolean': {
      const d = nodeGeometry(store, id) ?? [];
      const src = new CurveSource(n.children.flatMap((c) => leafCurves(store, c, identity())));
      replaceWithPath(store, id, ringsToFittedPath(d.map((s) => s.nodes.map((a) => ({ x: a.x, y: a.y }))), src), true);
      return true;
    }
    case 'offset': {
      replaceWithPath(store, id, clonePath(nodeGeometry(store, id) ?? []), true);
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
    case 'clone': {
      // Unlinks it (a plain copy of the original, in its place), keeps that copy selected, and bakes it too.
      const sel = [...store.selection];
      const c = unlinkClone(store, id);
      if (!c) return false;
      store.setSelection(sel.map((x) => (x === id ? c : x)), false);
      bakeNode(store, c);
      return true;
    }
    case 'text': {
      // Inkscape's Object to Path on text: the letters' outlines (straight, in a box, inside a shape or along a path).
      // Letters colored on their own (rich text) become one path per color, in a group.
      const g = textGlyphs(store, n);
      const colors = [...new Set(g.runs.filter((r) => r.text.trim() || r.under).map((r) => r.color ?? ''))];
      if (colors.length <= 1) {
        const d = textOutlines(n, g);
        if (!d.length) return false;
        replaceWithPath(store, id, d, true, colors[0] ? { ...n.style, fill: solid(colors[0]), fills: undefined } : n.style);
        return true;
      }
      const grp = createNode({ type: 'group', name: n.name, transform: { ...n.transform } });
      store.insert(grp, n.parent, indexInParent(store, id));
      for (const c of colors) {
        const d = textOutlines(n, { ...g, runs: g.runs.filter((r) => (r.color ?? '') === c) });
        if (!d.length) continue;
        const p = createNode({ type: 'path', name: 'Path', d, style: { ...JSON.parse(JSON.stringify(n.style)) as Style, fillRule: 'evenodd', ...(c ? { fill: solid(c), fills: undefined } : {}) } });
        store.insert(p, grp.id);
      }
      store.setSelection(store.selection.map((x) => (x === id ? grp.id : x)), false);
      store.remove(id);
      return true;
    }
    default: return false;
  }
}

export function bakeSelection(store: Store) {
  const ids = topLevelSelection(store);
  let any = false;
  for (const id of ids) any = bakeNode(store, id) || any;
  if (any) { store.setSelection(store.selection.filter((s) => store.get(s))); store.commit('Bake to Path'); }
  else store.emit('status', 'Nothing to bake (images stay as they are)');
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

/**
 * Flip the selection (H / V). One object flips in place; several flip together as one, across the middle of the
 * whole selection, so they swap sides as well as mirroring (Inkscape).
 */
/**
 * Flip horizontally / vertically across the page's axes (Inkscape), whatever each object's own rotation: a turned
 * object mirrors left-right on H, not along its own turned axis. Each object stays put (one object) or moves to its
 * mirrored place in the selection's box (several). In the object's own terms a page mirror is its scale on that axis
 * negated and its rotation reversed, so a plain object keeps rotation 0 (no 180° turn with the other axis flipped).
 */
export function flip(store: Store, axis: 'x' | 'y') {
  const ids = topLevelSelection(store), all = selectionBounds(store, ids);
  if (!all) return;
  const c = { x: all.x + all.w / 2, y: all.y + all.h / 2 };
  const F: Mat = axis === 'x' ? [-1, 0, 0, 1, 2 * c.x, 0] : [1, 0, 0, -1, 0, 2 * c.y];
  for (const id of ids) {
    const n = store.get(id)!, P = store.parentWorld(id), b = worldBounds(store, id);
    if (Math.abs(P[1]) > 1e-9 || Math.abs(P[2]) > 1e-9 || !b) {
      // Inside a turned group: mirror the world matrix itself.
      store.setWorldMatrix(id, multiply(F, store.worldMatrix(id)));
      continue;
    }
    const before = apply(F, { x: b.x + b.w / 2, y: b.y + b.h / 2 });
    const t = n.transform;
    store.update(id, { transform: { rotation: normAngle(-t.rotation), ...(axis === 'x' ? { scaleX: -t.scaleX } : { scaleY: -t.scaleY }) } }, true);
    const a = worldBounds(store, id);
    if (a) translateWorld(store, id, before.x - (a.x + a.w / 2), before.y - (a.y + a.h / 2));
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
  const ids = (scope ? store.childrenOf(scope) : store.doc.root).filter((id) => store.get(id)?.type !== 'layer' && store.isVisible(id) && !store.isLocked(id));
  store.setSelection(ids);
}

/** New layer above the active one (layers are never nested), with the next tag color. */
export function addLayer(store: Store, commit = true): string {
  const count = Object.values(store.doc.nodes).filter((n) => n.type === 'layer').length;
  const layer = createNode({ type: 'layer', name: `Layer ${count + 1}` });
  layer.tag = nextLayerColor(store.doc);
  const active = store.activeLayer ? store.layerOf(store.activeLayer) : null;
  const root = store.doc.root;
  store.insert(layer, null, active && root.includes(active) ? root.indexOf(active) + 1 : root.length);
  store.activeLayer = layer.id;
  store.setSelection([]);
  if (commit) store.commit('Add layer');
  return layer.id;
}

/** Top-level layers among some ids, in paint order (bottom first). */
export const layersIn = (store: Store, ids: string[]) => store.doc.root.filter((id) => ids.includes(id) && store.get(id)?.type === 'layer');

/** Copy layers with everything in them; each copy goes right above its original and gets " copy" on its name. */
export function duplicateLayers(store: Store, ids: string[]): string[] {
  const out: string[] = [];
  for (const id of layersIn(store, ids)) {
    const copy = cloneSubtree(store, id, null, store.doc.root.indexOf(id) + 1);
    store.update(copy, { name: `${store.get(id)!.name} copy`, tag: nextLayerColor(store.doc) }, true);
    out.push(copy);
  }
  if (!out.length) return out;
  store.activeLayer = out[out.length - 1];
  store.setSelection([]);
  store.commit(out.length > 1 ? 'Duplicate layers' : 'Duplicate layer');
  return out;
}

/** Delete layers with their contents. Layers are optional: a document can end up with none. */
export function deleteLayers(store: Store, ids: string[]): number {
  const doomed = layersIn(store, ids);
  if (!doomed.length) return 0;
  for (const id of doomed) { store.remove(id); store.layerPicks.delete(id); }
  if (!store.activeLayer || !store.get(store.activeLayer)) store.activeLayer = store.firstLayer();
  store.commit(doomed.length > 1 ? 'Delete layers' : 'Delete layer');
  return doomed.length;
}

/** Lock or unlock a node; locking a layer also lets go of anything selected inside it. */
export function setLocked(store: Store, ids: string[], locked: boolean) {
  for (const id of ids) store.update(id, { locked }, true);
  if (locked) store.setSelection(store.selection.filter((id) => !ids.some((l) => l === id || store.isAncestor(l, id))));
  store.emit('change');
  store.commit(locked ? 'Lock' : 'Unlock');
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
    // The array's origin is its center: place it where the template was.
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
    if (!n || !(n.type === 'path' || n.type === 'rect' || n.type === 'star' || n.type === 'ellipse' || n.type === 'boolean' || n.type === 'radial')) continue;
    const d = nodeGeometry(store, id);
    if (!d) continue;
    // The distance is on screen / in the document: undo the object's own scale.
    const t = n.transform, k = Math.sqrt(Math.abs(t.scaleX * t.scaleY)) || 1, dist = distance / k;
    const rings = flattenPath(d, 0.1).filter((r) => r.closed && r.pts.length >= 3).map((r) => r.pts);
    const evenodd = n.style.fillRule === 'evenodd' || n.type === 'boolean';
    const out = engine().offset(rings, evenodd ? 1 : 0, dist);
    // Keep the path's own nodes (lines stay lines, corners stay corners) when the offset can; the polygon offset,
    // re-fitted to curves, only when it can't (loops, crossings): fitting tiny rounded corners as one smooth run
    // is what turned a 1px Outset of a rectangle into a blob.
    const polyArea = out.reduce((a, r) => a + Math.abs(polygonArea(r)), 0);
    const kept = offsetPathStructural(d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map(({ r: _r, cs: _c, ...a }) => a) })), dist, polyArea);
    replaceWithPath(store, id, kept ?? ringsToFittedPath(out), kept ? evenodd : true);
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


/**
 * Run a change that resizes an object's own geometry (its width/height, not a transform), then lay its gradients across
 * the new local bounds so they stretch with it (a gradient's points are in the object's local space).
 */
export function keepGradientFit(store: Store, id: string, resize: () => void) {
  const b0 = localBounds(store, id);
  resize();
  const n = store.get(id), b1 = localBounds(store, id);
  if (!n || !b0 || !b1 || !hasGradient(n.style)) return;
  const st = refitStyle(n.style, { fill: b0, stroke: b0 }, b1);
  if (st !== n.style) store.update(id, { style: st }, true);
}

/** Fold non-unit scale of rect/ellipse/image into their width/height (crisp UI sizes, unscaled corner radii). */
export function normalizeScale(store: Store, id: string) {
  keepGradientFit(store, id, () => foldScale(store, id));
}
function foldScale(store: Store, id: string) {
  const n = store.get(id);
  // A live shape is rebuilt at its new size (arrow heads, teeth and corners keep their proportions).
  const ls = liveShape(n);
  if (ls && n) {
    const t = n.transform, ax = Math.abs(t.scaleX), ay = Math.abs(t.scaleY);
    if ((Math.abs(ax - 1) < 1e-9 && Math.abs(ay - 1) < 1e-9) || ax < 1e-9 || ay < 1e-9) return;
    store.update(id, {
      ...shapeNode(ls.kind, ls.w * ax, ls.h * ay, ls.p),
      transform: { x: t.x + t.pivotX - ax * t.pivotX, y: t.y + t.pivotY - ay * t.pivotY, pivotX: t.pivotX * ax, pivotY: t.pivotY * ay, scaleX: Math.sign(t.scaleX), scaleY: Math.sign(t.scaleY) },
    } as Partial<VNode>, true);
    return;
  }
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

/** Reverse path direction (Inkscape Shift+R). */
export function reversePaths(store: Store) {
  for (const id of topLevelSelection(store)) {
    const n = store.get<PathNode>(id);
    if (n?.type !== 'path') continue;
    n.d = n.d.map((sp) => ({ closed: sp.closed, nodes: [...sp.nodes].reverse().map((a) => ({ ...a, ix: a.ox, iy: a.oy, ox: a.ix, oy: a.iy })) }));
    store.changed(id);
  }
  store.commit('Reverse path');
}

/** Simplify (Inkscape Ctrl+L): fewer nodes, same shape within a tolerance relative to size. */
export function simplifyPaths(store: Store, strength = 1) {
  for (const id of topLevelSelection(store)) {
    const n = store.get(id);
    if (!n || !(n.type === 'path' || n.type === 'ellipse' || n.type === 'rect' || n.type === 'star')) continue;
    if (n.type !== 'path') bakeNode(store, id);
    const p = store.get<PathNode>(id)!;
    const b = pathBounds(p.d);
    const tol = Math.max(0.05, (b ? Math.max(b.w, b.h) : 100) * 0.002 * strength);
    p.d = applyLiveCorners(p.d).map((sp) => {
      const pts = flattenPath([sp], tol / 4)[0]?.pts ?? [];
      return fitRing(sp.closed ? engine().simplify(pts, tol / 2) : pts, sp.closed, tol);
    });
    store.changed(id);
  }
  store.commit('Simplify');
}

/** Flip anchors' in/out handles into lines (Inkscape Shift+L) or curves (Shift+U) between neighbors. */
export function makeSegments(sp: SubPath, idx: Set<number>, kind: 'line' | 'curve') {
  const n = sp.nodes.length;
  const count = sp.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % n;
    if (!idx.has(i) || !idx.has(j)) continue;
    const a = sp.nodes[i], b = sp.nodes[j];
    if (kind === 'line') { a.ox = a.x; a.oy = a.y; b.ix = b.x; b.iy = b.y; }
    else { a.ox = a.x + (b.x - a.x) / 3; a.oy = a.y + (b.y - a.y) / 3; b.ix = b.x - (b.x - a.x) / 3; b.iy = b.y - (b.y - a.y) / 3; }
  }
}

/** The anchors a node exposes for node editing (same order as when it is converted to a path). */
export function editableAnchors(store: Store, id: string): PathData | null {
  const n = store.get(id);
  if (!n) return null;
  if (n.type === 'path') return n.d;
  if (n.type === 'rect') {
    const pts = [anchor(0, 0), anchor(n.w, 0), anchor(n.w, n.h), anchor(0, n.h)];
    pts.forEach((p, i) => { if (n.radius[i] > 0) { p.r = n.radius[i]; p.cs = rectCorner(n, i); } });
    return [{ closed: true, nodes: pts }];
  }
  if (n.type === 'star') {
    const raw = starPath(n.points, n.outer, n.inner, n.star, 0);
    if (n.corner > 0) raw[0].nodes.forEach((p) => { p.r = n.corner; p.cs = n.cornerStyle ?? 'round'; });
    return raw;
  }
  if (n.type === 'ellipse') return nodeGeometry(store, id);
  return null;
}

/** Join two open-path endpoints (Inkscape Shift+J). `a`/`b` are [nodeId, sub, index]. */
export function joinEndpoints(store: Store, a: [string, number, number], b: [string, number, number]): boolean {
  if (a[0] !== b[0]) {
    // Different paths: merge b into a's path first (Combine), keeping world positions.
    const pa = store.get<PathNode>(a[0]), pb = store.get<PathNode>(b[0]);
    if (pa?.type !== 'path' || pb?.type !== 'path') return false;
    const m = multiply(invert(store.worldMatrix(a[0])), store.worldMatrix(b[0]));
    const off = pa.d.length;
    pa.d = [...pa.d, ...transformPath(pb.d, m)];
    store.remove(b[0]);
    b = [a[0], b[1] + off, b[2]];
  }
  const p = store.get<PathNode>(a[0]);
  if (p?.type !== 'path') return false;
  const sa = p.d[a[1]], sb = p.d[b[1]];
  if (!sa || !sb || sa.closed || sb.closed) return false;
  const endA = a[2] === sa.nodes.length - 1, endB = b[2] === sb.nodes.length - 1;
  if (!(endA || a[2] === 0) || !(endB || b[2] === 0)) return false;
  const rev = (sp: SubPath): SubPath => ({ closed: false, nodes: [...sp.nodes].reverse().map((n) => ({ ...n, ix: n.ox, iy: n.oy, ox: n.ix, oy: n.iy })) });
  if (a[1] === b[1]) { if (sa.nodes.length > 2) { sa.closed = true; mergeEnds(sa); } store.changed(p.id); return true; }
  // Orient so A ends at the joined point and B starts there.
  const A = endA ? sa : rev(sa), B = endB ? rev(sb) : sb;
  const last = A.nodes[A.nodes.length - 1], first = B.nodes[0];
  const merged: SubPath = { closed: false, nodes: [...A.nodes] };
  if (Math.hypot(last.x - first.x, last.y - first.y) < 1e-6) { last.ox = first.ox; last.oy = first.oy; merged.nodes.push(...B.nodes.slice(1)); }
  else { const mid = anchor((last.x + first.x) / 2, (last.y + first.y) / 2); mid.ix = last.ix === last.x ? mid.x : last.ix; mid.iy = last.iy === last.y ? mid.y : last.iy; merged.nodes.pop(); merged.nodes.push({ ...mid, ix: last.ix, iy: last.iy, ox: first.ox, oy: first.oy }); merged.nodes.push(...B.nodes.slice(1)); }
  p.d = p.d.filter((_, i) => i !== a[1] && i !== b[1]);
  p.d.push(merged);
  store.changed(p.id);
  return true;
}

/** Inkscape's “Join selected endnodes with a new segment”: both nodes stay, a straight segment connects them. */
export function joinWithSegment(store: Store, a: [string, number, number], b: [string, number, number]): boolean {
  if (a[0] !== b[0]) {
    const pa = store.get<PathNode>(a[0]), pb = store.get<PathNode>(b[0]);
    if (pa?.type !== 'path' || pb?.type !== 'path') return false;
    const m = multiply(invert(store.worldMatrix(a[0])), store.worldMatrix(b[0]));
    const off = pa.d.length;
    pa.d = [...pa.d, ...transformPath(pb.d, m)];
    store.remove(b[0]);
    b = [a[0], b[1] + off, b[2]];
  }
  const p = store.get<PathNode>(a[0]);
  if (p?.type !== 'path') return false;
  const sa = p.d[a[1]], sb = p.d[b[1]];
  if (!sa || !sb || sa.closed || sb.closed) return false;
  const endA = a[2] === sa.nodes.length - 1, endB = b[2] === sb.nodes.length - 1;
  if (!(endA || a[2] === 0) || !(endB || b[2] === 0)) return false;
  const rev = (sp: SubPath): SubPath => ({ closed: false, nodes: [...sp.nodes].reverse().map((n) => ({ ...n, ix: n.ox, iy: n.oy, ox: n.ix, oy: n.iy })) });
  if (a[1] === b[1]) {
    if (a[2] === b[2] || sa.nodes.length < 2) return false;
    sa.closed = true;
    const f = sa.nodes[0], z = sa.nodes[sa.nodes.length - 1];
    sa.nodes[0] = { ...f, ix: f.x, iy: f.y }; sa.nodes[sa.nodes.length - 1] = { ...z, ox: z.x, oy: z.y };
    store.changed(p.id);
    return true;
  }
  const A = endA ? sa : rev(sa), B = endB ? rev(sb) : sb;
  const last = { ...A.nodes[A.nodes.length - 1] }, first = { ...B.nodes[0] };
  last.ox = last.x; last.oy = last.y; first.ix = first.x; first.iy = first.y;
  const merged: SubPath = { closed: false, nodes: [...A.nodes.slice(0, -1), last, first, ...B.nodes.slice(1)] };
  p.d = p.d.filter((_, i) => i !== a[1] && i !== b[1]);
  p.d.push(merged);
  store.changed(p.id);
  return true;
}

function mergeEnds(sp: SubPath) {
  const a = sp.nodes[0], z = sp.nodes[sp.nodes.length - 1];
  if (Math.hypot(a.x - z.x, a.y - z.y) < 1e-6) { a.ix = z.ix; a.iy = z.iy; sp.nodes.pop(); }
}

/** Break a path at an anchor (Inkscape Shift+B / Illustrator Scissors). Closed paths open there. */
export function breakAt(store: Store, id: string, sub: number, i: number): boolean {
  const p = store.get<PathNode>(id);
  if (p?.type !== 'path') return false;
  const sp = p.d[sub];
  if (!sp) return false;
  const n = sp.nodes.length;
  if (sp.closed) {
    const rot = [...sp.nodes.slice(i), ...sp.nodes.slice(0, i)];
    const dup = { ...rot[0] };
    rot[0] = { ...rot[0], ix: rot[0].x, iy: rot[0].y };
    dup.ox = dup.x; dup.oy = dup.y;
    p.d[sub] = { closed: false, nodes: [...rot, dup] };
  } else {
    if (i <= 0 || i >= n - 1) return false;
    const left = sp.nodes.slice(0, i + 1).map((a) => ({ ...a })), right = sp.nodes.slice(i).map((a) => ({ ...a }));
    left[left.length - 1].ox = left[left.length - 1].x; left[left.length - 1].oy = left[left.length - 1].y;
    right[0].ix = right[0].x; right[0].iy = right[0].y;
    p.d.splice(sub, 1, { closed: false, nodes: left }, { closed: false, nodes: right });
  }
  store.changed(id);
  return true;
}

/**
 * Inkscape Object › Clip / Mask › Set: the topmost selected object clips (by its shape) or masks (by its brightness)
 * the objects below it. They are grouped with it; the group keeps them editable.
 */
export function setClip(store: Store, kind: 'clip' | 'mask') {
  const ids = byPaintOrder(store, topLevelSelection(store));
  if (ids.length < 2) { store.emit('status', `Select the objects and, on top, the ${kind === 'clip' ? 'clipping path' : 'mask'}`); return false; }
  const src = ids[ids.length - 1];
  const g = createNode({ type: 'group', name: kind === 'clip' ? 'Clip group' : 'Mask group' }) as Extract<VNode, { type: 'group' }>;
  g.clip = kind;
  wrapSelection(store, g, ids);
  // wrapSelection keeps paint order, so the clip object is the last child.
  const kids = store.childrenOf(g.id);
  if (kids[kids.length - 1] !== src) { kids.splice(kids.indexOf(src), 1); kids.push(src); }
  store.setSelection([g.id]);
  store.commit(kind === 'clip' ? 'Set clip' : 'Set mask');
  return true;
}

/** Object › Clip / Mask › Release: the clip object becomes a normal object again and the group is undone. */
export function releaseClip(store: Store, kind: 'clip' | 'mask') {
  const out: string[] = [];
  for (const id of topLevelSelection(store)) {
    const n = store.get(id);
    if (n?.type !== 'group' || n.clip !== kind) continue;
    n.clip = undefined;
    store.changed(id);
    store.setSelection([id]);
    const before = new Set(Object.keys(store.doc.nodes));
    ungroup(store);
    out.push(...store.selection.filter((x) => before.has(x)));
  }
  if (!out.length) { store.emit('status', `Select a ${kind === 'clip' ? 'clipped' : 'masked'} group`); return false; }
  store.setSelection(out);
  store.commit(kind === 'clip' ? 'Release clip' : 'Release mask');
  return true;
}
