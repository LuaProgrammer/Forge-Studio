// Hide parts (view only, like Blender's H / Alt+H): hidden mesh parts are not drawn, rays and the brush go through
// them, and no stroke lands on them (endStroke's cover, the dab flags). Layers, fills and exports still reach them.
// Parts are the file's MeshParts or objects, by name (pieces with the same name are one part). Not saved, not undone.
import * as THREE from 'three';
import { HIDE_U } from '../gl/shaders';
import { M } from '../core/model';
import { requestRender } from '../core/core';
import { bus } from '../util';

export const HIDDEN = new Set<string>();
let hiddenIds = new Set<number>();
const nameOf = (id: number) => M.model?.partNames?.[id] ?? (M.model?.part ? 'Part ' + (id + 1) : M.model?.name || 'Mesh');
/** Every part of the model (all texture sets), by name, in file order. */
export function allPartNames(): string[] {
  const md = M.model; if (!md) return [];
  if (!md.part) return [nameOf(0)];
  const seen = new Set<number>(); for (let t = 0; t < md.part.length; t++) seen.add(md.part[t]);
  return [...new Set([...seen].sort((a, b) => a - b).map(nameOf))];
}
export const partOfFace = (f: number) => nameOf(M.model?.part?.[f] ?? 0);
export const faceHidden = (f: number) => HIDDEN.size > 0 && hiddenIds.has(M.model?.part?.[f] ?? 0);
/** Triangles of a part across the whole model (for the hover highlight). */
export function facesOfName(name: string): Set<number> {
  const md = M.model; const s = new Set<number>(); if (!md?.geometry) return s;
  const n = md.geometry.index!.count / 3;
  for (let t = 0; t < n; t++) if (nameOf(md.part?.[t] ?? 0) === name) s.add(t);
  return s;
}
function sync() {
  const md = M.model; const d = (HIDE_U.uHideT.value as THREE.DataTexture).image.data as Uint8Array; d.fill(255); hiddenIds = new Set();
  if (md && HIDDEN.size) {
    const ids = md.part ? new Set(md.part) : new Set([0]);
    for (const id of ids) if (HIDDEN.has(nameOf(id)) && id < 1024) { hiddenIds.add(id); d.fill(0, id * 4, id * 4 + 4); }
  }
  HIDE_U.uHideT.value.needsUpdate = true; HIDE_U.uHideOn.value = hiddenIds.size ? 1 : 0;
  requestRender(); bus.emit('hidden-parts');
}
export function setPartHidden(name: string, hide: boolean) { if (HIDDEN.has(name) === hide) return; if (hide) HIDDEN.add(name); else HIDDEN.delete(name); sync(); }
export const togglePartHidden = (name: string) => setPartHidden(name, !HIDDEN.has(name));
/** Hide every other part; again (with only this part showing) shows everything. */
export function isolatePart(name: string) {
  const all = allPartNames(); const only = all.every((n) => HIDDEN.has(n) === (n !== name));
  HIDDEN.clear(); if (!only) for (const n of all) if (n !== name) HIDDEN.add(n);
  sync();
}
export function showAllParts() { if (!HIDDEN.size) return; HIDDEN.clear(); sync(); }
export function invertHidden() { const all = allPartNames(); const was = new Set(HIDDEN); HIDDEN.clear(); for (const n of all) if (!was.has(n)) HIDDEN.add(n); sync(); }
bus.on('model', () => { if (HIDDEN.size || hiddenIds.size) { HIDDEN.clear(); sync(); } });
