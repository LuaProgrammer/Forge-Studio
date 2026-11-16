// Path shapes and group transforms.
//  • Arcs (like Inkscape's ellipse/arc tool): an ellipse given by a center and two axis vectors on the surface, a start
//    angle and how full it is (sweep). Its points are generated from those and settle onto the surface, so an arc stays
//    an arc while you resize, open or close it. Stored on the path's point list (anchors.arc), so it saves and undoes
//    with the points.
//  • Group transform (Ctrl+A): every point of the path is selected and a box with handles appears. Drag inside to
//    move, a corner to scale (proportional; Ctrl: free), a side to stretch one way, the round handle to turn it.
//    Shift scales / turns around the center. The box lives in a plane fitted to the points, and the moved points
//    settle back onto the surface.
import { PREFS } from '../core/prefs';
import { modelScale } from '../core/model';
import { ROT_CURSOR, showRotBadge, hideRotBadge, wrapDeg, inRotZone } from '../ui/rotbadge';
import * as THREE from 'three';
import { S } from '../core/state';
import { M } from '../core/model';
import { modelMesh, view, requestRender } from '../core/core';
import { path, Anchor } from '../painting/stroke';
import { bus } from '../util';

const DEG = Math.PI / 180;
/** An arc, or (with `kind`) a vector shape drawn the same way: center + axis vectors on the surface. Shapes are
 *  closed: rectangle (corners at ±ex ±ey), ellipse, polygon (`sides`, a point up), star (`sides` points, inner points at
 *  `inner` × the radius); `round` rounds every corner (0…1 of the shorter neighboring side), `rot` turns it (degrees). */
export type ShapeKind = 'arc' | 'rect' | 'ellipse' | 'polygon' | 'star';
export interface Arc { c: THREE.Vector3; ex: THREE.Vector3; ey: THREE.Vector3; start: number; sweep: number; rev: boolean; kind?: ShapeKind; sides?: number; inner?: number; round?: number; rot?: number }
export const isShape = (a: Arc | null) => !!a && !!a.kind && a.kind !== 'arc';
export const arcOf = (A: Anchor[] = path.anchors): Arc | null => (A as any)?.arc || null;
export const cloneArc = (a: Arc | null): Arc | null => (a ? { c: a.c.clone(), ex: a.ex.clone(), ey: a.ey.clone(), start: a.start, sweep: a.sweep, rev: a.rev, kind: a.kind, sides: a.sides, inner: a.inner, round: a.round, rot: a.rot } : null);
export function setArc(A: Anchor[], a: Arc | null) { if (a) (A as any).arc = a; else delete (A as any).arc; }
export const arcJSON = (a: Arc | null) => (a ? { c: a.c.toArray(), ex: a.ex.toArray(), ey: a.ey.toArray(), start: a.start, sweep: a.sweep, rev: a.rev, kind: a.kind, sides: a.sides, inner: a.inner, round: a.round, rot: a.rot } : undefined);
export const arcFromJSON = (j: any): Arc | null => (j ? { c: new THREE.Vector3().fromArray(j.c), ex: new THREE.Vector3().fromArray(j.ex), ey: new THREE.Vector3().fromArray(j.ey), start: +j.start || 0, sweep: +j.sweep || 360, rev: !!j.rev, kind: j.kind, sides: j.sides, inner: j.inner, round: j.round, rot: j.rot } : null);
export const arcNormal = (a: Arc) => a.ex.clone().cross(a.ey).normalize();

/** Closest point on the surface (model space) and its face normal. */
export function snapSurf(p: THREE.Vector3) {
  const g = M.model?.geometry as any; if (!g?.boundsTree) return null;
  const res = g.boundsTree.closestPointToPoint(p, {}); if (!res) return null;
  const idx = g.index.array, P = g.attributes.position; const f = res.faceIndex;
  const a = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3]), b = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 1]), c = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 2]);
  return { p: (res.point as THREE.Vector3).clone(), n: b.sub(a).cross(c.sub(a)).normalize() };
}

