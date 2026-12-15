// Perspective Grid (Illustrator's): a 1-, 2- or 3-point grid with three planes (two walls and the floor), drawn over
// the art. Shapes drawn while a plane is active land on it, existing objects can be put on it, and objects on it stay
// on it as they are moved or resized and as the grid changes.
//
// The grid is a real camera: its focal length and the planes' directions come from the vanishing points (and the
// center of vision), so each plane is a homography of flat coordinates. An object on a plane keeps its own flat
// geometry plus a rectangle on the plane (`Base.persp`); a `perspective` path effect (the Perspective Warp's) maps its
// flat box onto that rectangle's four corners, so what is drawn, hit, snapped and exported is the object in perspective.
import type { Store } from '@forge/drawing/model/store';
import type { PersPlane, PerspAttach, PerspGrid, VNode } from '@forge/drawing/model/types';
import { apply, invert, multiply, type Mat, type Rect, type Vec } from '@forge/drawing/math/matrix';
import { uid } from '@forge/drawing/model/factory';
import { effectInput, inkGeometry, worldBounds } from '@forge/drawing/geometry/compute';
import { pathBounds, transformPath } from '@forge/drawing/geometry/path';
import { boxToUnit } from '@forge/drawing/geometry/envelope';
import { convexQuad, type Quad } from '@forge/drawing/geometry/perspective';
import type { PathEffect } from '@forge/drawing/geometry/effects';

type V3 = [number, number, number];
const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const PLANES: PersPlane[] = ['L', 'F', 'R'];
/** What a plane is called in a grid of this kind (1-point: a front wall and a side wall). */
export function planeName(g: PerspGrid, p: PersPlane | null): string {
  if (!p) return 'No plane';
  if (g.mode === 1) return p === 'L' ? 'Front wall' : p === 'R' ? 'Side wall' : 'Floor';
  return p === 'L' ? 'Left wall' : p === 'R' ? 'Right wall' : 'Floor';
}
/** Illustrator's colors: left blue, floor green, right orange. */
export const PLANE_COLORS: Record<PersPlane, string> = { L: '#4c8dff', F: '#3ddc97', R: '#ff9f43' };

/** A grid fitted to a page (or any box). */
export function defaultGrid(page: Rect, mode: 1 | 2 | 3 = 2): PerspGrid {
  const H = page.y + page.h * 0.42, cx = page.x + page.w / 2;
  const g: PerspGrid = {
    mode, show: true, active: 'L', horizon: H, cv: cx,
    vl: page.x - page.w * 0.35, vr: page.x + page.w * 1.35,
    origin: { x: cx, y: page.y + page.h * 0.82 }, cell: Math.max(4, Math.round(page.w / 20)),
    ext: { L: page.w * 0.55, R: page.w * 0.55, H: page.h * 0.55 },
  };
  if (mode === 1) { g.vl = cx; g.focal = page.w * 0.9; g.ext = { L: page.w * 0.4, R: page.w * 0.9, H: page.h * 0.5 }; g.origin = { x: page.x + page.w * 0.7, y: page.y + page.h * 0.85 }; }
  if (mode === 3) g.vv = { x: cx, y: page.y + page.h * 3.2 };
  return g;
}

export interface Camera { cx: number; cy: number; f: number; dL: V3; dR: V3; up: V3; P0: V3 }

