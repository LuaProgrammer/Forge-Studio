// The decal gizmo, like Substance's projection manipulator: arrows to move, rings to rotate and handles to scale the
// selected decal along X, Y and Z (or freehand from the middle), in the decal's own axes (local) or the world's.
// Shift snaps to the grid / angle steps from the gizmo settings. "Surface" mode hides it: the decal is dragged over
// the model and hugs it, as before.
//
// three.js' TransformControls draws and drives the gizmo. It is fed pointer positions measured in the 3D view (the
// canvas holds the 2D view too), and works on a stand-in object at the decal (center, axes, size); every change is
// copied back onto the decal.
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { S } from '../core/state';
import { view, modelMesh, requestRender } from '../core/core';
import { M, modelScale } from '../core/model';
import { PREFS } from '../core/prefs';
import { bus } from '../util';
import { DEC, Decal, decalB, decalSize, decalPicture, decalEdit, commitDecalEdit, decalDrag } from './decals';

export type GizmoMode = 'surface' | 'translate' | 'rotate' | 'scale';
/** The gizmo's state (the toolbar shows and changes it). */
export const GZ = { mode: 'surface' as GizmoMode, space: 'local' as 'local' | 'world', show: true };

let tc: TransformControls | null = null;
const proxy = new THREE.Object3D();
let dragging = false;

function controls(scene: THREE.Scene) {
  if (tc || !view.camera) return tc;
  tc = new TransformControls(view.camera);
  modelMesh.add(proxy);
  const helper = tc.getHelper(); helper.renderOrder = 40; scene.add(helper);
  return tc;
}
let sceneRef: THREE.Scene | null = null;
export function initDecalGizmo(scene: THREE.Scene) {
  sceneRef = scene;
  for (const ev of ['decal-sel', 'decal-moved', 'tool', 'layers', 'layer-props', 'prefs', 'texset-switch', 'mode', 'gizmo']) bus.on(ev, () => { if (!dragging) sync(); });
}
const aspectOf = (d: Decal) => decalPicture(d)?.aspect ?? 1;
/** Is the gizmo on screen for this decal? */
const shown = (d: Decal | null): d is Decal => !!d && S.tool === 'decal' && S.mode !== 'bake' && !!M.model && d.proj !== 'uv' && GZ.mode !== 'surface' && GZ.show;

/** Put the stand-in object where the selected decal is, and the gizmo on it (or hide the gizmo). */
export function sync() {
  const c = sceneRef ? controls(sceneRef) : null; if (!c) return;
  const d = DEC.sel;
  if (!shown(d)) { c.detach(); c.getHelper().visible = false; requestRender(); return; }
  c.camera = view.camera;
  const sz = decalSize(d, aspectOf(d)); const b = decalB(d);
  proxy.position.copy(d.c);
  proxy.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(d.t.clone().normalize(), b, d.n.clone().normalize()));
  proxy.scale.set(Math.max(1e-6, sz.hw * 2), Math.max(1e-6, sz.hh * 2), Math.max(0.02, d.depth));
  proxy.updateMatrixWorld(true);
  c.attach(proxy); c.setMode(GZ.mode as 'translate' | 'rotate' | 'scale'); c.setSpace(GZ.space);
  c.setSize(Math.max(0.3, PREFS.decGizmo ?? 0.75));
  c.getHelper().visible = true; requestRender();
}
/** Copy the stand-in object back onto the decal. */
function apply(d: Decal) {
  d.c.copy(proxy.position);
  const m = new THREE.Matrix4().makeRotationFromQuaternion(proxy.quaternion); const t = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3();
  m.extractBasis(t, b, n); d.t.copy(t.normalize()); d.n.copy(n.normalize());
  const sx = Math.abs(proxy.scale.x), sy = Math.abs(proxy.scale.y), sz = Math.abs(proxy.scale.z);
  const min = 1e-4 * (1 / (modelScale() || 1));
  d.w = Math.max(min, sx);
  // a different stretch on Y than on X: the decal stops keeping the picture's proportions
  const a = aspectOf(d); const keep = Math.abs(sy - sx / a) / Math.max(1e-9, sx / a) < 0.002;
  if (!keep) { d.keepAspect = false; d.h = Math.max(min, sy); } else if (!d.keepAspect) d.h = Math.max(min, sy);
  d.depth = Math.max(0.02, Math.min(8, sz));
  d._wrap = undefined;
}

