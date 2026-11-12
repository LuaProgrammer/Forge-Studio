// The asset library index (from the server) and material preview-sphere thumbnails.
import { appBusy } from '../core/state';
import * as THREE from 'three';
import { studioEnv } from '../gl/lighting';
import { api, LibraryIndex, LibMaterial } from './api';
import { type RT, renderer, makeRT, readRT, pixelsToCanvas, canvasBlob, MAX_ANISO, HF, pass } from '../gl/gpu';
import { passMat, GLSL_SRGB } from '../gl/shaders';
import { bus, sleep } from '../util';
import { PROC_DEFS, procBuildNow, procDef, procDefaults } from '../proc/procmat';
import { thumbKey, thumbUrl, epoch, bumpEpoch } from '../library/thumbcache';
import { stackDef, setLibraryLookup, stackUrls, type MatDoc } from '../proc/stack';
import { loadTex } from '../core/textures';
import { disposeMaps, decodeSrgbMap } from '../proc/engine';
import { PREFS } from '../core/prefs';
import { previewGeometry, previewRotation, previewTiling, ensurePreviewModel, effectiveModel, aimPreviewCamera, type PreviewModel } from '../library/previewmodels';

const matModel = () => (PREFS.matModel || 'sphere') as PreviewModel;
/** Draw every material thumbnail again (the model changed, or your model file was replaced). */
export function redrawMaterialThumbs() {
  bumpEpoch(matModel()); bus.emit('library');
}
// a different model in Preferences: the pictures have other names, so the shelf simply shows those
let lastMat = matModel(), lastSmart = PREFS.smartModel + '|' + PREFS.genModel + '|' + PREFS.filterModel;
bus.on('prefs', () => {
  if (matModel() !== lastMat) { lastMat = matModel(); bus.emit('library'); }
  const fx = PREFS.smartModel + '|' + PREFS.genModel + '|' + PREFS.filterModel; if (fx !== lastSmart) { lastSmart = fx; bus.emit('library'); }
});

// a project whose cameras draw thumbnails was saved again: draw them again
bus.on('preview-models', () => { if (matModel().startsWith('project:')) redrawMaterialThumbs(); else bus.emit('library'); });

/** A material's picture on the preview model: stored on disk, drawn (lazily, when it first shows) if it is not. */
export function matThumb(m: LibMaterial | null | undefined, size = 128): string | null {
  if (!m) return null;
  if (size !== 128) return thumbUrl(thumbKey(matThumb(m) || '', size), () => renderMaterialThumb(m, size));
  const model = matModel(); const proc = (m as any).proc;
  // the server already keeps sphere pictures of material folders under their own key
  const key = model === 'sphere' && m.thumbKey && /^[0-9a-f]{8,40}$/.test(m.thumbKey) ? m.thumbKey
    : thumbKey('mat', m.id, proc ? [proc, procDefaults(procDef(proc)!)] : [m.thumbKey, m.mtime, m.maps], model, epoch(model));
  return thumbUrl(key, () => renderMaterialThumb(m));
}
/** For tests and older callers: the picture urls by material id. */
export const thumbUrlOf = (id: string) => matThumb(findMaterial(id));

export const library = { index: null as LibraryIndex | null, loading: false, error: null as string | null };

export async function loadLibrary(rescan = false) {
  library.loading = true; bus.emit('library');
  try {
    library.index = await api.library(rescan); library.error = null;
    // the built-in procedural materials come first (made on the GPU at any size; their settings are in Properties)
    library.index.materials = [...procLibraryEntries(), ...stackLibraryEntries(library.index), ...library.index.materials];
  } catch (e: any) { library.error = e.message; }
  library.loading = false; bus.emit('library');
}
export const findMaterial = (id: string) => library.index?.materials.find((m) => m.id === id) || null;

