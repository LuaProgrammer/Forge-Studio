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
}

interface Entry { holder: THREE.Group; originals: Map<THREE.Mesh, THREE.Material | THREE.Material[]>; applied: string; made: THREE.Material[] }

const d2r = Math.PI / 180;
const color = (c: number[]) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

let renderer: THREE.WebGLRenderer | null = null, failed = false;
const scene = new THREE.Scene();
const turntable = new THREE.Group();
const sun = new THREE.DirectionalLight('#ffffff', 2);
const sky = new THREE.HemisphereLight('#ffffff', '#5a5a5a', 0.6);
const persp = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
let toonRamp: THREE.DataTexture | null = null;
const entries = new WeakMap<THREE.Object3D, Entry>();

function setup() {
  if (renderer || failed) return renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  } catch (e) { console.warn('3D layers need WebGL', e); failed = true; return null; }
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // A soft studio around the model, so shiny and metal materials (a drink can) have something to reflect.
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.add(turntable, sun, sun.target, sky);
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
  object.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { originals.set(m, m.material); m.frustumCulled = false; } });
  e = { holder, originals, applied: '', made: [] };
  entries.set(object, e);
  return e;
}

function materials(e: Entry, v: ModelLook) {
  const key = `${v.look}|${v.look === 'original' ? '' : v.clayColor.slice(0, 3).join()}|${v.flat}`;
  if (key === e.applied) return;
  e.applied = key;
  for (const m of e.made) m.dispose();
  e.made = [];
  if (v.look === 'toon' && !toonRamp) {
    const data = new Uint8Array([70, 70, 70, 255, 160, 160, 160, 255, 255, 255, 255, 255]);
    toonRamp = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
    toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
    toonRamp.needsUpdate = true;
  }
  for (const [mesh, orig] of e.originals) {
    const own = [orig].flat() as any[];
    if (v.look === 'original') {
      for (const mt of own) { mt.flatShading = v.flat; mt.side = THREE.DoubleSide; mt.needsUpdate = true; }
      mesh.material = orig;
      continue;
    }
    // Toon keeps the model's colors and textures in flat steps; clay is one plain color.
    const made = own.map((mt) => (v.look === 'toon'
      ? new THREE.MeshToonMaterial({ color: mt.color?.clone() ?? color(v.clayColor), map: mt.map ?? null, gradientMap: toonRamp, vertexColors: !!mesh.geometry.attributes.color, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ color: color(v.clayColor), roughness: 0.75, metalness: 0, flatShading: v.flat, side: THREE.DoubleSide })));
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
  sky.intensity = (v.ambient / 100) * 0.55;
  scene.environmentIntensity = (v.ambient / 100) * 0.45;
  r.render(scene, camera);
  return r.domElement;
}
