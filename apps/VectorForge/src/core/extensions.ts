// Inkscape's extras, offered from the Extensions menu: Dynamic Offset, Linked Offset, Fill between paths and
// Trace Bitmap (the pixel tracing is here; the dialog that reads the image's pixels is in the UI).
import { apply, invert, type Vec } from './math/matrix';
import type { Store } from './model/store';
import { createNode } from './model/factory';
import type { PathData, Style, VNode } from './model/types';
import { nodeGeometry } from './geometry/compute';
import { clonePath, flattenPath } from './geometry/path';
import { fitRing } from './geometry/fit';
import { engine } from './geometry/boolean';
import { byPaintOrder, indexInParent, normalizePathOrigin, topLevelSelection } from './commands';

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
  store.commit('Fill between paths');
  return true;
}

// ───────────── Trace Bitmap ─────────────

export interface TraceOptions {
  mode: 'brightness' | 'colors' | 'grays';
  /** Brightness cutoff 0…1 (brightness mode). */
  threshold: number;
  /** Number of scans (colors / grays modes). */
  scans: number;
  invert: boolean;
  /** Ignore spots smaller than this many pixels. */
  speckles: number;
  /** Corner smoothing 0…1 (higher = rounder). */
  smooth: number;
  /** Curve-fit tolerance in pixels. */
  optimize: number;
  /** Stack scans (each covers the ones above it, no gaps) — colors/grays modes. */
  stack: boolean;
  removeBackground: boolean;
}
export const TRACE_DEFAULTS: TraceOptions = { mode: 'brightness', threshold: 0.45, scans: 8, invert: false, speckles: 2, smooth: 0.5, optimize: 0.6, stack: true, removeBackground: true };

/** Outlines of the "on" pixels of a mask as closed rings along pixel edges (holes run the other way). */
export function maskRings(mask: Uint8Array, w: number, h: number): Vec[][] {
  // The Rust engine's `mask_rings` walks the same edges (much faster on big pictures).
  const e = engine();
  if (e.maskRings) return e.maskRings(mask, w, h);
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  // Directed boundary edges with the inside on the right; key = start vertex.
  const next = new Map<number, number[]>();
  const V = (x: number, y: number) => y * (w + 1) + x;
  const add = (a: number, b: number) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on(x, y)) continue;
    if (!on(x, y - 1)) add(V(x, y), V(x + 1, y));
    if (!on(x + 1, y)) add(V(x + 1, y), V(x + 1, y + 1));
    if (!on(x, y + 1)) add(V(x + 1, y + 1), V(x, y + 1));
    if (!on(x - 1, y)) add(V(x, y + 1), V(x, y));
  }
  const rings: Vec[][] = [];
  for (const [start] of next) {
    let list = next.get(start);
    while (list && list.length) {
      const ring: Vec[] = [];
      let cur = start, prevDir = -1, guard = 0;
      do {
        const outs = next.get(cur)!;
        // At a pinch point (two ways out) keep turning the same way so loops don't cross.
        let k = 0;
        if (outs.length > 1 && prevDir >= 0) {
          const dirOf = (to: number) => { const dx = (to % (w + 1)) - (cur % (w + 1)), dy = Math.floor(to / (w + 1)) - Math.floor(cur / (w + 1)); return dx === 1 ? 0 : dy === 1 ? 1 : dx === -1 ? 2 : 3; };
          k = outs.findIndex((o) => dirOf(o) === (prevDir + 1) % 4);
          if (k < 0) k = 0;
        }
        const to = outs.splice(k, 1)[0];
        if (!outs.length) next.delete(cur);
        const dx = (to % (w + 1)) - (cur % (w + 1)), dy = Math.floor(to / (w + 1)) - Math.floor(cur / (w + 1));
        prevDir = dx === 1 ? 0 : dy === 1 ? 1 : dx === -1 ? 2 : 3;
        ring.push({ x: cur % (w + 1), y: Math.floor(cur / (w + 1)) });
        cur = to;
      } while (cur !== start && next.has(cur) && guard++ < 1e7);
      if (ring.length >= 4) rings.push(ring);
      list = next.get(start);
    }
  }
  return rings;
}

const ringArea = (r: Vec[]) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y); return a / 2; };

/** Straight runs of the pixel staircase → corner points, then smooth Béziers (like potrace, simpler). */
function smoothRing(r: Vec[], o: TraceOptions): PathData[number] | null {
  // Keep only the corners of the staircase.
  const pts: Vec[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) !== 0) pts.push(b);
  }
  if (pts.length < 3) return null;
  // Midpoints of the staircase edges trace the shape without the jaggies; corners come back where turns are sharp.
  // Long straight runs keep their ends (a rectangle stays a rectangle, not a diamond of midpoints).
  const mids: Vec[] = [];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    if (Math.hypot(q.x - p.x, q.y - p.y) > 2.5) mids.push(p, q);
    else mids.push({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  });
  const uniq = mids.filter((p, i) => { const q = mids[(i + 1) % mids.length]; return Math.hypot(q.x - p.x, q.y - p.y) > 1e-9; });
  const simple = engine().simplify(uniq, 0.35 + o.optimize * 0.6);
  if (simple.length < 3) return null;
  return fitRing(simple, true, 0.25 + o.optimize, 25 + o.smooth * 90);
}