/** The camera a grid describes; null when its vanishing points can't belong to one (3-point with an obtuse triangle). */
export function camera(g: PerspGrid): Camera | null {
  let cx: number, cy: number, f: number, dL: V3, dR: V3, up: V3 = [0, -1, 0];
  if (g.mode === 1) {
    cx = g.vl; cy = g.horizon; f = Math.max(10, g.focal ?? 800);
    dL = [-1, 0, 0]; dR = [0, 0, 1];
  } else if (g.mode === 2) {
    if (!(g.vr - g.vl > 4)) return null;
    // The center of vision between the vanishing points sets how the walls turn; its spot sets the focal length.
    cx = Math.max(g.vl + 1, Math.min(g.vr - 1, g.cv ?? (g.vl + g.vr) / 2)); cy = g.horizon;
    f = Math.sqrt((cx - g.vl) * (g.vr - cx));
    dL = norm([g.vl - cx, 0, f]); dR = norm([g.vr - cx, 0, f]);
  } else {
    const A = { x: g.vl, y: g.horizon }, B = { x: g.vr, y: g.horizon }, C = g.vv ?? { x: (g.vl + g.vr) / 2, y: g.horizon + 2000 };
    const o = orthocenter(A, B, C);
    if (!o) return null;
    cx = o.x; cy = o.y;
    const f2 = -((A.x - cx) * (B.x - cx) + (A.y - cy) * (B.y - cy));
    if (!(f2 > 1)) return null;
    f = Math.sqrt(f2);
    dL = norm([A.x - cx, A.y - cy, f]); dR = norm([B.x - cx, B.y - cy, f]);
    const dV = norm([C.x - cx, C.y - cy, f]);
    up = dV[1] > 0 ? scale(dV, -1) : dV;
  }
  const P0: V3 = [g.origin.x - cx, g.origin.y - cy, f];
  return { cx, cy, f, dL, dR, up, P0 };
}
function orthocenter(a: Vec, b: Vec, c: Vec): Vec | null {
  // Intersection of the altitude from a (perpendicular to bc) and from b (perpendicular to ac).
  const d1 = { x: c.x - b.x, y: c.y - b.y }, d2 = { x: c.x - a.x, y: c.y - a.y };
  // (p - a)·d1 = 0, (p - b)·d2 = 0
  const det = d1.x * d2.y - d1.y * d2.x;
  if (Math.abs(det) < 1e-9) return null;
  const r1 = a.x * d1.x + a.y * d1.y, r2 = b.x * d2.x + b.y * d2.y;
  return { x: (r1 * d2.y - d1.y * r2) / det, y: (d1.x * r2 - r1 * d2.x) / det };
}

export const project = (c: Camera, P: V3): Vec | null => (P[2] > 1e-6 ? { x: c.cx + (c.f * P[0]) / P[2], y: c.cy + (c.f * P[1]) / P[2] } : null);

/** The two directions a plane's grid runs along (its lines from the origin), and their extents. */
export function planeAxes(c: Camera, g: PerspGrid, p: PersPlane): { A: V3; B: V3; ea: number; eb: number } {
  if (p === 'L') return { A: c.dL, B: c.up, ea: g.ext.L, eb: g.ext.H };
  if (p === 'R') return { A: c.dR, B: c.up, ea: g.ext.R, eb: g.ext.H };
  return { A: c.dL, B: c.dR, ea: g.ext.L, eb: g.ext.R };
}
/** A point of a plane at (a, b) along its grid axes. */
export function planePoint(c: Camera, g: PerspGrid, p: PersPlane, a: number, b: number): Vec | null {
  const ax = planeAxes(c, g, p);
  return project(c, add(add(c.P0, ax.A, a), ax.B, b));
}

/**
 * A plane's flat coordinates (x right, y down, as objects are drawn) and the homography taking them onto the canvas.
 * The x axis is turned so nothing on a plane is seen mirrored.
 */
