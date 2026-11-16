// The models Library thumbnails are drawn on (Edit › Preferences › Thumbnails, or right-click a material card):
// the built-in sphere, or a model of your own (Library/Custom Imports/Preview Models). Materials and smart materials
// each have their own choice. Every model is centered and scaled to fit in a sphere of radius 1.
//
// A sample project's camera works too ('sample:<path of the .sfp inside the Library>#<camera preset>'), like Substance
// drawing its smart materials on its sample head: the sample's mesh is seen through that camera, and only the part
// in view is kept (so a close-up of a big model stays quick to draw).
// A preference value is 'sphere', 'custom:<path inside the Library>' or 'sample:…'. Your models are read once and kept; until one
// has loaded (or if it is missing or unreadable) the sphere is used, so a thumbnail never waits on a broken file.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bus } from '../util';
import { api } from '../io/api';
import { PREFS } from '../core/prefs';
import { BRAND } from '../brand';

export type PreviewModel = string;
export const SPHERE: PreviewModel = 'sphere';
/** The preview mascot: Projects/preview-mascot.sfp when it exists (anyone can replace or edit it), otherwise the built-in
 *  sample head (brand/brand.json thumbnailSample) as the backup. Seen through its thumbnail camera. */
export const MASCOT: PreviewModel = 'mascot';
export const MASCOT_NAME = 'preview-mascot';
/** Which mascot is drawn: yours (and its file's time, to notice edits) or the built-in one. */
export const mascotState = { yours: false, mtime: 0, checked: false };
/** Bigger models make the smart material thumbnails (which bake curvature and occlusion) too slow to draw. */
export const MAX_PREVIEW_TRIS = 50000;
export const PREVIEW_ACCEPT = '.glb,.obj,.fbx';

export interface UserModel { name: string; rel: string; mtime: number; size: number }
/** Your models, as last listed by the server. */
export let userModels: UserModel[] = [];
let listed = false;

/** A sample project that ships with SurfacePaint (Library/Presets/Sample Projects, listed in its samples.json). */
export interface SampleProject { name: string; rel: string; description: string; preview: string | null; cameras: string[] }
export let samples: SampleProject[] = [];
export const SAMPLES_DIR = 'Presets/Sample Projects';
/** Read the list of sample projects (quick: one small file). */
export async function refreshSamples(): Promise<SampleProject[]> {
  try {
    const r = await fetch('/lib/' + SAMPLES_DIR.split('/').map(encodeURIComponent).join('/') + '/samples.json', { cache: 'no-cache' }); if (!r.ok) throw new Error(r.statusText);
    const j = await r.json();
    samples = (j.samples || []).filter((x: any) => x && typeof x.file === 'string').map((x: any) => ({
      name: String(x.name || x.file.replace(/\.sfp$/i, '')), rel: SAMPLES_DIR + '/' + x.file, description: String(x.description || ''),
      preview: x.preview ? SAMPLES_DIR + '/' + x.preview : null, cameras: Array.isArray(x.cameras) ? x.cameras.map(String) : [],
    }));
  } catch { samples = []; }
  return samples;
}

/** Ask the server for your models ('preview-models' fires when the list changes). */
export async function refreshPreviewModels() {
  try {
    const r = await fetch('/api/preview-models'); if (!r.ok) throw new Error(r.statusText);
    userModels = (await r.json()).models || [];
  } catch { userModels = []; }
  await refreshSamples();
  listed = true; bus.emit('preview-models');
  return userModels;
}

/** Old preferences named built-in shapes that no longer exist: they become the sphere. */
export const normalizeModel = (v: any): PreviewModel => (v === MASCOT ? v : typeof v === 'string' && /^(custom|sample|project):/.test(v) ? v : SPHERE);
const relOf = (kind: PreviewModel) => (kind.startsWith('custom:') ? kind.slice(7) : null);
/** A camera choice: a sample's file (inside the Library) or one of your project files (a full path), and the camera
 *  preset's name ('' = the project's thumbnail camera). */
