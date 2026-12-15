// Drawing 3D model layers: one shared WebGL renderer draws a model into a square picture that the 2D compositor
// places like an image. The model is centered and sized to a ball of radius 1, and the camera frames that ball, so
// turning it a full 360° never clips it. Z rotation, position and scale are the layer's own 2D transform.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface ModelLook {
  rotX: number; rotY: number; fov: number;
  lightYaw: number; lightPitch: number; light: number; ambient: number; lightColor: number[];
  /** 'original' (its own materials and textures), 'clay' or 'toon'. */
  look: string; clayColor: number[]; flat: boolean;
  /** Optional extras (older callers leave them out): back light %, reflections %, exposure (stops), wireframe and
   * self shadows (on above 0.5), toon steps, clay shine and metal %. */
  rimLight?: number; reflect?: number; exposure?: number; wire?: number; shadow?: number; toonSteps?: number; clayShine?: number; clayMetal?: number;
  /** An animation clip of the model and the time in it (seconds), or none. */
  clip?: { clip: THREE.AnimationClip; time: number; loop: boolean } | null;
}

interface Entry {
  holder: THREE.Group; originals: Map<THREE.Mesh, THREE.Material | THREE.Material[]>; applied: string; made: THREE.Material[];
  mixer: THREE.AnimationMixer | null; action: THREE.AnimationAction | null; root: THREE.Object3D;
}

const d2r = Math.PI / 180;
const color = (c: number[]) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

let renderer: THREE.WebGLRenderer | null = null, failed = false;
const scene = new THREE.Scene();
const turntable = new THREE.Group();
const sun = new THREE.DirectionalLight('#ffffff', 2);
const sky = new THREE.HemisphereLight('#ffffff', '#5a5a5a', 0.6);
/** The back (rim) light, opposite the sun and a little above. */
const rim = new THREE.DirectionalLight('#ffffff', 0);
const persp = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
const toonRamps = new Map<number, THREE.DataTexture>();
/** A toon ramp of `n` flat steps, darkest to full light. */
function toonRamp(n: number) {
  n = Math.max(2, Math.min(8, Math.round(n)));
  let r = toonRamps.get(n);
  if (r) return r;
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { const v = Math.round(70 + (185 * i) / (n - 1)); data.set([v, v, v, 255], i * 4); }
  r = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
  r.minFilter = r.magFilter = THREE.NearestFilter;
  r.needsUpdate = true;
  toonRamps.set(n, r);
  return r;
}
const entries = new WeakMap<THREE.Object3D, Entry>();

function setup() {
  if (renderer || failed) return renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  } catch (e) { console.warn('3D layers need WebGL', e); failed = true; return null; }
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Linear tone mapping at exposure 1 looks the same as none; Exposure scales it.
  renderer.toneMapping = THREE.LinearToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  // Self shadows: the sun's shadow box covers the model's ball (radius 1) from 5 units away.
  const sc = sun.shadow.camera;
  sc.left = sc.bottom = -1.25; sc.right = sc.top = 1.25; sc.near = 2.5; sc.far = 7.5;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; sun.shadow.radius = 3;
  // A soft studio around the model, so shiny and metal materials (a drink can) have something to reflect.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.add(turntable, sun, sun.target, sky, rim, rim.target);
  return renderer;
}

function entry(object: THREE.Object3D): Entry {
  let e = entries.get(object);
  if (e) return e;
  object.updateMatrixWorld(true);
  const sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
  const inner = new THREE.Group(), holder = new THREE.Group();
  inner.add(object); inner.position.copy(sphere.center).multiplyScalar(-1);
  holder.add(inner);
  holder.scale.setScalar(1 / Math.max(1e-6, sphere.radius));
  const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  object.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { originals.set(m, m.material); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; } });
  e = { holder, originals, applied: '', made: [], mixer: null, action: null, root: object };
  entries.set(object, e);
  return e;
}

function materials(e: Entry, v: ModelLook) {
  const wire = (v.wire ?? 0) > 0.5, steps = Math.round(v.toonSteps ?? 3);
  const key = `${v.look}|${v.look === 'original' ? '' : v.clayColor.slice(0, 3).join()}|${v.flat}|${wire}|${v.look === 'toon' ? steps : ''}`;
  if (key === e.applied) return;
  e.applied = key;
  for (const m of e.made) m.dispose();
  e.made = [];
  for (const [mesh, orig] of e.originals) {
    const own = [orig].flat() as any[];
    if (v.look === 'original') {
      for (const mt of own) { mt.flatShading = v.flat; mt.wireframe = wire; mt.side = THREE.DoubleSide; mt.needsUpdate = true; }
      mesh.material = orig;
      continue;
    }
    // Toon keeps the model's colors and textures in flat steps; clay is one plain color.
    const made = own.map((mt) => (v.look === 'toon'
      ? new THREE.MeshToonMaterial({ color: mt.color?.clone() ?? color(v.clayColor), map: mt.map ?? null, gradientMap: toonRamp(steps), vertexColors: !!mesh.geometry.attributes.color, wireframe: wire, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ color: color(v.clayColor), roughness: 0.75, metalness: 0, flatShading: v.flat, wireframe: wire, side: THREE.DoubleSide })));
    e.made.push(...made);
    mesh.material = Array.isArray(orig) ? made : made[0];
  }
}