export function planeFrame(c: Camera, p: PersPlane): { H: number[]; Hi: number[] } {
  let eX: V3, eY: V3;
  if (p === 'F') {
    // Across the floor (left to right on screen) and toward the viewer.
    const toward = c.dL[2] !== 0 && c.dR[2] !== 0 && Math.abs(dot3(c.dL, [1, 0, 0])) < 0.999 ? norm(scale(add(c.dL, c.dR), -1)) : scale(c.dR, -1);
    eY = toward;
    eX = norm(cross(c.up, eY));
  } else { eX = p === 'L' ? c.dL : c.dR; eY = scale(c.up, -1); }
  let H = homography(c, eX, eY);
  if (orientation(H) < 0) { eX = scale(eX, -1); H = homography(c, eX, eY); }
  return { H, Hi: inv3(H) };
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function homography(c: Camera, eX: V3, eY: V3): number[] {
  // K [eX eY P0], K = [[f, 0, cx], [0, f, cy], [0, 0, 1]].
  const col = (v: V3) => [c.f * v[0] + c.cx * v[2], c.f * v[1] + c.cy * v[2], v[2]];
  const a = col(eX), b = col(eY), d = col(c.P0);
  return [a[0], b[0], d[0], a[1], b[1], d[1], a[2], b[2], d[2]];
}
function orientation(H: number[]): number {
  const o = hmap(H, { x: 0, y: 0 }), x = hmap(H, { x: 1, y: 0 }), y = hmap(H, { x: 0, y: 1 });
  if (!o || !x || !y) return 1;
  return (x.x - o.x) * (y.y - o.y) - (x.y - o.y) * (y.x - o.x);
}
export function hmap(H: number[], p: Vec): Vec | null {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  if (!(w > 1e-9)) return null;
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w };
}
/** A canvas point back onto a plane's flat coordinates (null: it isn't on the plane's visible side). */
export function unmap(H: number[], Hi: number[], q: Vec): Vec | null {
  const w = Hi[6] * q.x + Hi[7] * q.y + Hi[8];
  if (Math.abs(w) < 1e-12) return null;
  const p = { x: (Hi[0] * q.x + Hi[1] * q.y + Hi[2]) / w, y: (Hi[3] * q.x + Hi[4] * q.y + Hi[5]) / w };
  // Only points in front of the camera (the sky above the floor's horizon has none).
  return hmap(H, p) ? p : null;
}
function inv3(m: number[]): number[] {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C || 1e-12;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** The grid's lines of one plane (segments on the canvas), every `cell`, the edges included. */
export function gridLines(g: PerspGrid, p: PersPlane): [Vec, Vec][] {
  const c = camera(g); if (!c) return [];
  const { ea, eb } = planeAxes(c, g, p), out: [Vec, Vec][] = [];
  const steps = (e: number) => { const n = Math.min(200, Math.max(1, Math.round(e / Math.max(1, g.cell)))); return Array.from({ length: n + 1 }, (_, i) => (i === n ? e : i * g.cell)).filter((v, i, a) => i === 0 || v > a[i - 1] + 1e-6); };
  for (const a of steps(ea)) { const s = segment(c, g, p, a, 0, a, eb); if (s) out.push(s); }
  for (const b of steps(eb)) { const s = segment(c, g, p, 0, b, ea, b); if (s) out.push(s); }
  return out;
}
function segment(c: Camera, g: PerspGrid, p: PersPlane, a0: number, b0: number, a1: number, b1: number): [Vec, Vec] | null {
  const A = planePoint(c, g, p, a0, b0), B = planePoint(c, g, p, a1, b1);
  return A && B ? [A, B] : null;
}
/** The outline of a plane's grid (its four corners). */
export function planeOutline(g: PerspGrid, p: PersPlane): Vec[] | null {
  const c = camera(g); if (!c) return null;
  const { ea, eb } = planeAxes(c, g, p);
  const q = [planePoint(c, g, p, 0, 0), planePoint(c, g, p, ea, 0), planePoint(c, g, p, ea, eb), planePoint(c, g, p, 0, eb)];
  return q.every(Boolean) ? (q as Vec[]) : null;
}

// ───── objects on planes ─────

const WARPABLE = new Set(['path', 'rect', 'ellipse', 'star', 'boolean', 'offset', 'text']);
/** The leaves a perspective is drawn on (groups are walked; pictures and clones can't be). */
export function perspLeaves(s: Store, id: string): string[] {
  const out: string[] = [];
  const walk = (x: string) => { const n = s.get(x); if (!n) return; if (n.type === 'group' || n.type === 'layer') n.children.forEach(walk); else if (WARPABLE.has(n.type)) out.push(x); };
  walk(id);
  return out;
}
const perspFx = (n: VNode | undefined) => n?.effects?.find((e) => e.kind === 'perspective');
/** The object's own (flat) box on the canvas, without its perspective. */
export function flatBounds(s: Store, id: string): Rect | null {
  let r: Rect | null = null;
  for (const leaf of perspLeaves(s, id)) {
    const n = s.get(leaf)!, fx = perspFx(n);
    const g = fx ? effectInput(s, leaf, fx.id) : inkGeometry(s, leaf);
    const b = g?.length ? pathBounds(transformPath(g, s.worldMatrix(leaf))) : worldBounds(s, leaf);
    if (!b) continue;
    r = r ? { x: Math.min(r.x, b.x), y: Math.min(r.y, b.y), w: Math.max(r.x + r.w, b.x + b.w) - Math.min(r.x, b.x), h: Math.max(r.y + r.h, b.y + b.h) - Math.min(r.y, b.y) } : b;
  }
  return r;
}

/** Where an object on a plane is drawn: its plane rectangle's four corners on the canvas. */
export function attachQuad(g: PerspGrid, a: PerspAttach): Quad | null {
  const c = camera(g); if (!c) return null;
  const { H } = planeFrame(c, a.plane);
  const q = [hmap(H, { x: a.x, y: a.y }), hmap(H, { x: a.x + a.w, y: a.y }), hmap(H, { x: a.x + a.w, y: a.y + a.h }), hmap(H, { x: a.x, y: a.y + a.h })];
  return q.every(Boolean) && convexQuad(q as Quad) ? (q as Quad) : null;
}

/** Write (or update) the perspective effect on an attached object's leaves. False when the plane can't show it. */
export function drawOnPlane(s: Store, id: string, silent = true): boolean {
  const n = s.get(id), g = s.doc.perspective, a = n?.persp;
  if (!n || !g || !a) return false;
  const q = attachQuad(g, a), flat = a.flat;
  if (!q || !(flat.w > 0) || !(flat.h > 0)) return false;
  const toUnit = boxToUnit(flat);
  for (const leaf of perspLeaves(s, id)) {
    const l = s.get(leaf)!, W = s.worldMatrix(leaf), Wi = invert(W);
    const persp = { D: [...multiply(toUnit, W)], quad: q.map((p) => apply(Wi, p)) };
    const list = l.effects ?? [], has = list.some((e) => e.kind === 'perspective');
    const effects: PathEffect[] = has ? list.map((e) => (e.kind === 'perspective' ? { ...e, on: true, persp } : e)) : [...list, { id: uid('fx'), kind: 'perspective', on: true, persp } as PathEffect];
    s.update(leaf, { effects } as Partial<VNode>, silent);
  }
  return true;
}

/** Put objects on a plane where they are now (their box's corners projected onto it). Returns how many went on. */
export function attachToPlane(s: Store, ids: string[], plane: PersPlane, box?: (id: string) => Rect | null): number {
  const g = s.doc.perspective, c = g && camera(g);
  if (!g || !c) return 0;
  const { H, Hi } = planeFrame(c, plane);
  let n = 0;
  for (const id of ids) {
    if (!perspLeaves(s, id).length) continue;
    const flat = flatBounds(s, id), b = box?.(id) ?? worldBounds(s, id);
    if (!flat || !b) continue;
    const p0 = unmap(H, Hi, { x: b.x, y: b.y }), p1 = unmap(H, Hi, { x: b.x + b.w, y: b.y + b.h });
    let rect: Rect;
    if (p0 && p1 && Math.abs(p1.x - p0.x) > 1e-3 && Math.abs(p1.y - p0.y) > 1e-3) rect = { x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), w: Math.abs(p1.x - p0.x), h: Math.abs(p1.y - p0.y) };
    else {
      // Off the plane (above the horizon for the floor): near the grid's corner, at its own size.
      rect = { x: 0, y: -flat.h, w: flat.w, h: flat.h };
      if (plane === 'F') rect.y = 0;
    }
    // Keep the drawn proportions roughly where the box was squashed to a sliver.
    s.update(id, { persp: { plane, ...rect, flat } } as Partial<VNode>, true);
    if (drawOnPlane(s, id)) n++;
    else s.update(id, { persp: undefined } as Partial<VNode>, true);
  }
  void H;
  return n;
}

