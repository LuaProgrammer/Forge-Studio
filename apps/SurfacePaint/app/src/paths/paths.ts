// Live paths, like Substance's "paint along path": each path is kept in its paint layer with the brush and
// material it was made with. Editing a point, the curve or the brush settings repaints it straight away.
// Path paint lives in its own textures (L.prt) composited under the layer's brush strokes; erase paths in
// L.perase; paths on masks live on the mask's paint effect.
import { useToolProfile } from '../painting/toolprofiles';
import { arcJSON, arcOf, arcFromJSON, setArc, clearXform } from './pathshape';
import * as THREE from 'three';
import { S, PaintLayer, PathStroke, PAINT_CH, Ch, Layer, MaskEffect, activeLayer, activeEffect, allLayers } from '../core/state';
import { G, RES, layerRT, markDirty, markAll, requestRender } from '../core/core';
import { fillRT, newUid, pixelEdit, copyInto } from '../layers/layers';
import { pass, RT } from '../gl/gpu';
import { matCommit, matUnder } from '../gl/shaders';
import { symActive } from '../painting/symmetry';
import { live, path, pathCurve, pathDabs, flushDabs, chValue, symVariants, brushRadiusAt, pathHooks, Anchor, pathSnap, maskTarget } from '../painting/stroke';
import { pushHistory, structEntry, beginGroup, endGroup, bumpRev } from '../core/history';
import { bus } from '../util';
import { getTex } from '../core/textures';

export const pathEdit = { layer: null as Layer | null, ps: null as PathStroke | null, fresh: false }; // fresh: still being drawn (clicks add points)
const brushKeys = ['size', 'hardness', 'flow', 'opacity', 'spacing', 'angle', 'stretch', 'skew', 'angleJitter', 'followPath', 'sizeJitter', 'flowJitter', 'posJitter', 'maskValue'] as const;
const snapBrush = () => Object.fromEntries(brushKeys.map((k) => [k, (S.brush as any)[k]]));
const snapOpts = () => ({ closed: S.path.closed, dash: S.path.dash, gap: S.path.gap, taperStart: S.path.taperStart, taperEnd: S.path.taperEnd, erase: S.path.erase, fill: S.path.fill, outline: S.path.outline });
/** Text along the path (when that option is on): a copy of the text settings. */
const snapText = () => (S.path.textOn ? { ...S.path.textStyle } : undefined);

// ---------------------------------------------------------------- where paths live
// On a paint layer's content (L.paths) or on a mask's paint effect (e.paths), so every path stays live:
// paint and erase on paint layers, and black / white on masks (fill layers paint through their mask).
export interface PathHome { L: Layer; e: MaskEffect | null; list: PathStroke[] }
export function homeOf(ps: PathStroke): PathHome | null {
  for (const L of allLayers()) {
    if (L.type === 'paint' && L.paths?.includes(ps)) return { L, e: null, list: L.paths };
    for (const e of L.mask?.effects || []) if ((e as any).paths?.includes(ps)) return { L, e, list: (e as any).paths };
  }
  return null;
}
/** The home for paths on the selected layer and target; `create` adds the mask / paint effect a mask path needs. */
export function currentHome(create = false): PathHome | null {
  const L = activeLayer(); if (!L) return null;
  if (L.type === 'paint' && S.target === 'content') { if (!L.paths) L.paths = []; return { L, e: null, list: L.paths }; }
  if (L.type === 'folder' && S.target === 'content') return null;
  let e = activeEffect(); if (!e || e.type !== 'paint') e = L.mask ? [...L.mask.effects].reverse().find((x) => x.type === 'paint') || null : null;
  if (!e && create) e = maskTarget(L);
  if (!e) return null;
  const pe = e as any; if (!pe.paths) pe.paths = [];
  return { L, e, list: pe.paths };
}
/** Paths can be live on any paint layer, fill layer or mask. */
export const canLivePath = () => { const L = activeLayer(); return !!L && !(L.type === 'folder' && S.target === 'content'); };

