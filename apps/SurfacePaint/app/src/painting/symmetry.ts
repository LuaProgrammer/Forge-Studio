// Symmetry (Substance-style). L switches it on and off; X / Y / Z pick mirror planes and ✳ radial copies around an
// axis. Everything here is in the model's own space:
//   - mirror planes sit at the model center plus an offset (a fraction of half the model's size on that axis);
//   - radial copies turn around an axis through an origin (the center plus an offset), spread over an angle span.
// The viewport shows the planes, the line where each plane cuts the model ("intersection"), the radial axis and
// small handles you drag to move a plane or the radial origin. Their look lives in Preferences (PREFS.sym*).
import * as THREE from 'three';
import { S } from '../core/state';
import { M } from '../core/model';
import { view, modelMesh, requestRender } from '../core/core';
import { PREFS } from '../core/prefs';
import { bus } from '../util';
import { TS } from '../layers/sets';

export type Axis = 'x' | 'y' | 'z';
export const AXES: readonly Axis[] = ['x', 'y', 'z'];
export type SymSettings = typeof S.sym;

/** Is symmetry doing anything right now? */
export const symActive = (sym: SymSettings = S.sym) => sym.on !== false && (sym.x || sym.y || sym.z || (sym.radial && sym.rCount > 1));

function bounds() {
  const md = M.model; if (!md?.bbox) return null;
  const c = new THREE.Vector3(); md.bbox.getCenter(c); const sz = new THREE.Vector3(); md.bbox.getSize(sz);
  return { c, sz };
}
/** Where the mirror plane across axis i sits (model space). */
export function planePos(i: number, sym: SymSettings = S.sym) { const b = bounds(); if (!b) return 0; return b.c.getComponent(i) + (sym.off[i] || 0) * b.sz.getComponent(i) * 0.5; }
/** The radial origin (model space). */
export function radialOrigin(sym: SymSettings = S.sym) {
  const b = bounds(); if (!b) return new THREE.Vector3();
  const o = sym.rOff || [0, 0, 0]; return b.c.clone().add(new THREE.Vector3(o[0] * b.sz.x * 0.5, o[1] * b.sz.y * 0.5, o[2] * b.sz.z * 0.5));
}
/** The turn of each radial copy (radians, the original at 0). A full circle spreads them evenly; a smaller span
 *  puts the first and last copy at its two ends. */
export function radialAngles(sym: SymSettings = S.sym): number[] {
  const n = Math.max(1, Math.min(64, Math.round(sym.rCount))); const span = Math.max(1, Math.min(360, sym.rSpan ?? 360));
  const step = span >= 359.999 ? 360 / n : n > 1 ? span / (n - 1) : 0;
  return Array.from({ length: n }, (_, k) => THREE.MathUtils.degToRad(k * step));
}

/** The copies a stroke is drawn with: itself, mirrored across the enabled planes, turned for radial symmetry.
 *  `sym` defaults to the current settings; paths pass the ones they were drawn with. */
export function symVariants(sym: SymSettings = S.sym): THREE.Matrix4[] {
  const out = [new THREE.Matrix4()];
  const b = bounds(); if (!b || sym.on === false) return out;
  const axes: THREE.Matrix4[] = [];
  AXES.forEach((a, i) => {
    if (!sym[a]) return;
    const p = planePos(i, sym);
    const m = new THREE.Matrix4(); const e = m.elements; e[i * 5] = -1; e[12 + i] = 2 * p; axes.push(m);
  });
  for (const m of axes) { const n = out.length; for (let i = 0; i < n; i++) out.push(out[i].clone().premultiply(m)); }
  if (sym.radial && sym.rCount > 1) {
    const ax = new THREE.Vector3().setComponent(AXES.indexOf(sym.rAxis), 1); const o = radialOrigin(sym);
    const base = out.slice();
    for (const ang of radialAngles(sym).slice(1)) {
      const r = new THREE.Matrix4().makeTranslation(-o.x, -o.y, -o.z).premultiply(new THREE.Matrix4().makeRotationAxis(ax, ang)).premultiply(new THREE.Matrix4().makeTranslation(o.x, o.y, o.z));
      for (const m of base) out.push(m.clone().premultiply(r));
    }
  }
  return out;
}