/** Take objects off their plane (back to their own shape). */
export function releaseFromPlane(s: Store, ids: string[]): number {
  let n = 0;
  for (const id of ids) {
    const node = s.get(id);
    if (!node?.persp) continue;
    for (const leaf of perspLeaves(s, id)) { const l = s.get(leaf)!; if (perspFx(l)) s.update(leaf, { effects: l.effects!.filter((e) => e.kind !== 'perspective') } as Partial<VNode>, true); }
    s.update(id, { persp: undefined } as Partial<VNode>, true);
    n++;
  }
  return n;
}

/** Objects on planes. */
export const attached = (s: Store) => Object.values(s.doc.nodes).filter((n) => n.persp && inTree(s, n.id)).map((n) => n.id);
function inTree(s: Store, id: string) { let n = s.get(id); while (n?.parent) n = s.get(n.parent); return !!n && s.doc.root.includes(n.id); }

/**
 * Objects on planes that were moved or resized on their own (the Selection tool, arrow keys, Transform) move and
 * resize on their plane instead: the box's move is followed from where it showed, its size change scales its rectangle.
 * Returns true when anything changed.
 */
export function followPlanes(s: Store): boolean {
  const g = s.doc.perspective, c = g && camera(g);
  if (!g || !c) return false;
  let any = false;
  for (const id of attached(s)) {
    const n = s.get(id)!, a = n.persp!, cur = flatBounds(s, id);
    if (!cur || !(cur.w > 0) || !(cur.h > 0)) continue;
    const f = a.flat, moved = Math.abs(cur.x - f.x) + Math.abs(cur.y - f.y) + Math.abs(cur.w - f.w) + Math.abs(cur.h - f.h) > 1e-6;
    if (!moved) continue;
    const { H, Hi } = planeFrame(c, a.plane);
    const sx = cur.w / f.w, sy = cur.h / f.h;
    const mid = hmap(H, { x: a.x + a.w / 2, y: a.y + a.h / 2 });
    const d = { x: cur.x + cur.w / 2 - (f.x + f.w / 2), y: cur.y + cur.h / 2 - (f.y + f.h / 2) };
    const to = mid ? unmap(H, Hi, { x: mid.x + d.x, y: mid.y + d.y }) : null;
    const w = a.w * sx, h = a.h * sy;
    const next: PerspAttach = { ...a, flat: cur, w, h, x: to ? to.x - w / 2 : a.x, y: to ? to.y - h / 2 : a.y };
    s.update(id, { persp: next } as Partial<VNode>, true);
    if (!drawOnPlane(s, id)) s.update(id, { persp: { ...a, flat: cur } } as Partial<VNode>, true), drawOnPlane(s, id);
    any = true;
  }
  return any;
}

/** Redraw every object on a plane (the grid changed). */
export function redrawPlanes(s: Store) { for (const id of attached(s)) drawOnPlane(s, id); }

/** Change the grid (a copy: history keeps the old one) and bring the objects on it along. */
export function setGrid(s: Store, patch: Partial<PerspGrid>) {
  const g = s.doc.perspective;
  if (!g) return;
  const next = { ...g, ...patch, ext: { ...g.ext, ...(patch.ext ?? {}) } };
  if (!camera(next)) return;
  s.doc.perspective = next;
  redrawPlanes(s);
  s.emit('change');
}

export { type Mat };