/**
 * The model drawn into a `size` × `size` picture (transparent around it). The returned canvas is shared: draw it
 * before asking for the next one. Null when WebGL isn't available.
 */
export function renderModel(object: THREE.Object3D, size: number, v: ModelLook): HTMLCanvasElement | null {
  const r = setup();
  if (!r) return null;
  const n = Math.max(2, Math.min(2048, Math.round(size)));
  if (r.domElement.width !== n || r.domElement.height !== n) r.setSize(n, n, false);
  const e = entry(object);
  materials(e, v);
  // Clay shine and metal can be animated, so they are set on the clay materials each time (no rebuild).
  if (v.look === 'clay') for (const m of e.made as THREE.MeshStandardMaterial[]) { m.roughness = 1 - Math.max(0, Math.min(100, v.clayShine ?? 25)) / 100; m.metalness = Math.max(0, Math.min(100, v.clayMetal ?? 0)) / 100; }
  pose(e, v.clip ?? null);
  turntable.clear();
  turntable.add(e.holder);
  // Y spins the model around its own up axis, then X tips it toward or away from the viewer.
  turntable.rotation.set(v.rotX * d2r, v.rotY * d2r, 0, 'XYZ');
  let camera: THREE.Camera;
  if (v.fov < 1) { ortho.position.set(0, 0, 10); ortho.lookAt(0, 0, 0); camera = ortho; }
  else {
    const fov = Math.min(120, Math.max(5, v.fov));
    persp.fov = fov; persp.aspect = 1; persp.position.set(0, 0, 1 / Math.sin((fov * d2r) / 2)); persp.lookAt(0, 0, 0); persp.updateProjectionMatrix(); camera = persp;
  }
  const yaw = v.lightYaw * d2r, pitch = v.lightPitch * d2r;
  sun.position.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(5);
  sun.intensity = (v.light / 100) * 1.7;
  sun.color.copy(color(v.lightColor));
  sun.castShadow = (v.shadow ?? 0) > 0.5;
  rim.position.set(-sun.position.x, Math.abs(sun.position.y) * 0.5 + 1.5, -sun.position.z);
  rim.intensity = ((v.rimLight ?? 0) / 100) * 1.7;
  rim.color.copy(sun.color);
  sky.intensity = (v.ambient / 100) * 0.55;
  scene.environmentIntensity = (v.ambient / 100) * 0.45 * ((v.reflect ?? 100) / 100);
  r.toneMappingExposure = Math.pow(2, Math.max(-5, Math.min(5, v.exposure ?? 0)));
  r.render(scene, camera);
  return r.domElement;
}

/** Put the model in the pose of its animation clip at a time (or back in its rest pose with no clip). */
function pose(e: Entry, c: ModelLook['clip']) {
  if (!c) {
    if (e.action) { e.mixer!.stopAllAction(); e.action = null; restPose(e); }
    return;
  }
  if (!e.mixer) {
    e.mixer = new THREE.AnimationMixer(e.root);
    // Remember where every part rests, to go back to it.
    const rest = new Map<THREE.Object3D, [THREE.Vector3, THREE.Quaternion, THREE.Vector3]>();
    e.root.traverse((o) => rest.set(o, [o.position.clone(), o.quaternion.clone(), o.scale.clone()]));
    rests.set(e, rest);
  }
  if (e.action?.getClip() !== c.clip) {
    e.mixer.stopAllAction();
    restPose(e);
    e.action = e.mixer.clipAction(c.clip);
    e.action.setLoop(THREE.LoopRepeat, Infinity);
    e.action.play();
    e.action.paused = true;
  }
  const d = Math.max(1e-6, c.clip.duration);
  e.action!.time = c.loop ? ((c.time % d) + d) % d : Math.max(0, Math.min(d - 1e-4, c.time));
  e.mixer.update(0);
}

const rests = new WeakMap<Entry, Map<THREE.Object3D, [THREE.Vector3, THREE.Quaternion, THREE.Vector3]>>();
function restPose(e: Entry) {
  for (const [o, [p, q, s]] of rests.get(e) ?? []) { o.position.copy(p); o.quaternion.copy(q); o.scale.copy(s); }
}
