// Inkscape's extras, offered from the Extensions menu: Dynamic Offset, Linked Offset, Fill between paths and
// Trace Bitmap (the pixel tracing is here; the dialog that reads the image's pixels is in the UI).
import { apply, invert, type Vec } from '@forge/drawing/math/matrix';
import type { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { Style, VNode } from '@forge/drawing/model/types';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { clonePath, flattenPath } from '@forge/drawing/geometry/path';
import { fitRing } from '@forge/drawing/geometry/fit';
import { engine } from '@forge/drawing/geometry/boolean';
import { byPaintOrder, indexInParent, normalizePathOrigin, topLevelSelection, centerNewPivots } from '@forge/drawing/commands';

const shapeTypes = new Set(['path', 'rect', 'star', 'ellipse', 'boolean', 'offset', 'radial']);

/** Dynamic Offset (Inkscape Ctrl+J): the object becomes a live offset of its own outline (distance starts at 0). */
export function dynamicOffset(store: Store, distance = 0) {
  const out: string[] = [];
  for (const id of topLevelSelection(store)) {
    const n = store.get(id);
    const d = n && shapeTypes.has(n.type) ? nodeGeometry(store, id) : null;
    if (!n || !d) continue;
    const node = { ...createNode({ type: 'offset', name: `${n.name} offset`, d: clonePath(d), distance }), id, parent: n.parent, transform: { ...n.transform }, style: JSON.parse(JSON.stringify(n.style)) as Style };
    for (const c of [...store.childrenOf(id)]) store.remove(c);
    store.doc.nodes[id] = node as VNode;
    store.changed(id);
    out.push(id);
  }
  if (!out.length) { store.emit('status', 'Select a shape or path for Dynamic Offset'); return false; }
  store.emit('structure');
  store.setSelection(out);
  store.commit('Dynamic offset');
  return true;
}

/** Linked Offset (Inkscape Ctrl+Alt+J): a new object that follows the selected one, grown or shrunk by a distance. */
export function linkedOffset(store: Store, distance = 4) {
  const out: string[] = [];
  for (const id of topLevelSelection(store)) {
    const n = store.get(id);
    if (!n || n.type === 'layer') continue;
    const d = shapeTypes.has(n.type) ? nodeGeometry(store, id) : null;
    const node = createNode({ type: 'offset', name: `${n.name} linked offset`, d: d ? clonePath(d) : [], distance, source: id });
    node.style = JSON.parse(JSON.stringify(n.style));
    node.style.fill = n.style.fill.type === 'none' ? { type: 'solid', color: '#808080', alpha: 0.5 } : node.style.fill;
    // Same place in the tree, just below its source; its own transform is identity in the parent.
    store.insert(node, n.parent, indexInParent(store, id));
    out.push(node.id);
  }
  if (!out.length) return false;
  store.setSelection(out);
  store.commit('Linked offset');
  return true;
}

/** Fill between paths (Inkscape extension): a closed shape from the first path forward and the second backward. */
export function fillBetweenPaths(store: Store, style?: Style) {
  const ids = byPaintOrder(store, topLevelSelection(store)).filter((id) => { const t = store.get(id)?.type; return t && shapeTypes.has(t); });
  if (ids.length < 2) { store.emit('status', 'Select two paths to fill between'); return false; }
  const [a, b] = ids;
  const na = store.get(a)!, parent = na.parent;
  const toLocal = invert(store.worldMatrix(parent));
  const world = (id: string) => { const d = nodeGeometry(store, id); const m = store.worldMatrix(id); return d && d[0] ? flattenPath([d[0]], 0.2, m)[0].pts : []; };
  const pa = world(a), pb = world(b);
  if (pa.length < 2 || pb.length < 2) return false;
  // Join the nearer ends so the shape doesn't twist.
  const dist = (p: Vec, q: Vec) => Math.hypot(p.x - q.x, p.y - q.y);
  const straight = dist(pa[pa.length - 1], pb[pb.length - 1]) + dist(pa[0], pb[0]);
  const crossed = dist(pa[pa.length - 1], pb[0]) + dist(pa[0], pb[pb.length - 1]);
  const ring = [...pa, ...(straight <= crossed ? [...pb].reverse() : pb)].map((p) => apply(toLocal, p));
  const fill = style?.fill.type !== 'none' && style ? style.fill : na.style.stroke.type !== 'none' ? na.style.stroke : na.style.fill.type !== 'none' ? na.style.fill : { type: 'solid' as const, color: '#808080', alpha: 1 };
  const node = createNode({ type: 'path', name: 'Fill between', d: [fitRing(engine().simplify(ring, 0.05), true, 0.3)] });
  node.style = { ...JSON.parse(JSON.stringify(na.style)), fill: JSON.parse(JSON.stringify(fill)), stroke: { type: 'none' } };
  store.insert(node, parent, indexInParent(store, a));
  normalizePathOrigin(store, node.id);
  store.setSelection([node.id]);
  centerNewPivots(store, store.newSinceCommit());
  store.commit('Fill between paths');
  return true;
}

// ───────────── Trace Bitmap ─────────────

export { traceImage, traceMask, snapToLines, TRACE_DEFAULTS, TRACE_PRESETS, type TraceLayer, type TraceOptions, type TraceMode } from './trace';
import type { TraceLayer } from './trace';
export { maskRings } from '@forge/drawing/geometry/maskrings';

/**
 * Put traced layers next to an image: paths in the image's space (pixel → image size), grouped. Center-line layers
 * become stroked open paths. `replace` removes the image (one undo step with the trace). Returns the group.
 */
export function placeTrace(store: Store, imageId: string, layers: TraceLayer[], pxW: number, pxH: number, o: { replace?: boolean; commit?: boolean; box?: { x: number; y: number; w: number; h: number } } = {}) {
  const img = store.get(imageId)!;
  // An image: its own space. Anything else (traced from its picture): the box it was drawn from, in its parent.
  const box = o.box ?? (img.type === 'image' ? { x: 0, y: 0, w: img.w, h: img.h } : { x: 0, y: 0, w: pxW, h: pxH });
  const sx = box.w / pxW, sy = box.h / pxH;
  const g = createNode({ type: 'group', name: `Trace of ${img.name}`, transform: o.box ? { ...createNode({ type: 'group' }).transform } : { ...img.transform } });
  // A box in page space goes into the object's layer (layers aren't transformed), right above its top-level item.
  if (o.box) {
    const layer = store.layerOf(imageId);
    let top = imageId; while (store.get(top)?.parent && store.get(top)!.parent !== layer) top = store.get(top)!.parent!;
    store.insert(g, layer, indexInParent(store, top) + 1);
  } else store.insert(g, img.parent, indexInParent(store, imageId) + 1);
  for (const l of layers) {
    const d = l.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a, x: box.x + a.x * sx, y: box.y + a.y * sy, ix: box.x + a.ix * sx, iy: box.y + a.iy * sy, ox: box.x + a.ox * sx, oy: box.y + a.oy * sy })) }));
    const p = createNode({ type: 'path', name: l.stroke ? `${l.color} lines` : l.color, d });
    p.style = l.stroke
      ? { ...p.style, fill: { type: 'none' }, stroke: { type: 'solid', color: l.color, alpha: 1 }, strokeWidth: (l.stroke * (sx + sy)) / 2, lineCap: 'round', lineJoin: 'round' }
      : { ...p.style, fill: { type: 'solid', color: l.color, alpha: 1 }, stroke: { type: 'none' }, fillRule: 'evenodd' };
    store.insert(p, g.id);
  }
  if (o.replace) store.remove(imageId);
  centerNewPivots(store, store.newSinceCommit());
  if (o.commit !== false) { store.setSelection([g.id]); store.commit('Trace bitmap'); }
  return g.id;
}

/** Drag handle math for a dynamic/linked offset: local-space top-center of its outline. */
export function offsetHandle(store: Store, id: string): Vec | null {
  const d = nodeGeometry(store, id);
  if (!d?.length) return null;
  let top: Vec | null = null;
  for (const sp of d) for (const a of sp.nodes) if (!top || a.y < top.y) top = { x: a.x, y: a.y };
  return top ? apply(store.worldMatrix(id), top) : null;
}
