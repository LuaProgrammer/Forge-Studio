// Visual bounding box (Inkscape's default “visual” bbox): the box round what an object paints, its stroke included,
// as opposed to the geometric box round its outline. Measured from the stroke as drawn: half its width each side of
// the path, its joins (miter tips while within the miter limit, round joins), its caps (butt, square, round), its
// inside / outside alignment and a variable width. Dashes are ignored (the box is the undashed stroke's).
import { MARKER_REACH, markerShift } from './markers';
import { apply, multiply, rectUnion, transformToMatrix, type Mat, type Rect } from '../math/matrix';
import type { Store } from '../model/store';
import { hasStroke } from '../model/types';
import { strokeLayers } from '../renderer/paint';
import { geomKey, nodeGeometry, radialInstances, worldBounds } from './compute';
import { measured, widthAt } from './width';

const SHAPES = new Set(['path', 'rect', 'ellipse', 'star', 'offset', 'boolean']);
const cache = new Map<string, { g: string | number; st: unknown; m: Mat; r: Rect | null }>();

class Box {
  x0 = Infinity; y0 = Infinity; x1 = -Infinity; y1 = -Infinity;
  constructor(private m: Mat) {}
  pt(x: number, y: number) { const p = apply(this.m, { x, y }); this.x0 = Math.min(this.x0, p.x); this.x1 = Math.max(this.x1, p.x); this.y0 = Math.min(this.y0, p.y); this.y1 = Math.max(this.y1, p.y); }
  /** A disc of radius r round (x, y), as the transform draws it (an ellipse). */
  disc(x: number, y: number, r: number) {
    const m = this.m, p = apply(m, { x, y }), ex = r * Math.hypot(m[0], m[2]), ey = r * Math.hypot(m[1], m[3]);
    this.x0 = Math.min(this.x0, p.x - ex); this.x1 = Math.max(this.x1, p.x + ex); this.y0 = Math.min(this.y0, p.y - ey); this.y1 = Math.max(this.y1, p.y + ey);
  }
  rect(): Rect | null { return isFinite(this.x0) ? { x: this.x0, y: this.y0, w: this.x1 - this.x0, h: this.y1 - this.y0 } : null; }
}

