import { brushMaterialOf } from '../painting/layerbrush';
import { PREFS } from '../core/prefs';
import { snapshotsToZip, snapshotsFromZip } from './snapshots';
import { extSave, extLoad } from '../core/projext';
import { BRAND } from '../brand';
// Project files (.sfp = zip): save/open through the server, autosave and crash recovery.
import { warmGenerators, invalidateMeshMapEffects } from '../layers/masks';
import JSZip from 'jszip';
import * as THREE from 'three';
import { Decal, decalJSON, decalFromJSON } from '../decals/decals';
import { variantsJSON, variantsFromJSON } from '../layers/variants';
import { S0, S, CH, Ch, Layer, MaterialSource, MapKey, MeshMap, allLayers, appBusy, ASIDE , liveHooks } from '../core/state';
import { RES, allocResolution, layerRT, markAll, meshMaps, updateAOPreview } from '../core/core';
import { M, MeshData, setModel, renderMask, checkHealth } from '../core/model';
import { newPaintLayer, newFillLayer, newFolder, newMask, newEffect, disposeLayer, defaultFill, layerPictures, syncLayerTextures, commitParamEdit, newUid, normalizeLayer } from '../layers/layers';
import { clearHistory } from '../core/history';
import { makeRT, pass, readRT, pixelsToCanvas, pixelsBlob, canvasBlob, imageTexture, disposeImageTexture, HF } from '../gl/gpu';
import { matCopy } from '../gl/shaders';
import { embedBlobs } from '../core/textures';
import { live } from '../painting/stroke';
import { api, isOnline } from './api';
import { library, findMaterial, migrateLibId, migrateLibRel } from './library';
import { bus } from '../util';
import { renderAllPaths, pathJSON, pathFromJSON } from '../paths/paths';
import { getTex, loadTex } from '../core/textures';
import { TS, forEachSet, clearSets, buildSets, switchSet, applySetMaterials, setRecords, resizeActiveGpu } from '../layers/sets';
import { toast } from '../ui/toast';
import { applyDisplay, setEnvironment, updateSymPlane } from '../viewport/viewport';
import { cameraPresets, setCameraPresets } from '../viewport/campresets';
import { noteRecent, projectsPath } from './recents';
import { procMaterial } from '../proc/procmat';
import { busy } from '../ui/progress';

const FORMAT = 4;

function copyMode(src: THREE.Texture, dst: THREE.WebGLRenderTarget, mode: number) {
  const u = matCopy.uniforms; u.uSrc.value = src; u.uFlipV.value = 0; u.uLin.value = 0; u.uMode.value = mode; u.uChan.value = 0; pass(matCopy, dst);
}
// Saving encodes several layers at once (the server uses every core; the browser's encoder runs off the main
// thread): the pixels are read one after the other, and up to ENC of them are being encoded at any time.
const ENC = 3; let encBusy = 0; const encWait: (() => void)[] = [];
const encSlot = async () => { if (encBusy >= ENC) await new Promise<void>((r) => encWait.push(r)); encBusy++; };
const encDone = () => { encBusy--; encWait.shift()?.(); };
/** The PNG of a layer texture, as a promise the zip waits for; resolves once its pixels are read (so the next layer
 *  can be read while this one is encoded). */
async function rtPng(rt: THREE.WebGLRenderTarget, packHeight: boolean, tmpCache: Map<number, THREE.WebGLRenderTarget>): Promise<{ data: Promise<Blob> }> {
  await encSlot();
  let data: Promise<Blob>;
  try { data = rtPngNow(rt, packHeight, tmpCache); } catch (e) { encDone(); throw e; }
  data.then(encDone, encDone);
  return { data };
}
function rtPngNow(rt: THREE.WebGLRenderTarget, packHeight: boolean, tmpCache: Map<number, THREE.WebGLRenderTarget>) {
  const w = rt.width; let src = rt;
  const tmp = () => { let t = tmpCache.get(w); if (!t) { t = makeRT(w, w); tmpCache.set(w, t); } return t; };
  if (packHeight) { src = tmp(); copyMode(rt.texture, src, 2); } // 16-bit packed into two bytes
  else if (rt.texture.type !== THREE.UnsignedByteType) { src = tmp(); copyMode(rt.texture, src, 0); } // half float → 8 bit
  return pixelsBlob(readRT(src, w, w), w, w);
}

