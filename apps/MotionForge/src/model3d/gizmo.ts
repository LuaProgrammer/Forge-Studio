// Turning a 3D model layer with VectorForge's handles, right on the canvas: three.js's TransformControls rings (the
// ones VectorForge's 3D window turns models with) over the selected model, and VectorForge's View Selector in the
// corner of the view. Switched on from the 3D model section of Properties ("Turn with handles").
// The rings write Rotation X, Y and Z (keyframes, as any edit at the playhead) and keep full turns.
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { setValue } from '../anim/keyframes';
import { effAlive } from '@forge/motion/core/groups';
import { commit } from '../core/history';
import { evalProp } from '@forge/motion/core/model/motion';
import { layerWorld } from '@forge/motion/render/geometry';
import { S, selLayer } from '../state/app-state';
import { AXIS_FACE, anglesOf, faceAngles, faceOf, modelQuat, type Angles } from './orient';
import { viewSelector } from './view-selector';

const r2d = 180 / Math.PI, d2r = Math.PI / 180;

/** What the gizmo needs of the canvas view (passed in to keep the modules apart). */
export interface GizmoView { c: HTMLCanvasElement; vw: number; vh: number; dpr: number; c2s(x: number, y: number): number[]; request(): void }
/** Called after the gizmo changes a layer (the app refreshes its panels). */
let onLive: () => void = () => { };
export const setGizmoLive = (f: () => void) => { onLive = f; };

/** The model's angles: Rotation X, Y, and Z as seen on the canvas (its own Rotation plus its parents' turn). */
function anglesNow(L): { a: Angles; parentZ: number } {
  const W = layerWorld(L, S.t), own = evalProp(L, 'rotation', S.t) || 0;
  const world = Math.atan2(W.b, W.a) * r2d;
  // Parents' turn, kept off the layer's own Rotation (whole turns of it come from the layer).
  const parentZ = world - own - Math.round((world - own) / 360) * 360;
  return { a: { rotX: evalProp(L, 'rotX', S.t) || 0, rotY: evalProp(L, 'rotY', S.t) || 0, rotZ: own + parentZ }, parentZ };
}
/** The face orientation a model layer shows now (as seen on the canvas), or null for one of its own. */
export const faceNow = (L) => faceOf(anglesNow(L).a);
/** Write angles to a model layer (Z back to its own Rotation). */
export function writeAngles(L, a: Angles, parentZ = 0) {
  setValue(L, 'rotX', a.rotX); setValue(L, 'rotY', a.rotY); setValue(L, 'rotation', Math.round((a.rotZ - parentZ) * 100) / 100);
}

/** Ease model layers to new angles (like VectorForge's view selector), committing once at the end. */
let glideId = 0;
export function glideTo(Ls: any[], target: (a: Angles) => Angles | null, label: string) {
  const runs = Ls.map((L) => { const n = anglesNow(L), to = target(n.a); return to && { L, from: n.a, to, parentZ: n.parentZ }; }).filter(Boolean) as { L: any; from: Angles; to: Angles; parentZ: number }[];
  if (!runs.length) return;
  const id = ++glideId, t0 = performance.now();
  const step = (now: number) => {
    if (id !== glideId) return;
    const u = Math.min(1, (now - t0) / 260), e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
    for (const r of runs) {
      const mix = (k: keyof Angles) => u >= 1 ? r.to[k] : r.from[k] + (r.to[k] - r.from[k]) * e;
      writeAngles(r.L, { rotX: mix('rotX'), rotY: mix('rotY'), rotZ: mix('rotZ') }, r.parentZ);
    }
    onLive();
    if (u < 1) requestAnimationFrame(step); else commit(label);
  };
  requestAnimationFrame(step);
}