// ---------------------------------------------------------------- rendering
const pendingLayers = new Set<Layer>();
export function schedulePaths(L: Layer | null) { if (L) { pendingLayers.add(L); requestRender(); } }
/** While a point or a whole path is dragged, repaint at most ~12 times a second so the drag stays smooth. */
export const pathGate = { dragging: false, last: 0 };
/** Called every frame by the viewport (not while a brush stroke is running). */
export function flushPathRenders(now = performance.now()) {
  if (live.stroke || !pendingLayers.size) return;
  if (pathGate.dragging && now - pathGate.last < 80) return;
  const t0 = performance.now();
  for (const L of [...pendingLayers]) renderLayerPaths(L); pendingLayers.clear();
  pathGate.last = performance.now() + Math.max(0, performance.now() - t0 - 40); // slow GPUs wait longer between repaints
}

export function renderLayerPaths(L: Layer) {
  // mask paint effects with paths
  for (const e of L.mask?.effects || []) {
    const pe = e as any;
    if (pe.paths?.length || pe.decals?.length) {
      if (!pe.prt) pe.prt = layerRT('mask');
      fillRT(pe.prt, [0, 0, 0, 0]);
      const ds = (pe.decals || []).filter((d: any) => d.visible); if (ds.length) decalHooks.renderMask(L, pe.prt, ds); // decals under the paths
      renderMaskPaths(L, pe.prt, (pe.paths || []).filter((p: PathStroke) => p.visible), false);
    }
    else if (pe.prt) { pe.prt.dispose(); pe.prt = undefined; }
    if (pe.paths || pe.decals || pe.prt === undefined) { e.thumbDirty = true; if (L.mask) L.mask.dirty = true; }
  }
  if (L.mask) markAll();
  if (L.type === 'fill' && (L as any).decalLayer) { renderDecalFill(L); return; }
  if (L.type !== 'paint') return;
  const decals = (L as any).decals as any[] | undefined;
  const paint = (L.paths || []).filter((p) => p.visible && !p.opts.erase), erase = (L.paths || []).filter((p) => p.visible && p.opts.erase);
  if (!paint.length && !decals?.length) { if (L.prt) { for (const k in L.prt) L.prt[k as Ch]?.dispose(); L.prt = undefined; } }
  else { if (!L.prt) L.prt = {}; renderPathsInto(L, L.prt, paint, (decals || []).filter((d) => d.visible)); }
  const r = L as any;
  if (erase.length) { if (!r.perase) r.perase = layerRT('mask'); renderCoverage(L, r.perase, erase); }
  else if (r.perase) { r.perase.dispose(); r.perase = undefined; }
  bumpRev(L);   // masks that use this layer's paint (Layer as mask) pick up its decals and paths at once
  L.thumbDirty = true; markDirty(PAINT_CH);
}
/** A decal fill layer: its decals' channels (what "from the decal" channels show) and their shape (the bottom of its
 *  mask). */
function renderDecalFill(L: Layer) {
  const A = L as any; const ds = ((A.decals || []) as any[]).filter((d) => d.visible);
  if (!A.prt) A.prt = {};
  renderPathsInto(L as any, A.prt, [], ds);
  if (!A.dcov || A.dcov.width !== RES) { A.dcov?.dispose(); A.dcov = layerRT('mask'); }
  fillRT(A.dcov, [0, 0, 0, 0]); if (ds.length) decalHooks.renderMask(L, A.dcov, ds);
  if (L.mask) L.mask.dirty = true;
  bumpRev(L); L.thumbDirty = true; markAll();
}
/** Hook for the decal module: draws a layer's decals into a holder (under the paths). */
export const decalHooks = { render: (_L: PaintLayer, _holder: Partial<Record<Ch, RT>>, _list: any[]) => {}, renderMask: (_L: Layer, _target: RT, _list: any[]) => {} };
/** A path's symmetry copy: its points mirrored / turned (kept on the path so text layout caches survive). A mirror
 *  also reverses the point order, so text along the copy still reads the right way round. */
