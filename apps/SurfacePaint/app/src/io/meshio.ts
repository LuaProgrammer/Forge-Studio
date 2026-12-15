import { SNAP } from './snapshots';
import { extReset } from '../core/projext';
import { BRAND } from '../brand';
// Opening meshes (from a path on disk via the server, or a dropped file) and live-reloading Blender exports.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { S } from '../core/state';
import { variantsFromJSON } from '../layers/variants';
import { M, MeshData, meshDataFromObject, setModel, renderMask, checkHealth, soupGeometry, uvSignature, assignSets, SplitMode, SPLIT_LABEL } from '../core/model';
import { TS, TexSet, clearSets, buildSets, forEachSet, setRecords, switchSet } from '../layers/sets';
import { disposeGpu, subsetMesh, modelMesh, uvMesh, depthMesh, wireMesh, requestRender } from '../core/core';
import { facesGeometry } from '../painting/stroke';
import { matSolidUV } from '../gl/shaders';
import { newFolder, newMask, newEffect, cloneLayer, copyInto, commitParamEdit } from '../layers/layers';
import { Layer, FolderLayer } from '../core/state';
import { renderAllPaths } from '../paths/paths';
import { smartUnwrap } from '../baking/unwrap';
import { RES, allocResolution, markAll } from '../core/core';
import { newFillLayer, newPaintLayer, disposeLayer, syncLayerTextures } from '../layers/layers';
import { invalidateAllSources } from '../layers/masks';
import { allLayers } from '../core/state';
import { meshMaps, updateAOPreview } from '../core/core';
import { clearHistory } from '../core/history';
import { renderUV, makeRT, canvasBlob } from '../gl/gpu';
import { matTransfer } from '../gl/shaders';
import { embedBlobs } from '../core/textures';
import { api, isOnline } from './api';
import { bus, randKey } from '../util';
import { toast } from '../ui/toast';
import { resetCameraAngle } from '../viewport/viewport';

export const MESH_EXT = ['glb', 'gltf', 'obj', 'fbx'];
const extOf = (n: string) => n.split('.').pop()!.toLowerCase();
const dirOf = (p: string) => p.replace(/[\\/][^\\/]*$/, '') + (p.includes('\\') ? '\\' : '/');
const baseName = (p: string) => p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '');

export async function parseMesh(name: string, data: ArrayBuffer, resourcePath = '', manager?: THREE.LoadingManager): Promise<MeshData> {
  const ext = extOf(name);
  let root: THREE.Object3D; let fmt = ext;
  if (ext === 'glb' || ext === 'gltf') {
    const payload = ext === 'glb' ? data : new TextDecoder().decode(data);
    const gltf: any = await new Promise((res, rej) => new GLTFLoader(manager).parse(payload as any, resourcePath, res, rej));
    root = gltf.scene; fmt = 'gltf';
  } else if (ext === 'obj') {
    const text = new TextDecoder().decode(data);
    root = new OBJLoader().parse(text);
    // OBJLoader gives faceted normals when the file has none; drop them so smooth ones are built
    if (!/^vn\s/m.test(text)) root.traverse((o: any) => { if (o.isMesh) o.geometry.deleteAttribute('normal'); });
  }
  else if (ext === 'fbx') root = new FBXLoader(manager).parse(data, resourcePath);
  else throw new Error('Unsupported mesh format .' + ext);
  const md = meshDataFromObject(root, fmt);
  md.name = baseName(name);
  return md;
}

export async function loadMeshFromPath(path: string): Promise<MeshData> {
  const r = await fetch(api.modelUrl(path));
  if (!r.ok) { let m = r.statusText; try { m = (await r.json()).error; } catch { /* */ } throw new Error(m); }
  const md = await parseMesh(path, await r.arrayBuffer(), api.modelResUrl(dirOf(path)));
  md.sourcePath = path;
  try { const st = await api.modelStat(path); md.sourceMtime = st.mtime; } catch { /* */ }
  return md;
}

