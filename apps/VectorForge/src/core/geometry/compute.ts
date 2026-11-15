import { DEG, identity, invert, multiply, rectUnion, rotate, transformRect, transformToMatrix, translate, type Mat, type Rect } from '../math/matrix';
import type { Store } from '../model/store';
import type { PathData, RadialNode, TextNode, VNode } from '../model/types';
import { engine, type RingSet } from './boolean';
import { anchor, arcAnchors, ellipsePath, flattenPath, pathBounds, rectPath } from './path';
import { applyLiveCorners, starPath } from './corners';
import type { CornerStyle } from '../model/types';

/** Rectangle with per-corner live corners (tl, tr, br, bl) in any corner style. */
export function rectGeometry(w: number, h: number, radius: [number, number, number, number], cs: CornerStyle = 'round'): PathData {
  const pts = [anchor(0, 0), anchor(w, 0), anchor(w, h), anchor(0, h)];
  pts.forEach((p, i) => { if (radius[i] > 0) { p.r = radius[i]; p.cs = cs; } });
  return applyLiveCorners([{ closed: true, nodes: pts }]);
}

const geomCache = new Map<string, { rev: number; d: PathData | null }>();
const boundsCache = new Map<string, { rev: number; r: Rect | null }>();

export function clearGeometryCache() { geomCache.clear(); boundsCache.clear(); }

/** Local-space outline of a node (null for containers without own geometry, images and text). */
export function nodeGeometry(store: Store, id: string): PathData | null {
  const n = store.get(id);
  if (!n) return null;
  const hit = geomCache.get(id);
  if (hit && hit.rev === n.rev) return hit.d;
  let d: PathData | null = null;
  switch (n.type) {
    case 'path': d = applyLiveCorners(n.d); break;
    case 'rect': d = rectGeometry(n.w, n.h, n.radius, n.cornerStyle); break;
    case 'star': d = starPath(n.points, n.outer, n.inner, n.star, n.corner, n.cornerStyle); break;
    case 'ellipse': d = ellipsePath(n.w, n.h); break;
    case 'boolean': d = booleanGeometry(store, id); break;
    case 'radial': d = n.params.mode === 'wedge' ? wedgeGeometry(n) : null; break;
    default: d = null;
  }
  geomCache.set(id, { rev: n.rev, d });
  return d;
}

// ───────────── booleans ─────────────

/** Filled region (normalized rings) of a subtree, expressed in the coordinate space given by `m`. */
export function regionOf(store: Store, id: string, m: Mat, tol = 0.15): RingSet {
  const n = store.get(id);
  if (!n || !n.visible) return [];
  const local = multiply(m, transformToMatrix(n.transform));
  const rule = (n.style.fillRule === 'evenodd' ? 1 : 0) as 0 | 1;
  switch (n.type) {
    case 'path': case 'rect': case 'star': case 'ellipse': case 'boolean': {
      const d = nodeGeometry(store, id);
      if (!d) return [];
      const rings = flattenPath(d, tol, local).filter((r) => r.pts.length >= 3).map((r) => r.pts);
      return engine().normalize(rings, n.type === 'boolean' ? 1 : rule);
    }
    case 'image': {
      const d = rectPath(n.w, n.h);
      return flattenPath(d, tol, local).map((r) => r.pts);
    }
    case 'radial': {
      if (n.params.mode === 'wedge') return engine().normalize(flattenPath(wedgeGeometry(n), tol, local).map((r) => r.pts), 0);
      let acc: RingSet = [];
      for (const inst of radialInstances(store, n)) for (const c of n.children) acc = engine().boolean('union', acc, 1, regionOf(store, c, multiply(local, inst), tol), 1);
      return acc;
    }
    case 'group': case 'layer': {
      let acc: RingSet = [];
      for (const c of n.children) acc = engine().boolean('union', acc, 1, regionOf(store, c, local, tol), 1);
      return acc;
    }
    default: return [];
  }
}