function mirroredPath(ps: PathStroke, m: THREE.Matrix4, i: number): PathStroke {
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  let A = ps.anchors.map((a) => ({ p: a.p.clone().applyMatrix4(m), n: a.n.clone().applyMatrix3(nm).normalize(), sharp: a.sharp }));
  if (m.determinant() < 0) A = A.reverse();
  const cache = ((ps as any)._copies ||= []) as any[];
  const c = cache[i] || (cache[i] = {});
  Object.assign(c, ps, { anchors: A, _pc: c._pc, _copies: undefined });
  return c as PathStroke;
}
/** Coverage of one path in G.stroke: brush dabs along it (or text), plus its filled inside when asked. */
function strokeCoverage(L: Layer, ps: PathStroke) {
  fillRT(G.stroke, [0, 0, 0, 0]);
  const text = (ps as any).text; const outline = ps.opts.outline !== false || !ps.opts.fill;
  const dabs = text || !outline ? [] : pathDabs(pathCurve(ps.anchors, ps.opts.closed), { ...ps.opts, radius: ps.radius });
  // mirrored like a brush stroke when symmetry was on while it was drawn (the symmetry is kept with the path)
  const variants = (ps as any).sym ? symVariants((ps as any).sym) : [new THREE.Matrix4()];
  live.stroke = { layer: L, mode: 'paint', modeCode: 0, keys: [], chs: [], values: {}, opacity: 1, variants, useDepth: false,
    pending: dabs, any: false, alpha: alphaTex(ps, L), alphaA: !!ps.alpha?.useAlphaChannel, effect: null, maskValue: 1, holder: {} as any, pending2: [] };
  flushDabs(); live.stroke = null;
  // text and the filled inside are drawn once per symmetry copy (the outline's dabs are mirrored by flushDabs)
  variants.forEach((m, i) => {
    const P = i === 0 ? ps : mirroredPath(ps, m, i);
    if (text) pathHooks2.text(L as PaintLayer, P, G.stroke);
    if (ps.opts.fill && ps.anchors.length >= 3) pathHooks2.fill(L, P, G.stroke);
  });
}
/** Paint the given paths (and decals) of a layer into `holder` (cleared first). */
export function renderPathsInto(L: PaintLayer, holder: Partial<Record<Ch, RT>>, paths: PathStroke[], decals: any[] = []) {
  for (const c of PAINT_CH) { if (!holder[c]) holder[c] = layerRT(c); fillRT(holder[c]!, [0, 0, 0, 0]); }
  // decal normal maps: their texture is cleared too, and let go once no decal has one
  if (holder.normal) { if (decals.some((d: any) => d.mapsBy?.[d.src.kind]?.normal)) fillRT(holder.normal, [0, 0, 0, 0]); else { holder.normal.dispose(); delete holder.normal; } }
  if (decals.length) decalHooks.render(L, holder, decals);
  const keepBrush = { ...S.brush }; const keepCh = S.ch;
  for (const ps of paths) {
    if (ps.anchors.length < 2) continue;
    Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); S.ch = ps.ch;
    const keys = PAINT_CH.filter((c) => (ps.ch as any)[c]?.on);
    if (!keys.length) continue;
    const values: Record<string, number[]> = {}; for (const c of PAINT_CH) values[c] = chValue(c, (ps.ch as any)[c]);
    strokeCoverage(L, ps);
    const u = matCommit.uniforms; u.uStroke.value = G.stroke.texture; u.uOpacity.value = ps.brush.opacity ?? 1; u.uMode.value = 0;
    for (const k of keys) {
      const old = holder[k as Ch]!; const nu = layerRT(k);
      u.uOld.value = old.texture; u.uVal.value.fromArray(values[k]); pass(matCommit, nu); old.dispose(); holder[k as Ch] = nu;
    }
  }
  Object.assign(S.brush, keepBrush); S.ch = keepCh;
}
/** Where erase paths take paint away (alpha = coverage). */
function renderCoverage(L: Layer, target: RT, paths: PathStroke[]) {
  fillRT(target, [0, 0, 0, 0]);
  const keepBrush = { ...S.brush };
  for (const ps of paths) {
    if (ps.anchors.length < 2) continue;
    Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); strokeCoverage(L, ps);
    const nu = layerRT('mask'); const u = matCommit.uniforms; u.uStroke.value = G.stroke.texture; u.uOpacity.value = ps.brush.opacity ?? 1; u.uMode.value = 0;
    u.uOld.value = target.texture; u.uVal.value.set(1, 1, 1, 1); pass(matCommit, nu); copyInto(nu, target); nu.dispose();
  }
  Object.assign(S.brush, keepBrush);
}
/** Mask paths: grey value in R, coverage in A (like a paint effect). Erase paths paint black. */
function renderMaskPaths(L: Layer, target: RT, paths: PathStroke[], clear = true) {
  if (clear) fillRT(target, [0, 0, 0, 0]);
  const keepBrush = { ...S.brush };
  for (const ps of paths) {
    if (ps.anchors.length < 2) continue;
    Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); strokeCoverage(L, ps);
    const v = ps.opts.erase ? 0 : (ps.brush.maskValue ?? 1);
    const nu = layerRT('mask'); const u = matCommit.uniforms; u.uStroke.value = G.stroke.texture; u.uOpacity.value = ps.brush.opacity ?? 1; u.uMode.value = 0;
    u.uOld.value = target.texture; u.uVal.value.set(v, v, v, 1); pass(matCommit, nu); copyInto(nu, target); nu.dispose();
  }
  Object.assign(S.brush, keepBrush);
}
/** Hooks for text along a path and for the filled inside of a closed path (both render coverage). */
export const pathHooks2 = { text: (_L: PaintLayer, _ps: PathStroke, _target: RT) => {}, fill: (_L: Layer, _ps: PathStroke, _target: RT) => {} };

