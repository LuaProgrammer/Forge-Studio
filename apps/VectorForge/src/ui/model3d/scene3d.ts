// The 3D Import's scene (Extensions › 3D › Import 3D Model…): a model (OBJ, FBX, glTF / GLB) on a turntable, one
// sun light with soft shadows and a shadow-catching ground, a camera with a field of view (or orthographic). Loading
// follows SurfacePaint's (three.js loaders; OBJ files without normals get smooth ones). Everything is sized so the
// model fits a sphere of radius 1 at the origin; the camera looks at it down −Z, so the model turns, not the camera.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';

export const MODEL_EXT = ['glb', 'gltf', 'obj', 'fbx'];

export interface View3D {
  /** Model orientation, degrees (turntable yaw, then pitch, then roll). */
  yaw: number; pitch: number; roll: number;
  /** Where the model sits (moved with the handles), in model-sized units. */
  px: number; py: number; pz: number;
  /** Field of view in degrees (perspective); orthographic ignores it. */
  fov: number;
  /** Size of the model in the view, percent (100: it fills the view). */
  scale: number;
  projection: 'perspective' | 'orthographic';
  /** Sun direction around and above the view, degrees; strength; fill (ambient) strength; color. */
  lightYaw: number; lightPitch: number; light: number; ambient: number; lightColor: string;
  shadows: boolean; ground: boolean; shadowSoftness: number; shadowOpacity: number;
  /** How the model is painted: its own materials, plain clay, or toon steps. */
  material: 'original' | 'clay' | 'toon';
  color: string;
  flat: boolean;
  toonSteps: number;
}
export const VIEW_DEFAULT: View3D = {
  yaw: 25, pitch: -12, roll: 0, px: 0, py: 0, pz: 0, fov: 28, scale: 80, projection: 'perspective',
  lightYaw: -35, lightPitch: 45, light: 2.4, ambient: 0.6, lightColor: '#ffffff',
  shadows: true, ground: true, shadowSoftness: 4, shadowOpacity: 0.35,
  material: 'original', color: '#d8d8d8', flat: false, toonSteps: 3,
};

/** Parse a model file (with any side files: textures, .mtl) into a three.js object. */
export async function parseModel(name: string, data: ArrayBuffer, extra: File[] = []): Promise<THREE.Object3D> {
  const ext = name.split('.').pop()!.toLowerCase();
  // Side files (textures next to an .fbx / .gltf) are found by name through blob URLs.
  const urls = new Map<string, string>();
  for (const f of extra) urls.set(f.name.toLowerCase(), URL.createObjectURL(f));
  const manager = new THREE.LoadingManager();
  manager.setURLModifier((u) => urls.get(decodeURIComponent(u.split(/[\\/]/).pop() ?? '').toLowerCase()) ?? u);
  let root: THREE.Object3D;
  if (ext === 'glb' || ext === 'gltf') {
    const payload = ext === 'glb' ? data : new TextDecoder().decode(data);
    const gltf = await new Promise<{ scene: THREE.Object3D }>((res, rej) => new GLTFLoader(manager).parse(payload, '', res as never, rej));
    root = gltf.scene;
  } else if (ext === 'obj') {
    const text = new TextDecoder().decode(data);
    root = new OBJLoader(manager).parse(text);
    // OBJLoader gives faceted normals when the file has none: build smooth ones that keep hard edges over 60°.
    if (!/^vn\s/m.test(text)) root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.deleteAttribute('normal'); m.geometry = toCreasedNormals(m.geometry, Math.PI / 3); } });
  } else if (ext === 'fbx') root = new FBXLoader(manager).parse(data, '');
  else throw new Error(`Unsupported model format .${ext} (use OBJ, FBX, glTF or GLB)`);
  let meshes = 0;
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; });
  if (!meshes) throw new Error('No meshes in this file.');
  return root;
}

/** A model to start with (and to test the window): a low-poly faceted gem with a ring around it. */
export function sampleModel(): THREE.Object3D {
  const g = new THREE.Group();
  const gem = new THREE.Mesh(new THREE.IcosahedronGeometry(0.8, 1), new THREE.MeshStandardMaterial({ color: '#4c8dff', roughness: 0.5, flatShading: true }));
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.12, 8, 28), new THREE.MeshStandardMaterial({ color: '#f2b234', roughness: 0.4, flatShading: true }));
  ring.rotation.x = Math.PI / 2.4;
  g.add(gem, ring);
  g.name = 'Sample gem';
  return g;
}