async function ensureUVs(md: MeshData) {
  if (md.missingUV > 0 && md.missingUV === md.meshes) {
    const r = await smartUnwrap(md.pos, RES); md.uv = r.uv; md.uvGenerated = true; md.uvMethod = r.method;
    return true;
  }
  return false;
}

/** Start a new project on a mesh: one texture set per material, default layers, fresh history. */
/** New project settings beyond the mesh (the New project window's advanced settings). */
export interface NewProjectOpts {
  res?: number; keepDisplay?: boolean; split?: SplitMode;
  /** What each texture set starts with: a base fill and a paint layer (default), only a paint layer, or nothing. */
  start?: 'base' | 'paint' | 'empty'; baseColor?: string; baseRough?: number; baseMetal?: number;
  /** Bring textures the file carries in as a fill layer (default on). */
  importTextures?: boolean;
}
export async function newProjectFromMesh(md: MeshData, opts: NewProjectOpts = {}) {
  SNAP.list = []; bus.emit('snapshots');   // a new project starts without snapshots
  extReset();
  clearHistory(); clearSets(); (S as any).palette = []; (S as any).cameras = []; bus.emit('cameras'); variantsFromJSON(null);   // a new project: no project palette, no variants
  if (opts.res && opts.res !== RES) allocResolution(opts.res);
  const wantVcol = opts.split === 'vcolor';
  assignSets(md, opts.split || 'material');
  if (wantVcol && md.split !== 'vcolor') toast(`${md.name} has no vertex colors, so it got one texture set per material. In Blender, paint Color Attributes and tick Colors when exporting (OBJ: “Color Attributes”, glTF: “Vertex Colors”).`, 'bad', undefined, 10000);
  const unwrapped = await ensureUVs(md);
  setModel(md);
  buildSets(md);
  S.target = 'content'; S.effect = null;
  await forEachSet(async (t, i) => {
    const start = opts.start || 'base';
    if (start === 'base') {
      const base = newFillLayer('Base material');
      base.fill.ch.color.v = opts.baseColor || '#9a9ca1'; base.fill.ch.rough.v = opts.baseRough ?? 0.55; base.fill.ch.metal.v = opts.baseMetal ?? 0;
      S.layers.push(base);
    }
    if (start !== 'empty') { const paint = newPaintLayer('Paint 1'); S.layers.push(paint); S.active = paint.id; } else S.active = null;
    if (i === 0 && md.material && TS.sets.length === 1 && opts.importTextures !== false) await importModelTextures(md);
    void t;
  });
  updateAOPreview(0); const hh = checkHealth();
  S.name = md.name || 'Untitled'; S.projectName = null; S.projectPath = null; S.dirty = false; S.lastSaved = 0;
  syncLayerTextures();
  markAll(); resetCameraAngle();
  bus.emit('project'); bus.emit('layers'); bus.emit('texset');
  if (unwrapped) toast(`${md.name} had no UVs, so ${BRAND.name} generated them (${md.uvMethod}). Export the mesh with your maps so Roblox gets the same UVs.`, '', undefined, 9000);
  if (TS.sets.length > 1) toast(`${md.name}: ${TS.sets.length} texture sets (${md.split === 'vcolor' ? 'one per vertex color' : 'one per material'}): ${TS.sets.map((t) => t.name).join(', ')}. Switch between them in the Texture set list.`, 'ok', undefined, 8000);
  else if (md.split === 'whole' && (md.partMat ? new Set(md.partMat).size > 1 : false)) toast(`${md.name} is textured as a whole. Parts whose UVs overlap will share paint; use Texture sets › Split by to separate them.`, '', undefined, 8000);
  return hh;
}