/** `snapshots: false`: without the project's snapshots (a snapshot itself, which must not hold the others). */
export async function buildProjectZip(o: { snapshots?: boolean } = {}): Promise<Blob> {
  liveHooks.settle();
  const md = M.model; if (!md) throw new Error('No mesh loaded');
  commitParamEdit();
  const zip = new JSZip(); const tmp = new Map<number, THREE.WebGLRenderTarget>();
  const embeds = new Set<string>(); let n = 0;
  // a path's alpha and channel pictures from the PC go inside the project (their blob url means nothing next time)
  const pathOut = (ps: any) => {
    const o: any = pathJSON(ps);
    for (const img of [o.alpha, ...Object.values(o.maps || {})] as any[]) { if (!img) continue; if (img.embedKey) { embeds.add(img.embedKey); delete img.url; } }
    return o;
  };
  const ser = async (L: Layer): Promise<any> => {
    const i = n++;
    const meta: any = { id: L.id, name: L.name, type: L.type, visible: L.visible, chb: L.chb, cho: L.cho, files: {}, link: (L as any).link || undefined, anchor: L.anchor || undefined, anchorName: (L as any).anchorName || undefined, geo: L.geo || undefined, cfx: (L as any).cfx?.length ? (L as any).cfx : undefined, tone: (L as any).tone || undefined, xf: (L as any).xf || undefined, tag: (L as any).tag || undefined };
    if (L.type === 'fill') {
      // channel pictures from the PC are saved inside the project (their blob url means nothing next time)
      meta.fill = { ...L.fill, ch: Object.fromEntries(Object.entries(L.fill.ch).map(([k, c]) => {
        if (!c.img?.embedKey) return [k, c];
        embeds.add(c.img.embedKey); const { url: _u, ...img } = c.img; return [k, { ...c, img }];
      })) };
      if (L.mat) {
        meta.mat = { kind: L.mat.kind, id: L.mat.id, name: L.mat.name, normalFormat: L.mat.normalFormat, source: L.mat.source, maps: {} };
        if (L.mat.proc) meta.mat.proc = JSON.parse(JSON.stringify(L.mat.proc));   // a procedural material: its settings (the tiles are built again)
        if (!L.mat.proc) for (const [k, ref] of Object.entries(L.mat.maps)) { if (!ref) continue; meta.mat.maps[k] = ref.embedKey ? { embed: ref.embedKey } : { rel: ref.rel }; if (ref.embedKey) embeds.add(ref.embedKey); }
      }
    }
    if (L.type === 'paint') for (const k in L.rt) { const file = `layers/${i}_${k}.png`; zip.file(file, (await rtPng(L.rt[k as keyof typeof L.rt]!, k === 'height', tmp)).data); meta.files[k] = file; }
    if (L.type === 'paint' && L.paths?.length) meta.paths = L.paths.map(pathOut);
    const decOut = (d: Decal) => {
      const o: any = decalJSON(d); o.src = { ...d.src };
      if (d.src.embedKey) { embeds.add(d.src.embedKey); delete o.src.url; } else if (d.src.rel) delete o.src.url;
      // channel maps: Library pictures by path, pictures from the PC inside the project
      if (d.mapsBy) { o.mapsBy = {}; for (const [kind, maps] of Object.entries(d.mapsBy)) { if (!maps) continue; const out: any = o.mapsBy[kind] = {};
        for (const [k, m] of Object.entries(maps)) { if (!m) continue; const { url, ...rest } = m; out[k] = m.embedKey || m.rel ? rest : m; if (m.embedKey) embeds.add(m.embedKey); void url; } } }
      return o;
    };
    const decs = L.type === 'paint' ? ((L as any).decals as Decal[] | undefined) : undefined;
    if (decs?.length) meta.decals = decs.map(decOut);
    if (L.type === 'paint' && !(L as any).decalLayer) { const bc = brushMaterialOf(L); if (bc) meta.brushCh = bc; }
    if ((L as any).decalLayer) meta.decalLayer = true; if ((L as any).decalSub) meta.decalSub = true; if ((L as any).fxDecal === false) meta.fxDecal = false;
    if (L.type === 'folder') { meta.open = L.open; meta.passthrough = L.passthrough; meta.children = []; for (const C of L.children) meta.children.push(await ser(C)); }
    if (L.mask) {
      meta.mask = { enabled: L.mask.enabled, base: L.mask.base, invert: !!L.mask.invert, effects: [] };
      for (const [j, e] of L.mask.effects.entries()) {
        const em: any = { id: e.id, type: e.type, name: e.name, visible: e.visible, opacity: e.opacity, blend: e.blend, p: e.p, paths: (e as any).paths?.length ? (e as any).paths.map(pathOut) : undefined, decals: (e as any).decals?.length ? (e as any).decals.map(decOut) : undefined };
        if (e.rts.m) { em.file = `layers/${i}_mask_${j}.png`; zip.file(em.file, (await rtPng(e.rts.m, false, tmp)).data); }
        meta.mask.effects.push(em);
      }
    }
    return meta;
  };
  // one entry per texture set
  const sets: any[] = [];
  // read each set's record directly: no switching, so autosave never disturbs what you are doing
  const recs = setRecords().map((t) => ({ t, layers: [...t.layers], maps: { ...t.meshMaps }, active: t.active }));
  for (const [si, r] of recs.entries()) {
    const layers: any[] = []; for (const L of r.layers) if (!(L as any).quick) layers.push(await ser(L));   // (not the quick mask)
    const maps: Record<string, string> = {};
    for (const [k, rt] of Object.entries(r.maps)) { if (!rt) continue; const f = `meshmaps/${si}_${k}.png`; zip.file(f, (await rtPng(rt, k === 'height', tmp)).data); maps[k] = f; }
    sets.push({ name: r.t.name, description: r.t.description, visible: r.t.visible, res: r.t.res || RES, active: r.active, layers, meshMaps: maps });
  }
  for (const t of tmp.values()) t.dispose();
  for (const key of embeds) { const b = embedBlobs.get(key); if (b) zip.file(`images/${key}`, b); }
  zip.file('mesh.bin', new Blob([md.pos, md.nrm, md.uv]));
  if (md.part) zip.file('parts.bin', new Blob([md.part]));
  if (md.setOf) zip.file('sets.bin', new Blob([md.setOf]));
  if (md.tcol) zip.file('vcol.bin', new Blob([md.tcol]));
  const doc = {
    app: 'SurfacePaint', format: FORMAT, name: S.name, res: RES, active: S.active,
    mesh: { pos: md.pos.length, nrm: md.nrm.length, uv: md.uv.length, uvGenerated: !!md.uvGenerated, uvMethod: md.uvMethod, meshes: md.meshes || 1, sourcePath: md.sourcePath || null, sourceMtime: md.sourceMtime || null, partNames: md.partNames || null, partMat: md.partMat || null, setNames: md.setNames || null, split: md.split || 'material' },
    sets, activeSet: TS.cur, disp: S.disp, sym: S.sym, palette: (S as any).palette || [], cameras: cameraPresets(), variants: variantsJSON(), exportSize: S.exportSize, bake: { ...S.bake, hp: S.bake.hp }, saved: new Date().toISOString(),
  };
  zip.file('project.json', JSON.stringify(doc, null, 1));
  if (o.snapshots !== false) snapshotsToZip(zip);
  extSave(zip);
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } });
}