export function sampleOf(kind: PreviewModel): { rel: string; camera: string; project: boolean } | null {
  const project = kind.startsWith('project:'); if (!project && !kind.startsWith('sample:')) return null;
  const v = kind.slice(project ? 8 : 7); const i = v.lastIndexOf('#');
  return i < 0 ? { rel: v, camera: '', project } : { rel: v.slice(0, i), camera: v.slice(i + 1), project };
}
export const sampleKind = (rel: string, camera: string): PreviewModel => 'sample:' + rel + '#' + camera;
export const projectKind = (path: string, camera: string): PreviewModel => 'project:' + path + '#' + camera;
const baseName = (p: string) => p.split(/[\\/]/).pop()!.replace(/\.sfp$/i, '');
/** The open project's cameras, offered as thumbnail cameras once it is saved (set by campresets.ts). */
export const projectCams = { path: null as string | null, name: '', cameras: [] as { name: string; thumb: boolean }[] };
/** The choices for a model list: the sphere first, the sample cameras, the open project's cameras, then your models. */
export function previewOptions(): { v: PreviewModel; l: string }[] {
  const out = [{ v: SPHERE, l: 'Sphere' }, { v: MASCOT, l: 'Preview mascot' },
    ...samples.flatMap((x) => x.cameras.map((c) => ({ v: sampleKind(x.rel, c), l: `${x.name} · ${c}` })))];
  if (projectCams.path && projectCams.cameras.length) {
    out.push({ v: projectKind(projectCams.path, ''), l: `${baseName(projectCams.path)}.sfp · thumbnail camera` });
    for (const c of projectCams.cameras) out.push({ v: projectKind(projectCams.path, c.name), l: `${baseName(projectCams.path)}.sfp · ${c.name}` });
  }
  // a project camera chosen earlier stays listed while another project is open
  for (const k of ['matModel', 'smartModel', 'genModel', 'filterModel']) {
    const v = (PREFS as any)[k]; const sm = typeof v === 'string' ? sampleOf(v) : null;
    if (sm?.project && !out.some((o) => o.v === v)) out.push({ v, l: `${baseName(sm.rel)}.sfp · ${sm.camera || 'thumbnail camera'}` });
  }
  return [...out, ...userModels.map((m) => ({ v: 'custom:' + m.rel, l: m.name }))];
}
/** Models only (no camera choices): each sample and project once, for previews that turn their own camera
 *  (Material Lab / Graph's shape list). The kind carries the first camera; `sameModel` matches any of its cameras. */