/**
 * Bake live paths (all of the layer's, or the given ones) into the layer's pixels, under its brush strokes,
 * the way they show now (erased parts stay erased). Erase paths take their paint away for good. One undo step.
 */
export function bakePaths(L: PaintLayer, list: PathStroke[] = [...(L.paths || [])], decals: any[] = [...(((L as any).decals as any[]) || [])]) {
  if (!list.length && !decals.length) return;
  const paintList = list.filter((p) => p.visible && !p.opts.erase), eraseList = list.filter((p) => p.visible && p.opts.erase);
  const tmp: Partial<Record<Ch, RT>> = {};
  renderPathsInto(L, tmp, paintList, decals.filter((d) => d.visible));
  let er: RT | null = null; if (eraseList.length) { er = layerRT('mask'); renderCoverage(L, er, eraseList); }
  const pe = (L.rt as any).pe as RT | undefined;
  const all = list.length === (L.paths?.length || 0) && decals.length === (((L as any).decals as any[])?.length || 0);
  const keys = PAINT_CH.filter((c) => L.rt[c]); if (all && pe) keys.push('pe' as Ch);
  // decal normal maps bake into the layer's own normals (made the first time, empty: no normal anywhere)
  if (tmp.normal) { if (!L.rt.normal) { L.rt.normal = layerRT('normal'); fillRT(L.rt.normal, [0, 0, 0, 0]); } keys.push('normal'); }
  beginGroup();
  pixelEdit(L, L.rt as any, keys, list.length && !decals.length ? 'bake path' : 'bake into layer', (k, old, nu) => {
    if (k === 'pe') { fillRT(nu, [1, 1, 1, 1]); return; }
    const u = matUnder.uniforms; u.uTop.value = old.texture; u.uBot.value = tmp[k as Ch]!.texture; u.uE.value = pe ? pe.texture : null; u.uHasE.value = pe ? 1 : 0;
    u.uX.value = er ? er.texture : null; u.uHasX.value = er ? 1 : 0; pass(matUnder, nu);
  });
  const paths = L.paths || (L.paths = []); const dl: any[] = (L as any).decals || ((L as any).decals = []);
  const pIdx = list.map((p) => paths.indexOf(p)); const dIdx = decals.map((d) => dl.indexOf(d));
  const doIt = () => { for (const p of list) { const i = paths.indexOf(p); if (i >= 0) paths.splice(i, 1); } for (const d of decals) { const i = dl.indexOf(d); if (i >= 0) dl.splice(i, 1); } if (list.includes(pathEdit.ps!)) selectPath(null); decalHooks2.deselect(decals); schedulePaths(L); bus.emit('paths'); };
  const undoIt = () => { list.forEach((p, j) => paths.splice(Math.min(pIdx[j], paths.length), 0, p)); decals.forEach((d, j) => dl.splice(Math.min(dIdx[j], dl.length), 0, d)); schedulePaths(L); bus.emit('paths'); };
  doIt(); pushHistory(structEntry('bake', doIt, undoIt));
  endGroup(list.length && !decals.length ? (list.length > 1 ? `bake ${list.length} paths` : 'bake path') : 'bake into layer');
  for (const k in tmp) tmp[k as Ch]?.dispose(); er?.dispose();
  renderLayerPaths(L);
}
/** Bake paths that live on a mask into its paint effect. */
export function bakeMaskPaths(home: PathHome, list: PathStroke[] = [...home.list]) {
  const e = home.e!; const L = home.L; if (!list.length || !e.rts.m) return;
  const tmp = layerRT('mask'); renderMaskPaths(L, tmp, list.filter((p) => p.visible));
  beginGroup();
  pixelEdit(L, e.rts as any, ['m'], 'bake path', (_k, old, nu) => { const u = matUnder.uniforms; u.uTop.value = old.texture; u.uBot.value = tmp.texture; u.uHasE.value = 0; u.uHasX.value = 0; pass(matUnder, nu); }, e);
  const paths = home.list; const idx = list.map((p) => paths.indexOf(p));
  const doIt = () => { for (const p of list) { const i = paths.indexOf(p); if (i >= 0) paths.splice(i, 1); } if (list.includes(pathEdit.ps!)) selectPath(null); schedulePaths(L); bus.emit('paths'); };
  const undoIt = () => { list.forEach((p, j) => paths.splice(Math.min(idx[j], paths.length), 0, p)); schedulePaths(L); bus.emit('paths'); };
  doIt(); pushHistory(structEntry('bake', doIt, undoIt)); endGroup(list.length > 1 ? `bake ${list.length} paths` : 'bake path');
  tmp.dispose(); renderLayerPaths(L);
}
/** Bake decals that live in a mask into its paint effect (under its strokes). */
export function bakeMaskDecals(L: Layer, e: MaskEffect, list: any[]) {
  const dl: any[] = (e as any).decals || []; if (!list.length || !e.rts.m) return;
  const tmp = layerRT('mask'); fillRT(tmp, [0, 0, 0, 0]); decalHooks.renderMask(L, tmp, list.filter((d) => d.visible));
  beginGroup();
  pixelEdit(L, e.rts as any, ['m'], 'bake decal', (_k, old, nu) => { const u = matUnder.uniforms; u.uTop.value = old.texture; u.uBot.value = tmp.texture; u.uHasE.value = 0; u.uHasX.value = 0; pass(matUnder, nu); }, e);
  const idx = list.map((d) => dl.indexOf(d));
  const doIt = () => { for (const d of list) { const i = dl.indexOf(d); if (i >= 0) dl.splice(i, 1); } decalHooks2.deselect(list); schedulePaths(L); bus.emit('paths'); bus.emit('layer-props'); };
  const undoIt = () => { list.forEach((d, j) => dl.splice(Math.min(idx[j], dl.length), 0, d)); schedulePaths(L); bus.emit('paths'); bus.emit('layer-props'); };
  doIt(); pushHistory(structEntry('bake', doIt, undoIt)); endGroup(list.length > 1 ? `bake ${list.length} decals` : 'bake decal');
  tmp.dispose(); renderLayerPaths(L);
}
/** Bake from the UI: works out where the paths live. */
export function bakeAnyPaths(list: PathStroke[]) {
  const h = list.length ? homeOf(list[0]) : null; if (!h) return;
  if (h.e) bakeMaskPaths(h, list); else bakePaths(h.L as PaintLayer, list, []);
}
export const decalHooks2 = { deselect: (_d: any[]) => {} };
const waitingTex = new Set<Layer>();
function alphaTex(ps: PathStroke, L: Layer) {
  if (!ps.alpha) return null;
  const t = ps.alpha.tex || getTex(ps.alpha.url); if (t) { ps.alpha.tex = t; return t; }
  waitingTex.add(L); return null;
}
bus.on('tex-loaded', () => { for (const L of waitingTex) schedulePaths(L); waitingTex.clear(); });
export const hasPaths = (L: Layer) => (L.type === 'paint' && (L.paths?.length || (L as any).decals?.length)) || (L.type === 'fill' && !!(L as any).decalLayer) || L.mask?.effects.some((e) => (e as any).paths?.length || (e as any).decals?.length);
export function renderAllPaths() { for (const L of allLayers()) if (hasPaths(L)) renderLayerPaths(L); }

