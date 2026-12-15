// Geometry mask, like Substance Painter's: a layer or folder can be limited to some mesh parts
// (the MeshParts or objects of the imported file, by name). It is non-destructive and works in two places:
//  - the compositor multiplies the layer's coverage by the mask, so hidden parts show the layers below;
//  - committing a brush stroke multiplies the stroke by it, so paint never lands on a hidden part.
// Parts come from the browser-side mesh reader (MeshData.part = part id per triangle, partNames = names),
// so the server needs nothing new. The geometry carries the part id per vertex (aPart): brush dabs discard the fragments
// of hidden parts, and each masked layer gets a coverage texture drawn from its triangles with a small on/off lookup table.
import * as THREE from 'three';
import { Layer, activeLayer, allLayers, GeometryMaskState } from '../core/state';
import { RES, markAll, uvMesh, requestRender } from '../core/core';
import { makeRT, renderUV, RT } from '../gl/gpu';
import { matGeoCover, matMask, GEO_MAX } from '../gl/shaders';
import { M } from '../core/model';
import { TS } from './sets';
import { layerChange } from './layers';
import { bus } from '../util';
import { HIDDEN } from '../viewport/hideparts';

export interface MeshPartInfo { name: string; ids: number[]; tris: number }

// ---------------------------------------------------------------- parts of the current texture set
const curRange = () => { const t = TS.sets[TS.cur]; const g = M.model?.geometry; return t ? t.range : { start: 0, count: g ? g.index!.count / 3 : 0 }; };
let partsCache: { key: string; list: MeshPartInfo[] } | null = null;
/** Parts in the current texture set, by name (pieces with the same name count as one part). */
export function setParts(): MeshPartInfo[] {
  const md = M.model; if (!md?.geometry) return [];
  const r = curRange(); const key = md.geometry.uuid + ':' + r.start + ':' + r.count;
  if (partsCache?.key === key) return partsCache.list;
  const names = md.partNames || []; const part = md.part;
  const byName = new Map<string, MeshPartInfo>();
  if (!part || !names.length) byName.set(md.name || 'Mesh', { name: md.name || 'Mesh', ids: [0], tris: r.count });
  else {
    const count = new Map<number, number>();
    for (let t = r.start; t < r.start + r.count; t++) count.set(part[t], (count.get(part[t]) || 0) + 1);
    for (const [id, n] of [...count].sort((a, b) => a[0] - b[0])) {
      const nm = names[id] ?? 'Part ' + (id + 1);
      const p = byName.get(nm); if (p) { p.ids.push(id); p.tris += n; } else byName.set(nm, { name: nm, ids: [id], tris: n });
    }
  }
  partsCache = { key, list: [...byName.values()] };
  return partsCache.list;
}
/** Name of the part a triangle (index in mesh order) belongs to. */
export function partNameOfFace(face: number): string | null {
  const md = M.model; if (!md) return null;
  const id = md.part?.[face] ?? 0; return md.partNames?.[id] ?? md.name ?? 'Mesh';
}
const facesCache = new Map<string, Set<number>>(); let facesKey = '';
/** Triangles of a part in the current texture set (for the viewport highlight). */
export function facesOfPart(name: string): Set<number> {
  const md = M.model; if (!md) return new Set();
  const r = curRange(); const key = md.geometry!.uuid + ':' + r.start + ':' + r.count;
  if (key !== facesKey) { facesCache.clear(); facesKey = key; }
  let s = facesCache.get(name); if (s) return s;
  s = new Set(); const ids = new Set(setParts().find((p) => p.name === name)?.ids || []);
  for (let t = r.start; t < r.start + r.count; t++) if (ids.has(md.part ? md.part[t] : 0)) s.add(t);
  facesCache.set(name, s); return s;
}