// ---------------------------------------------------------------- display
const AXIS_COL = [0xe65d5d, 0x67c768, 0x5b9bf0]; // the toolbar's X / Y / Z colors
const group = new THREE.Group(); group.renderOrder = 30; modelMesh.add(group);
const planeMat = () => new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide });
const edgeMat = () => new THREE.LineBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false });
const planes = AXES.map(() => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), planeMat()); m.add(new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1, 1)), edgeMat()));
  m.visible = false; group.add(m); return m;
});
// the cut where the planes meet the model: only where it is seen (no lines through the model)
const interFront = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.95, depthWrite: false });
const interBack = new THREE.LineBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, visible: false });
const inter = new THREE.LineSegments(new THREE.BufferGeometry(), interFront); inter.renderOrder = 31;
const interB = new THREE.LineSegments(inter.geometry, interBack); interB.renderOrder = 31;
group.add(inter, interB);
// the radial axis (dashed through the model) and its origin
const axisMat = new THREE.LineDashedMaterial({ transparent: true, opacity: 0.85, depthWrite: false, dashSize: 1, gapSize: 0.6 });
const axisLine = new THREE.Line(new THREE.BufferGeometry(), axisMat); axisLine.renderOrder = 32; group.add(axisLine);
// drag handles (one per mirror plane, one for the radial axis), kept the same size on screen
const handleGeo = new THREE.SphereGeometry(1, 16, 12);
const handles = [...AXIS_COL, 0xffffff].map((c, i) => {
  const m = new THREE.Mesh(handleGeo, new THREE.MeshBasicMaterial({ color: c, depthWrite: false, transparent: true, opacity: 0.95 }));
  m.renderOrder = 40; m.visible = false; (m as any).idx = i;
  m.onBeforeRender = (_r, _s, cam) => {
    const wp = m.getWorldPosition(new THREE.Vector3()); const r = view.rect3D(); const px = handlePx() * 0.5 * (hot === i ? 1.3 : 1);
    let wpp: number;
    if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) { const pc = cam as THREE.PerspectiveCamera; wpp = (2 * Math.tan(THREE.MathUtils.degToRad(pc.fov) / 2) * wp.distanceTo(cam.position)) / Math.max(1, r.height); }
    else { const oc = cam as THREE.OrthographicCamera; wpp = (oc.top - oc.bottom) / oc.zoom / Math.max(1, r.height); }
    const ws = modelMesh.getWorldScale(new THREE.Vector3()).x || 1;
    m.scale.setScalar((px * wpp) / ws); m.updateMatrixWorld();
  };
  group.add(m); return m;
});
let hot = -1;
const handlePx = () => Math.max(6, PREFS.symGizmo || 14);

let interKey = ''; let pending = false;
/** Redraw the planes, cut lines, axis and handles (call after any symmetry or preference change). */
/** A mirror plane shown for a moment (the pointer is over a decal's Mirror across 3D axis), whatever symmetry is set to. */
let peek: number | null = null;
export function peekPlane(axis: number | null) { if (peek === axis) return; peek = axis; updateSymVisuals(); }
// a click redraws the panel, so the button goes without the pointer ever leaving it: look where the pointer really is
window.addEventListener('pointermove', (e) => { if (peek !== null && !(e.target as HTMLElement).closest?.('.mir3d')) peekPlane(null); }, true);
export function updateSymVisuals() { if (pending) return; pending = true; requestAnimationFrame(() => { pending = false; rebuild(); }); }
function rebuild() {
  const b = bounds(); const sym = S.sym; const on = !!b && sym.on !== false && S.mode !== 'bake';
  const col = new THREE.Color(PREFS.symColor || '#4f8fe6');
  for (const m of [interFront, interBack, axisMat]) m.color.copy(col);
  AXES.forEach((a, i) => {
    const pl = planes[i]; const show = (on && !!sym[a] && PREFS.symPlane !== false) || (!!b && peek === i);
    pl.visible = show; (pl.material as THREE.MeshBasicMaterial).color.copy(col); ((pl.children[0] as THREE.LineSegments).material as THREE.LineBasicMaterial).color.copy(col);
    const hd = handles[i]; hd.visible = on && !!sym[a] && PREFS.symHandles !== false;
    if (!b || (!sym[a] && peek !== i)) return;
    const p = b.c.clone(); p.setComponent(i, planePos(i)); const s = b.sz.clone().multiplyScalar(1.15);
    pl.position.copy(p); pl.rotation.set(0, 0, 0);
    if (i === 0) { pl.rotation.y = Math.PI / 2; pl.scale.set(s.z, s.y, 1); }
    else if (i === 1) { pl.rotation.x = Math.PI / 2; pl.scale.set(s.x, s.z, 1); }
    else pl.scale.set(s.x, s.y, 1);
    // the handle: on the plane's outer edge, clear of the model so it never gets in the way of painting
    const h = p.clone(); if (i === 1) h.x += s.x * 0.5; else h.y += s.y * 0.5; hd.position.copy(h);
  });
  // radial: axis line through the origin, handle on the origin
  const rOn = on && sym.radial && sym.rCount > 1;
  axisLine.visible = rOn && PREFS.symAxis !== false; handles[3].visible = rOn && PREFS.symHandles !== false;
  if (b && rOn) {
    const ai = AXES.indexOf(sym.rAxis); const o = radialOrigin(); const half = b.sz.getComponent(ai) * 0.65 + b.sz.length() * 0.05;
    const d = new THREE.Vector3().setComponent(ai, half);
    axisLine.geometry.dispose(); axisLine.geometry = new THREE.BufferGeometry().setFromPoints([o.clone().sub(d), o.clone().add(d)]); axisLine.computeLineDistances();
    axisMat.dashSize = b.sz.length() * 0.02; axisMat.gapSize = b.sz.length() * 0.012;
    // its handle sits at the top end of the axis, clear of the model (dragging it slides the whole axis sideways)
    handles[3].position.copy(o).add(d); (handles[3].material as THREE.MeshBasicMaterial).color.copy(col).lerp(new THREE.Color(1, 1, 1), 0.5);
  }
  // the cut lines (only rebuilt when the planes actually moved)
  const showInter = on && PREFS.symInter !== false;
  const key = showInter && b ? JSON.stringify([sym.x, sym.y, sym.z, sym.off, sym.radial && sym.rCount > 1, sym.rAxis, sym.rCount, sym.rSpan, sym.rOff, (M.model as any)?.uv?.length, M.model?.bbox?.min.toArray(), TS.sets.map((t) => t.visible)]) : '';
  if (key !== interKey) { interKey = key; inter.geometry.dispose(); inter.geometry = interB.geometry = key ? cutLines() : new THREE.BufferGeometry(); }
  inter.visible = interB.visible = showInter;
  requestRender();
}