function booleanGeometry(store: Store, id: string): PathData | null {
  const n = store.get(id);
  if (!n || n.type !== 'boolean' || !n.children.length) return null;
  const regions = n.children.map((c) => regionOf(store, c, identity()));
  let acc = regions[0];
  const e = engine();
  if (n.op === 'subtract') {
    let cutter: RingSet = [];
    for (let i = 1; i < regions.length; i++) cutter = e.boolean('union', cutter, 1, regions[i], 1);
    acc = e.boolean('subtract', acc, 1, cutter, 1);
  } else {
    for (let i = 1; i < regions.length; i++) acc = e.boolean(n.op, acc, 1, regions[i], 1);
  }
  return acc.map((ring) => ({ closed: true, nodes: ring.map((p) => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y })) }));
}

// ───────────── radial ─────────────

/** Angle (degrees, 0 = 12 o'clock, clockwise) of each element center. */
export function radialAngles(p: RadialNode['params']): number[] {
  const count = Math.max(1, Math.round(p.count));
  const full = Math.abs(p.sweep) >= 359.999;
  const out: number[] = [];
  if (p.mode === 'wedge' || full) {
    const span = p.sweep / count;
    for (let i = 0; i < count; i++) out.push(p.startAngle + span * (i + (p.mode === 'wedge' ? 0.5 : 0)));
  } else {
    const step = count > 1 ? p.sweep / (count - 1) : 0;
    for (let i = 0; i < count; i++) out.push(p.startAngle + step * i);
  }
  return out;
}

/** Instance matrices (radial-local) for clone mode: each centers the template on the ring. */
export function radialInstances(store: Store, n: RadialNode): Mat[] {
  let tb: Rect | null = null;
  for (const c of n.children) tb = rectUnion(tb, childBounds(store, c));
  const cx = tb ? tb.x + tb.w / 2 : 0, cy = tb ? tb.y + tb.h / 2 : 0;
  return radialAngles(n.params).map((deg) => {
    const a = deg * DEG;
    const px = Math.sin(a) * n.params.radius, py = -Math.cos(a) * n.params.radius;
    let m = translate(px, py);
    if (n.params.autoRotate) m = multiply(m, rotate(deg));
    return multiply(m, translate(-cx, -cy));
  });
}

export function wedgeGeometry(n: RadialNode): PathData {
  const p = n.params;
  const count = Math.max(1, Math.round(p.count));
  const Ro = Math.max(p.outerRadius, p.innerRadius + 0.01), Ri = Math.max(0, Math.min(p.innerRadius, Ro - 0.01));
  const g = Math.max(0, p.gap) / 2;
  const span = (p.sweep / count) * DEG;
  const out: PathData = [];
  for (const deg of radialAngles(p)) {
    const c = (deg - 90) * DEG;
    const a0 = c - span / 2, a1 = c + span / 2;
    const dO = g ? Math.asin(Math.min(1, g / Ro)) : 0;
    if (a1 - dO <= a0 + dO) continue;
    const outer = arcAnchors(0, 0, Ro, a0 + dO, a1 - dO);
    let inner;
    if (Ri > g + 1e-6) {
      const dI = g ? Math.asin(Math.min(1, g / Ri)) : 0;
      inner = a1 - dI > a0 + dI ? arcAnchors(0, 0, Ri, a1 - dI, a0 + dI) : null;
    }
    const nodes = [...outer];
    if (inner) nodes.push(...inner);
    else {
      const half = span / 2;
      const r = g && Math.sin(half) > 1e-6 ? g / Math.sin(half) : 0;
      const ax = Math.cos(c) * r, ay = Math.sin(c) * r;
      nodes.push({ x: ax, y: ay, ix: ax, iy: ay, ox: ax, oy: ay });
    }
    out.push({ closed: true, nodes });
  }
  return out;
}

// ───────────── bounds ─────────────

let measureCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
function measurer() {
  if (!measureCtx) {
    if (typeof OffscreenCanvas !== 'undefined') measureCtx = new OffscreenCanvas(1, 1).getContext('2d');
    else if (typeof document !== 'undefined') measureCtx = document.createElement('canvas').getContext('2d');
  }
  return measureCtx;
}
export const fontString = (t: TextNode) => `${t.fontStyle} ${t.fontWeight} ${t.fontSize}px ${t.fontFamily}`;
export function textLayout(t: TextNode): { lines: string[]; width: number; height: number; widths: number[] } {
  const lines = t.text.split('\n');
  const ctx = measurer();
  const widths = lines.map((l) => {
    if (!ctx) return l.length * t.fontSize * 0.55;
    ctx.font = fontString(t);
    return ctx.measureText(l).width + Math.max(0, l.length - 1) * t.letterSpacing;
  });
  return { lines, widths, width: Math.max(1, ...widths), height: lines.length * t.fontSize * t.lineHeight };
}

