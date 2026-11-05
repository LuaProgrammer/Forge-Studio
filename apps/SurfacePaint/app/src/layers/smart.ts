// Smart materials: a folder of fill layers with procedural masks (edge wear, dirt, moss…), stored as JSON
// that names library materials. Applying one builds the folder on top of the active texture set; any
// folder can be saved back as a smart material into Library/Custom Imports/Smart Materials.
import { makeDecalFill } from '../decals/decals';
import { GEN_BY_ID } from './generators';
import { S, Layer, FillLayer, FolderLayer, Ch, CH, EffectType, MeshMap, FillParams } from '../core/state';
import { M } from '../core/model';
import { meshMaps } from '../core/core';
import { newFillLayer, newFolder, newPaintLayer, newMask, newEffect, defaultFill, materialFromLibrary, insertLayer, syncLayerTextures } from './layers';
import { decalToSmart, decalFromSmart } from '../decals/decals';
import { schedulePaths } from '../paths/paths';
import { library } from '../io/library';
import { LibMaterial } from '../io/api';

export interface SmartEffect { type: EffectType; name?: string; p?: Record<string, any>; blend?: number; opacity?: number; visible?: boolean }
export interface SmartLayer {
  type: 'fill' | 'folder' | 'paint'; name: string; visible?: boolean;
  /** A paint layer's decals and text (placed on the same spot of the model they are applied to); its pixels stay behind. */
  decals?: any[]; decalLayer?: boolean;
  material?: string | null;                 // library material name or id
  fill?: any;                               // partial FillParams (ch/adj merged onto the defaults)
  blend?: number; opacity?: number;         // all channels
  chb?: Partial<Record<Ch, number>>; cho?: Partial<Record<Ch, number>>;
  mask?: { base: 0 | 1; enabled?: boolean; effects: SmartEffect[] };
  children?: SmartLayer[]; passthrough?: boolean;
}
export interface SmartDoc { kind: 'smart-material'; version: 1; name: string; description?: string; needs?: MeshMap[]; layers: SmartLayer[] }

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
/** Find a library material by id, name or folder name ("Metal053C", "Metal 053C", "Metal053C_1K-JPG"…). */
export function findLibMaterial(ref: string | null | undefined): LibMaterial | null {
  if (!ref || !library.index) return null;
  const ms = library.index.materials; const r = norm(ref);
  return ms.find((m) => m.id === ref) || ms.find((m) => norm(m.name) === r) || ms.find((m) => norm(m.folder.split('/').pop() || '').startsWith(r)) || ms.find((m) => norm(m.name).startsWith(r)) || null;
}
/** Library materials a smart material uses that are not in the library. */
export function missingMaterials(doc: SmartDoc): string[] {
  const out: string[] = [];
  const walk = (ls: SmartLayer[]) => { for (const l of ls) { if (l.material && !findLibMaterial(l.material)) out.push(l.material); if (l.children) walk(l.children); } };
  walk(doc.layers); return [...new Set(out)];
}
/** The mesh maps a smart material's generators read. */
export function neededMaps(doc: SmartDoc): MeshMap[] {
  const need = new Set<MeshMap>(doc.needs || []);
  const walk = (ls: SmartLayer[]) => { for (const l of ls) { for (const e of l.mask?.effects || []) if (e.type === 'generator') { const t = e.p?.type ?? 4; const nd = GEN_BY_ID.get(t)?.needs; if (nd) need.add(nd); if (t === 9) need.add('curvature'); } else if (e.type === 'colorsel') need.add('id'); if (l.children) walk(l.children); } };
  walk(doc.layers); return [...need];
}
export const missingMeshMaps = (doc: SmartDoc) => neededMaps(doc).filter((m) => !meshMaps[m]);