/** A shape's outline in its own unit square (−1…1), corners rounded when asked. */
function shapeOutline(a: Arc): { u: number; v: number; sharp: boolean }[] {
  const k = a.kind!; const n = Math.max(3, Math.round(a.sides || (k === 'star' ? 5 : 6)));
  if (k === 'ellipse') return Array.from({ length: 24 }, (_, i) => { const t = (i / 24) * Math.PI * 2; return { u: Math.cos(t), v: Math.sin(t), sharp: false }; });
  let V: [number, number][];
  if (k === 'rect') V = [[-1, 1], [1, 1], [1, -1], [-1, -1]];
  else {
    const m = k === 'star' ? n * 2 : n; const inner = Math.max(0.05, Math.min(1, a.inner ?? 0.45));
    V = Array.from({ length: m }, (_, i) => { const t = Math.PI / 2 - (i / m) * Math.PI * 2; const r = k === 'star' && i % 2 ? inner : 1; return [Math.cos(t) * r, Math.sin(t) * r] as [number, number]; });
  }
  const rot = ((a.rot || 0) * Math.PI) / 180;
  if (rot) V = V.map(([u, v]) => [u * Math.cos(rot) - v * Math.sin(rot), u * Math.sin(rot) + v * Math.cos(rot)]);
  const rd = Math.max(0, Math.min(1, a.round || 0));
  if (rd < 1e-3) return V.map(([u, v]) => ({ u, v, sharp: true }));
  // each corner becomes a short curve (a quadratic from the two edge points through the corner)
  const out: { u: number; v: number; sharp: boolean }[] = []; const N = V.length; const STEPS = 6;
  for (let i = 0; i < N; i++) {
    const P = V[(i - 1 + N) % N], C = V[i], Q = V[(i + 1) % N];
    const lp = Math.hypot(P[0] - C[0], P[1] - C[1]), lq = Math.hypot(Q[0] - C[0], Q[1] - C[1]); const r = (rd * Math.min(lp, lq)) / 2;
    const A0 = [C[0] + ((P[0] - C[0]) / lp) * r, C[1] + ((P[1] - C[1]) / lp) * r], B0 = [C[0] + ((Q[0] - C[0]) / lq) * r, C[1] + ((Q[1] - C[1]) / lq) * r];
    for (let s = 0; s <= STEPS; s++) { const t = s / STEPS, w = 1 - t; out.push({ u: w * w * A0[0] + 2 * w * t * C[0] + t * t * B0[0], v: w * w * A0[1] + 2 * w * t * C[1] + t * t * B0[1], sharp: true }); }
  }
  return out;
}
/** Rebuild an arc path's points from its arc (closed when it is a full ellipse), or a shape's from its settings. */
export function regenArc(A: Anchor[] = path.anchors, emit = true) {
  const a = arcOf(A); if (!a) return;
  if (isShape(a)) {
    const nrm = arcNormal(a); const pts: Anchor[] = [];
    for (const o of shapeOutline(a)) { const p = a.c.clone().addScaledVector(a.ex, o.u).addScaledVector(a.ey, o.v); const sn = snapSurf(p); pts.push({ p: sn ? sn.p : p, n: sn ? sn.n : nrm.clone(), sharp: o.sharp }); }
    if (a.rev) pts.reverse();
    A.length = 0; A.push(...pts);
    if (A === path.anchors && !S.path.closed) S.path.closed = true;
    if (emit) bus.emit('path');
    return;
  }
  a.sweep = Math.max(1, Math.min(360, a.sweep));
  const full = a.sweep >= 359.5; const K = full ? 24 : Math.max(2, Math.ceil(a.sweep / 15));
  const nrm = arcNormal(a); const pts: Anchor[] = [];
  for (let i = 0; i < (full ? K : K + 1); i++) {
    const t = (a.start + (a.sweep * i) / K) * DEG;
    const p = a.c.clone().addScaledVector(a.ex, Math.cos(t)).addScaledVector(a.ey, Math.sin(t));
    const sn = snapSurf(p); pts.push({ p: sn ? sn.p : p, n: sn ? sn.n : nrm.clone(), sharp: false });
  }
  if (a.rev) pts.reverse();
  A.length = 0; A.push(...pts);
  if (A === path.anchors && S.path.closed !== full) S.path.closed = full;
  if (emit) bus.emit('path');
}

