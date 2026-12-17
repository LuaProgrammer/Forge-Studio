// Texture sets, like Substance: one per material of the mesh, each with its own layer stack, working
// textures, baked mesh maps and display material. The engine works on the *active* set through the
// usual globals (S.layers, G, meshMaps, uvMesh, pbr); switching a set swaps those.
import * as THREE from 'three';
import { S, Layer, MeshMap, liveHooks, setHooks } from '../core/state';
import { flushPathRenders, forgetPathRenders, schedulePaths } from '../paths/paths';
import { dirty, G, RES, Gpu, DisplayMat, allocGpu, disposeGpu, setGpu, setRES, makeDisplayMat, bindDisplayMat, setDisplay, display, meshMaps, uvMesh, modelMesh, depthMesh, wireMesh, wireMat, markAll, requestRender, updateAOPreview } from '../core/core';
import { M, MeshData, setRanges, renderMask, checkHealth } from '../core/model';
import { disposeLayer } from './layers';
import { composite } from './compositor';
import { historyHooks, beginGroup, endGroup } from '../core/history';
import { uid } from '../util';
import { RT } from '../gl/gpu';
import { matDepth } from '../gl/shaders';
import { bus } from '../util';

export interface TexSet {
  name: string; description: string; visible: boolean; stale?: boolean;
  layers: Layer[]; G: Gpu; meshMaps: Partial<Record<MeshMap, RT>>; display: DisplayMat;
  active: number | null; target: 'content' | 'mask'; effect: number | null;
  range: { start: number; count: number }; uvGeo: THREE.BufferGeometry;
  /** This set's texture size (each set can have its own, like Substance). */
  res: number;
}
export const TS = { sets: [] as TexSet[], cur: 0, busy: 0, sel: new Set<number>() };
/** Selected texture sets (Ctrl/Shift+click in the list): the active one plus any others. */
export const selectedSets = () => { const out = [...TS.sel].filter((i) => i >= 0 && i < TS.sets.length); if (!out.includes(TS.cur)) out.push(TS.cur); return out.sort((a, b) => a - b); };
export const multiSets = () => selectedSets().length > 1;
export const activeSet = () => TS.sets[TS.cur];
const hiddenMat = new THREE.MeshBasicMaterial({ visible: false });

function subGeometry(g: THREE.BufferGeometry, r: { start: number; count: number }) {
  const sub = new THREE.BufferGeometry();
  for (const [k, a] of Object.entries(g.attributes)) sub.setAttribute(k, a);
  const idx = g.index!.array; sub.setIndex(new THREE.BufferAttribute(idx.slice(r.start * 3, (r.start + r.count) * 3), 1));
  return sub;
}

/** Save the globals into the active set's record (finishing any pending compositing first: the dirty flags are shared). */
function stash() {
  const t = TS.sets[TS.cur]; if (!t) return;
  if (dirty.size || S.layers.length) composite();
  t.layers = S.layers; t.G = G; t.active = S.active; t.target = S.target; t.effect = S.effect;
  t.meshMaps = { ...meshMaps };
}
/** Load a set into the globals. */
function load(i: number) {
  const t = TS.sets[i]; TS.cur = i;
  if (!t.res) t.res = RES;
  if (t.res !== RES) setRES(t.res);
  S.layers = t.layers; setGpu(t.G); S.active = t.active; S.target = t.target; S.effect = t.effect;
  for (const k of Object.keys(meshMaps)) delete (meshMaps as any)[k];
  Object.assign(meshMaps, t.meshMaps);
  setDisplay(t.display); uvMesh.geometry = t.uvGeo;
  S.texset = t as any;
  updateAOPreview(S.disp.aoToColor);
}
export function switchSet(i: number, quiet = false) {
  liveHooks.settle();
  if (i === TS.cur || !TS.sets[i]) return;
  stash(); load(i); flushPathRenders(undefined, true);
  // the UV check reads the GPU back (a full wait): not once per set while looping over all of them
  if (M.model && !TS.busy) checkHealth();
  applySetMaterials(); markAll(); requestRender();
  if (!TS.sel.has(i) && (!quiet || TS.sel.size <= 1)) TS.sel = new Set([i]);
  if (!quiet) { bus.emit('texset-switch'); bus.emit('texset'); bus.emit('layers'); bus.emit('layer-props'); bus.emit('mesh-maps'); }
}
/** Run `fn` with each set active in turn (exports, baking, saving), then return to the one that was active. */
export async function forEachSet(fn: (t: TexSet, i: number) => Promise<void> | void) {
  const back = TS.cur; TS.busy++;
  try {
    for (let i = 0; i < TS.sets.length; i++) { switchSet(i, true); await fn(TS.sets[i], i); markAll(); composite(); }
  } finally { switchSet(back, true); TS.busy--; if (M.model && !TS.busy) checkHealth(); bus.emit('texset-switch'); bus.emit('layers'); }
}
/** Bring the active set's record up to date and return all sets (read-only use, no switching). */
export function setRecords() { stash(); return TS.sets; }