export class Scene3D {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly persp = new THREE.PerspectiveCamera(28, 1, 0.01, 100);
  readonly ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 100);
  /** Turns with yaw / pitch / roll; holds the normalized model. */
  readonly turntable = new THREE.Group();
  private model: THREE.Object3D | null = null;
  private originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private sun = new THREE.DirectionalLight('#ffffff', 2.4);
  private fill = new THREE.HemisphereLight('#ffffff', '#5a5a5a', 0.6);
  private floor: THREE.Mesh;
  private toonRamp: THREE.DataTexture | null = null;
  view: View3D = { ...VIEW_DEFAULT };
  width = 1; height = 1;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    const sc = this.sun.shadow.camera; sc.left = -2.2; sc.right = 2.2; sc.top = 2.2; sc.bottom = -2.2; sc.near = 0.1; sc.far = 12;
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.ShadowMaterial({ opacity: 0.35 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    this.scene.add(this.turntable, this.sun, this.sun.target, this.fill, this.floor);
  }

  get camera(): THREE.Camera { return this.view.projection === 'orthographic' ? this.ortho : this.persp; }
  get hasModel() { return !!this.model; }
  /** Number of triangles in the model. */
  triangles() {
    let n = 0;
    this.model?.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { const g = m.geometry; n += (g.index ? g.index.count : g.attributes.position.count) / 3; } });
    return Math.round(n);
  }

  /** Put a model on the turntable (centered, sized to a radius of 1). */
  setModel(root: THREE.Object3D) {
    if (this.model) { this.turntable.remove(this.model); this.disposeModel(this.model); }
    this.originals.clear();
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root), sphere = box.getBoundingSphere(new THREE.Sphere());
    const holder = new THREE.Group();
    holder.add(root);
    root.position.sub(sphere.center);
    holder.scale.setScalar(1 / Math.max(1e-6, sphere.radius));
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true; m.receiveShadow = true;
      this.originals.set(m, m.material);
    });
    this.model = holder;
    this.turntable.add(holder);
    this.applyMaterials();
    this.update();
  }

  private disposeModel(o: THREE.Object3D) {
    o.traverse((x) => { const m = x as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); for (const mt of [m.material].flat()) mt.dispose(); } });
  }

  /** Clay or toon replace the model's own materials (kept to switch back). */
  private applyMaterials() {
    const v = this.view;
    if (v.material === 'toon') {
      const n = Math.max(2, Math.min(8, Math.round(v.toonSteps)));
      const data = new Uint8Array(n * 4);
      for (let i = 0; i < n; i++) { const c = Math.round((i / (n - 1)) * 255); data.set([c, c, c, 255], i * 4); }
      this.toonRamp?.dispose();
      this.toonRamp = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat);
      this.toonRamp.minFilter = this.toonRamp.magFilter = THREE.NearestFilter;
      this.toonRamp.needsUpdate = true;
    }
    for (const [m, orig] of this.originals) {
      const own = [orig].flat();
      // The model's own color per material (a texture keeps its picture in Original only).
      const base = (i: number) => (own[i] as THREE.MeshStandardMaterial)?.color?.clone() ?? new THREE.Color(v.color);
      if (v.material === 'original') {
        for (const mt of own) { (mt as THREE.MeshStandardMaterial).flatShading = v.flat; mt.needsUpdate = true; }
        m.material = orig;
      } else {
        const make = (i: number) => (v.material === 'toon'
          ? new THREE.MeshToonMaterial({ color: base(i), gradientMap: this.toonRamp, vertexColors: !!m.geometry.attributes.color })
          : new THREE.MeshStandardMaterial({ color: new THREE.Color(v.color), roughness: 0.75, metalness: 0, flatShading: v.flat }));
        const cur = [m.material].flat();
        for (const mt of cur) if (!own.includes(mt)) mt.dispose();
        m.material = Array.isArray(orig) ? own.map((_, i) => make(i)) : make(0);
      }
    }
  }

  /** Change the view; anything may change. */
  set(v: Partial<View3D>) {
    const prev = this.view;
    this.view = { ...this.view, ...v };
    if (v.material !== undefined && v.material !== prev.material || v.flat !== undefined && v.flat !== prev.flat || v.toonSteps !== undefined && v.toonSteps !== prev.toonSteps || (v.color !== undefined && v.color !== prev.color)) this.applyMaterials();
    this.update();
  }

  resize(w: number, h: number) {
    this.width = Math.max(1, Math.round(w)); this.height = Math.max(1, Math.round(h));
    this.renderer.setPixelRatio(Math.min(2, globalThis.devicePixelRatio || 1));
    this.renderer.setSize(this.width, this.height, false);
    this.update();
  }

  /** Place the turntable, camera, light and ground from the view. */
  update(aspect = this.width / this.height) {
    const v = this.view, d2r = Math.PI / 180;
    this.turntable.rotation.set(-v.pitch * d2r, v.yaw * d2r, v.roll * d2r, 'YXZ');
    this.turntable.position.set(v.px ?? 0, v.py ?? 0, v.pz ?? 0);
    if (this.tc) this.tc.camera = this.camera;
    this.turntable.updateMatrixWorld(true);
    const k = Math.max(0.05, v.scale / 100);
    // Perspective: back off until the unit sphere fills the smaller side, then by the scale.
    const fov = Math.max(5, Math.min(120, v.fov));
    this.persp.fov = aspect >= 1 ? fov : (2 * Math.atan(Math.tan((fov * d2r) / 2) / aspect)) / d2r;
    this.persp.aspect = aspect;
    const dist = 1 / Math.sin((fov * d2r) / 2) / k;
    this.persp.position.set(0, 0, dist);
    this.persp.near = Math.max(0.01, dist - 3); this.persp.far = dist + 6;
    this.persp.lookAt(0, 0, 0); this.persp.updateProjectionMatrix();
    const half = 1 / k;
    this.ortho.left = -half * Math.max(1, aspect); this.ortho.right = half * Math.max(1, aspect);
    this.ortho.top = half / Math.min(1, aspect); this.ortho.bottom = -half / Math.min(1, aspect);
    this.ortho.position.set(0, 0, 10); this.ortho.near = 0.01; this.ortho.far = 30;
    this.ortho.lookAt(0, 0, 0); this.ortho.updateProjectionMatrix();
    // The sun: around (yaw) and above (pitch) the view direction.
    const ly = v.lightYaw * d2r, lp = v.lightPitch * d2r;
    this.sun.position.set(Math.sin(ly) * Math.cos(lp) * 5, Math.sin(lp) * 5, Math.cos(ly) * Math.cos(lp) * 5);
    this.sun.target.position.set(0, 0, 0);
    this.sun.intensity = v.light; this.sun.color.set(v.lightColor);
    this.sun.castShadow = v.shadows;
    this.sun.shadow.radius = Math.max(1, v.shadowSoftness);
    this.fill.intensity = v.ambient;
    // The ground sits under the turned model.
    let low = -1;
    if (this.model) { const b = new THREE.Box3().setFromObject(this.model); if (!b.isEmpty()) low = b.min.y; }
    this.floor.position.y = low - 0.002;
    this.floor.visible = v.ground && v.shadows;
    (this.floor.material as THREE.ShadowMaterial).opacity = v.shadowOpacity;
  }

  render() { this.update(); this.renderer.render(this.scene, this.camera); }

  /**
   * The view as a picture `w` × `h` on transparency (the live canvas is left as it was): straight-alpha RGBA, top
   * row first.
   */
  snapshot(w: number, h: number, o: { ground?: boolean } = {}): { px: Uint8ClampedArray<ArrayBuffer>; w: number; h: number } {
    const rt = new THREE.WebGLRenderTarget(w, h, { samples: 4, colorSpace: THREE.SRGBColorSpace });
    const groundWas = this.floor.visible, helper = this.tc?.getHelper(), helperWas = helper?.visible ?? false;
    if (helper) helper.visible = false;
    if (o.ground === false) this.floor.visible = false;
    this.update(w / h);
    this.renderer.setRenderTarget(rt);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    const raw = new Uint8Array(w * h * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, w, h, raw);
    this.renderer.setRenderTarget(null);
    rt.dispose();
    this.floor.visible = groundWas;
    if (helper) helper.visible = helperWas;
    this.update();
    // Flip rows (GL reads bottom-up) and unpremultiply.
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      const src = (h - 1 - y) * w * 4, dst = y * w * 4;
      for (let x = 0; x < w * 4; x += 4) {
        const a = raw[src + x + 3];
        if (!a) continue;
        const f = 255 / a;
        px[dst + x] = Math.min(255, raw[src + x] * (a < 255 ? f : 1));
        px[dst + x + 1] = Math.min(255, raw[src + x + 1] * (a < 255 ? f : 1));
        px[dst + x + 2] = Math.min(255, raw[src + x + 2] * (a < 255 ? f : 1));
        px[dst + x + 3] = a;
      }
    }
    return { px, w, h };
  }

  // ───── handles on the model (three.js TransformControls) ─────
  tc: TransformControls | null = null;
  private scale0 = 80;
  /** Show the move / turn / scale handles (or hide them with 'off'). `changed` gets the new view while dragging. */
  setGizmo(mode: 'off' | 'rotate' | 'translate' | 'scale', changed: (v: Partial<View3D>, final: boolean) => void, redraw: () => void) {
    if (mode === 'off') { if (this.tc) { this.tc.detach(); this.tc.getHelper().visible = false; this.tc.enabled = false; } return; }
    if (!this.tc) {
      const tc = new TransformControls(this.camera, this.canvas);
      tc.setSize(0.85);
      this.scene.add(tc.getHelper());
      tc.addEventListener('change', () => redraw());
      tc.addEventListener('mouseDown', () => { this.scale0 = this.view.scale; });
      tc.addEventListener('mouseUp', () => this.gizmoDone?.());
      tc.addEventListener('objectChange', () => {
        const t = this.turntable, r2d = 180 / Math.PI;
        if (tc.mode === 'rotate') {
          const e = new THREE.Euler().setFromQuaternion(t.quaternion, 'YXZ');
          const r = (v: number) => Math.round(v * 10) / 10;
          this.gizmoChanged?.({ yaw: r(e.y * r2d), pitch: r(-e.x * r2d), roll: r(e.z * r2d) }, false);
        } else if (tc.mode === 'translate') {
          const r = (v: number) => Math.round(v * 1000) / 1000;
          this.gizmoChanged?.({ px: r(t.position.x), py: r(t.position.y), pz: r(t.position.z) }, false);
        } else {
          const f = (t.scale.x + t.scale.y + t.scale.z) / 3;
          t.scale.set(1, 1, 1);
          this.gizmoChanged?.({ scale: Math.round(Math.max(5, Math.min(400, this.scale0 * f))) }, false);
        }
      });
      this.tc = tc;
    }
    this.gizmoChanged = changed;
    this.tc.enabled = true;
    this.tc.getHelper().visible = true;
    this.tc.setMode(mode);
    // Turning goes around the model's own axes; moving and scaling along the view's.
    this.tc.setSpace(mode === 'rotate' ? 'local' : 'world');
    this.tc.attach(this.turntable);
  }
  private gizmoChanged: ((v: Partial<View3D>, final: boolean) => void) | null = null;
  /** Called when a handle drag ends. */
  gizmoDone: (() => void) | null = null;
  /** True while the pointer is on (or dragging) a handle: the view's own drag leaves it alone. */
  gizmoBusy() { return !!this.tc?.enabled && (this.tc.dragging || this.tc.axis !== null); }

  /** The meshes and their own (or current) materials, for the vector projection. */
  meshes(): { mesh: THREE.Mesh; materials: THREE.Material[] }[] {
    const out: { mesh: THREE.Mesh; materials: THREE.Material[] }[] = [];
    this.model?.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.visible) out.push({ mesh: m, materials: [this.originals.get(m) ?? m.material].flat() }); });
    return out;
  }
  /** The sun's direction (towards the light) and its settings, for shading faces. */
  lighting() { return { dir: this.sun.position.clone().normalize(), color: this.sun.color.clone(), light: this.view.light, ambient: this.view.ambient }; }

  dispose() {
    this.tc?.dispose();
    if (this.model) this.disposeModel(this.model);
    this.toonRamp?.dispose();
    this.renderer.dispose();
  }
}