export async function saveProject(...a: Parameters<typeof saveProject_>): ReturnType<typeof saveProject_> { return busy('Saving the project…', () => saveProject_(...a)) as any; }
async function saveProject_(name?: string) {
  if (!M.model) return;
  if (live.stroke) return;
  const target = name || S.projectName || S.name || 'Untitled';
  const blob = await buildProjectZip();
  if (!isOnline()) return downloadBlob(blob, target + '.sfp');
  // a project saved (or opened) somewhere you chose goes back to that file
  if (!name && S.projectPath) {
    try {
      const r = await api.saveProjectFile(S.projectPath, blob);
      S.projectName = r.name; S.dirty = false; S.lastSaved = Date.now();
      api.autosaveClean().catch(() => {}); bus.emit('saved'); toast('Saved to ' + r.path, 'ok'); void noteRecent(r.path, true); return;
    } catch (e: any) { toast('Could not save to ' + S.projectPath + ' (' + e.message + '). Use File › Save as.', 'bad', undefined, 8000); return; }
  }
  try {
    const r = await api.saveProject(target, blob); S.projectPath = null;
    S.projectName = r.name; S.dirty = false; S.lastSaved = Date.now();
    api.autosaveClean().catch(() => {});
    bus.emit('saved');
    toast('Saved to Projects\\' + r.name + '.sfp', 'ok');
    void noteRecent(r.path, true);
  } catch (e: any) {
    toast('Saving through the server failed (' + e.message + '). Downloading a copy instead.', 'bad');
    downloadBlob(blob, target + '.sfp');
  }
}
export function downloadBlob(blob: Blob, filename: string) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function loadInto(zip: JSZip, file: string, rt: THREE.WebGLRenderTarget, mode: number) {
  const f = zip.file(file); if (!f) return;
  const t = await imageTexture(await f.async('blob'), 8192);
  t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  copyMode(t, rt, mode); disposeImageTexture(t);
}