// ---------------------------------------------------------------- camera helpers (model space)
const camDirLocal = () => { const cam = view.camera; const o = modelMesh.worldToLocal(cam.position.clone()); const t = modelMesh.worldToLocal(cam.position.clone().add(cam.getWorldDirection(new THREE.Vector3()))); return t.sub(o).normalize(); };
const camAxisLocal = (col: number) => { const cam = view.camera; const w = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, col); const o = modelMesh.worldToLocal(new THREE.Vector3()); return modelMesh.worldToLocal(w).sub(o).normalize(); };
export function toScreen(p: THREE.Vector3) { const r = view.rect3D(); const w = modelMesh.localToWorld(p.clone()).project(view.camera); return { x: ((w.x + 1) / 2) * r.width + r.left, y: ((1 - w.y) / 2) * r.height + r.top, z: w.z }; }
function rayLocal(x: number, y: number) {
  const r = view.rect3D(); const ndc = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, view.camera);
  const o = modelMesh.worldToLocal(rc.ray.origin.clone()); const d = modelMesh.worldToLocal(rc.ray.origin.clone().add(rc.ray.direction)).sub(o).normalize();
  return { o, d };
}
/** A plane for a set of surface points: center, normal (average normal, or facing the camera), and screen-aligned axes. */
export interface Frame { c: THREE.Vector3; N: THREE.Vector3; U: THREE.Vector3; V: THREE.Vector3 }
export function frameFor(A: Anchor[], preferN?: THREE.Vector3): Frame {
  const c = new THREE.Vector3(); const n = new THREE.Vector3();
  for (const a of A) { c.add(a.p); n.add(a.n); } c.divideScalar(Math.max(1, A.length));
  const N = preferN ? preferN.clone().normalize() : n.length() / Math.max(1, A.length) > 0.35 ? n.normalize() : camDirLocal().negate();
  let U = camAxisLocal(0); U.addScaledVector(N, -U.dot(N));
  if (U.lengthSq() < 1e-6) { U = Math.abs(N.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(N) : new THREE.Vector3(1, 0, 0).cross(N); }
  U.normalize(); const V = N.clone().cross(U).normalize();
  // V should point up on screen
  if (V.dot(camAxisLocal(1)) < 0) { V.negate(); U.negate(); N.negate(); }
  return { c, N, U, V };
}
const toPlane = (p: THREE.Vector3, F: Frame) => { const d = p.clone().sub(F.c); return [d.dot(F.U), d.dot(F.V), d.dot(F.N)]; };
const fromPlane = (u: number, v: number, h: number, F: Frame) => F.c.clone().addScaledVector(F.U, u).addScaledVector(F.V, v).addScaledVector(F.N, h);
const vecToPlane = (d: THREE.Vector3, F: Frame) => [d.dot(F.U), d.dot(F.V), d.dot(F.N)];
const vecFromPlane = (u: number, v: number, h: number, F: Frame) => new THREE.Vector3().addScaledVector(F.U, u).addScaledVector(F.V, v).addScaledVector(F.N, h);
function mouseOnPlane(x: number, y: number, F: Frame) {
  const { o, d } = rayLocal(x, y); const den = d.dot(F.N);
  if (Math.abs(den) < 1e-6) return null;
  const t = F.c.clone().sub(o).dot(F.N) / den; const p = o.addScaledVector(d, t);
  const q = toPlane(p, F); return [q[0], q[1]];
}

// ---------------------------------------------------------------- arcs: create, fit, edit
/** A new arc centered on a surface hit, sized to look about `px` pixels across. */
export function newArcAt(local: THREE.Vector3, n: THREE.Vector3, rLocal: number, sweep = 270): Arc {
  const N = n.clone().normalize(); let U = camAxisLocal(0); U.addScaledVector(N, -U.dot(N)); if (U.lengthSq() < 1e-6) U = Math.abs(N.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(N) : new THREE.Vector3(1, 0, 0).cross(N);
  U.normalize(); const V = N.clone().cross(U).normalize(); if (V.dot(camAxisLocal(1)) < 0) V.negate();
  // runs clockwise on screen, so text along the top reads left to right
  return { c: local.clone(), ex: U.multiplyScalar(rLocal), ey: V.multiplyScalar(rLocal), start: 0, sweep, rev: true };
}
/** Fit an arc through a free path's points (least-squares circle in the points' plane). */
export function fitArc(A: Anchor[], closed: boolean): Arc | null {
  if (A.length < 2) return null;
  const F = frameFor(A); const P = A.map((a) => toPlane(a.p, F));
  let cu = 0, cv = 0, r = 0;
  if (P.length >= 3) {
    // Kåsa fit: minimize sum (u² + v² + D u + E v + F)²
    let Suu = 0, Suv = 0, Svv = 0, Su = 0, Sv = 0, Sz = 0, Szu = 0, Szv = 0; const n = P.length;
    for (const [u, v] of P) { const z = u * u + v * v; Suu += u * u; Suv += u * v; Svv += v * v; Su += u; Sv += v; Sz += z; Szu += z * u; Szv += z * v; }
    const Mx = [[Suu, Suv, Su], [Suv, Svv, Sv], [Su, Sv, n]]; const b = [-Szu, -Szv, -Sz];
    const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    const d0 = det(Mx);
    if (Math.abs(d0) > 1e-18) {
      const col = (k: number) => Mx.map((row, i) => row.map((x, j) => (j === k ? b[i] : x)));
      const D = det(col(0)) / d0, E = det(col(1)) / d0, Fv = det(col(2)) / d0;
      cu = -D / 2; cv = -E / 2; r = Math.sqrt(Math.max(1e-12, cu * cu + cv * cv - Fv));
    }
  }
  if (!r || !Number.isFinite(r) || r > 1e3) { const a = P[0], b = P[P.length - 1]; cu = (a[0] + b[0]) / 2; cv = (a[1] + b[1]) / 2; r = Math.hypot(a[0] - cu, a[1] - cv) || 0.01; }
  // the direction the points go round, and how far
  const ang = P.map(([u, v]) => Math.atan2(v - cv, u - cu));
  let turn = 0; for (let i = 1; i < ang.length; i++) { let d = ang[i] - ang[i - 1]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; turn += d; }
  const ccw = turn >= 0;
  const sweep = closed || Math.abs(turn) > 2 * Math.PI * 0.97 ? 360 : Math.max(5, (Math.abs(turn) * 180) / Math.PI);
  const c = fromPlane(cu, cv, 0, F);
  const ex = F.U.clone().multiplyScalar(r), ey = F.V.clone().multiplyScalar(ccw ? r : -r);
  const start = ((ccw ? ang[0] : -ang[0]) * 180) / Math.PI;
  return { c, ex, ey, start, sweep, rev: false };
}
/** Solve a surface point into the arc's own (angle, radius factor). */
function arcParam(a: Arc, p: THREE.Vector3) {
  const q = p.clone().sub(a.c); const n = arcNormal(a); q.addScaledVector(n, -q.dot(n));
  const g11 = a.ex.dot(a.ex), g12 = a.ex.dot(a.ey), g22 = a.ey.dot(a.ey); const b1 = q.dot(a.ex), b2 = q.dot(a.ey); const det = g11 * g22 - g12 * g12 || 1e-12;
  const al = (b1 * g22 - b2 * g12) / det, be = (b2 * g11 - b1 * g12) / det;
  return { deg: (Math.atan2(be, al) * 180) / Math.PI, k: Math.hypot(al, be) };
}
/** Dragging one of an arc's points: the end points open / close it, the others resize it. */
export function arcDragPoint(idx: number, p: THREE.Vector3) {
  const a = arcOf(); if (!a) return;
  const n = path.anchors.length; const full = a.sweep >= 359.5 || isShape(a);
  const first = a.rev ? n - 1 : 0, last = a.rev ? 0 : n - 1;
  const { deg, k } = arcParam(a, p);
  if (!full && idx === first) {
    const end = a.start + a.sweep; let s = deg; while (s > end) s -= 360; while (s <= end - 360) s += 360;
    a.sweep = Math.max(1, end - s); a.start = s;
  } else if (!full && idx === last) {
    let sw = deg - a.start; while (sw <= 0) sw += 360; while (sw > 360) sw -= 360; a.sweep = sw;
  } else if (k > 1e-4) { a.ex.multiplyScalar(k); a.ey.multiplyScalar(k); }
  regenArc();
}
export function moveArcBy(delta: THREE.Vector3) { const a = arcOf(); if (!a) return; a.c.add(delta); regenArc(); }

// ---------------------------------------------------------------- group transform (Ctrl+A)
export const xsel = { on: false, F: null as Frame | null };
export function selectAllPoints() {
  if (path.anchors.length < 2) return false;
  const a = arcOf(); xsel.F = frameFor(path.anchors, a ? arcNormal(a) : undefined); xsel.on = true; drawXform(); requestRender(); return true;
}
export function clearXform() { if (!xsel.on) return; xsel.on = false; xsel.F = null; drawXform(); }
function box() {
  const F = xsel.F!; let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  let h1 = -Infinity;
  for (const a of path.anchors) { const [u, v, hh] = toPlane(a.p, F); u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v); h1 = Math.max(h1, hh); }
  // keep a minimum thickness so a straight path still gets a usable box
  const s = Math.max(u1 - u0, v1 - v0) * 0.04 + 1e-5; if (u1 - u0 < s) { u0 -= s; u1 += s; } if (v1 - v0 < s) { v0 -= s; v1 += s; }
  return { u0, v0, u1, v1, h1: isFinite(h1) ? h1 : 0 };
}
type HId = 'move' | 'rot' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
const HANDLES: [HId, number, number][] = [['nw', 0, 1], ['n', 0.5, 1], ['ne', 1, 1], ['e', 1, 0.5], ['se', 1, 0], ['s', 0.5, 0], ['sw', 0, 0], ['w', 0, 0.5]];
function screenHandles() {
  const F = xsel.F!; const b = box();
  const at = (fu: number, fv: number) => toScreen(fromPlane(b.u0 + (b.u1 - b.u0) * fu, b.v0 + (b.v1 - b.v0) * fv, b.h1, F));
  const hs = HANDLES.map(([id, fu, fv]) => ({ id, fu, fv, ...at(fu, fv) }));
  const top = at(0.5, 1), mid = at(0.5, 0.5); const dx = top.x - mid.x, dy = top.y - mid.y, L = Math.hypot(dx, dy) || 1;
  const rot = { id: 'rot' as HId, x: top.x + (dx / L) * 26, y: top.y + (dy / L) * 26 };
  return { b, hs, rot, quad: [at(0, 0), at(1, 0), at(1, 1), at(0, 1)], top };
}
// the transform box is the decal frame's (the same look and handles): a frame in the path's plane, just above its
// highest point, round corner handles in the decal color, white side handles; it shows faintly through the model
const xg = new THREE.Group(); xg.renderOrder = 20; modelMesh.add(xg);
const xHandle = new THREE.SphereGeometry(1, 12, 8);
let xKey = '';
export function drawXform() {
  const on = xsel.on && S.tool === 'path' && path.anchors.length >= 2 && !!xsel.F && S.mode !== 'bake';
  if (!on) { if (xg.children.length) { clearX(); requestRender(); } xKey = ''; return; }
  const F = xsel.F!; const b = box();
  const key = JSON.stringify([b.u0, b.v0, b.u1, b.v1, b.h1, F.c.toArray(), F.N.toArray(), PREFS.decalColor]);
  if (key === xKey) return; xKey = key;
  clearX();
  const col = PREFS.decalColor || '#ffb547'; const lift = 0.003 / (modelScale() || 1); const r = 0.012 / (modelScale() || 1);
  const P = (fu: number, fv: number) => fromPlane(b.u0 + (b.u1 - b.u0) * fu, b.v0 + (b.v1 - b.v0) * fv, b.h1 + lift, F);
  const corners = [P(0, 0), P(1, 0), P(1, 1), P(0, 1)]; const sides = [P(0.5, 0), P(1, 0.5), P(0.5, 1), P(0, 0.5)];
  const geo = new THREE.BufferGeometry().setFromPoints([...corners, corners[0]]);
  const front = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: col, depthWrite: false, transparent: true, opacity: 0.95 })); front.renderOrder = 20;
  const back = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: col, depthTest: false, depthWrite: false, transparent: true, opacity: 0.25 })); back.renderOrder = 19;
  xg.add(front, back);
  [...corners, ...sides].forEach((p, i) => {
    const m = new THREE.Mesh(xHandle, new THREE.MeshBasicMaterial({ color: i < 4 ? col : '#ffffff', depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 }));
    m.position.copy(p); m.scale.setScalar(r * (i < 4 ? 1 : 0.8)); m.renderOrder = 22; xg.add(m);
  });
  for (const o of xg.children) o.frustumCulled = false;
  requestRender();
}
function clearX() { for (const o of [...xg.children]) { xg.remove(o); (o as any).material?.dispose(); if ((o as any).isLine) (o as THREE.Line).geometry.dispose(); } }
/** Which handle (or the inside of the box) is under the cursor. */
export function xformHit(x: number, y: number): HId | null {
  if (!xsel.on || !xsel.F || path.anchors.length < 2) return null;
  const { hs, quad } = screenHandles();
  let best: HId | null = null, bd = 9; for (const h of hs) { const d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; best = h.id; } }
  if (best) return best;
  let inside = false; for (let i = 0, j = quad.length - 1; i < quad.length; j = i++) { const a = quad[i], b = quad[j]; if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside; }
  if (inRotZone(quad, x, y, inside)) return 'rot';
  return inside ? 'move' : null;
}
export const XF_CURSOR: Record<string, string> = { move: 'move', rot: ROT_CURSOR, nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

let drag: { h: HId; m0: number[]; b: ReturnType<typeof box>; pts: number[][]; arc: Arc | null; arcP: { c: number[]; ex: number[]; ey: number[] } | null } | null = null;
export function xformStart(h: HId, x: number, y: number) {
  const F = xsel.F!; const m0 = mouseOnPlane(x, y, F); if (!m0) return false;
  const a = cloneArc(arcOf());
  drag = { h, m0, b: box(), pts: path.anchors.map((p) => toPlane(p.p, F)), arc: a, arcP: a ? { c: toPlane(a.c, F), ex: vecToPlane(a.ex, F), ey: vecToPlane(a.ey, F) } : null };
  return true;
}
export function xformMove(x: number, y: number, ev: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) {
  if (!drag || !xsel.F) return;
  const F = xsel.F; const m = mouseOnPlane(x, y, F); if (!m) return;
  const { b, h } = drag; const cu = (b.u0 + b.u1) / 2, cv = (b.v0 + b.v1) / 2;
  // q' = P + L (q − P) + t
  let L = [1, 0, 0, 1]; let P = [cu, cv]; let t = [0, 0];
  if (h === 'move') t = [m[0] - drag.m0[0], m[1] - drag.m0[1]];
  else if (h === 'rot') {
    let ang = Math.atan2(m[1] - cv, m[0] - cu) - Math.atan2(drag.m0[1] - cv, drag.m0[0] - cu);
    if (ev.shiftKey) ang = Math.round(ang / (15 * DEG)) * 15 * DEG;
    L = [Math.cos(ang), -Math.sin(ang), Math.sin(ang), Math.cos(ang)];
    { const d = wrapDeg(ang / DEG); showRotBadge(x, y, d, d); }
  } else {
    const fu = h.includes('w') ? 0 : h.includes('e') ? 1 : 0.5, fv = h.includes('n') ? 1 : h.includes('s') ? 0 : 0.5;
    const H0 = [b.u0 + (b.u1 - b.u0) * fu, b.v0 + (b.v1 - b.v0) * fv];
    P = ev.shiftKey ? [cu, cv] : [b.u0 + (b.u1 - b.u0) * (1 - fu), b.v0 + (b.v1 - b.v0) * (1 - fv)];
    const du = H0[0] - P[0], dv = H0[1] - P[1];
    const lim = (s: number) => (Math.abs(s) < 0.02 ? (s < 0 ? -0.02 : 0.02) : s);
    let sx = fu === 0.5 ? 1 : lim((m[0] - P[0]) / (du || 1e-9)), sy = fv === 0.5 ? 1 : lim((m[1] - P[1]) / (dv || 1e-9));
    if (h.length === 2 && !(ev.ctrlKey || ev.metaKey)) { const s = lim(((m[0] - P[0]) * du + (m[1] - P[1]) * dv) / (du * du + dv * dv || 1e-12)); sx = sy = s; }
    L = [sx, 0, 0, sy];
  }
  const apply = (u: number, v: number) => [P[0] + L[0] * (u - P[0]) + L[1] * (v - P[1]) + t[0], P[1] + L[2] * (u - P[0]) + L[3] * (v - P[1]) + t[1]];
  if (drag.arc && drag.arcP) {
    const a = arcOf()!; const A0 = drag.arcP;
    const c2 = apply(A0.c[0], A0.c[1]); a.c.copy(fromPlane(c2[0], c2[1], A0.c[2], F));
    const lin = (d: number[]) => vecFromPlane(L[0] * d[0] + L[1] * d[1], L[2] * d[0] + L[3] * d[1], d[2], F);
    a.ex.copy(lin(A0.ex)); a.ey.copy(lin(A0.ey));
    regenArc();
  } else {
    path.anchors.forEach((an, i) => {
      const [u, v, hh] = drag!.pts[i]; const q = apply(u, v); const p = fromPlane(q[0], q[1], hh, F);
      const sn = snapSurf(p); if (sn) { an.p.copy(sn.p); an.n.copy(sn.n); } else an.p.copy(p);
    });
    bus.emit('path');
  }
  drawXform();
}
export function xformEnd() { drag = null; hideRotBadge(); drawXform(); }
export const xformDragging = () => !!drag;
bus.on('path', () => { if (xsel.on && path.anchors.length < 2) clearXform(); });
bus.on('paths', () => { if (xsel.on && !drag) drawXform(); });

/** Inkscape-style arc: an ellipse dragged out as a box on screen. Its plane comes from where the ellipse meets the
 * model (so the center can sit in a hole, like the hub of a tire); a plain click gives a default-sized arc there. */
export function arcFromScreenBox(x0: number, y0: number, x1: number, y1: number, hitAt: (x: number, y: number) => { local: THREE.Vector3; n: THREE.Vector3 } | null, sweep = 270): Arc | null {
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.abs(x1 - x0) / 2, ry = Math.abs(y1 - y0) / 2;
  const P = new THREE.Vector3(), Nn = new THREE.Vector3(); let k = 0;
  const samples: [number, number][] = [[cx, cy]]; for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; samples.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); }
  for (const [x, y] of samples) { const hh = hitAt(x, y); if (hh) { P.add(hh.local); Nn.add(hh.n); k++; } }
  if (!k) return null;
  P.divideScalar(k); const N = Nn.lengthSq() > 1e-8 ? Nn.normalize() : camDirLocal().negate();
  const hitPlane = (x: number, y: number) => { const { o, d } = rayLocal(x, y); const den = d.dot(N); if (Math.abs(den) < 1e-6) return null; return o.addScaledVector(d, P.clone().sub(o).dot(N) / den); };
  const c = hitPlane(cx, cy), pr = hitPlane(cx + rx, cy), pt = hitPlane(cx, cy - ry);
  if (!c || !pr || !pt) return null;
  return { c, ex: pr.sub(c), ey: pt.sub(c), start: 0, sweep, rev: true };
}