/** Paths as plain data (projects, clones). */
export function pathJSON(ps: PathStroke) {
  return {
    visible: ps.visible, brush: ps.brush, ch: ps.ch, opts: ps.opts, radius: ps.radius, text: (ps as any).text || undefined,
    alpha: ps.alpha ? { id: ps.alpha.id, name: ps.alpha.name, url: ps.alpha.url, useAlphaChannel: ps.alpha.useAlphaChannel } : null,
    anchors: ps.anchors.map((a) => [a.p.x, a.p.y, a.p.z, a.n.x, a.n.y, a.n.z, a.sharp ? 1 : 0]),
    arc: arcJSON(arcOf(ps.anchors as any)), sym: (ps as any).sym || undefined,
  };
}
function pathFromJSONBase(m: any): PathStroke {
  return {
    id: newUid(), visible: m.visible ?? true, brush: m.brush || {}, ch: m.ch, opts: m.opts, radius: m.radius, text: m.text || undefined,
    alpha: m.alpha ? { ...m.alpha, url: m.alpha.url, tex: getTex(m.alpha.url) } : null,
    anchors: (m.anchors || []).map((a: number[]) => ({ p: new THREE.Vector3(a[0], a[1], a[2]), n: new THREE.Vector3(a[3], a[4], a[5]), sharp: !!a[6] })),
  } as any;
}
export function pathFromJSON(m: any): PathStroke { const ps = pathFromJSONBase(m); const a = arcFromJSON(m.arc); if (a) setArc(ps.anchors as any, a); if (m.sym) (ps as any).sym = m.sym; return ps; }