/** Material Lab files are .sfp files too (a zip with material.json instead of project.json): whatever opens a
 * project hands them to Material Lab (set by proc/matlab, which this file must not import). */
type MaterialOpener = (zip: JSZip, path: string | null, name: string) => Promise<void>;
let materialOpener: MaterialOpener | null = null;
export function setMaterialOpener(f: MaterialOpener) { materialOpener = f; }
/** Open it in Material Lab when it is a material file; false when it is a project. */
async function openIfMaterial(blob: Blob, path: string | null, name: string | null): Promise<boolean> {
  if (!materialOpener) return false;
  let zip: JSZip; try { zip = await JSZip.loadAsync(blob); } catch { return false; }
  if (!zip.file('material.json')) return false;
  await materialOpener(zip, path, name || (blob instanceof File ? blob.name.replace(/\.sfp$/i, '') : 'Material'));
  return true;
}
export async function openProjectBlob(...a: Parameters<typeof openProjectBlob_>): ReturnType<typeof openProjectBlob_> { return busy('Opening the project…', () => openProjectBlob_(...a)) as any; }
async function openProjectBlob_(blob: Blob, projectName: string | null) {
  if (await openIfMaterial(blob, null, projectName)) return;
  // Library thumbnails and other background work wait while the project opens
  appBusy.opening++;
  try { return await openProjectBlobNow(blob, projectName); } finally { appBusy.opening--; }
}
async function openProjectBlobNow(blob: Blob, projectName: string | null) {
  const zip = await JSZip.loadAsync(blob);
  const pj = zip.file('project.json'); if (!pj) throw new Error(`This file is not a ${BRAND.name} project.`);
  await snapshotsFromZip(zip);
  const doc = JSON.parse(await pj.async('string'));
  const bin = await zip.file('mesh.bin')!.async('arraybuffer');
  const P = doc.mesh.pos, N = doc.mesh.nrm, U = doc.mesh.uv;
  const md: MeshData = {
    name: doc.name, pos: new Float32Array(bin.slice(0, P * 4)), nrm: new Float32Array(bin.slice(P * 4, (P + N) * 4)), uv: new Float32Array(bin.slice((P + N) * 4, (P + N + U) * 4)),
    meshes: doc.mesh.meshes || 1, missingUV: 0, srcFormat: 'project', uvGenerated: doc.mesh.uvGenerated, uvMethod: doc.mesh.uvMethod,
    sourcePath: doc.mesh.sourcePath, sourceMtime: doc.mesh.sourceMtime, partNames: doc.mesh.partNames || undefined,
  };
  const pf = zip.file('parts.bin'); if (pf) md.part = new Uint16Array(await pf.async('arraybuffer'));
  md.partMat = doc.mesh.partMat || undefined;
  const vf = zip.file('vcol.bin'); if (vf) { md.tcol = new Uint8Array(await vf.async('arraybuffer')); md.hasVcol = true; }
  md.split = doc.mesh.split || 'material';
  const sf = zip.file('sets.bin');
  if (sf && doc.mesh.setNames) { md.setOf = new Uint16Array(await sf.async('arraybuffer')); md.setNames = doc.mesh.setNames; }
  else { md.setOf = new Uint16Array(md.pos.length / 9); md.setNames = [doc.texset?.name || doc.name || 'Main']; }
  clearHistory(); clearSets();
  if (doc.res !== RES) allocResolution(doc.res);
  setModel(md); buildSets(md);
  await extLoad(zip);
  const missing: string[] = [];
  const perCh = (v: number) => Object.fromEntries(CH.map((c) => [c, v])) as Record<Ch, number>;
  const pathsIn = async (arr: any[]) => {
    const out = [];
    for (const o of arr) {
      for (const img of [o.alpha, ...Object.values(o.maps || {})] as any[]) {
        if (!img) continue;
        if (img.embedKey) { const f = zip.file(`images/${img.embedKey}`); if (f) { const b = await f.async('blob'); embedBlobs.set(img.embedKey, b); img.url = URL.createObjectURL(b); } else missing.push(img.name || 'a path picture'); }
        else if (img.rel && !img.url) img.url = api.libUrl(img.rel);
      }
      if (o.alpha && !o.alpha.url) o.alpha = null;
      for (const [k, m] of Object.entries(o.maps || {})) if (!(m as any)?.url) delete o.maps[k];
      out.push(pathFromJSON(o));
    }
    return out;
  };
  const decIn = async (arr: any[]) => {
    const list: Decal[] = [];
    for (const o of arr) {
      const d = decalFromJSON(o);
      if (d.src.embedKey) { const f = zip.file(`images/${d.src.embedKey}`); if (f) { const b = await f.async('blob'); embedBlobs.set(d.src.embedKey, b); d.src.url = URL.createObjectURL(b); } else missing.push(d.name); }
      else if (d.src.rel) d.src.url = api.libUrl(d.src.rel);
      for (const maps of Object.values(d.mapsBy || {})) for (const [k, m] of Object.entries(maps || {})) {
        if (!m) continue;
        if (m.embedKey) { const f = zip.file(`images/${m.embedKey}`); if (f) { const b = await f.async('blob'); embedBlobs.set(m.embedKey, b); m.url = URL.createObjectURL(b); } else { missing.push(m.name); delete maps![k as Ch]; } }
        else if (m.rel) m.url = api.libUrl(m.rel);
      }
      list.push(d);
    }
    return list;
  };
  const de = async (meta: any): Promise<Layer> => {
    let L: Layer;
    // a decal or text layer saved briefly as a fill layer: back to a paint layer that holds the decal
    const fromFill = meta.type === 'fill' && !!meta.decalLayer;
    if (fromFill) { meta = { ...meta, type: 'paint', files: {}, fill: undefined }; if (meta.mask && !(meta.mask.effects || []).length) meta.mask = undefined; }
    if (meta.type === 'fill') {
      const F = newFillLayer(meta.name, { ...defaultFill(), ...meta.fill, ch: { ...defaultFill().ch, ...meta.fill?.ch }, adj: { ...defaultFill().adj, ...meta.fill?.adj } });
      if (meta.mat) F.mat = await restoreMaterial(meta.mat, zip, missing);
      for (const c of Object.values(F.fill.ch)) if (c.img?.embedKey) {
        const f = zip.file(`images/${c.img.embedKey}`);
        if (f) { const b = await f.async('blob'); embedBlobs.set(c.img.embedKey, b); c.img = { ...c.img, url: URL.createObjectURL(b) }; } else { missing.push(c.img.name); c.img = null; }
      }
      L = F;
    } else if (meta.type === 'folder') {
      const F = newFolder(meta.name); F.open = meta.open ?? true; F.passthrough = meta.passthrough ?? true;
      for (const c of meta.children || []) F.children.push(await de(c));
      L = F;
    } else {
      const Pl = newPaintLayer(meta.name);
      for (const k in meta.files || {}) { if (!(Pl.rt as any)[k]) (Pl.rt as any)[k] = layerRT(k); await loadInto(zip, meta.files[k], (Pl.rt as any)[k], k === 'height' ? 3 : 0); }
      if (meta.paths?.length) Pl.paths = await pathsIn(meta.paths);
      if (meta.decals?.length) (Pl as any).decals = await decIn(meta.decals);
      if (meta.brushCh) (Pl as any).brushCh = meta.brushCh;
      if (meta.decalLayer) (Pl as any).decalLayer = true; if (meta.decalSub) (Pl as any).decalSub = true; if (meta.fxDecal === false) (Pl as any).fxDecal = false;
      L = Pl;
    }
    L.visible = meta.visible ?? true; if (meta.link) (L as any).link = meta.link; if (meta.anchor) L.anchor = true; if (meta.anchorName) (L as any).anchorName = meta.anchorName; if (meta.geo) L.geo = { ...meta.geo }; if (meta.cfx) (L as any).cfx = meta.cfx; if (meta.tone) (L as any).tone = meta.tone; if (meta.xf) (L as any).xf = meta.xf; if (meta.tag) (L as any).tag = meta.tag; normalizeLayer(L);
    L.chb = meta.chb || perCh(meta.blend ?? 0); L.cho = meta.cho || perCh(meta.opacity ?? 1);
    if (meta.mask) {
      L.mask = newMask(fromFill && meta.mask.base === 0 ? 1 : meta.mask.base); L.mask.enabled = meta.mask.enabled ?? true; L.mask.invert = !!meta.mask.invert;
      for (const em of meta.mask.effects || []) {
        const e = newEffect(em.type, em.p); Object.assign(e, { name: em.name || '', visible: em.visible ?? true, opacity: em.opacity ?? 1, blend: em.blend ?? 0 });
        if (em.file && e.rts.m) await loadInto(zip, em.file, e.rts.m, 0);
        if (em.paths?.length) (e as any).paths = await pathsIn(em.paths);
        if (em.decals?.length) (e as any).decals = await decIn(em.decals);
        if (e.type === 'fill' && e.p.imageUrl && e.p.imageRel) e.p.imageUrl = api.libUrl(e.p.imageRel);
        L.mask.effects.push(e);
      }
      // older versions inverted a mask with an "Invert" filter on top: that is now the mask's single invert switch
      for (;;) {
        const top = L.mask.effects[L.mask.effects.length - 1];
        if (!top || top.type !== 'filter' || top.p.kind !== 'invert') break;
        L.mask.effects.pop(); if (top.visible) L.mask.invert = !L.mask.invert;
      }
    } else if (meta.type === 'fill' && (meta.hasMask || meta.gen?.type)) {
      // format 2: a painted mask plus one generator
      L.mask = newMask(0);
      if (meta.files?.mask) { const e = newEffect('paint'); e.name = 'Paint'; await loadInto(zip, meta.files.mask, e.rts.m!, 4); L.mask.effects.push(e); }
      else L.mask.base = 1;
      if (meta.gen?.type) L.mask.effects.push(newEffect('generator', { ...meta.gen, widen: 0 }));
    }
    L.thumbDirty = true;
    if (meta.id != null) idMap.set(meta.id, L.id);
    return L;
  };
  // layer ids are new after loading: masks that point at other layers (compare, anchor) follow them
  const idMap = new Map<number, number>();
  const remapRefs = () => { for (const L of allLayers()) for (const e of L.mask?.effects || []) {
    if ((e.type === 'compare' || e.type === 'anchor') && e.p.layer != null && idMap.has(e.p.layer)) e.p.layer = idMap.get(e.p.layer);
    if (e.type === 'generator' && e.p.anchor != null) e.p.anchor = idMap.get(e.p.anchor) ?? null;
  }
  // inherited colors point at their source layer
  for (const L of allLayers()) { const lk = L.type === 'fill' ? (L.fill.ch.color as any).link : null; if (lk && idMap.has(lk.from)) lk.from = idMap.get(lk.from); } };
  const docSets: any[] = doc.sets || [{ name: md.setNames![0], description: doc.texset?.description || '', layers: doc.layers, meshMaps: doc.meshMaps, active: doc.active }];
  // prepare every generator program the project uses at once (in parallel where the driver can), before drawing
  { const types: number[] = []; const walk = (ls: any[]) => { for (const m of ls || []) { for (const em of m.mask?.effects || []) if (em.type === 'generator' && em.p?.type != null) types.push(+em.p.type); if (m.gen?.type) types.push(+m.gen.type); walk(m.children); } };
    for (const ds of docSets) walk(ds.layers); await warmGenerators(types); }
  const allIds = new Map<number, number>();   // saved layer id → new, across every set (variants refer to layers by id)
  await forEachSet(async (t, si) => {
    const ds = docSets[si] || docSets.find((x) => x.name === t.name); if (!ds) return;
    t.description = ds.description || ''; t.visible = ds.visible ?? true;
    // a set saved at its own size gets working textures of that size before its layers are made
    if (ds.res && ds.res !== RES && [256, 512, 1024, 2048, 4096].includes(ds.res)) resizeActiveGpu(ds.res);
    for (const meta of ds.layers || []) S.layers.push(await de(meta));
    for (const [k, f] of Object.entries<string>(ds.meshMaps || {})) {
      const fz = zip.file(f); if (!fz) continue;
      const tx = await imageTexture(await fz.async('blob'), 8192);
      const rt = makeRT(tx.image.width, tx.image.width, { type: k === 'height' || k === 'normal' || k === 'bent' ? HF : THREE.UnsignedByteType });
      tx.generateMipmaps = false; tx.minFilter = THREE.LinearFilter; copyMode(tx, rt, k === 'height' ? 3 : 4); disposeImageTexture(tx);
      meshMaps[k as MeshMap] = rt;
    }
    // generators (edge wear, dirt…) read the mesh maps that just arrived: draw them again with those
    invalidateMeshMapEffects(allLayers());
    remapRefs();
    for (const [a, b] of idMap) allIds.set(a, b);
    const ids = allLayers(); const act = typeof ds.active === 'number' ? (idMap.get(ds.active) ?? null) : null; idMap.clear();
    S.active = act != null && ids.find((l) => l.id === act) ? act : (S.layers[S.layers.length - 1]?.id ?? null);
    S.target = 'content'; S.effect = null;
    // its pictures first: decals and paths can only be drawn while their own set is the active one
    syncLayerTextures(); await Promise.all([...layerPictures()].filter((u) => !u.startsWith('pmat:')).map((u) => loadTex(u)));
    renderAllPaths(); markAll();
  });
  if (doc.activeSet) switchSet(doc.activeSet, true);
  variantsFromJSON(doc.variants, allIds);
  applySetMaterials(); checkHealth();
  // the view order is a layout choice of yours, not part of a project
  // the view layout (2D / 3D, which side) is the app's, kept in Preferences: not taken from the project
  (S as any).palette = Array.isArray(doc.palette) ? doc.palette.filter((c: any) => typeof c === 'string') : []; bus.emit('palettes');
  setCameraPresets(doc.cameras);
  if (doc.disp) {
    const { swap: _s, viewMode: _m, ...rest } = doc.disp; void _s; void _m; Object.assign(S.disp, rest);
    // projects from before the new lighting kept the old, dim defaults: give them the new ones once (values that were
    // changed by hand stay as they are)
    if (!doc.disp.lightV) {
      const D = S.disp as any, N = S0.disp as any;
      if (!D.roblox) { if (D.light === 0.6) D.light = N.light; if (D.envIntensity === 1) D.envIntensity = N.envIntensity; if (D.tone === 'aces') D.tone = N.tone; }
      for (const k of ['shadows', 'shadowSoft', 'envBalance', 'sunSkyColor', 'sunFromSky']) if (doc.disp[k] === undefined) D[k] = N[k];
      D.lightV = 2;
    }
  }
  if (doc.sym) { Object.assign(S.sym, doc.sym); if (doc.sym.on === undefined) S.sym.on = !!(doc.sym.x || doc.sym.y || doc.sym.z || doc.sym.radial); S.sym.rOff = S.sym.rOff || [0, 0, 0]; S.sym.rSpan = S.sym.rSpan ?? 360; }
  updateSymPlane(); bus.emit('sym');
  if (doc.bake) { const hp = S.bake.hp; const B: any = S.bake; for (const [k, v] of Object.entries<any>(doc.bake)) { if (v && typeof v === 'object' && !Array.isArray(v) && B[k] && typeof B[k] === 'object') Object.assign(B[k], v); else B[k] = v; } S.bake.hp = hp; }
  if (doc.exportSize) S.exportSize = doc.exportSize;
  S.name = doc.name || 'Untitled'; S.projectName = projectName; S.projectPath = null; S.dirty = false; S.lastSaved = Date.now();
  if (S.disp.envId && S.disp.envId !== 'studio') {
    S.disp.envId = migrateLibId(S.disp.envId);
    const hd = library.index?.hdris.find((x) => x.id === S.disp.envId);
    if (hd) setEnvironment(hd.id, hd.path, { keepSun: true }).catch(() => setEnvironment('studio')); else setEnvironment('studio');
  } else applyDisplay();
  updateAOPreview(S.disp.aoToColor);
  syncLayerTextures(); updateSymPlane(); markAll();
  bus.emit('project'); bus.emit('layers'); bus.emit('mesh-maps'); bus.emit('texset-switch'); bus.emit('texset');
  if (missing.length) toast(`Some materials are missing from your Library: ${[...new Set(missing)].join(', ')}. Those channels use plain values until the files are back.`, 'bad', undefined, 10000);
}