/** Segments where the mirror planes (and the radial half-planes) cut through the model, lifted a hair off the surface. */
function cutLines(): THREE.BufferGeometry {
  const g = modelMesh.geometry; const pos = g.getAttribute('position') as THREE.BufferAttribute; const idx = g.getIndex();
  const out: number[] = []; const b = bounds(); if (!pos || !b) return new THREE.BufferGeometry();
  const lift = b.sz.length() * 0.0015; const sym = S.sym;
  // each cut: plane normal n, constant k (n·p = k); a half-plane also keeps only points with h·(p - o) >= 0
  const cuts: { n: THREE.Vector3; k: number; h?: THREE.Vector3; o?: THREE.Vector3 }[] = [];
  AXES.forEach((a, i) => { if (sym[a]) cuts.push({ n: new THREE.Vector3().setComponent(i, 1), k: planePos(i) }); });
  if (sym.radial && sym.rCount > 1) {
    const ai = AXES.indexOf(sym.rAxis); const ax = new THREE.Vector3().setComponent(ai, 1); const o = radialOrigin();
    const ref = new THREE.Vector3().setComponent((ai + 2) % 3, 1); // a direction across the axis
    for (const ang of radialAngles()) {
      const hdir = ref.clone().applyAxisAngle(ax, ang); const n = new THREE.Vector3().crossVectors(ax, hdir).normalize();
      cuts.push({ n, k: n.dot(o), h: hdir, o });
    }
  }
  const nTri = (idx ? idx.count : pos.count) / 3;
  // hidden texture sets get no cut lines (they are not drawn either)
  const setOf = M.model?.setOf; const hiddenSet = TS.sets.map((t) => t.visible === false);
  if (hiddenSet.length && hiddenSet.every(Boolean)) return new THREE.BufferGeometry();
  const skip = (t: number) => !!setOf && !!hiddenSet[setOf[t]];
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), fn = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const P: THREE.Vector3[] = [A, B, C]; const d = [0, 0, 0]; const hit: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (const cut of cuts) {
    const { n, k } = cut;
    for (let t = 0; t < nTri; t++) {
      if (skip(t)) continue;
      for (let j = 0; j < 3; j++) { const v = idx ? idx.getX(t * 3 + j) : t * 3 + j; P[j].fromBufferAttribute(pos, v); d[j] = n.dot(P[j]) - k; }
      if ((d[0] > 0 && d[1] > 0 && d[2] > 0) || (d[0] < 0 && d[1] < 0 && d[2] < 0)) continue;
      let c = 0;
      for (let j = 0; j < 3 && c < 2; j++) {
        const j2 = (j + 1) % 3; const a = d[j], bb = d[j2];
        if ((a <= 0 && bb > 0) || (a > 0 && bb <= 0)) { const s = a / (a - bb); hit[c++].copy(P[j]).lerp(P[j2], s); }
      }
      if (c < 2) continue;
      if (cut.h) { // radial half-plane: clip the segment to the side the copy is on
        const s0 = cut.h.dot(e1.subVectors(hit[0], cut.o!)), s1 = cut.h.dot(e2.subVectors(hit[1], cut.o!));
        if (s0 < 0 && s1 < 0) continue;
        if (s0 < 0) hit[0].lerp(hit[1], s0 / (s0 - s1)); else if (s1 < 0) hit[1].lerp(hit[0], s1 / (s1 - s0));
      }
      fn.crossVectors(e1.subVectors(B, A), e2.subVectors(C, A)); const L = fn.length(); if (L < 1e-20) continue; fn.multiplyScalar(lift / L);
      out.push(hit[0].x + fn.x, hit[0].y + fn.y, hit[0].z + fn.z, hit[1].x + fn.x, hit[1].y + fn.y, hit[1].z + fn.z);
    }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); return geo;
}