/** Trace one mask to path data in pixel space. */
export function traceMask(mask: Uint8Array, w: number, h: number, o: TraceOptions): PathData {
  const rings = maskRings(mask, w, h).filter((r) => Math.abs(ringArea(r)) > o.speckles);
  return rings.map((r) => smoothRing(r, o)).filter((x): x is PathData[number] => !!x);
}

export interface TraceLayer { color: string; d: PathData }

/** Trace RGBA pixels into one or more filled layers (bottom → top). */
export function traceImage(px: Uint8ClampedArray, w: number, h: number, o: TraceOptions): TraceLayer[] {
  const lum = new Float32Array(w * h), alpha = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const a = px[i * 4 + 3] / 255; alpha[i] = a; lum[i] = ((0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255) * a + (1 - a); }
  const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
  if (o.mode === 'brightness') {
    const m = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) m[i] = (lum[i] < o.threshold) !== o.invert ? 1 : 0;
    return [{ color: o.invert ? '#ffffff' : '#000000', d: traceMask(m, w, h, o) }];
  }
  const n = Math.max(2, Math.min(32, Math.round(o.scans)));
  // Palette: evenly spaced grays, or k-means colors.
  let centers: number[][];
  if (o.mode === 'grays') centers = [...Array(n)].map((_, i) => { const v = (i / (n - 1)) * 255; return [v, v, v]; });
  else {
    const sample: number[][] = [];
    const step = Math.max(1, Math.floor((w * h) / 20000));
    for (let i = 0; i < w * h; i += step) if (alpha[i] > 0.5) sample.push([px[i * 4], px[i * 4 + 1], px[i * 4 + 2]]);
    if (!sample.length) return [];
    sample.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
    centers = [...Array(n)].map((_, i) => [...sample[Math.min(sample.length - 1, Math.floor(((i + 0.5) / n) * sample.length))]]);
    for (let it = 0; it < 8; it++) {
      const acc = centers.map(() => [0, 0, 0, 0]);
      for (const p of sample) { let bi = 0, bd = Infinity; centers.forEach((c, k) => { const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2; if (d < bd) { bd = d; bi = k; } }); const a = acc[bi]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++; }
      centers = centers.map((c, k) => (acc[k][3] ? [acc[k][0] / acc[k][3], acc[k][1] / acc[k][3], acc[k][2] / acc[k][3]] : c));
    }
  }
  // Order: lightest at the bottom, so stacked scans cover from light to dark.
  centers.sort((a, b) => b[0] + b[1] + b[2] - (a[0] + a[1] + a[2]));
  const label = new Int16Array(w * h).fill(-1);
  for (let i = 0; i < w * h; i++) {
    if (alpha[i] < 0.5) continue;
    const p = o.mode === 'grays' ? [lum[i] * 255, lum[i] * 255, lum[i] * 255] : [px[i * 4], px[i * 4 + 1], px[i * 4 + 2]];
    let bi = 0, bd = Infinity;
    centers.forEach((c, k) => { const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2 + (c[2] - p[2]) ** 2; if (d < bd) { bd = d; bi = k; } });
    label[i] = bi;
  }
  const out: TraceLayer[] = [];
  centers.forEach((c, k) => {
    if (o.removeBackground && k === 0) return; // the lightest scan is usually the background
    const m = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) m[i] = label[i] >= 0 && (o.stack ? label[i] >= k : label[i] === k) ? 1 : 0;
    const d = traceMask(m, w, h, o);
    if (d.length) out.push({ color: hex(c[0], c[1], c[2]), d });
  });
  return out;
}

/** Put traced layers next to an image: paths in the image's space (pixel → image size), grouped. */
export function placeTrace(store: Store, imageId: string, layers: TraceLayer[], pxW: number, pxH: number) {
  const img = store.get(imageId) as Extract<VNode, { type: 'image' }>;
  const sx = img.w / pxW, sy = img.h / pxH;
  const g = createNode({ type: 'group', name: `Trace of ${img.name}`, transform: { ...img.transform } });
  store.insert(g, img.parent, indexInParent(store, imageId) + 1);
  for (const l of layers) {
    const d = l.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a, x: a.x * sx, y: a.y * sy, ix: a.ix * sx, iy: a.iy * sy, ox: a.ox * sx, oy: a.oy * sy })) }));
    const p = createNode({ type: 'path', name: l.color, d });
    p.style = { ...p.style, fill: { type: 'solid', color: l.color, alpha: 1 }, stroke: { type: 'none' }, fillRule: 'evenodd' };
    store.insert(p, g.id);
  }
  store.setSelection([g.id]);
  store.commit('Trace bitmap');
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