// ---------------------------------------------------------------- selection and editing
/** Make a path the one being edited (its points show and the brush panel edits its settings), or none. */
export function selectPath(ps: PathStroke | null, L: Layer | null = activeLayer()) {
  if (pathEdit.ps === ps) return;
  clearXform();
  pathEdit.ps = ps; pathEdit.layer = ps ? L : null; pathEdit.fresh = false;
  if (ps) {
    // a path's settings belong to the Path tool: selecting one switches to it, so they never overwrite the Brush tool's
    if (S.tool !== 'path') { useToolProfile('path'); S.tool = 'path'; bus.emit('tool'); }
    path.anchors = ps.anchors as Anchor[];
    Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); S.ch = JSON.parse(JSON.stringify(ps.ch));
    Object.assign(S.path, { erase: false, fill: false, outline: true }, ps.opts);
    const tx = (ps as any).text; S.path.textOn = !!tx; if (tx) S.path.textStyle = { ...tx };
  } else {
    path.anchors = [];
    // these belong to the path you were editing: a new path starts plain
    Object.assign(S.path, { fill: false, closed: false, erase: false, textOn: false });
  }
  lastSig = sig();
  bus.emit('path'); bus.emit('brush'); bus.emit('brush-material'); bus.emit('paths');
}
pathHooks.current = () => pathEdit.ps;
pathHooks.select = (ps: PathStroke | null) => {
  if (!ps) return selectPath(null);
  const h = homeOf(ps);
  if (h && (S.active !== h.L.id || (h.e ? S.target !== 'mask' : S.target !== 'content'))) { S.active = h.L.id; S.target = h.e ? 'mask' : 'content'; S.effect = h.e ? h.e.id : null; bus.emit('layers'); }
  selectPath(ps, h?.L || null);
};

/** Called when the editor's points change. Starts a live path on a paint layer once there are two points. */
export function onPathChanged() {
  if (!pathEdit.ps && canLivePath() && path.anchors.length >= 2) {
    const home = currentHome(true);
    if (home) {
      const P = home.L; const list = home.list;
      const ps: PathStroke = { id: newUid(), anchors: path.anchors as any, visible: true, brush: snapBrush(), ch: JSON.parse(JSON.stringify(S.ch)), opts: snapOpts(), radius: brushRadiusAt(path.anchors[0].p), alpha: S.brush.alpha, text: snapText(), sym: anySym() ? JSON.parse(JSON.stringify(S.sym)) : undefined } as any;
      list.push(ps); pathEdit.ps = ps; pathEdit.layer = P; pathEdit.fresh = true;
      pushHistory(structEntry('new path', () => { if (!list.includes(ps)) list.push(ps); schedulePaths(P); bus.emit('paths'); }, () => { const i = list.indexOf(ps); if (i >= 0) list.splice(i, 1); if (pathEdit.ps === ps) selectPath(null); schedulePaths(P); bus.emit('paths'); }));
      lastSig = sig(); bus.emit('paths');
    }
  }
  if (pathEdit.ps) schedulePaths(pathEdit.layer);
}