/** Add one stroke's painted extent to the box. `hw(t)`: half the width at t (0…1 along the path); `side`: 0 both sides, 1 outside only, -1 inside only. */
function strokeExtent(box: Box, d: ReturnType<typeof measured>, hw: (t: number) => number, join: CanvasLineJoin, cap: CanvasLineCap, miter: number, side: number, ccwOut: boolean) {
  for (const r of d) {
    const pts = r.pts, n = pts.length;
    if (n < 2) { if (n === 1 && cap === 'round') box.disc(pts[0].x, pts[0].y, hw(r.t[0])); continue; }
    const tan = (i: number) => { const a = pts[i], b = pts[(i + 1) % n], l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
    for (let i = 0; i < n; i++) {
      const p = pts[i], w = hw(r.t[i]);
      if (w <= 0) { box.pt(p.x, p.y); continue; }
      const first = !r.closed && i === 0, last = !r.closed && i === n - 1;
      const tin = first ? null : tan((i - 1 + n) % n), tout = last ? null : tan(i);
      // Offsets from each segment meeting here, on the painted side(s). Left normal: (-t.y, t.x).
      const sides = side === 0 ? [1, -1] : [side * (ccwOut ? -1 : 1)];
      for (const t of [tin, tout]) if (t) for (const sg of sides) box.pt(p.x - t.y * w * sg, p.y + t.x * w * sg);
      if (first || last) {
        const t = (first ? tout : tin)!, dir = first ? -1 : 1;
        if (cap === 'round') box.disc(p.x, p.y, w);
        else if (cap === 'square') for (const sg of [1, -1]) box.pt(p.x + t.x * w * dir - t.y * w * sg, p.y + t.y * w * dir + t.x * w * sg);
        continue;
      }
      // A corner: round joins are a disc, miter joins reach their tip while within the limit.
      const cross = tin!.x * tout!.y - tin!.y * tout!.x, dot = tin!.x * tout!.x + tin!.y * tout!.y;
      if (Math.abs(cross) < 1e-9 && dot > 0) continue;
      if (join === 'round') { box.disc(p.x, p.y, w); continue; }
      if (join !== 'miter') continue;
      const nx = -tin!.y - tout!.y, ny = tin!.x + tout!.x, nl = Math.hypot(nx, ny);
      if (nl < 1e-9) continue;
      const mx = nx / nl, my = ny / nl, c = mx * -tin!.y + my * tin!.x;
      if (c <= 1e-9) continue;
      const L = w / c;
      if (L / w > miter) continue;
      // The tip is on the outside of the turn: right of the path when it turns left.
      const sg = cross > 0 ? -1 : 1;
      if (side !== 0 && sg !== sides[0]) continue;
      box.pt(p.x + mx * L * sg, p.y + my * L * sg);
    }
  }
}

/** The ring's signed area > 0: counter-clockwise in y-down screen terms, so its outside is on the left. */
function ringsCcw(d: ReturnType<typeof measured>) {
  let a = 0;
  for (const r of d) if (r.closed) for (let i = 0, j = r.pts.length - 1; i < r.pts.length; j = i++) a += (r.pts[j].x - r.pts[i].x) * (r.pts[j].y + r.pts[i].y);
  return a > 0;
}

/** Visual bounds of a shape in world space (null: not a shape with a stroke, use the geometric box). */
function shapeVisual(store: Store, id: string, m: Mat): Rect | null {
  const n = store.get(id);
  if (!n || !SHAPES.has(n.type) || !hasStroke(n.style)) return null;
  const st = n.style, d0 = nodeGeometry(store, id);
  if (!d0?.length) return null;
  const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const d = measured(d0, Math.max(0.01, 0.05 / k));
  const box = new Box(m);
  for (const r of d) for (const p of r.pts) box.pt(p.x, p.y);
  const closed = d.length > 0 && d.every((r) => r.closed), ccw = closed && ringsCcw(d);
  for (const L of strokeLayers(st)) {
    const W = L.width ?? st.strokeWidth;
    if (L.paint.type === 'none' || !(W > 0)) continue;
    if (st.widthProfile?.length) { strokeExtent(box, d, (t) => (W / 2) * widthAt(st.widthProfile, t), 'round', 'butt', 4, 0, false); continue; }
    const al = closed && L.align && L.align !== 'center' ? L.align : null;
    if (al === 'inside') continue;
    strokeExtent(box, d, () => (al ? W : W / 2), L.join ?? st.lineJoin, L.cap ?? st.lineCap, L.miter ?? st.miterLimit, al ? 1 : 0, ccw);
  }
  // Markers: about their size round the path's ends (as the renderer's culling allows for).
  if (st.markerStart || st.markerMid || st.markerEnd) {
    const r = st.strokeWidth * (st.markerScale ?? 1) * MARKER_REACH + markerShift(st.markerAdjust);
    for (const ring of d) for (const [i, on] of [[0, st.markerStart], [ring.pts.length - 1, st.markerEnd]] as const) if (on && ring.pts[i]) box.disc(ring.pts[i].x, ring.pts[i].y, r);
    if (st.markerMid) for (const ring of d) for (const p of ring.pts) box.disc(p.x, p.y, r);
  }
  return box.rect();
}

/** Visual bounds of a node in world space; a group's is the union of its children's. */
export function visualWorldBounds(store: Store, id: string): Rect | null {
  const n = store.get(id);
  if (!n || !n.visible) return null;
  if (n.type === 'group' || n.type === 'layer') {
    if (n.type === 'group' && n.clip && n.children.length > 1) {
      let r: Rect | null = null;
      for (const c of n.children.slice(0, -1)) r = rectUnion(r, visualWorldBounds(store, c));
      const cb = worldBounds(store, n.children[n.children.length - 1]);
      if (!r || !cb) return r;
      const x = Math.max(r.x, cb.x), y = Math.max(r.y, cb.y), x2 = Math.min(r.x + r.w, cb.x + cb.w), y2 = Math.min(r.y + r.h, cb.y + cb.h);
      return x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : null;
    }
    let r: Rect | null = null;
    // A frame: its box (and stroke); what's in it too unless it clips.
    if (n.type === 'group' && n.frame) {
      r = worldBounds(store, id);
      if (r && hasStroke(n.style) && n.style.strokeWidth > 0) { const m = store.worldMatrix(id), p = (n.style.strokeWidth / 2) * (Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1); r = { x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p }; }
      if (n.frame.clip) return r;
    }
    for (const c of n.children) r = rectUnion(r, visualWorldBounds(store, c));
    return r;
  }
  const m = store.worldMatrix(id), g = geomKey(store, id), hit = cache.get(id);
  if (hit && hit.g === g && hit.st === n.style && hit.m === m) return hit.r;
  let r: Rect | null = null;
  if (n.type === 'radial' && n.params.mode === 'clone') {
    // Every copy of every child, as the radial array places them.
    for (const inst of radialInstances(store, n)) for (const c of n.children) r = rectUnion(r, childVisual(store, c, multiply(m, inst)));
  } else r = shapeVisual(store, id, m);
  if (!r) {
    r = worldBounds(store, id);
    // Text and other non-path objects with a stroke: half its width round the box.
    if (r && !SHAPES.has(n.type) && n.type !== 'radial' && hasStroke(n.style) && n.style.strokeWidth > 0) {
      const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1, p = (n.style.strokeWidth / 2) * k;
      r = { x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p };
    }
  }
  if (cache.size > 20000) cache.clear();
  cache.set(id, { g, st: n.style, m, r });
  return r;
}

/** A radial array's child (and its subtree) placed by a copy's matrix. */
function childVisual(store: Store, id: string, parent: Mat): Rect | null {
  const n = store.get(id);
  if (!n || !n.visible) return null;
  const m = multiply(parent, transformToMatrix(n.transform));
  if (n.type === 'group' || n.type === 'layer') { let r: Rect | null = null; for (const c of n.children) r = rectUnion(r, childVisual(store, c, m)); return r; }
  const r = shapeVisual(store, id, m);
  if (r) return r;
  const d = nodeGeometry(store, id);
  if (!d) return null;
  const box = new Box(m);
  for (const ring of measured(d, 0.1)) for (const p of ring.pts) box.pt(p.x, p.y);
  return box.rect();
}

/** Visual bounds of several objects. */
export function visualSelectionBounds(store: Store, ids: string[]): Rect | null {
  let r: Rect | null = null;
  for (const id of ids) r = rectUnion(r, visualWorldBounds(store, id));
  return r;
}