/** The model's material array: one per set (hidden sets draw nothing). */
export function applySetMaterials(override?: (t: TexSet, i: number) => THREE.Material) {
  modelMesh.material = TS.sets.length
    ? TS.sets.map((t, i) => (!t.visible ? hiddenMat : override ? override(t, i) : t.display.mat))
    : display.mat;
  (depthMesh as any).material = TS.sets.length > 1 && TS.sets.some((t) => !t.visible) ? TS.sets.map((t) => (t.visible ? matDepth : hiddenMat)) : matDepth;
  // the wireframe leaves hidden sets out too
  (wireMesh as any).material = TS.sets.length > 1 && TS.sets.some((t) => !t.visible) ? TS.sets.map((t) => (t.visible ? wireMat : hiddenMat)) : wireMat;
}
export function setGroups(g: THREE.BufferGeometry) {
  g.clearGroups(); TS.sets.forEach((t, i) => g.addGroup(t.range.start * 3, t.range.count * 3, i));
}

/** Throw away every set (new project). */
export function clearSets() {
  stash(); forgetPathRenders(); bus.emit('sets-cleared');
  for (const t of TS.sets) {
    for (const L of t.layers) disposeLayer(L);
    for (const r of Object.values(t.meshMaps)) r?.dispose();
    if (t.G !== G) disposeGpu(t.G);
    t.uvGeo.dispose(); if (t.display !== display) t.display.mat.dispose();
  }
  for (const k of Object.keys(meshMaps)) delete (meshMaps as any)[k];
  TS.sets = []; TS.cur = 0; S.layers = [];
}

/**
 * Build texture sets for the current model (after setModel). The first set reuses the working GPU set
 * that already exists; `keep` maps set names to existing sets to carry over (mesh reloads).
 */
export function buildSets(md: MeshData, keep?: Map<string, TexSet>) {
  const g = md.geometry!; const ranges = setRanges(md); const names = md.setNames || [md.name || 'Main'];
  const fresh: TexSet[] = names.map((name, i) => {
    const old = keep?.get(name);
    const uvGeo = subGeometry(g, ranges[i]);
    if (old) { old.uvGeo.dispose(); old.uvGeo = uvGeo; old.range = ranges[i]; return old; }
    const t: TexSet = {
      name, description: '', visible: true, layers: [], G: i === 0 && !keep ? G : allocGpu(RES), meshMaps: {}, display: i === 0 && !keep ? display : makeDisplayMat(),
      active: null, target: 'content', effect: null, range: ranges[i], uvGeo, res: RES,
    };
    bindDisplayMat(t.display, t.G);
    return t;
  });
  if (keep) for (const [n, t] of keep) if (!fresh.includes(t)) { for (const L of t.layers) disposeLayer(L); for (const r of Object.values(t.meshMaps)) r?.dispose(); disposeGpu(t.G); t.uvGeo.dispose(); }
  TS.sets = fresh; TS.cur = -1 as any; TS.sel = new Set([0]);
  setGroups(g);
  // coverage mask per set (used for dilation), then make set 0 active
  for (let i = TS.sets.length - 1; i >= 0; i--) { TS.cur = -1 as any; load(i); renderMask(); }
  applySetMaterials(); markAll();
  bus.emit('texset-switch'); bus.emit('texset');
}