const anySym = () => symActive();
/** Brush / material / path-option changes made while a path is selected go into that path. */
let lastSig = '';
const sig = () => JSON.stringify([snapBrush(), S.ch, snapOpts(), S.brush.alpha?.id || null, snapText() || null]);
let lastCheck = 0;
export function syncSelectedPath(now: number) {
  // only the Path tool's settings belong to a path (another tool's brush must never flow into it)
  const ps = pathEdit.ps; if (!ps || S.tool !== 'path' || now - lastCheck < 150) return; lastCheck = now;
  const sg = sig(); if (sg === lastSig) return;
  const before = { brush: ps.brush, ch: ps.ch, opts: ps.opts, alpha: ps.alpha, radius: ps.radius, text: (ps as any).text };
  const sizeChanged = ps.brush.size !== S.brush.size;
  ps.brush = snapBrush(); ps.ch = JSON.parse(JSON.stringify(S.ch)); ps.opts = snapOpts(); ps.alpha = S.brush.alpha; (ps as any).text = snapText();
  if (sizeChanged && ps.anchors.length) ps.radius = (before.radius * S.brush.size) / Math.max(1, before.brush.size);
  const after = { brush: ps.brush, ch: ps.ch, opts: ps.opts, alpha: ps.alpha, radius: ps.radius, text: (ps as any).text };
  lastSig = sg; schedulePaths(pathEdit.layer);
  const L = pathEdit.layer;
  pushHistory(structEntry('path settings', () => { Object.assign(ps, after); if (pathEdit.ps === ps) selectPathRefresh(); schedulePaths(L); }, () => { Object.assign(ps, before); if (pathEdit.ps === ps) selectPathRefresh(); schedulePaths(L); }));
}
function selectPathRefresh() { const ps = pathEdit.ps!; if (S.tool !== 'path') return; Object.assign(S.brush, ps.brush, { alpha: ps.alpha }); S.ch = JSON.parse(JSON.stringify(ps.ch)); Object.assign(S.path, { erase: false, fill: false, outline: true }, ps.opts); const tx = (ps as any).text; S.path.textOn = !!tx; if (tx) S.path.textStyle = { ...tx }; lastSig = sig(); bus.emit('brush'); bus.emit('brush-material'); }

export function deletePath(ps: PathStroke) {
  const h = homeOf(ps); if (!h) return; const L = h.L;
  const list = h.list; const i = list.indexOf(ps);
  const doIt = () => { const j = list.indexOf(ps); if (j >= 0) list.splice(j, 1); if (pathEdit.ps === ps) selectPath(null); schedulePaths(L); bus.emit('paths'); };
  const undoIt = () => { list.splice(Math.min(i, list.length), 0, ps); schedulePaths(L); bus.emit('paths'); };
  doIt(); pushHistory(structEntry('delete path', doIt, undoIt));
}
export function togglePathVisible(ps: PathStroke) {
  const L = homeOf(ps)?.L; if (!L) return;
  const flip = () => { ps.visible = !ps.visible; schedulePaths(L); bus.emit('paths'); };
  flip(); pushHistory(structEntry(ps.visible ? 'show path' : 'hide path', flip, flip));
}
/** Move a whole path by a model-space offset (then the points settle back onto the surface). */
export function movePathBy(ps: PathStroke, delta: THREE.Vector3, snap: (p: THREE.Vector3) => { p: THREE.Vector3; n: THREE.Vector3 } | null) {
  for (const a of ps.anchors) { const sn = snap(a.p.clone().add(delta)); if (sn) { a.p.copy(sn.p); a.n.copy(sn.n); } }
  bus.emit('path');
}
export const layerPaths = (): PathStroke[] => currentHome(false)?.list || [];
/** Clear button / Esc: delete the selected live path, or drop the unsaved points. */
export function clearOrDeletePath() { if (pathEdit.ps) deletePath(pathEdit.ps); else { const b = pathSnap(); path.anchors.length = 0; bus.emit('path'); void b; } }
export function finishPath() { if (pathEdit.ps) selectPath(null); else if (path.anchors.length) { path.anchors.length = 0; bus.emit('path'); } }
bus.on('path', onPathChanged);
// leaving the layer or the tool ends editing
bus.on('layers', () => { if (pathEdit.ps && (!pathEdit.layer || S.active !== pathEdit.layer.id)) selectPath(null); });
bus.on('texset-switch', () => selectPath(null));
bus.on('project', () => { pathEdit.ps = null; pathEdit.layer = null; });
export { pathSnap, symVariants };
export type { RT };