export const ModelGizmo = {
  on: false,
  view: null as GizmoView | null,
  renderer: null as THREE.WebGLRenderer | null,
  failed: false,
  scene: new THREE.Scene(),
  camera: new THREE.OrthographicCamera(0, 1, 0, -1, 1, 4000),
  proxy: new THREE.Object3D(),
  tc: null as TransformControls | null,
  selector: null as ReturnType<typeof viewSelector> | null,
  /** The layer being turned and its parents' turn, fixed while a ring is dragged. */
  drag: null as null | { L: any; parentZ: number; prev: Angles },
  shownFor: null as any,

  toggle(on = !this.on) { this.on = on; this.view?.request(); },
  /** True while the pointer is on a ring or turning one: the canvas leaves the press to it. */
  busy() { return !!(this.on && this.tc?.enabled && (this.tc.dragging || this.tc.axis !== null)); },

  setup(v: GizmoView) {
    if (this.renderer || this.failed) return this.renderer;
    this.view = v;
    const host = v.c.parentElement!;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch (e) { console.warn('The 3D handles need WebGL', e); this.failed = true; return null; }
    const cv = this.renderer.domElement;
    cv.className = 'm3-gizmo';
    this.renderer.setClearColor(0x000000, 0);
    host.append(cv);
    this.camera.position.set(0, 0, 2000);
    this.scene.add(this.proxy);
    const tc = new TransformControls(this.camera, v.c);
    tc.setMode('rotate');
    // Turning goes around the model's own axes, as in VectorForge.
    tc.setSpace('local');
    this.scene.add(tc.getHelper());
    tc.addEventListener('change', () => this.render());
    tc.addEventListener('mouseDown', () => { const L = this.shownFor; if (!L) return; const n = anglesNow(L); this.drag = { L, parentZ: n.parentZ, prev: n.a }; });
    tc.addEventListener('mouseUp', () => { if (this.drag) { this.drag = null; commit('Turn the 3D model'); onLive(); } });
    tc.addEventListener('objectChange', () => {
      const d = this.drag; if (!d) return;
      const a = anglesOf(this.proxy.quaternion, d.prev);
      d.prev = a;
      writeAngles(d.L, a, d.parentZ);
      onLive();
    });
    this.tc = tc;
    this.selector = viewSelector({
      quat: () => this.proxy.quaternion,
      lookAlong: (k) => { const L = this.shownFor; if (L) glideTo([L], (a) => faceAngles(AXIS_FACE[k], a), 'Turn the 3D model'); },
      orbit: (dx, dy, final) => {
        const L = this.shownFor; if (!L) return;
        if (final) { commit('Turn the 3D model'); onLive(); return; }
        const n = anglesNow(L);
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dx * 0.6 * d2r)
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), dy * 0.6 * d2r)).multiply(modelQuat(n.a));
        writeAngles(L, anglesOf(q, n.a), n.parentZ);
        onLive();
      },
      reset: () => { const L = this.shownFor; if (L) glideTo([L], (a) => faceAngles('front', a), 'Face front'); },
    });
    host.append(this.selector.el);
    return this.renderer;
  },

  /** The selected model layer the handles are for, or null. */
  target() {
    const L = selLayer();
    return this.on && S.mode === 'animate' && L && L.type === 'model' && L.visible !== false && !L.locked && effAlive(L, S.t) ? L : null;
  },

  /** Called after the canvas draws: place the rings on the model (or hide them). */
  draw(v: GizmoView) {
    const L = this.target();
    if (!L && !this.renderer) return;
    if (!this.setup(v)) return;
    const tc = this.tc!, cv = this.renderer!.domElement, sel = this.selector!.el;
    this.shownFor = L;
    if (!L) { tc.enabled = false; tc.detach(); cv.style.display = 'none'; sel.style.display = 'none'; return; }
    cv.style.display = ''; sel.style.display = '';
    const r = this.renderer!;
    if (cv.width !== Math.round(v.vw * v.dpr) || cv.height !== Math.round(v.vh * v.dpr)) { r.setPixelRatio(v.dpr); r.setSize(v.vw, v.vh, true); }
    Object.assign(this.camera, { left: 0, right: v.vw, top: 0, bottom: -v.vh });
    this.camera.updateProjectionMatrix();
    // Where the model's ball is on screen, and how big.
    const W = layerWorld(L, S.t), [sx, sy] = v.c2s(W.e, W.f), [ex, ey] = v.c2s(W.e + W.a, W.f + W.b);
    const k = Math.hypot(ex - sx, ey - sy), size = Math.max(1, evalProp(L, 'modelSize', S.t) || 1);
    const ring = Math.max(48, Math.min(v.vh * 0.45, (size / 2) * k * 0.9));
    this.proxy.position.set(sx, -sy, 0);
    if (!this.drag) modelQuat(anglesNow(L).a, this.proxy.quaternion);
    this.proxy.updateMatrixWorld(true);
    tc.setSize((ring * 8) / v.vh);
    if (tc.object !== this.proxy) tc.attach(this.proxy);
    tc.enabled = true;
    this.render();
  },
  render() {
    if (!this.renderer || !this.shownFor) return;
    this.renderer.render(this.scene, this.camera);
    this.selector?.draw();
  },
};