/** Bring the textures an imported model already carries in as a fill layer. */
async function importModelTextures(md: MeshData) {
  const m: any = md.material; if (!m) return;
  const take = async (tex: THREE.Texture | null | undefined) => {
    const img: any = tex && tex.image; if (!img || !(img.width > 0)) return null;
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const key = randKey(); embedBlobs.set(key, await canvasBlob(c));
    return { url: URL.createObjectURL(embedBlobs.get(key)!), embedKey: key };
  };
  const maps: any = {};
  const color = await take(m.map); if (color) maps.color = color;
  const nrm = await take(m.normalMap); if (nrm) maps.normal = nrm;
  const rough = await take(m.roughnessMap); if (rough) maps.arm = rough; // glTF packs roughness (G) + metal (B)
  const em = await take(m.emissiveMap); if (em) maps.emissive = em;
  if (!Object.keys(maps).length) return;
  const L = newFillLayer('Imported textures');
  L.mat = { kind: 'image', name: 'Imported textures', maps, normalFormat: 'gl' };
  L.fill.projection = 'uv'; L.fill.adj.ao = 0;
  L.fill.ch.color.on = !!maps.color; L.fill.ch.normal.on = !!maps.normal; L.fill.ch.rough.on = !!maps.arm; L.fill.ch.metal.on = !!maps.arm;
  L.fill.ch.emis.on = !!maps.emissive; L.fill.ch.height.on = false;
  L.fillDirty = true;
  S.layers.splice(S.layers[0]?.name === 'Base material' ? 1 : 0, 0, L);
  toast('Imported the model’s textures into a fill layer');
}

export async function openMeshPath(path: string, opts: NewProjectOpts = {}) {
  const md = await loadMeshFromPath(path);
  await newProjectFromMesh(md, opts);
  api.recentModel(path).catch(() => {});
  return md;
}
export async function openMeshFile(file: File, opts: NewProjectOpts = {}) { return openMeshFiles([file], opts); }