// ---------------------------------------------------------------- dragging the handles
function screenOf(o: THREE.Object3D): [number, number] | null {
  const r = view.rect3D(); const w = o.getWorldPosition(new THREE.Vector3()).project(view.camera);
  if (w.z > 1) return null; return [r.left + ((w.x + 1) / 2) * r.width, r.top + ((1 - w.y) / 2) * r.height];
}
/** The handle under the cursor: 0..2 a mirror plane, 3 the radial origin, -1 none. */
export function symHandleAt(x: number, y: number): number {
  let best = -1, bd = handlePx() * 0.5 + 5;
  for (let i = 0; i < 4; i++) {
    if (!handles[i].visible) continue; const s = screenOf(handles[i]); if (!s) continue;
    const d = Math.hypot(s[0] - x, s[1] - y); if (d < bd) { bd = d; best = i; }
  }
  return best;
}
export function setSymHover(i: number) { if (i !== hot) { hot = i; requestRender(); } }

function rayLocal(x: number, y: number) {
  const r = view.rect3D(); const ndc = new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  const rc = new THREE.Raycaster(); rc.setFromCamera(ndc, view.camera);
  const inv = new THREE.Matrix4().copy(modelMesh.matrixWorld).invert(); return rc.ray.clone().applyMatrix4(inv);
}
let grab: { i: number; d: number; p0?: THREE.Vector3; o0?: number[] } | null = null;
/** Start dragging handle i; returns false when there is nothing to drag. */
export function symDragStart(i: number, x: number, y: number) {
  if (i < 0) return false; grab = { i, d: 0 };
  // keep the grabbed point under the cursor: remember how far it is from where the cursor's ray lands
  const p = dragTarget(i, x, y); const cur = i < 3 ? planePos(i) : null;
  if (p && cur !== null) grab.d = cur - p.getComponent(i);
  if (i === 3 && p) { grab.p0 = p.clone(); grab.o0 = [...(S.sym.rOff || [0, 0, 0])]; }
  return true;
}
function dragTarget(i: number, x: number, y: number): THREE.Vector3 | null {
  const ray = rayLocal(x, y); const b = bounds(); if (!b) return null;
  if (i < 3) {
    // the closest point on the line through the handle along axis i
    const h = handles[i].position; const dir = new THREE.Vector3().setComponent(i, 1); const pt = new THREE.Vector3();
    const w0 = ray.origin.clone().sub(h); const bb = ray.direction.dot(dir), dd = ray.direction.dot(w0), ee = dir.dot(w0);
    const den = 1 - bb * bb; if (Math.abs(den) < 1e-6) return null;
    const s = (ee - bb * dd) / den; return pt.copy(h).addScaledVector(dir, s);
  }
  // radial axis: follows the cursor in a plane facing the camera (only its sideways part is used, so the axis keeps
  // its direction; orbit round to move it in depth)
  const n = ray.direction.clone().negate();
  return ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, grab?.p0 ?? handles[3].position), new THREE.Vector3());
}
export function symDragMove(x: number, y: number, fine = false) {
  if (!grab) return; const b = bounds(); if (!b) return; const p = dragTarget(grab.i, x, y); if (!p) return;
  const q = (v: number) => (fine ? v : Math.round(v * 200) / 200);
  if (grab.i < 3) {
    const i = grab.i; const half = b.sz.getComponent(i) * 0.5 || 1;
    S.sym.off[i] = THREE.MathUtils.clamp(q((p.getComponent(i) + grab.d - b.c.getComponent(i)) / half), -1.5, 1.5);
  } else {
    if (!grab.p0 || !grab.o0) return;
    const ai = AXES.indexOf(S.sym.rAxis); S.sym.rOff = S.sym.rOff || [0, 0, 0];
    for (let k = 0; k < 3; k++) if (k !== ai) { const half = b.sz.getComponent(k) * 0.5 || 1; S.sym.rOff[k] = THREE.MathUtils.clamp(q(grab.o0[k] + (p.getComponent(k) - grab.p0.getComponent(k)) / half), -1.5, 1.5); }
  }
  rebuild(); bus.emit('sym');
}
export function symDragEnd() { grab = null; bus.emit('sym'); }

bus.on('texset', updateSymVisuals); bus.on('prefs', updateSymVisuals); bus.on('model', updateSymVisuals); bus.on('sym', updateSymVisuals); bus.on('mode', updateSymVisuals);