/** Bounds in the node's own local space. */
export function localBounds(store: Store, id: string): Rect | null {
  const n = store.get(id);
  if (!n) return null;
  const hit = boundsCache.get(id);
  if (hit && hit.rev === n.rev) return hit.r;
  let r: Rect | null = null;
  switch (n.type) {
    case 'image': r = { x: 0, y: 0, w: n.w, h: n.h }; break;
    case 'rect': case 'ellipse': r = { x: 0, y: 0, w: n.w, h: n.h }; break;
    case 'text': { const l = textLayout(n); r = { x: 0, y: 0, w: l.width, h: l.height }; break; }
    case 'path': case 'boolean': case 'star': {
      const d = nodeGeometry(store, id);
      r = d ? pathBounds(d) : null;
      if (!r && n.type === 'boolean') for (const c of n.children) r = rectUnion(r, childBounds(store, c));
      break;
    }
    case 'radial': {
      if (n.params.mode === 'wedge') r = pathBounds(wedgeGeometry(n));
      else for (const inst of radialInstances(store, n)) for (const c of n.children) { const b = childBounds(store, c); if (b) r = rectUnion(r, transformRect(inst, b)); }
      break;
    }
    case 'group': case 'layer':
      for (const c of n.children) r = rectUnion(r, childBounds(store, c));
      break;
  }
  boundsCache.set(id, { rev: n.rev, r });
  return r;
}

/** Bounds of a child expressed in its parent's space (tight for vector shapes). */
export function childBounds(store: Store, id: string): Rect | null {
  const n = store.get(id);
  if (!n || !n.visible) return null;
  const m = transformToMatrix(n.transform);
  const d = hasTightGeometry(n) ? nodeGeometry(store, id) : null;
  if (d) return pathBounds(d, m);
  const lb = localBounds(store, id);
  return lb ? transformRect(m, lb) : null;
}

const hasTightGeometry = (n: VNode) => n.type === 'path' || n.type === 'rect' || n.type === 'star' || n.type === 'ellipse' || n.type === 'boolean' || (n.type === 'radial' && n.params.mode === 'wedge');

export function worldBounds(store: Store, id: string): Rect | null {
  const n = store.get(id);
  if (!n) return null;
  const pm = store.parentWorld(id);
  const m = multiply(pm, transformToMatrix(n.transform));
  const d = hasTightGeometry(n) ? nodeGeometry(store, id) : null;
  if (d) return pathBounds(d, m);
  if (n.type === 'group' || n.type === 'layer' || n.type === 'radial') {
    let r: Rect | null = null;
    if (n.type === 'radial') {
      for (const inst of radialInstances(store, n)) for (const c of n.children) {
        const b = childBounds(store, c);
        if (b) r = rectUnion(r, transformRect(multiply(m, inst), b));
      }
      return r;
    }
    for (const c of n.children) if (store.get(c)?.visible) r = rectUnion(r, worldBounds(store, c));
    return r;
  }
  const lb = localBounds(store, id);
  return lb ? transformRect(m, lb) : null;
}

export function selectionBounds(store: Store, ids = store.selection): Rect | null {
  let r: Rect | null = null;
  for (const id of ids) r = rectUnion(r, worldBounds(store, id));
  return r;
}

/** How far painted pixels can extend beyond geometric bounds (stroke, miter joins, blur). */
export function paintOverflow(s: Store, roots: string[], local = false): number {
  let p = 0;
  for (const root of roots) for (const id of [root, ...s.descendants(root)]) {
    const n = s.get(id);
    if (!n || !n.visible) continue;
    const m = local ? multiply(invert(s.worldMatrix(root)), s.worldMatrix(id)) : s.worldMatrix(id);
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    if (n.style.stroke.type !== 'none' && n.style.strokeWidth > 0) {
      const join = n.style.lineJoin === 'miter' ? Math.min(n.style.miterLimit, 4) : 1;
      p = Math.max(p, (n.style.strokeWidth / 2) * join * k);
    }
    if (n.style.blur > 0) p = Math.max(p, n.style.blur * 3 * k);
  }
  return p ? Math.ceil(p) + 1 : 0;
}