export function previewModelsOnly(): { v: PreviewModel; l: string }[] {
  const out: { v: PreviewModel; l: string }[] = [{ v: MASCOT, l: 'Preview mascot' }]; const seen = new Set<string>();
  for (const o of previewOptions()) { const sm = sampleOf(o.v); if (!sm) { if (o.v.startsWith('custom:')) out.push(o); continue; }
    const k = (sm.project ? 'p:' : 's:') + sm.rel; if (seen.has(k)) continue; seen.add(k);
    out.push({ v: o.v, l: sm.project ? baseName(sm.rel) : samples.find((x) => x.rel === sm.rel)?.name || baseName(sm.rel) }); }
  return out;
}
export const sameModel = (a: string, b: string) => { if (a === b) return true; const x = sampleOf(a as PreviewModel), y = sampleOf(b as PreviewModel); return !!x && !!y && x.project === y.project && x.rel === y.rel; };
export const modelLabel = (kind: PreviewModel) => previewOptions().find((o) => o.v === kind)?.l || 'Sphere';
const builtinMascotRel = () => SAMPLES_DIR + '/' + BRAND.thumbnailSample;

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
/** Center the model and scale it to fit in a sphere of radius 1. */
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
  if (kind === MASCOT || kind.startsWith('sample:') || kind.startsWith('project:')) return ensureSample(kind);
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
// ---------------------------------------------------------------- sample project cameras
/** How a sample camera looks at its model, in the fitted space the thumbnails draw in. */
export interface PreviewView { pos: THREE.Vector3; target: THREE.Vector3; fov: number }
const views = new Map<PreviewModel, PreviewView>();
const tilings = new Map<PreviewModel, [number, number]>();
/** Samples are bigger than thumbnail models: what is out of view is dropped first, then this many triangles are kept. */
export const MAX_SAMPLE_TRIS = 120000;
function ensureSample(kind: PreviewModel): Promise<boolean> {
  if (cache.has(kind)) return Promise.resolve(true);
  if (failed.has(kind)) return Promise.resolve(false);
  let p = loading.get(kind);
  if (!p) {
    p = (async () => {
      const sm = kind === MASCOT ? { rel: builtinMascotRel(), camera: BRAND.thumbnailCamera, project: false } : sampleOf(kind)!;
      try {
        let data: ArrayBuffer | null = null;
        if (kind === MASCOT) {
          // yours first; a missing or unreadable one falls back to the built-in head
          const st = await mascotFile();
          mascotState.yours = false; mascotState.mtime = st?.mtime || 0; mascotState.checked = true;
          if (st) {
            try {
              const mine = await (await api.loadProject(MASCOT_NAME)).arrayBuffer();
              const { geo, view, tiling } = await sampleGeometry(mine, BRAND.thumbnailCamera);
              mascotState.yours = true; cache.set(kind, geo); views.set(kind, view); tilings.set(kind, tiling); return true;
            } catch (e: any) {
              const { toast } = await import('../ui/toast');
              toast(`Could not use your preview mascot (Projects\\${MASCOT_NAME}.sfp): ${e?.message || e} Using the built-in one.`, 'bad', undefined, 10000);
            }
          }
        }
        if (data) { /* read above */ } else if (sm.project) {
          // the server lets the app read projects it listed (recent ones, the Projects folder)
          await api.recentProjects().catch(() => null);
          data = await (await api.loadProjectFile(sm.rel)).arrayBuffer();
        } else {
          const r = await fetch('/lib/' + sm.rel.split('/').map(encodeURIComponent).join('/'));
          if (!r.ok) throw new Error('The sample project is missing.');
          data = await r.arrayBuffer();
        }
        const { geo, view, tiling } = await sampleGeometry(data!, sm.camera);
        cache.set(kind, geo); views.set(kind, view); tilings.set(kind, tiling); return true;
      } catch (e: any) {
        failed.add(kind); console.warn('sample thumbnail model', kind, e);
        const { toast } = await import('../ui/toast');
        toast(`Could not draw thumbnails through “${sm.camera || 'the thumbnail camera'}” of ${baseName(sm.rel)}: ${e?.message || e} Using the sphere instead.`, 'bad', undefined, 10000);
        return false;
      } finally { loading.delete(kind); }
    })();
    loading.set(kind, p);
  }
  return p;
}
/** The triangles of a project file (.sfp) that one of its camera presets sees, ready for thumbnails, and that camera. */
export async function sampleGeometry(data: ArrayBuffer, cameraName: string): Promise<{ geo: THREE.BufferGeometry; view: PreviewView; tiling: [number, number]; tris: number }> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(data);
  const doc = JSON.parse(await zip.file('project.json')!.async('string'));
  const bin = await zip.file('mesh.bin')!.async('arraybuffer');
  const P = doc.mesh.pos, N = doc.mesh.nrm, U = doc.mesh.uv;
  const pos = new Float32Array(bin.slice(0, P * 4)), nrm = new Float32Array(bin.slice(P * 4, (P + N) * 4)), uv = new Float32Array(bin.slice((P + N) * 4, (P + N + U) * 4));
  const T = pos.length / 9;
  const sf = zip.file('sets.bin'); const setOf = sf ? new Uint16Array(await sf.async('arraybuffer')) : new Uint16Array(T);
  const cams: any[] = Array.isArray(doc.cameras) ? doc.cameras : [];
  const c: any = (cameraName ? cams.find((x) => x?.name === cameraName) : null) || cams.find((x) => x?.thumb) || cams.find((x) => x?.name === 'Thumbnail') || cams[0];
  let c0 = c;
  if (!c0) {
    // no camera presets: a three-quarter view of the whole model
    const b = new THREE.Box3().setFromArray(pos); const ctr = b.getCenter(new THREE.Vector3()); const r = b.getSize(new THREE.Vector3()).length() / 2 || 1;
    const dir = new THREE.Vector3(0.55, 0.3, 1).normalize();
    c0 = { name: 'auto', fov: 32, target: ctr.toArray(), pos: ctr.clone().addScaledVector(dir, r / Math.sin((16 * Math.PI) / 180) * 1.05).toArray() };
  }
  // the camera in the mesh's own coordinates (camera presets are kept that way), seeing a square picture
  const cam = new THREE.PerspectiveCamera(+c0.fov || 38, 1, 0.001, 1e6);
  cam.position.fromArray(c0.pos); cam.lookAt(new THREE.Vector3().fromArray(c0.target)); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
  const vp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  const hidden = new Set<number>(); (doc.sets || []).forEach((t: any, i: number) => { if (t?.visible === false) hidden.add(i); });
  // keep a triangle unless all three corners are past the same edge of the (slightly widened) picture
  const v = new THREE.Vector4(); const keep: number[] = []; const M = 1.15;
  for (let t = 0; t < T; t++) {
    if (hidden.has(setOf[t])) continue;
    let out = 0b111111;
    for (let k = 0; k < 3; k++) {
      const j = t * 9 + k * 3; v.set(pos[j], pos[j + 1], pos[j + 2], 1).applyMatrix4(vp);
      let o = 0; const w = v.w * M;
      if (v.x < -w) o |= 1; if (v.x > w) o |= 2; if (v.y < -w) o |= 4; if (v.y > w) o |= 8; if (v.w <= 0) o |= 16; if (v.z > v.w) o |= 32;
      out &= o;
    }
    if (!out) keep.push(t);
  }
  if (!keep.length) throw new Error('The camera sees none of the model.');
  if (keep.length > MAX_SAMPLE_TRIS) {
    // too many: the ones nearest the middle of the view
    const d = keep.map((t) => { const j = t * 9; v.set(pos[j], pos[j + 1], pos[j + 2], 1).applyMatrix4(vp); return Math.hypot(v.x / v.w, v.y / v.w); });
    const ord = keep.map((_, i) => i).sort((a, b) => d[a] - d[b]).slice(0, MAX_SAMPLE_TRIS).sort((a, b) => a - b);
    keep.splice(0, keep.length, ...ord.map((i) => keep[i]));
  }
  // texture sets each have their own 0–1 UVs: lay the ones in view side by side, so maps baked for the thumbnail
  // (curvature, occlusion, masks) do not land on top of each other
  const used = [...new Set(keep.map((t) => setOf[t]))].sort((a, b) => a - b);
  const g = Math.ceil(Math.sqrt(used.length)); const cell = new Map(used.map((si, i) => [si, i]));
  const op = new Float32Array(keep.length * 9), on = new Float32Array(keep.length * 9), ou = new Float32Array(keep.length * 6);
  const pad = g > 1 ? 0.01 : 0;
  keep.forEach((t, i) => {
    op.set(pos.subarray(t * 9, t * 9 + 9), i * 9); on.set(nrm.subarray(t * 9, t * 9 + 9), i * 9);
    const ci = cell.get(setOf[t])!; const cx = (ci % g) / g, cy = Math.floor(ci / g) / g;
    for (let k = 0; k < 3; k++) {
      const a = uv[t * 6 + k * 2], b = uv[t * 6 + k * 2 + 1];
      ou[i * 6 + k * 2] = g > 1 ? cx + pad + Math.min(1, Math.max(0, a)) * (1 / g - 2 * pad) : a;
      ou[i * 6 + k * 2 + 1] = g > 1 ? cy + pad + Math.min(1, Math.max(0, b)) * (1 / g - 2 * pad) : b;
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(op, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(on, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(ou, 2));
  // center and scale like every thumbnail model, and move the camera along with it
  geo.computeBoundingBox(); const ctr = geo.boundingBox!.getCenter(new THREE.Vector3()); geo.translate(-ctr.x, -ctr.y, -ctr.z);
  geo.computeBoundingSphere(); const sc = 1 / (geo.boundingSphere!.radius || 1); geo.scale(sc, sc, sc);
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  const tf = (a: number[]) => new THREE.Vector3().fromArray(a).sub(ctr).multiplyScalar(sc);
  return { geo, view: { pos: tf(c0.pos), target: tf(c0.target), fov: +c0.fov || 38 }, tiling: [2 * g, 2 * g], tris: keep.length };
}
/** The camera a thumbnail is drawn through: a sample's camera preset, or null for the usual front view. */
export const previewView = (kind: PreviewModel): PreviewView | null => views.get(effectiveModel(kind)) || null;
/** Point a thumbnail camera: through the sample's preset, or back to the usual front view (distance `dist`, fov 30). */
export function aimPreviewCamera(cam: THREE.PerspectiveCamera, kind: PreviewModel, dist: number) {
  const v = previewView(kind);
  if (v) { cam.position.copy(v.pos); cam.fov = v.fov; cam.near = 0.01; cam.far = 50; cam.up.set(0, 1, 0); cam.lookAt(v.target); }
  else { cam.position.set(0, 0, dist); cam.fov = 30; cam.near = 0.1; cam.far = 20; cam.up.set(0, 1, 0); cam.lookAt(0, 0, 0); }
  cam.updateProjectionMatrix(); cam.updateMatrixWorld();
}

/** Forget a model (after it was replaced or deleted). */
export function forgetPreviewModel(kind: PreviewModel) { cache.get(kind)?.dispose(); cache.delete(kind); failed.delete(kind); views.delete(kind); tilings.delete(kind); }

/** How the model is turned to face the camera. */
export const previewRotation = (kind: PreviewModel): [number, number, number] => (kind === BOX ? [0.42, -0.62, 0] : effectiveModel(kind) === SPHERE || views.has(effectiveModel(kind)) ? [0, 0, 0] : [0.3, -0.55, 0]);
/** How many times a material's textures repeat across the model's UVs. */
export const previewTiling = (kind: PreviewModel) => (kind === BOX ? [3, 3] : effectiveModel(kind) === SPHERE ? [2, 1] : tilings.get(effectiveModel(kind)) || [2, 2]);
/** Changes when the drawn model changes (another choice, the file replaced, or it finished loading): for thumbnail caches. */
export function modelKey(kind: PreviewModel) { const k = effectiveModel(kind);
  if (k === MASCOT) return MASCOT + '@' + (mascotState.yours ? 'yours-' + mascotState.mtime : 'builtin'); const m = userModels.find((x) => 'custom:' + x.rel === k); return k + (m ? '@' + m.mtime : '') + (projVer.get(k) ? '#' + projVer.get(k) : ''); }
const projVer = new Map<PreviewModel, number>();
/** A project was saved: thumbnails drawn through its cameras are drawn again with its new mesh and cameras. */
export function projectSaved(path: string) {
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase();
  if (norm(path).endsWith('/' + MASCOT_NAME + '.sfp')) void checkMascot();
  let hit = false;
  for (const k of [...cache.keys(), ...failed]) { const sm = sampleOf(k); if (sm?.project && norm(sm.rel) === norm(path)) { forgetPreviewModel(k); projVer.set(k, (projVer.get(k) || 0) + 1); hit = true; } }
  if (hit) bus.emit('preview-models');
}

export const previewModelsListed = () => listed;

/** Your preview mascot file, if there is one (its time tells edits apart). */
async function mascotFile(): Promise<{ mtime: number } | null> {
  try { const r = await api.projects(); const f = r.projects.find((p) => p.name.toLowerCase() === MASCOT_NAME); return f ? { mtime: f.mtime || 1 } : null; }
  catch { return null; }
}
/** Did your preview mascot appear, change or go away since it was read? Then thumbnails are drawn on the new one. */
export async function checkMascot() {
  const used = [PREFS.matModel, PREFS.smartModel, PREFS.genModel, PREFS.filterModel].includes(MASCOT);
  if (!used || !mascotState.checked) return;
  const st = await mascotFile();
  const now = st ? 'yours-' + st.mtime : 'builtin', was = mascotState.yours ? 'yours-' + mascotState.mtime : 'builtin';
  if (now === was) return;
  forgetPreviewModel(MASCOT); mascotState.checked = false;
  const { redrawFxThumbs } = await import('./fxthumbs'); const { redrawMaterialThumbs } = await import('../io/library');
  redrawFxThumbs(MASCOT); if (PREFS.matModel === MASCOT) redrawMaterialThumbs();
  bus.emit('preview-models');
}
// edits made outside (Explorer, another copy of the app) show up when the window comes back
if (typeof window !== 'undefined') window.addEventListener('focus', () => { void checkMascot(); });
