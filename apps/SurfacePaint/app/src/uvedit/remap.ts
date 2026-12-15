// UV editor, paint follows the UVs: when the current set's UVs change, every picture laid out in UV space (paint
// layers, painted masks, baked mesh maps) is redrawn at the new place. While the editor is open the pictures from
// when it opened are kept (the base), and every edit redraws from them, so moving an island ten times resamples once.
import * as THREE from 'three';
import { M, MeshData, soupGeometry, setModel, checkHealth } from '../core/model';
import { matTransfer } from '../gl/shaders';
import { renderUV, makeRT, RT } from '../gl/gpu';
import { copyInto } from '../layers/layers';
import { allLayers, S } from '../core/state';
import { meshMaps, markAll } from '../core/core';
import { TS, buildSets, switchSet, setRecords, forEachSet } from '../layers/sets';
import { renderAllPaths } from '../paths/paths';
import { invalidateAllSources } from '../layers/masks';
import { bus } from '../util';

/** Every picture of the active set that lives in UV space, with where it is held. */
function holders(): { holder: Record<string, RT | undefined>; key: string }[] {
  const out: { holder: Record<string, RT | undefined>; key: string }[] = [];
  const add = (holder: any) => { if (holder) for (const k of Object.keys(holder)) if (holder[k]) out.push({ holder, key: k }); };
  for (const L of allLayers()) { if (L.type === 'paint') add((L as any).rt); for (const e of L.mask?.effects || []) add((e as any).rts); }
  add(meshMaps);
  return out;
}

let base: { set: number; uv: Float32Array; copies: Map<RT, RT> } | null = null;
export const hasBase = () => !!base;
export const baseInfo = () => base && { set: base.set, n: base.copies.size, uv: base.uv };
/** Keep copies of the active set's pictures and its UVs (the start of an editing session). */
export function takeBase() {
  dropBase(); const md = M.model; const t = TS.sets[TS.cur]; if (!md || !t) return;
  const copies = new Map<RT, RT>();
  for (const { holder, key } of holders()) { const rt = holder[key]!; if (copies.has(rt)) continue; const c = makeRT(rt.width, rt.height, { type: rt.texture.type }); copyInto(rt, c); copies.set(rt, c); }
  base = { set: TS.cur, uv: md.uv.slice(t.range.start * 6, (t.range.start + t.range.count) * 6), copies };
}
export function dropBase() { if (!base) return; for (const c of base.copies.values()) c.dispose(); base = null; }

/** Redraw the active set's pictures for its new UVs (`prev` = the whole mesh's UVs they are laid out for now). */
function remapActive(prev: Float32Array, next: Float32Array) {
  const md = M.model!; const r = TS.sets[TS.cur].range;
  const sl = (a: Float32Array, w: number) => a.slice(r.start * w, (r.start + r.count) * w);
  const mk = (old: Float32Array) => { const g = soupGeometry({ pos: sl(md.pos, 9), nrm: sl(md.nrm, 9), uv: sl(next, 6) }); g.setAttribute('uvOld', new THREE.BufferAttribute(old, 2)); const m = new THREE.Mesh(g, matTransfer); m.frustumCulled = false; return m; };
  const useBase = base && base.set === TS.cur;
  const fromBase = useBase ? mk(base!.uv) : null, fromNow = mk(sl(prev, 6));
  const done = new Set<RT>();
  for (const { holder, key } of holders()) {
    const rt = holder[key]!; if (done.has(rt)) continue; done.add(rt);
    const b = useBase ? base!.copies.get(rt) : undefined;
    let src: RT, tmp: RT | null = null;
    if (b) src = b; else { tmp = makeRT(rt.width, rt.height, { type: rt.texture.type }); copyInto(rt, tmp); src = tmp; }
    matTransfer.uniforms.uSrc.value = src.texture; renderUV(matTransfer, rt, b ? fromBase! : fromNow);
    tmp?.dispose();
  }
  fromBase?.geometry.dispose(); fromNow.geometry.dispose();
}
/** Redraw another set's pictures (no base: a straight move). */
const remapPlain = remapActive;

/**
 * Give the mesh new UVs and redraw what depends on them. `sets` = the texture sets whose triangles changed (default:
 * the active one). The geometry is rebuilt (tangents follow the UVs) and the active set stays active.
 */
export async function commitUV(next: Float32Array, sets: number[] = [TS.cur]) {
  const md = M.model; if (!md || next.length !== md.uv.length) return;
  const prev = md.uv; const back = TS.cur;
  if (sets.length === 1 && sets[0] === back) remapActive(prev, next);
  else await forEachSet((_, i) => { if (!sets.includes(i)) return; if (i === back) remapActive(prev, next); else remapPlain(prev, next); });
  const nmd: MeshData = { ...md, uv: next, geometry: undefined, adj: null, health: undefined };
  setRecords();
  const keep = new Map(TS.sets.map((t) => [t.name, t] as [string, typeof t]));
  setModel(nmd); buildSets(nmd, keep);
  if (TS.cur !== back) switchSet(back, true);
  const redo = () => { for (const L of allLayers()) if (L.type === 'fill') (L as any).fillDirty = true; invalidateAllSources(allLayers()); renderAllPaths(); markAll(); };
  if (sets.length === 1 && sets[0] === back) redo(); else await forEachSet((_, i) => { if (sets.includes(i)) redo(); });
  checkHealth(); markAll(); S.dirty = true; bus.emit('project'); bus.emit('layers'); bus.emit('dirty');
}
