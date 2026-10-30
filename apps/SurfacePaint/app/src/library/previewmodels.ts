// The models Library thumbnails are drawn on (Edit › Preferences › Thumbnails, or right-click a material card):
// the built-in sphere, or a model of your own (Library/Custom Imports/Preview Models). Materials and smart materials
// each have their own choice. Every model is centred and scaled to fit in a sphere of radius 1.
//
// A preference value is 'sphere' or 'custom:<path inside the Library>'. Your models are read once and kept; until one
// has loaded (or if it is missing or unreadable) the sphere is used, so a thumbnail never waits on a broken file.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bus } from '../util';

export type PreviewModel = string;
export const SPHERE: PreviewModel = 'sphere';
/** Bigger models make the smart material thumbnails (which bake curvature and occlusion) too slow to draw. */
export const MAX_PREVIEW_TRIS = 50000;
export const PREVIEW_ACCEPT = '.glb,.obj,.fbx';

export interface UserModel { name: string; rel: string; mtime: number; size: number }
/** Your models, as last listed by the server. */
export let userModels: UserModel[] = [];
let listed = false;

/** Ask the server for your models ('preview-models' fires when the list changes). */
export async function refreshPreviewModels() {
  try {
    const r = await fetch('/api/preview-models'); if (!r.ok) throw new Error(r.statusText);
    userModels = (await r.json()).models || [];
  } catch { userModels = []; }
  listed = true; bus.emit('preview-models');
  return userModels;
}

/** Old preferences named built-in shapes that no longer exist: they become the sphere. */
export const normalizeModel = (v: any): PreviewModel => (typeof v === 'string' && v.startsWith('custom:') ? v : SPHERE);
const relOf = (kind: PreviewModel) => (kind.startsWith('custom:') ? kind.slice(7) : null);
/** The choices for a model list: the sphere first, then your models. */
export function previewOptions(): { v: PreviewModel; l: string }[] {
  return [{ v: SPHERE, l: 'Sphere' }, ...userModels.map((m) => ({ v: 'custom:' + m.rel, l: m.name }))];
}
export const modelLabel = (kind: PreviewModel) => previewOptions().find((o) => o.v === kind)?.l || 'Sphere';

// ---------------------------------------------------------------- geometry
/** Lay part of a mesh's UVs into one cell of an atlas. */
function atlas(g: THREE.BufferGeometry, cell: (vertex: number) => [number, number, number, number], pad = 0.012) {
  const uv = g.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) { const [x, y, w, hh] = cell(i); uv.setXY(i, x + pad + uv.getX(i) * (w - 2 * pad), y + pad + uv.getY(i) * (hh - 2 * pad)); }
}
const clean = (g: THREE.BufferGeometry) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; };
/** A finely divided cube pushed into a rounded box; its six faces in a 3×2 block of cells starting at row y0. */
function roundedBox(rows: number, y0: number) {
  const H = 0.5, R = 0.13, SEG = 30;
  const box = new THREE.BoxGeometry(1, 1, 1, SEG, SEG, SEG).toNonIndexed();
  const p = box.attributes.position as THREE.BufferAttribute, n = box.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3(), c = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    c.set(Math.max(-H + R, Math.min(H - R, v.x)), Math.max(-H + R, Math.min(H - R, v.y)), Math.max(-H + R, Math.min(H - R, v.z)));
    w.subVectors(v, c); if (w.lengthSq() < 1e-12) w.fromBufferAttribute(n, i);
    w.normalize(); p.setXYZ(i, c.x + w.x * R, c.y + w.y * R, c.z + w.z * R); n.setXYZ(i, w.x, w.y, w.z);
  }
  const perFace = p.count / 6;
  atlas(box, (i) => { const f = Math.floor(i / perFace); return [(f % 3) / 3, y0 + Math.floor(f / 3) / rows, 1 / 3, 1 / rows]; });
  return clean(box);
}
/** The rounded box with a ring sunk into it: only used inside the app, for generator and filter thumbnails ('shape'). */
function boxWithRing() {
  const box = roundedBox(3, 1 / 3);
  const ring = new THREE.TorusGeometry(0.555, 0.085, 14, 72).toNonIndexed(); ring.rotateX(Math.PI / 2);
  atlas(ring, () => [0, 0, 1, 1 / 3]);
  return fit(mergeGeometries([box, clean(ring)])!);
}
const BOX: PreviewModel = 'shape';
const cache = new Map<PreviewModel, THREE.BufferGeometry>();
const failed = new Set<PreviewModel>();
const loading = new Map<PreviewModel, Promise<boolean>>();