async function restoreMaterial(m: any, zip: JSZip, missing: string[]): Promise<MaterialSource> {
  if (m.kind === 'procedural' && m.proc) { const pm = procMaterial(m.proc); if (pm) return pm; missing.push(m.name); }
  const id = m.kind === 'library' && m.id ? migrateLibId(m.id) : m.id;   // projects from before the Presets / Custom Imports split
  const out: MaterialSource = { kind: m.kind, id, name: m.name, normalFormat: m.normalFormat || 'gl', source: m.source, maps: {} };
  const lib = m.kind === 'library' && id ? findMaterial(id) : null;
  for (const [k, ref] of Object.entries<any>(m.maps || {})) {
    if (ref.embed) {
      const f = zip.file(`images/${ref.embed}`);
      if (!f) { missing.push(m.name); continue; }
      const b = await f.async('blob'); embedBlobs.set(ref.embed, b);
      out.maps[k as MapKey] = { url: URL.createObjectURL(b), embedKey: ref.embed };
    } else {
      const rel = lib?.maps[k] || migrateLibRel(ref.rel);
      if (!lib && library.index) missing.push(m.name);
      out.maps[k as MapKey] = { rel, url: api.libUrl(rel) };
    }
  }
  return out;
}

export async function openProjectByName(name: string) {
  const blob = await api.loadProject(name);
  if (await openIfMaterial(blob, await projectsPath(name), name)) return;
  await openProjectBlob(blob, name); S.projectPath = null;
  toast('Opened ' + name);
  void projectsPath(name).then((p) => setTimeout(() => noteRecent(p, true), 1500));
}
/** Open a project file from anywhere (desktop app: picked, or double-clicked in Explorer). Saving goes back to it. */
export async function openProjectPath(path: string) {
  const blob = await api.loadProjectFile(path);
  const name = path.split(/[\\/]/).pop()!.replace(/\.sfp$/i, '');
  if (await openIfMaterial(blob, path, name)) return;
  await openProjectBlob(blob, name); S.projectPath = path; S.projectName = name; S.dirty = false;
  toast('Opened ' + path);
  setTimeout(() => noteRecent(path, true), 1500);
}
/** Save to a file you pick (the save dialog); without the desktop app, a name in the Projects folder. */
export async function saveProjectAs(): Promise<boolean | null> {
  const cur = S.projectName || S.name || 'Untitled';
  try {
    const start = S.projectPath ? S.projectPath.replace(/[\\/][^\\/]*$/, '') : null;
    const r = await api.browseSave(cur, start);
    if (!r.path) return true;   // canceled
    S.projectPath = r.path; S.projectName = r.path.split(/[\\/]/).pop()!.replace(/\.sfp$/i, '');
    await saveProject(); return true;
  } catch { return null; }   // no save dialog here: the caller asks for a name instead
}

// ---------------------------------------------------------------- autosave + recovery
let lastAutosave = 0;
/** Every 20 s: when the project has unsaved changes and the interval (Preferences › Files, `PREFS.autosaveMin`; 0 = off)
 *  has passed since the last copy, a recovery copy is written (offered again after a crash). */
export function startAutosave() {
  setInterval(async () => {
    const minutes = Math.max(0, +(PREFS.autosaveMin ?? 4));
    if (!minutes || !S.dirty || !M.model || live.stroke || !isOnline()) return;
    if (Date.now() - lastAutosave < minutes * 60000) return;
    try {
      const blob = await buildProjectZip();
      await api.autosave(S.projectName || S.name, blob);
      lastAutosave = Date.now(); bus.emit('autosaved', lastAutosave);
    } catch (e) { console.warn('autosave failed', e); }
  }, 20000);
  window.addEventListener('pagehide', () => { if (!S.dirty && !ASIDE.painting?.dirty) api.markCleanBeacon(); });
}
export const autosaveTime = () => lastAutosave;