function mergeFill(base: FillParams, f: any): FillParams {
  if (!f) return base;
  const out: any = { ...base, ...f, ch: { ...base.ch }, adj: { ...base.adj, ...(f.adj || {}) } };
  for (const c of CH) out.ch[c] = { ...base.ch[c], ...(f.ch?.[c] || {}) };
  return out;
}
function build(sl: SmartLayer, warn: string[], pairs: Map<string, string>): Layer {
  let L: Layer;
  if (sl.type === 'paint' || (sl.type === 'fill' && sl.decalLayer)) {
    // decals and text, laid on the same spot of this model: a decal fill layer (older smart materials kept them on a
    // paint layer; that becomes a decal fill layer too)
    const decals = (sl.decals || []).map((o) => decalFromSmart(o, pairs)).filter(Boolean);
    if (sl.decalLayer || sl.type === 'fill') {
      const F = makeDecalFill(sl.name); (F as any).decals = decals;
      if (sl.type === 'fill' && sl.fill) { F.fill = mergeFill(F.fill, sl.fill); F.fillDirty = true; }
      L = F;
    } else { const P = newPaintLayer(sl.name); (P as any).decals = decals; L = P; }
  } else if (sl.type === 'folder') {
    const F = newFolder(sl.name); F.passthrough = sl.passthrough ?? true; F.open = false;
    for (const c of sl.children || []) F.children.push(build(c, warn, pairs));
    L = F;
  } else {
    const F = newFillLayer(sl.name);
    const lib = sl.material ? findLibMaterial(sl.material) : null;
    if (sl.material && !lib) warn.push(sl.material);
    const base = defaultFill();
    if (lib) {
      F.mat = materialFromLibrary(lib);
      const hh = M.model?.health; base.projection = hh && hh.level !== 'ok' ? 'tri' : 'uv'; if (base.projection === 'tri') base.scale = 2;
      base.ch.normal.on = !!lib.maps.normal; base.ch.height.on = false; base.ch.emis.on = !!lib.maps.emissive;
      if (!lib.maps.metal && !lib.maps.arm) base.ch.metal.v = 0;
    }
    F.fill = mergeFill(base, sl.fill); F.fillDirty = true;
    L = F;
  }
  L.visible = sl.visible ?? true;
  if (sl.blend !== undefined) for (const c of CH) L.chb[c] = sl.blend;
  if (sl.opacity !== undefined) for (const c of CH) L.cho[c] = sl.opacity;
  Object.assign(L.chb, sl.chb || {}); Object.assign(L.cho, sl.cho || {});
  if ((sl as any).cfx) (L as any).cfx = JSON.parse(JSON.stringify((sl as any).cfx));
  if ((sl as any).tone) (L as any).tone = { ...(sl as any).tone };
  if ((sl as any).xf) (L as any).xf = { ...(sl as any).xf };
  if (sl.mask) {
    L.mask = newMask(sl.mask.base); L.mask.enabled = sl.mask.enabled ?? true;
    for (const se of sl.mask.effects || []) {
      if (se.type === 'paint') continue;
      const e = newEffect(se.type, se.p); e.name = se.name || ''; e.visible = se.visible ?? true;
      if (se.blend !== undefined) e.blend = se.blend; if (se.opacity !== undefined) e.opacity = se.opacity;
      L.mask.effects.push(e);
    }
  }
  L.thumbDirty = true;
  return L;
}
/** Add a smart material to the active texture set as one folder (one undo step). Returns names of missing materials. */
export function applySmart(doc: SmartDoc, at?: { list: Layer[]; index: number }) {
  const warn: string[] = [];
  const folder = newFolder(doc.name) as FolderLayer; folder.open = true; const pairs = new Map<string, string>();
  for (const sl of doc.layers) folder.children.push(build(sl, warn, pairs));
  insertLayer(folder, at, 'add smart material');
  syncLayerTextures();
  const rec = (ls: Layer[]) => { for (const L of ls) { if ((L.type === 'paint' || (L as any).decalLayer) && (L as any).decals?.length) schedulePaths(L); if (L.type === 'folder') rec(L.children); } };
  rec(folder.children);
  return { folder, missing: [...new Set(warn)] };
}

// ---------------------------------------------------------------- save a folder as a smart material
function ser(L: Layer, skipped: string[]): SmartLayer | null {
  // a paint layer: its decals and text travel (re-placed on the model it is applied to); painted pixels cannot
  const ds = L.type === 'paint' || (L as any).decalLayer ? (((L as any).decals as any[] | undefined) || []) : [];
  if (L.type === 'paint' && !ds.length) { skipped.push(L.name); return null; }
  const out: SmartLayer = { type: L.type, name: L.name, visible: L.visible, chb: { ...L.chb }, cho: { ...L.cho } };
  if (L.type === 'paint') {
    out.decals = ds.map((d) => decalToSmart(d, skipped)).filter(Boolean); if ((L as any).decalLayer) out.decalLayer = true;
    if (!out.decals.length) return null;
  }
  if (L.type === 'fill' && (L as any).decalLayer) {
    out.decals = ds.map((d) => decalToSmart(d, skipped)).filter(Boolean); out.decalLayer = true;
    if (!out.decals.length) return null;
  }
  if (L.type === 'fill') {
    const F = L as FillLayer; out.fill = JSON.parse(JSON.stringify(F.fill));
    // pictures from the PC live only in the project: a smart material can only point at Library files
    for (const [k, c] of Object.entries<any>(out.fill!.ch)) if (c.img?.embedKey || (c.img && !c.img.rel)) { c.img = null; skipped.push(`${F.name} · ${k} picture from a file`); }
    if (F.mat?.kind === 'library') out.material = F.mat.name;
    else if (F.mat) skipped.push(F.name + ' (image material)');
  }
  if (L.type === 'folder') { out.passthrough = L.passthrough; out.children = L.children.map((c) => ser(c, skipped)).filter(Boolean) as SmartLayer[]; }
  if ((L as any).cfx?.length) (out as any).cfx = JSON.parse(JSON.stringify((L as any).cfx));
  if ((L as any).tone) (out as any).tone = { ...(L as any).tone };
  if ((L as any).xf) (out as any).xf = { ...(L as any).xf };
  if (L.mask) out.mask = { base: L.mask.base, enabled: L.mask.enabled, effects: L.mask.effects.filter((e) => e.type !== 'paint').map((e) => ({ type: e.type, name: e.name, p: JSON.parse(JSON.stringify(e.p)), blend: e.blend, opacity: e.opacity, visible: e.visible })) };
  return out;
}
export function smartFromLayer(L: Layer, name: string, description = '') {
  const skipped: string[] = [];
  const layers = L.type === 'folder' ? L.children.map((c) => ser(c, skipped)).filter(Boolean) as SmartLayer[] : [ser(L, skipped)!].filter(Boolean);
  const doc: SmartDoc = { kind: 'smart-material', version: 1, name, description, layers };
  doc.needs = neededMaps(doc);
  return { doc, skipped };
}
/** The material to show as the smart material's thumbnail: its bottom layer's library material. */
export function smartThumbMaterial(doc: SmartDoc): LibMaterial | null {
  const first = (ls: SmartLayer[]): string | null => { for (const l of ls) { if (l.material) return l.material; if (l.children) { const f = first(l.children); if (f) return f; } } return null; };
  return findLibMaterial(first(doc.layers));
}
export { S };