// ---------------------------------------------------------------- Library layout
/** Library folders from before the split into Presets (shipped, read-only) and Custom Imports (yours). */
const LEGACY: Record<string, string> = {
  'Materials to utilize as presets': 'Presets/Materials', Materials: 'Custom Imports/Materials', Custom: 'Custom Imports/Smart Materials',
  Brushes: 'Custom Imports/Brushes', 'Export Presets': 'Custom Imports/Export Presets',
  Alphas: 'Presets/Alphas', Decals: 'Presets/Decals', HDRIs: 'Presets/HDRIs', 'Smart Materials': 'Presets/Smart Materials', 'Smart Masks': 'Presets/Smart Masks',
};
/** An old Library path ("Alphas/Star.png") → where it lives now ("Presets/Alphas/Star.png"). New paths come back as they are. */
export function migrateLibRel(rel: string) {
  const i = rel.indexOf('/'); const top = i < 0 ? rel : rel.slice(0, i); const to = LEGACY[top];
  return to ? to + rel.slice(top.length) : rel;
}
/** The same for an asset id ("alpha:Alphas/Star.png", "mat:Materials to utilize as presets/Bricks101_1K-JPG#bricks101"). */
export function migrateLibId(id: string) {
  const i = id.indexOf(':'); return i < 0 ? id : id.slice(0, i + 1) + migrateLibRel(id.slice(i + 1));
}

// ---------------------------------------------------------------- preview spheres
let TS = 128;   // the shelf's size; the hover preview draws larger
let thumbScene: THREE.Scene | null = null; let thumbCam: THREE.PerspectiveCamera; let sphere: THREE.Mesh; let thumbRT: THREE.WebGLRenderTarget; let outRT: RT;
// render targets get linear, un-tonemapped output, so finish the thumbnail with ACES + sRGB by hand
const tonePass = passMat(`${GLSL_SRGB}
uniform sampler2D uSrc; varying vec2 vUv;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
void main(){ vec4 c = texture2D(uSrc, vUv); gl_FragColor = vec4(linToSrgb(aces(c.rgb*1.1)), c.a); }`, { uSrc: { value: null } });
function setupThumbScene() {
  thumbScene = new THREE.Scene();
  thumbScene.environment = studioEnv().env;   // the studio room shared with every view (gl/lighting.ts)
  const key = new THREE.DirectionalLight(0xffffff, 1.2); key.position.set(2, 3, 2.5); thumbScene.add(key);
  thumbCam = new THREE.PerspectiveCamera(30, 1, 0.1, 20); thumbCam.position.set(0, 0, 3.9);
  sphere = new THREE.Mesh(previewGeometry('sphere'), new THREE.MeshStandardMaterial()); thumbScene.add(sphere);
  thumbRT = new THREE.WebGLRenderTarget(TS, TS, { type: HF, samples: 4 });
  outRT = makeRT(TS, TS);
}
async function smallTex(url: string, srgb: boolean) {
  const r = await fetch(url); if (!r.ok) throw new Error('missing ' + url);
  const bmp = await createImageBitmap(await r.blob(), { resizeWidth: 512, resizeHeight: 512, resizeQuality: 'high', colorSpaceConversion: 'none', premultiplyAlpha: 'none', imageOrientation: 'flipY' });
  const t = new THREE.Texture(bmp as any); t.flipY = false; t.needsUpdate = true;
  const [rx, ry] = previewTiling(matModel()); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = Math.min(4, MAX_ANISO);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}
/** Materials saved from Material Lab. Until the server lists them on their own they are kept beside the smart
 *  materials (Custom Imports/Smart Materials/<name>.smart.json with "materialStack": true); they are taken out of
 *  that list here and shown with the materials. */
