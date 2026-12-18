// The gizmo of a 3D fill (step 5): rings to turn its projection, and for Cylindrical and Spherical ones arrows to move it,
// like the decal gizmo (three.js' TransformControls on a stand-in object). It shows while the layer (or mask picture) is
// selected, its projection is 3D and *Gizmo* is on in its 3D Projection / Transform section, whatever tool is in hand;
// its handles take the click first. Properties says what it edits (`setFillGizmoTarget`).
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { S } from '../core/state';
import { view, modelMesh, requestRender } from '../core/core';
import { M } from '../core/model';
import { PREFS } from '../core/prefs';
import { bus } from '../util';

type Proj = { projection: string; projRot?: number[]; projPos?: number[] };
export const FG = { on: true, mode: 'rotate' as 'rotate' | 'translate' };
let target: null | { f: Proj; start: (l: string) => void; changed: () => void; end: () => void } = null;
let tc: TransformControls | null = null; let sceneRef: THREE.Scene | null = null; let dragging = false;
const proxy = new THREE.Object3D();
const movable = (f: Proj) => f.projection === 'cylindrical' || f.projection === 'spherical';

/** Properties tells which fill's projection the gizmo works on (null: none). */
export function setFillGizmoTarget(t: typeof target) { if (dragging) return; target = t; sync(); }
export function initFillGizmo(scene: THREE.Scene) {
  sceneRef = scene;
  for (const ev of ['tool', 'layers', 'mode', 'texset-switch', 'gizmo', 'model']) bus.on(ev, () => { if (!dragging) sync(); });
}
function box() { const bb = M.model!.bbox!; const size = bb.getSize(new THREE.Vector3()); return { ctr: bb.getCenter(new THREE.Vector3()), size: Math.max(size.x, size.y, size.z, 1e-5) }; }
const shown = () => !!target && FG.on && S.mode === 'paint' && !!M.model?.bbox && target.f.projection !== 'uv';
export function sync() {
  if (!sceneRef || !view.camera) return;
  if (!tc) { tc = new TransformControls(view.camera); modelMesh.add(proxy); const hp = tc.getHelper(); hp.renderOrder = 41; sceneRef.add(hp); }
  if (!shown()) { tc.detach(); tc.getHelper().visible = false; requestRender(); return; }
  const f = target!.f, b = box(), p = movable(f) ? f.projPos ?? [0, 0, 0] : [0, 0, 0], r = f.projRot ?? [0, 0, 0];
  proxy.position.copy(b.ctr).addScaledVector(new THREE.Vector3(p[0], p[1], p[2]), b.size);
  proxy.rotation.set(...(r.map((v) => THREE.MathUtils.degToRad(v)) as [number, number, number]), 'XYZ');
  proxy.scale.setScalar(b.size); proxy.updateMatrixWorld(true);
  tc.camera = view.camera; tc.attach(proxy); tc.setMode(movable(f) ? FG.mode : 'rotate'); tc.setSpace('local'); tc.setSize(Math.max(0.3, PREFS.decGizmo ?? 0.75));
  tc.getHelper().visible = true; requestRender();
}
/** The stand-in object back onto the fill: degrees to a tenth, the move as a share of the model's size. */
function apply() {
  const f = target!.f, b = box(), e = proxy.rotation, r = (v: number) => Math.round(THREE.MathUtils.radToDeg(v) * 10) / 10;
  f.projRot = [r(e.x), r(e.y), r(e.z)];
  if (movable(f)) { const d = proxy.position.clone().sub(b.ctr).divideScalar(b.size); f.projPos = [d.x, d.y, d.z].map((v) => Math.round(v * 1000) / 1000); }
}
const pointer = (x: number, y: number, button = 0): any => { const r = view.rect3D(); return { x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1, button }; };
const inView = (x: number, y: number) => { const r = view.rect3D(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
export function fillGizmoHover(x: number, y: number): boolean {
  if (!tc || dragging || !shown() || !inView(x, y)) { if (tc?.axis) { tc.axis = null; requestRender(); } return false; }
  tc.getHelper().updateMatrixWorld(true); const was = tc.axis; tc.pointerHover(pointer(x, y, -1)); if (tc.axis !== was) requestRender();
  return tc.axis !== null;
}
export function fillGizmoDown(x: number, y: number, shift: boolean): boolean {
  if (!tc || !shown() || !inView(x, y) || !fillGizmoHover(x, y)) return false;
  target!.start(tc.mode === 'translate' ? 'move projection' : 'turn projection');
  tc.setRotationSnap(shift ? THREE.MathUtils.degToRad(PREFS.decAngle ?? 15) : null); tc.setTranslationSnap(shift ? box().size * (PREFS.decGrid ?? 0.01) : null);
  tc.pointerDown(pointer(x, y)); dragging = true; return true;
}
export function fillGizmoMove(x: number, y: number, shift: boolean): boolean {
  if (!tc || !dragging || !target) return false;
  tc.setRotationSnap(shift ? THREE.MathUtils.degToRad(PREFS.decAngle ?? 15) : null);
  tc.pointerMove(pointer(x, y, -1)); apply(); target.changed(); requestRender(); return true;
}
export function fillGizmoUp(x: number, y: number): boolean {
  if (!tc || !dragging) return false;
  tc.pointerUp(pointer(x, y)); dragging = false; target?.end(); sync(); bus.emit('layer-props'); return true;
}
