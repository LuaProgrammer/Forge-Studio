// Little pictures of model files (the new project form's presets and recent meshes): each file is loaded once in the
// background, one after another, drawn in a three-quarter view with soft studio light, and kept (memory and
// localStorage, by path and modification time).
import * as THREE from 'three';
import { renderer } from '../gl/gpu';
import { loadMeshFromPath } from '../io/meshio';

const SIZE = 160;
const mem = new Map<string, string>();
const keyOf = (path: string, mtime = 0) => 'sp.mthumb.' + path + '|' + mtime;
const queue: { path: string; mtime: number; done: (url: string | null) => void }[] = [];
let busy = false;

/** The picture of a model file, now if it is known, else later through `done` (null: could not be read). */
export function meshThumb(path: string, mtime: number, done: (url: string | null) => void): string | null {
  const k = keyOf(path, mtime);
  const hit = mem.get(k) || (() => { try { return localStorage.getItem(k); } catch { return null; } })();
  if (hit) { mem.set(k, hit); return hit; }
  queue.push({ path, mtime, done }); void pump(); return null;
}
async function pump() {
  if (busy) return; busy = true;
  try {
    while (queue.length) {
      const job = queue.shift()!; let url: string | null = null;
      try { url = await draw(job.path); } catch (e) { console.warn('model thumbnail', job.path, e); }
      if (url) { const k = keyOf(job.path, job.mtime); mem.set(k, url); try { localStorage.setItem(k, url); } catch { /* full */ } }
      job.done(url);
      await new Promise((r) => setTimeout(r, 30));   // let the page breathe between models
    }
  } finally { busy = false; }
}
async function draw(path: string): Promise<string | null> {
  if (!renderer) return null;
  const md = await loadMeshFromPath(path);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(md.pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(md.nrm, 3));
  g.computeBoundingSphere(); const bs = g.boundingSphere!;
  const scene = new THREE.Scene();
  const mat = new THREE.MeshStandardMaterial({ color: 0xc9c9cc, roughness: 0.55, metalness: 0 });
  const mesh = new THREE.Mesh(g, mat); scene.add(mesh);
  scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x2a2622, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(2, 3, 2.5); scene.add(key);
  const rim = new THREE.DirectionalLight(0x9fc3ff, 1.2); rim.position.set(-2.5, 1, -2); scene.add(rim);
  const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 1000);
  const dist = (bs.radius || 1) / Math.sin(THREE.MathUtils.degToRad(15)) * 1.05;
  const dir = new THREE.Vector3(0.62, 0.42, 0.95).normalize();
  cam.position.copy(bs.center).addScaledVector(dir, dist); cam.near = dist / 100; cam.far = dist * 4; cam.lookAt(bs.center); cam.updateProjectionMatrix();
  const rt = new THREE.WebGLRenderTarget(SIZE, SIZE, { samples: 4 }); rt.texture.colorSpace = THREE.SRGBColorSpace;
  const prevRT = renderer.getRenderTarget(); const prevClear = renderer.getClearColor(new THREE.Color()); const prevA = renderer.getClearAlpha();
  try {
    renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam);
    const px = new Uint8Array(SIZE * SIZE * 4); renderer.readRenderTargetPixels(rt, 0, 0, SIZE, SIZE, px);
    const cv = document.createElement('canvas'); cv.width = cv.height = SIZE; const c2 = cv.getContext('2d')!; const im = c2.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++) im.data.set(px.subarray((SIZE - 1 - y) * SIZE * 4, (SIZE - y) * SIZE * 4), y * SIZE * 4);
    c2.putImageData(im, 0, 0); return cv.toDataURL('image/png');
  } finally { renderer.setRenderTarget(prevRT); renderer.setClearColor(prevClear, prevA); rt.dispose(); g.dispose(); mat.dispose(); }
}

/** Preferences › Cache: how many model pictures are kept, and forget them all (they are drawn again when needed). */
export function meshThumbCount(): number { let n = 0; try { for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)!.startsWith('sp.mthumb.')) n++; } catch { /* */ } return n; }
export function clearMeshThumbs() {
  mem.clear();
  try { for (const k of Object.keys(localStorage)) if (k.startsWith('sp.mthumb.')) localStorage.removeItem(k); } catch { /* */ }
}