function sphereGeometry() {
  let g = cache.get(SPHERE);
  if (!g) { g = fit(clean(new THREE.SphereGeometry(1, 96, 64).toNonIndexed())); cache.set(SPHERE, g); }
  return g;
}
/** Centre the model and scale it to fit in a sphere of radius 1. */
function fit(g: THREE.BufferGeometry) {
  g.computeBoundingBox(); const c = g.boundingBox!.getCenter(new THREE.Vector3()); g.translate(-c.x, -c.y, -c.z);
  g.computeBoundingSphere(); const s = 1 / (g.boundingSphere!.radius || 1); g.scale(s, s, s);
  g.computeBoundingBox(); g.computeBoundingSphere(); return g;
}

/** The model's geometry (non-indexed, position / normal / uv): your model once it has loaded, the sphere until then. */
export function previewGeometry(kind: PreviewModel): THREE.BufferGeometry {
  if (kind === BOX && !cache.has(BOX)) cache.set(BOX, boxWithRing());
  return cache.get(kind) || sphereGeometry();
}
/** The model that is actually drawn right now for this choice (the sphere while yours loads or if it failed). */
export const effectiveModel = (kind: PreviewModel): PreviewModel => (cache.has(kind) ? kind : SPHERE);

/** Read one of your models from a file's bytes into a thumbnail-ready geometry. Throws with a readable message. */
export async function geometryFromFile(name: string, data: ArrayBuffer): Promise<{ geo: THREE.BufferGeometry; tris: number; unwrapped: boolean }> {
  const { parseMesh } = await import('../io/meshio');
  const md = await parseMesh(name, data);
  const tris = md.pos.length / 9;
  if (!tris) throw new Error('There is no mesh in this file.');
  if (tris > MAX_PREVIEW_TRIS) throw new Error(`It has ${tris.toLocaleString()} triangles. Preview models can have up to ${MAX_PREVIEW_TRIS.toLocaleString()}; use a lower-detail version.`);
  let uv = md.uv; let unwrapped = false;
  if (md.missingUV > 0) {
    // no UVs: lay them out here, the same way the main view does for meshes without UVs
    const { smartUnwrap } = await import('../baking/unwrap');
    uv = (await smartUnwrap(md.pos, 512)).uv; unwrapped = true;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(md.pos), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(md.nrm), 3));
  g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
  return { geo: fit(g), tris, unwrapped };
}

/**
 * Make sure a model is ready before drawing with it. Resolves true when your model is loaded, false when the sphere
 * is used instead (missing or unreadable file: told once).
 */
export function ensurePreviewModel(kind: PreviewModel): Promise<boolean> {
  const rel = relOf(kind);
  if (!rel || cache.has(kind)) return Promise.resolve(!!rel);
  if (failed.has(kind)) return Promise.resolve(false);
  let p = loading.get(kind);
  if (!p) {
    p = (async () => {
      try {
        const r = await fetch('/lib/' + rel.split('/').map(encodeURIComponent).join('/'));
        if (!r.ok) throw new Error('The file is missing (it may have been moved or deleted).');
        const { geo } = await geometryFromFile(rel, await r.arrayBuffer());
        cache.set(kind, geo); return true;
      } catch (e: any) {
        failed.add(kind); console.warn('preview model', rel, e);
        const { toast } = await import('../ui/toast');
        toast(`Could not use the thumbnail model “${rel.split('/').pop()}”: ${e?.message || e} Using the sphere instead.`, 'bad', undefined, 10000);
        return false;
      } finally { loading.delete(kind); }
    })();
    loading.set(kind, p);
  }
  return p;
}
/** Forget a model (after it was replaced or deleted). */
export function forgetPreviewModel(kind: PreviewModel) { cache.get(kind)?.dispose(); cache.delete(kind); failed.delete(kind); }

/** How the model is turned to face the camera. */
export const previewRotation = (kind: PreviewModel): [number, number, number] => (kind === BOX ? [0.42, -0.62, 0] : effectiveModel(kind) === SPHERE ? [0, 0, 0] : [0.3, -0.55, 0]);
/** How many times a material's textures repeat across the model's UVs. */
export const previewTiling = (kind: PreviewModel) => (kind === BOX ? [3, 3] : effectiveModel(kind) === SPHERE ? [2, 1] : [2, 2]);
/** Changes when the drawn model changes (another choice, the file replaced, or it finished loading): for thumbnail caches. */
export function modelKey(kind: PreviewModel) { const k = effectiveModel(kind); const m = userModels.find((x) => 'custom:' + x.rel === k); return k + (m ? '@' + m.mtime : ''); }

export const previewModelsListed = () => listed;