// ---------------------------------------------------------------- GPU: per-layer coverage and per-stroke flags
const mkFlags = () => { const d = new Uint8Array(GEO_MAX * 4); const t = new THREE.DataTexture(d, GEO_MAX, 1, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.NoColorSpace; return { d, t }; };
const coverFlags = mkFlags(), strokeFlagTex = mkFlags();
/** On/off per part id for a set of hidden part names. */
function fillFlags(f: { d: Uint8Array; t: THREE.DataTexture }, off: string[]) {
  f.d.fill(255);
  for (const p of setParts()) if (off.includes(p.name)) for (const id of p.ids) if (id < GEO_MAX) { const o = id * 4; f.d[o] = f.d[o + 1] = f.d[o + 2] = f.d[o + 3] = 0; }
  f.t.needsUpdate = true; return f.t;
}
/** Names of this set's parts the layer hides. */
export const hiddenParts = (L: Layer): string[] => (L.geo ? setParts().filter((p) => L.geo![p.name] === false).map((p) => p.name) : []);
export const hasGeoMask = (L: Layer) => hiddenParts(L).length > 0;
/** Coverage texture of a layer's geometry mask (1 where a part it reaches lies), or null when it reaches every part. Cached. */
export function geoCover(L: Layer): RT | null {
  const off = hiddenParts(L);
  if (!off.length) { if (L.geoRT) { L.geoRT.dispose(); L.geoRT = undefined; L.geoKey = undefined; } return null; }
  const geo = uvMesh.geometry; if (!geo) return null;
  const key = off.join('\u0001') + '|' + RES + '|' + geo.uuid;
  if (L.geoRT && L.geoKey === key && L.geoRT.width === RES) return L.geoRT;
  if (!L.geoRT || L.geoRT.width !== RES) { L.geoRT?.dispose(); L.geoRT = makeRT(RES, RES); }
  matGeoCover.uniforms.uFlags.value = fillFlags(coverFlags, off);
  renderUV(matGeoCover, L.geoRT, uvMesh); uvMesh.material = matMask;
  L.geoKey = key; return L.geoRT;
}
/** Flags for the brush: parts hidden by the layer or any folder around it (null: nothing hidden). */
export function strokeGeoFlags(L: Layer): THREE.DataTexture | null {
  const off = new Set<string>(); let X: Layer | null = L;
  while (X) { for (const n of hiddenParts(X)) off.add(n); X = parentOf(X); }
  for (const n of HIDDEN) off.add(n);
  return off.size ? fillFlags(strokeFlagTex, [...off]) : null;
}
/** Hide parts: the cover of the parts this set shows (minus what the layer's geometry masks hide), or null when none of its parts is hidden. */
let viewRT: RT | null = null; let viewKey = '';
export function hiddenCover(L: Layer): RT | null {
  const parts = setParts(); if (!parts.some((p) => HIDDEN.has(p.name))) return null;
  const off = new Set<string>(HIDDEN); let X: Layer | null = L;
  while (X) { for (const n of hiddenParts(X)) off.add(n); X = parentOf(X); }
  const list = parts.map((p) => p.name).filter((n) => off.has(n));
  const geo = uvMesh.geometry; const key = list.join('\u0001') + '|' + RES + '|' + geo.uuid;
  if (viewRT && viewKey === key && viewRT.width === RES) return viewRT;
  if (!viewRT || viewRT.width !== RES) { viewRT?.dispose(); viewRT = makeRT(RES, RES); }
  matGeoCover.uniforms.uFlags.value = fillFlags(coverFlags, list);
  renderUV(matGeoCover, viewRT, uvMesh); uvMesh.material = matMask;
  viewKey = key; return viewRT;
}
const parentOf = (L: Layer): Layer | null => { for (const F of allLayers()) if (F.type === 'folder' && F.children.includes(L)) return F; return null; };

/** Pairs of parts in this set that use the same UV space (there, hiding one cannot hide the other's paint). */
let overlapCache: { key: string; pairs: [string, string][] } | null = null;
export function sharedUV(): [string, string][] {
  const md = M.model; const g = md?.geometry; if (!md || !g || !md.part) return [];
  const r = curRange(); const key = g.uuid + ':' + r.start + ':' + r.count;
  if (overlapCache?.key === key) return overlapCache.pairs;
  const parts = setParts(); const N = 96; const owner = new Int32Array(N * N).fill(-1); const hit = new Set<string>();
  const nameIdx = new Map<number, number>(); parts.forEach((p, i) => p.ids.forEach((id) => nameIdx.set(id, i)));
  const idx = g.index!.array; const uv = g.attributes.uv.array as Float32Array;
  for (let t = r.start; t < r.start + r.count; t++) {
    const pi = nameIdx.get(md.part[t]) ?? 0;
    const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
    const x0 = uv[a * 2] * N, y0 = uv[a * 2 + 1] * N, x1 = uv[b * 2] * N, y1 = uv[b * 2 + 1] * N, x2 = uv[c * 2] * N, y2 = uv[c * 2 + 1] * N;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxX = Math.min(N - 1, Math.floor(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxY = Math.min(N - 1, Math.floor(Math.max(y0, y1, y2)));
    const d = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(d) < 1e-12) continue;
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w1 = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / d, w2 = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / d;
      if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
      const k = y * N + x; const o = owner[k];
      if (o < 0) owner[k] = pi; else if (o !== pi) hit.add(Math.min(o, pi) + ':' + Math.max(o, pi));
    }
  }
  const pairs = [...hit].map((k) => k.split(':').map((i) => parts[+i].name) as [string, string]);
  overlapCache = { key, pairs }; return pairs;
}

// ---------------------------------------------------------------- edits (one undo step each)
function change(L: Layer, label: string, fn: (g: GeometryMaskState) => void) {
  layerChange(L, label, () => { const g: GeometryMaskState = { ...(L.geo || {}) }; fn(g); L.geo = Object.values(g).some((v) => v === false) ? g : undefined; });
  markAll(); requestRender(); bus.emit('geo');
}
export const partOn = (L: Layer, name: string) => L.geo?.[name] !== false;
export function setPart(L: Layer | null, name: string, on: boolean) {
  if (!L || partOn(L, name) === on) return;
  change(L, (on ? 'show ' : 'hide ') + name + ' (geometry mask)', (g) => { g[name] = on; });
}
export const togglePart = (L: Layer | null, name: string) => { if (L) setPart(L, name, !partOn(L, name)); };
/** Hide parts: a material dropped while parts are hidden goes only onto the shown ones (a geometry mask hides the rest). */
export function onlyShownParts(L: Layer | null): string[] {
  if (!L) return [];
  const names = setParts().map((p) => p.name).filter((n) => HIDDEN.has(n));
  if (!names.length || names.length === setParts().length) return [];
  change(L, 'only the shown parts', (g) => { for (const n of names) g[n] = false; });
  return names;
}
/** Select all / clear all: every part of this texture set on or off. */
export function setAllParts(L: Layer | null = activeLayer(), on: boolean) {
  if (!L) return; change(L, on ? 'geometry mask: all parts' : 'geometry mask: no parts', (g) => { for (const p of setParts()) g[p.name] = on; });
}
export function invertParts(L: Layer | null = activeLayer()) {
  if (!L) return; change(L, 'invert geometry mask', (g) => { for (const p of setParts()) g[p.name] = !(g[p.name] !== false); });
}
/** Alt+click: keep only this part (again to bring every part back). */
export function soloPart(L: Layer | null, name: string) {
  if (!L) return; const parts = setParts();
  const only = parts.every((p) => partOn(L, p.name) === (p.name === name));
  change(L, only ? 'geometry mask: all parts' : 'geometry mask: only ' + name, (g) => { for (const p of parts) g[p.name] = only ? true : p.name === name; });
}