function stackLibraryEntries(ix: LibraryIndex): LibMaterial[] {
  const out: LibMaterial[] = []; const keep = [];
  for (const sm of ix.smart || []) {
    const st = sm.doc?.materialStack ? sm.doc.stack as MatDoc : null;
    if (!st) { keep.push(sm); continue; }
    try { const d = stackDef(st); out.push({ id: 'mat:stack/' + sm.path, name: sm.name, source: st.graph ? 'Material Graph' : 'Material Lab', folder: sm.path, maps: {}, normalFormat: 'gl', mtime: sm.mtime || 0, thumbKey: '', thumb: false, group: 'Custom', origin: sm.origin || 'custom', proc: d.id, stackPath: sm.path, stack: st, desc: st.desc || sm.doc?.description || sm.description || (st.graph ? 'Made in the Material Graph Editor' : 'Made in Material Lab') } as any); }
    catch (e) { console.warn('material stack', sm.name, e); }
  }
  ix.smart = keep; return out;
}
setLibraryLookup(() => library.index);
function procLibraryEntries(): LibMaterial[] {
  return PROC_DEFS.map((d) => ({ id: 'mat:proc/' + d.id, name: d.name, source: 'Procedural · ' + d.group, folder: '', maps: {}, normalFormat: 'gl' as const, mtime: 0, thumbKey: '', thumb: false, group: 'Procedural', origin: 'preset' as const, proc: d.id, desc: d.desc } as any));
}
async function renderMaterialThumb(m: LibMaterial, size = 128): Promise<Blob> {
  if (!thumbScene) setupThumbScene();
  if (thumbRT.width !== size) { TS = size; thumbRT.dispose(); outRT.dispose(); thumbRT = new THREE.WebGLRenderTarget(size, size, { type: HF, samples: 4 }); outRT = makeRT(size, size); }
  await ensurePreviewModel(matModel());
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 });
  const texs: THREE.Texture[] = [];
  // a procedural material: its tiles built small on the GPU
  // a Material Lab material: its Library pictures first (never a picture with gray stand-ins)
  const sd = (m as any).proc ? (procDef((m as any).proc) as any) : null;
  if (sd?.stack) await Promise.all(stackUrls(sd.stack).map((u: string) => loadTex(u)));
  const pm = (m as any).proc ? procBuildNow({ id: (m as any).proc, params: {}, res: 0 }, 512) : null;
  if (pm) {
    const [rx, ry] = previewTiling(matModel());
    for (const r of Object.values(pm)) { r.texture.repeat.set(rx, ry); r.texture.wrapS = r.texture.wrapT = THREE.RepeatWrapping; }
    decodeSrgbMap(mat);
    mat.map = pm.color.texture; mat.normalMap = pm.normal.texture; mat.roughnessMap = pm.rough.texture; mat.metalnessMap = pm.metal.texture; mat.aoMap = pm.ao.texture;
  }
  const load = async (k: string, srgb = false) => (pm ? null : m.maps[k] ? (texs.push(await smallTex(api.libUrl(m.maps[k]), srgb)), texs[texs.length - 1]) : null);
  if (pm) {
    const kind = effectiveModel(matModel()); sphere.geometry = previewGeometry(kind); sphere.rotation.set(...previewRotation(kind)); aimPreviewCamera(thumbCam, kind, 3.9);
    sphere.material = mat; mat.needsUpdate = true;
    renderer.setRenderTarget(thumbRT); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(thumbScene!, thumbCam);
    tonePass.uniforms.uSrc.value = thumbRT.texture; pass(tonePass, outRT); renderer.setRenderTarget(null);
    const px = readRT(outRT, TS, TS); disposeMaps(pm); mat.dispose();
    return canvasBlob(pixelsToCanvas(px, TS, TS));
  }
  mat.map = await load('color', true); if (!mat.map) mat.color.set(0x9a9a9a);
  mat.normalMap = await load('normal'); if (mat.normalMap && m.normalFormat === 'dx') mat.normalScale.set(1, -1);
  const arm = await load('arm');
  if (arm) { mat.roughnessMap = arm; mat.metalnessMap = arm; mat.aoMap = arm; }
  else {
    mat.roughnessMap = await load('rough'); if (!mat.roughnessMap) mat.roughness = m.maps.gloss ? 0.4 : 0.6;
    mat.metalnessMap = await load('metal'); if (!mat.metalnessMap) mat.metalness = 0;
    mat.aoMap = await load('ao');
  }
  const kind = effectiveModel(matModel()); sphere.geometry = previewGeometry(kind); sphere.rotation.set(...previewRotation(kind)); aimPreviewCamera(thumbCam, kind, 3.9);
  sphere.material = mat;
  renderer.setRenderTarget(thumbRT); renderer.setClearColor(0x000000, 0); renderer.clear();
  renderer.render(thumbScene!, thumbCam);
  tonePass.uniforms.uSrc.value = thumbRT.texture; pass(tonePass, outRT);
  renderer.setRenderTarget(null);
  const px = readRT(outRT, TS, TS);
  for (const t of texs) { t.dispose(); (t.image as any)?.close?.(); }
  mat.dispose();
  return canvasBlob(pixelsToCanvas(px, TS, TS));
}