/** Parse a mesh from browser files. A .gltf can come with its .bin and textures; they are matched by file name. */
export async function meshFromFiles(files: File[]): Promise<MeshData> {
  const main = files.find((f) => extOf(f.name) === 'gltf') || files.find((f) => MESH_EXT.includes(extOf(f.name)));
  if (!main) throw new Error('No mesh file (.fbx, .obj, .glb or .gltf) among the files');
  const urls = new Map<string, string>();
  for (const f of files) if (f !== main) urls.set(f.name.toLowerCase(), URL.createObjectURL(f));
  const manager = new THREE.LoadingManager();
  const missing: string[] = [];
  manager.setURLModifier((url) => {
    if (/^(blob:|data:)/.test(url)) return url;
    const nm = decodeURIComponent(url.split(/[?#]/)[0]).split(/[\\/]/).pop()!.toLowerCase();
    const u = urls.get(nm); if (!u && !missing.includes(nm)) missing.push(nm);
    return u || url;
  });
  try {
    const md = await parseMesh(main.name, await main.arrayBuffer(), '', manager);
    md.sourcePath = null;
    if (missing.length) toast(`Missing next to ${main.name}: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}. Select them together with the .gltf.`, 'bad', undefined, 8000);
    return md;
  } finally { setTimeout(() => urls.forEach((u) => URL.revokeObjectURL(u)), 30000); }
}
export async function openMeshFiles(files: File[], opts: NewProjectOpts = {}) {
  const md = await meshFromFiles(files);
  await newProjectFromMesh(md, opts);
  return md;
}

// ---------------------------------------------------------------- live reload
let watching = false; let lastSeen: { mtime: number; size: number } | null = null; let reloading = false;
export function startWatcher() {
  if (watching) return; watching = true;
  setInterval(async () => {
    const md = M.model;
    if (!md || !md.sourcePath || reloading || document.visibilityState !== 'visible' || !isOnline()) return;
    try {
      const st = await api.modelStat(md.sourcePath);
      if (!st.exists || !st.mtime) return;
      if (md.sourceMtime && st.mtime > md.sourceMtime + 0.001) {
        // wait until the file stops changing (Blender writes in chunks)
        if (!lastSeen || lastSeen.mtime !== st.mtime || lastSeen.size !== st.size) { lastSeen = { mtime: st.mtime, size: st.size! }; return; }
        lastSeen = null; await reloadMesh(st.mtime);
      }
    } catch { /* server offline: try later */ }
  }, 1200);
}

export async function reloadMesh(mtime?: number) {
  const old = M.model; if (!old || !old.sourcePath) return;
  reloading = true;
  try {
    const md = await loadMeshFromPath(old.sourcePath);
    if (mtime) md.sourceMtime = mtime;
    assignSets(md, old.split || 'material');
    let note = '';
    if (md.missingUV > 0 && md.missingUV === md.meshes) {
      if (old.uvGenerated && md.pos.length === old.pos.length) { md.uv = old.uv; md.uvGenerated = true; md.uvMethod = old.uvMethod; note = `Kept the UVs ${BRAND.name} generated earlier.`; }
      else { await ensureUVs(md); note = 'The mesh has no UVs, so new ones were generated; paint may have moved.'; }
    }
    const sameUV = uvSignature(md.uv) === uvSignature(old.uv);
    const sameTris = md.pos.length === old.pos.length;
    const sameSets = (md.setNames || []).join('|') === (old.setNames || []).join('|');
    if (!sameUV && sameTris && sameSets) await forEachSet(() => transferLayers(old.uv, md));
    else if (!sameUV) note = note || `Triangle count changed (${old.pos.length / 9} → ${md.pos.length / 9}). Paint stays where the new UVs put it.`;
    md.name = old.name;
    const keep = new Map(TS.sets.map((t) => [t.name, t] as [string, typeof t]));
    const cur = TS.sets[TS.cur]?.name;
    setModel(md); buildSets(md, keep);
    await forEachSet((t) => {
      if (!t.layers.length) { const base = newFillLayer('Base material'); const paint = newPaintLayer('Paint 1'); S.layers.push(base, paint); S.active = paint.id; }
      for (const L of allLayers()) if (L.type === 'fill') L.fillDirty = true;
      invalidateAllSources(allLayers()); renderAllPaths(); markAll();
    });
    const ci = TS.sets.findIndex((t) => t.name === cur); if (ci > 0) { const { switchSet } = await import('../layers/sets'); switchSet(ci); }
    checkHealth(); markAll(); S.dirty = true;
    bus.emit('project'); bus.emit('layers');
    if (!sameSets) note = (note ? note + ' ' : '') + 'The materials changed, so the texture sets were updated.';
    toast('Mesh updated from ' + baseName(old.sourcePath) + (note ? '. ' + note : ''), note ? '' : 'ok', undefined, note ? 8000 : 3000);
  } catch (e: any) {
    toast('Could not reload the mesh: ' + e.message, 'bad');
  } finally { reloading = false; }
}

/** Move every layer's pixels from the old UV layout to a new one (same triangles, different UVs). */
export function transferLayers(oldUV: Float32Array, md: MeshData) {
  // only the active texture set's triangles (sets are contiguous ranges)
  const r = TS.sets[TS.cur]?.range || { start: 0, count: md.pos.length / 9 };
  const sl = (a: Float32Array, w: number) => a.slice(r.start * w, (r.start + r.count) * w);
  const tg = soupGeometry({ pos: sl(md.pos, 9), nrm: sl(md.nrm, 9), uv: sl(md.uv, 6) }); tg.setAttribute('uvOld', new THREE.BufferAttribute(sl(oldUV, 6), 2));
  const tm = new THREE.Mesh(tg, matTransfer); tm.frustumCulled = false;
  const move = (rt: any) => { const nu = makeRT(RES, RES, { type: rt.texture.type }); matTransfer.uniforms.uSrc.value = rt.texture; renderUV(matTransfer, nu, tm); return nu; };
  const moveAll = (holder: any) => { for (const k in holder) { const r = holder[k]; if (r) { holder[k] = move(r); r.dispose(); } } };
  for (const L of allLayers()) { if (L.type === 'paint') moveAll(L.rt); for (const e of L.mask?.effects || []) moveAll(e.rts); }
  for (const k of Object.keys(meshMaps)) { const r = (meshMaps as any)[k]; (meshMaps as any)[k] = undefined; r?.dispose(); delete (meshMaps as any)[k]; } // UVs changed: re-bake
  tg.dispose();
}

/** Regenerate UVs for the current mesh, keeping paint. */
export async function regenerateUVs() {
  const md = M.model; if (!md) return;
  const r = await smartUnwrap(md.pos, RES);
  const oldUV = md.uv;
  const nmd: MeshData = { ...md, uv: r.uv, uvGenerated: true, uvMethod: r.method, geometry: undefined, adj: null, health: undefined };
  await forEachSet(() => transferLayers(oldUV, nmd)); clearHistory();
  const keep = new Map(TS.sets.map((t) => [t.name, t] as [string, typeof t]));
  setModel(nmd); buildSets(nmd, keep);
  await forEachSet(() => { for (const L of allLayers()) if (L.type === 'fill') L.fillDirty = true; invalidateAllSources(allLayers()); renderAllPaths(); markAll(); });
  const hh = checkHealth(); markAll(); S.dirty = true; bus.emit('project'); bus.emit('layers');
  return { charts: r.charts, method: r.method, health: hh };
}

// ---------------------------------------------------------------- re-split texture sets
/** How many texture sets each split would give (for menus). */
export function splitCounts(md: MeshData) {
  const mats = new Set(md.partMat || []).size || 1;
  let vc = 0; if (md.tcol) { const s = new Set<number>(); for (let t = 0; t < md.tcol.length; t += 3) { s.add((md.tcol[t] << 16) | (md.tcol[t + 1] << 8) | md.tcol[t + 2]); if (s.size > 24) break; } vc = Math.min(24, s.size); }
  return { material: mats, vcolor: vc, whole: 1 } as Record<SplitMode, number>;
}
/**
 * Cut the mesh into texture sets a different way, keeping the work. Each new set takes the layers of the old
 * set(s) its triangles came from: one source moves (or copies) its stack; several sources become one folder
 * each, masked to their triangles. Mesh maps carry over when a set comes from a single old set.
 */
export async function resplitSets(mode: SplitMode) {
  const md = M.model; if (!md || (md.split || 'material') === mode) return;
  if (mode === 'vcolor' && !md.tcol) { toast('This mesh has no vertex colors. Paint Color Attributes in Blender and export them with the mesh.', 'bad', undefined, 8000); return; }
  commitParamEdit();
  const old = setRecords().slice(); const oldCur = TS.cur;
  const oldSetOf = md.setOf ? md.setOf.slice() : new Uint16Array(md.pos.length / 9);
  const order = assignSets(md, mode);
  const T = md.pos.length / 9; const from = new Uint16Array(T);
  for (let t = 0; t < T; t++) from[t] = oldSetOf[order ? order[t] : t];
  const nNew = md.setNames!.length;
  const contrib = Array.from({ length: nNew }, () => new Map<number, number>());
  for (let t = 0; t < T; t++) { const m = contrib[md.setOf![t]]; m.set(from[t], (m.get(from[t]) || 0) + 1); }
  setModel(md);
  buildSets(md, new Map<string, TexSet>());
  const used = new Set<number>();
  const take = (i: number): Layer[] => { if (!used.has(i)) { used.add(i); return old[i].layers; } return old[i].layers.map(cloneLayer); };
  const geo = md.geometry!;
  for (let j = 0; j < nNew; j++) {
    switchSet(j, true);
    const t = TS.sets[j]; const src = [...contrib[j].entries()].sort((a, b) => b[1] - a[1]);
    if (src.length === 1) {
      const i = src[0][0]; S.layers.push(...take(i));
      t.description = old[i].description;
      if (contrib[j].get(i) === (old[i].range.count)) for (const [k, rt] of Object.entries(old[i].meshMaps)) if (rt) { const nu = makeRT(rt.width, rt.height, { type: rt.texture.type }); copyInto(rt, nu); (t.meshMaps as any)[k] = nu; (meshMaps as any)[k] = nu; }
    } else {
      // folders bottom to top, biggest source at the bottom; each masked to its own triangles
      for (const [i] of src) {
        const F = newFolder(old[i].name) as FolderLayer; F.open = false; F.children = take(i);
        F.mask = newMask(0); const e = newEffect('paint'); e.name = 'Triangles from ' + old[i].name; F.mask.effects.push(e);
        const faces: number[] = []; const r = t.range; for (let f = r.start; f < r.start + r.count; f++) if (from[f] === i) faces.push(f);
        subsetMesh.geometry.dispose(); subsetMesh.geometry = facesGeometry(faces);
        matSolidUV.uniforms.uV.value = 1; renderUV(matSolidUV, e.rts.m!, subsetMesh, true);
        S.layers.push(F);
      }
    }
    S.active = S.layers.length ? S.layers[S.layers.length - 1].id : null; S.target = 'content'; S.effect = null;
    if (!S.layers.length) { const base = newFillLayer('Base material'); const paint = newPaintLayer('Paint 1'); S.layers.push(base, paint); S.active = paint.id; }
  }
  void geo;
  // free what the old sets held
  for (let i = 0; i < old.length; i++) {
    const o = old[i];
    if (!used.has(i)) for (const L of o.layers) disposeLayer(L);
    for (const rt of Object.values(o.meshMaps)) rt?.dispose();
    disposeGpu(o.G); o.uvGeo.dispose(); o.display.mat.dispose();
  }
  await forEachSet(() => { for (const L of allLayers()) if (L.type === 'fill') L.fillDirty = true; invalidateAllSources(allLayers()); renderAllPaths(); markAll(); });
  // land on the set holding most of the old active set
  let best = 0, bc = -1; contrib.forEach((m, j) => { const c = m.get(oldCur) || 0; if (c > bc) { bc = c; best = j; } });
  switchSet(best, true);
  clearHistory(); checkHealth(); markAll(); S.dirty = true;
  bus.emit('project'); bus.emit('layers'); bus.emit('texset'); bus.emit('texset-switch'); bus.emit('mesh-maps');
  const missingMaps = TS.sets.some((x) => !Object.keys(x.meshMaps).length) && old.some((x) => Object.keys(x.meshMaps).length);
  toast(`Texture sets: ${SPLIT_LABEL[mode].toLowerCase()} (${TS.sets.length}). Your layers came along${TS.sets.some((x) => x.layers.some((L) => L.type === 'folder' && L.mask?.effects[0]?.name.startsWith('Triangles from'))) ? '; sets made from several old ones have a folder per old set' : ''}.${missingMaps ? ' Bake mesh maps again for the new sets.' : ''} Undo history was cleared.`, 'ok', undefined, 9000);
}

/** Close the project and free what it holds on the GPU (layers, undo history, mesh maps, the mesh): for switching to
 *  Material Lab, so only one workspace is loaded at a time. Unsaved changes should be dealt with first. */
export function closeProject() {
  if (!M.model) return;
  extReset();
  clearHistory(); clearSets();
  const old = modelMesh.geometry; const empty = new THREE.BufferGeometry();
  modelMesh.geometry = empty; uvMesh.geometry = empty; depthMesh.geometry = empty; wireMesh.geometry = empty;
  if ((old as any).boundsTree) (old as any).disposeBoundsTree(); old.dispose();
  M.model = null; S.layers = []; S.active = null;
  S.name = 'Untitled'; (S as any).projectName = null; (S as any).projectPath = null; S.dirty = false;
  bus.emit('model', null); bus.emit('project'); bus.emit('layers'); bus.emit('texset'); requestRender();
}