/** Resize every set's working textures (layers are resampled by the caller per set). */
export function resizeAllGpu(res: number) {
  stash(); setRES(res);
  for (const t of TS.sets) { t.res = res; const old = t.G; t.G = allocGpu(res); bindDisplayMat(t.display, t.G); if (old) disposeGpu(old); }
  load(TS.cur); for (let i = 0; i < TS.sets.length; i++) { const c = TS.cur; load(i); renderMask(); load(c); }
}
/** Give the active set new working textures at `res` (its layers are resampled by the caller). */
export function resizeActiveGpu(res: number) {
  const t = TS.sets[TS.cur]; if (!t) return;
  const old = G; t.res = res; setRES(res); t.G = allocGpu(res); setGpu(t.G); bindDisplayMat(t.display, t.G); disposeGpu(old);
  renderMask();
}
export function setVisible(i: number, v: boolean) { TS.sets[i].visible = v; applySetMaterials(); requestRender(); bus.emit('texset'); }

/** Textures that finish loading while a set is inactive leave its outputs stale: recomposite those sets. */
bus.on('tex-loaded', () => { TS.sets.forEach((t, i) => { if (i !== TS.cur) t.stale = true; }); });
function walkAll(ls: Layer[], fn: (L: Layer) => void) { for (const L of ls) { fn(L); if (L.type === 'folder') walkAll(L.children, fn); } }
// decals and paths waiting in a set that isn't active: that set has something to catch up on
setHooks.elsewhere = (L) => {
  const i = TS.sets.findIndex((t, k) => { if (k === TS.cur) return false; let hit = false; walkAll(t.layers, (X) => { hit ||= X === L; }); return hit; });
  if (i >= 0) TS.sets[i].stale = true; return i >= 0;
};
// words drawn before their font was there are drawn again, in the other sets too (decals.ts sees to the active one)
bus.on('font-loaded', () => TS.sets.forEach((t, i) => { if (i !== TS.cur) walkAll(t.layers, (L) => { if (((L as any).decals || []).some((d: any) => d.src?.kind === 'text') || ((L as any).paths || []).some((p: any) => p.text)) schedulePaths(L); }); }));
export function refreshStaleSets() {
  if (TS.busy) return;
  const i = TS.sets.findIndex((t, k) => t.stale && k !== TS.cur); if (i < 0) return;
  const back = TS.cur; stash();
  const t = TS.sets[i]; t.stale = false;
  load(i); walkAll(S.layers, (L) => { if (L.type === 'fill') L.fillDirty = true; for (const e of L.mask?.effects || []) if (e.type === 'fill') { e.srcDirty = true; L.mask!.dirty = true; } });
  flushPathRenders(undefined, true); markAll(); composite(); stash(); load(back); requestRender();
}

// undo/redo jump to the set an entry belongs to
historyHooks.cur = () => TS.cur;
historyHooks.switchTo = (i: number, quiet?: boolean) => switchSet(i, quiet);
historyHooks.stale = (i: number) => { const t = TS.sets[i]; if (t && i !== TS.cur) t.stale = true; };
historyHooks.emit = () => { bus.emit('texset'); requestRender(); };

/**
 * Run an edit on every selected texture set (one undo step). Layers it creates get a shared link key per
 * position, so later parameter edits on one reach its twins in the other selected sets.
 */
export function forSelectedSets(label: string, fn: () => void) {
  const ids = selectedSets();
  if (ids.length < 2) { fn(); return; }
  const back = TS.cur; const key = 'k' + uid() + '-';
  beginGroup();
  try {
    for (const i of ids) {
      switchSet(i, true);
      const before = new Set<number>(); walkAll(S.layers, (L) => before.add(L.id));
      fn();
      let n = 0; const tag = (L: Layer) => { (L as any).link = key + n++; if (L.type === 'folder') L.children.forEach(tag); };
      for (const L of S.layers) walkFresh(L, before, tag);
      TS.sets[i].stale = i !== back;
    }
  } finally { switchSet(back, true); endGroup(label); }
  bus.emit('texset-switch'); bus.emit('layers'); bus.emit('layer-props');
}
function walkFresh(L: Layer, before: Set<number>, tag: (L: Layer) => void) {
  if (!before.has(L.id)) { tag(L); return; }
  if (L.type === 'folder') for (const c of L.children) walkFresh(c, before, tag);
}
/** Layers linked to `L` in the other selected texture sets, with their set index. */
export function linkedInOtherSets(L: Layer): { L: Layer; set: number }[] {
  const k = (L as any).link; if (!k || !multiSets()) return [];
  const out: { L: Layer; set: number }[] = [];
  for (const i of selectedSets()) { if (i === TS.cur) continue; walkAll(TS.sets[i].layers, (X) => { if ((X as any).link === k) out.push({ L: X, set: i }); }); }
  return out;
}