// what TransformControls reads from its pointer (its typings say PointerEvent, the code uses x, y and button)
// button: 0 for presses, -1 for moves (as the browser reports them; a drag only follows moves with -1)
const pointer = (x: number, y: number, button = 0): any => { const r = view.rect3D(); return { x: ((x - r.left) / r.width) * 2 - 1, y: -((y - r.top) / r.height) * 2 + 1, button }; };
const inView = (x: number, y: number) => { const r = view.rect3D(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
/** Shift snaps: grid steps (a share of the model's size) for moving and scaling, angle steps for turning. */
function snaps(shift: boolean) {
  if (!tc) return;
  const size = M.model?.bbox ? M.model.bbox.getSize(new THREE.Vector3()).length() : 1;
  tc.setTranslationSnap(shift ? Math.max(1e-6, (PREFS.decGrid ?? 0.01) * size) : null);
  tc.setRotationSnap(shift ? THREE.MathUtils.degToRad(PREFS.decAngle ?? 15) : null);
  tc.setScaleSnap(shift ? Math.max(1e-6, (PREFS.decGrid ?? 0.01) * size) : null);
}

/** Hovering: lights up the handle under the cursor. True when the cursor is over one. */
export function gizmoHover(x: number, y: number): boolean {
  if (!tc || dragging || !shown(DEC.sel) || !inView(x, y)) { if (tc && tc.axis) { tc.axis = null; requestRender(); } return false; }
  tc.getHelper().updateMatrixWorld(true);
  const before = tc.axis; tc.pointerHover(pointer(x, y, -1)); if (tc.axis !== before) requestRender();
  return tc.axis !== null;
}
/** Pressing on a handle starts a gizmo drag (true); anywhere else the decal tool carries on as usual (false). */
export function gizmoDown(x: number, y: number, shift: boolean): boolean {
  const d = DEC.sel; if (!tc || !shown(d) || !inView(x, y) || !gizmoHover(x, y)) return false;
  decalEdit(d, GZ.mode === 'translate' ? 'move decal' : GZ.mode === 'rotate' ? 'turn decal' : 'scale decal');
  // one undo step for the whole drag, however long it pauses
  decalDrag.on = true; snaps(shift); tc.pointerDown(pointer(x, y)); dragging = true; return true;
}
export function gizmoMove(x: number, y: number, shift: boolean): boolean {
  const d = DEC.sel; if (!tc || !dragging || !d) return false;
  snaps(shift); tc.pointerMove(pointer(x, y, -1)); apply(d); decalEdit(d); bus.emit('decal-moved'); requestRender();
  return true;
}
export function gizmoUp(x: number, y: number): boolean {
  if (!tc || !dragging) return false;
  tc.pointerUp(pointer(x, y)); dragging = false; decalDrag.on = false; commitDecalEdit(); sync(); bus.emit('decal-moved'); bus.emit('layer-props');
  return true;
}
export const gizmoDragging = () => dragging;

/** Toolbar actions. */
export function setGizmoMode(m: GizmoMode) { GZ.mode = m; bus.emit('gizmo'); }
export function setGizmoSpace(s: 'local' | 'world') { GZ.space = s; bus.emit('gizmo'); }
export function toggleGizmo() { GZ.show = !GZ.show; bus.emit('gizmo'); }
/** Mirror the selected decal: horizontally (flip), or vertically (flip and half a turn). */
export function mirrorDecal(vertical: boolean) {
  const d = DEC.sel; if (!d) return;
  decalEdit(d, vertical ? 'mirror decal vertically' : 'mirror decal');
  d.flipX = !d.flipX;
  if (vertical) { if (d.proj === 'uv') d.uv.a = (d.uv.a + 180) % 360; else d.t.negate(); }
  d._wrap = undefined; commitDecalEdit(); sync(); bus.emit('decal-moved'); bus.emit('layer-props');
}
/** Back to lying flat on the surface under its center, upright to the camera, with the picture's proportions. */
export function resetDecalTransform() {
  const d = DEC.sel; if (!d || d.proj === 'uv') return;
  decalEdit(d, 'reset decal');
  // the surface normal under the center: the closest point of the mesh
  const g = M.model?.geometry; let n = d.n.clone();
  if (g) {
    const P = g.attributes.position.array as Float32Array, N = g.attributes.normal.array as Float32Array; let best = Infinity, bi = -1;
    for (let i = 0; i < P.length; i += 3) { const dx = P[i] - d.c.x, dy = P[i + 1] - d.c.y, dz = P[i + 2] - d.c.z; const q = dx * dx + dy * dy + dz * dz; if (q < best) { best = q; bi = i; } }
    if (bi >= 0) n = new THREE.Vector3(N[bi], N[bi + 1], N[bi + 2]).normalize();
  }
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(view.camera.quaternion);
  const u = up.clone().addScaledVector(n, -up.dot(n)); if (u.lengthSq() < 1e-8) u.set(0, 1, 0).addScaledVector(n, -n.y); u.normalize();
  d.n.copy(n); d.t.crossVectors(u, n).normalize(); d.keepAspect = true; d.depth = 0.5; d._wrap = undefined;
  commitDecalEdit(); sync(); bus.emit('decal-moved'); bus.emit('layer-props');
}
