// Painting: brush strokes in 3D with mirroring and occlusion, the path tool, polygon fill and the material picker.
import * as THREE from 'three';
import { S, Ch, PAINT_CH, activeLayer, activeEffect, Layer, MaskEffect, PaintLayer, allLayers , liveHooks , decalPaintHook } from '../core/state';
import { TS } from '../layers/sets';
import { G, RES, view, modelMesh, modelGroup, uvMesh, subsetMesh, depthScene, depthMesh, markDirty, requestRender, layerRT, meshMaps } from '../core/core';
import { renderer, makeRT, renderUV, pass, readRT, FLOAT_OK, RT, HF } from '../gl/gpu';
import { islandMap, islandAt, seamCopies } from './uvislands';
import { clampToSelection } from './selection';
import { matDab2D, MAXD2, dab2Arr, dab2M, dab2I, matStencilUV, matSmudge, matCopy, matDilate } from '../gl/shaders';
import { matDabN, matCovNormal, matDab2DN } from '../gl/shaders';
import { matDab, matCommit, matDepth, matSolidUV, matColorSim, matPickA, matPick, MAXD, dabArr, dabNArr, dabTArr, matMask, uvMat, ACCUM } from '../gl/shaders';
import { M, modelScale, ensureAdjacency } from '../core/model';
import { PREFS } from '../core/prefs';
import { fillRT, layerChannels, newMask, newEffect, layerChange, markMaskDirty } from '../layers/layers';
import { pushHistory, history, H, structEntry, beginGroup, endGroup } from '../core/history';
import { getTex, texError } from '../core/textures';
import { bus, clamp, hexToRgb, rgbToHex } from '../util';
import { toast } from '../ui/toast';
import { geoCover, strokeGeoFlags, hiddenCover } from '../layers/geomask';
import { HIDDEN, faceHidden } from '../viewport/hideparts';
import { spawnParticles } from './particlesim';

/** Paint tool state that is not saved: the clone source (texture space) and the offset of an aligned clone. */
export const PT = { cloneSrc: null as THREE.Vector2 | null, cloneOff: null as THREE.Vector2 | null };
/** Set the stroke-source uniforms of a stroke material for one key (null clears them). */
export function setSrc(u: any, st: LiveStroke | null, k: string) {
  const m = st?.src ? st.src.mode[k] ?? 0 : 0;
  u.uSrcMode.value = m; u.uSrcTex.value = m ? st!.src!.tex[k] : null; u.uSrcOff.value.copy(m ? st!.src!.off : new THREE.Vector2());
}
/** The projection image, as the camera sees it now, laid into texture space (null without an image). */
export function stencilUV(): RT | null {
  const P = S.stencil; if (!P.url) return null;
  const tex = getTex(P.url); if (!tex) return null;
  const img: any = tex.image; const r = view.rect3D(); const cam = view.camera;
  cam.updateMatrixWorld(); modelGroup.updateMatrixWorld(true);
  const u = matStencilUV.uniforms;
  u.uImg.value = tex; u.uCenter.value.set(P.x, P.y); u.uScale.value = P.scale; u.uRot.value = THREE.MathUtils.degToRad(P.rot);
  u.uAspV.value = r.width / Math.max(1, r.height); u.uAspI.value = img ? img.width / Math.max(1, img.height) : 1;
  u.uMVP.value.copy(cam.projectionMatrix).multiply(cam.matrixWorldInverse).multiply(modelMesh.matrixWorld);
  const rt = makeRT(RES, RES); renderUV(matStencilUV, rt, uvMesh); uvMesh.material = matMask;
  return rt;
}

/** One brush stamp. `ray` (model space) is the camera ray it was cast along, when it came from the cursor: its
 *  symmetry copies are cast along the mirrored ray (see onSurface). */
export interface Dab { p: THREE.Vector3; n: THREE.Vector3; r: number; f: number; t?: THREE.Vector3; ray?: { o: THREE.Vector3; d: THREE.Vector3 } }
interface LiveStroke {
  layer: Layer; mode: 'paint' | 'erase'; modeCode: number; keys: string[]; chs: Ch[];
  values: Record<string, number[]>; opacity: number; variants: THREE.Matrix4[]; useDepth: boolean; pending: Dab[]; any: boolean;
  alpha: THREE.Texture | null; alphaA: boolean;
  effect: MaskEffect | null; maskValue: number; holder: Record<string, RT | undefined>;
  pending2: { u: number; v: number; r: number; f: number; m?: [number, number, number, number]; isl?: number }[];
  /** 2D view: the UV island the stroke started on (for “Start island only”). */
  isl0?: number;
  /** Stroke value from textures (projection, clone): mode per key (see srcVal in the shaders), shared offset. */
  src?: { mode: Record<string, number>; tex: Record<string, THREE.Texture | null>; off: THREE.Vector2; needOff: boolean; owned: RT[] };
  /** The brush's Normal channel: the stroke's normals are painted into G.strokeN alongside its coverage. */
  nrm?: boolean;
  /** Smudge: the layer is changed dab by dab; these are the textures from before the stroke (for undo). */
  smudge?: { orig: Record<string, RT>; prev: THREE.Vector2 | null; cur: THREE.Vector2 | null };
}
export const live = { stroke: null as LiveStroke | null };
/** When set, the next click on the model reports its UV instead of painting (used by color selection). */
export const pickHook = { fn: null as null | ((uv: THREE.Vector2) => void) };
export function readAt(rt: RT, uv: THREE.Vector2): number[] {
  const px = new Uint8Array(4); matPick.uniforms.uSrc.value = rt.texture; matPick.uniforms.uAt.value.copy(uv); pass(matPick, pickRT); renderer.readRenderTargetPixels(pickRT, 0, 0, 1, 1, px); return [px[0] / 255, px[1] / 255, px[2] / 255];
}

export function chValue(ch: string, src: { v: any }): number[] {
  if (ch === 'color') { const [r, g, b] = hexToRgb(src.v); return [r, g, b, 1]; }
  return [src.v, src.v, src.v, 1];
}

// symmetry lives in ./symmetry (planes, radial copies, their display and handles)
import { symVariants } from './symmetry';
export { symVariants };

// ---------------------------------------------------------------- occlusion depth maps (one per mirror variant)
let depthRTs: RT[] = []; let depthSize = [0, 0];
function renderDepthMaps(variants: THREE.Matrix4[]) {
  const r = view.rect3D();
  const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
  if (depthSize[0] !== w || depthSize[1] !== h || depthRTs.length < variants.length) {
    for (const d of depthRTs) d.dispose();
    depthRTs = variants.map(() => makeRT(w, h, { type: FLOAT_OK ? THREE.FloatType : THREE.UnsignedByteType, nearest: true, depth: true }));
    depthSize = [w, h];
  }
  const cam = view.camera; cam.updateMatrixWorld(); modelGroup.updateMatrixWorld(true);
  depthMesh.matrix.copy(modelMesh.matrixWorld); depthMesh.matrixWorldNeedsUpdate = true;
  matDepth.uniforms.uFar.value = cam.far;
  variants.forEach((m, i) => {
    matDepth.uniforms.uRefl.value.copy(m);
    renderer.setRenderTarget(depthRTs[i]); renderer.setClearColor(0xffffff, 1); renderer.clear(); renderer.render(depthScene, cam);
  });
  renderer.setClearColor(0x000000, 0);
}

// ---------------------------------------------------------------- strokes
/** Which paint effect a mask stroke goes into; creates a black mask / paint effect when needed. */
export function maskTarget(L: Layer): MaskEffect | null {
  const sel = activeEffect();
  if (sel && sel.type === 'paint') return sel;
  if (!L.mask) {
    if (S.tool === 'poly') { // polygon fill places the layer on the faces you click: black mask, paint white
      layerChange(L, 'add black mask', () => { L.mask = newMask(0); });
      if (S.brush.maskValue < 0.5) { S.brush.maskValue = 1; bus.emit('brush-material'); }
      toast('Added a black mask. Filled polygons show this layer.');
    } else {
    // a white mask keeps everything visible; the brush then paints black so strokes cut the layer away (X swaps)
    layerChange(L, 'add white mask', () => { L.mask = newMask(1); });
    if (S.brush.maskValue > 0.5) { S.brush.maskValue = 0; bus.emit('brush-material'); }
    toast('Added a white mask. The brush now paints black into it to hide this layer; press X to paint white.', 'ok', undefined, 5000);
    }
  }
  const top = [...L.mask!.effects].reverse().find((e) => e.type === 'paint');
  if (top) { S.effect = top.id; return top; }
  const e = newEffect('paint'); e.name = 'Paint';
  layerChange(L, 'add paint effect', () => { L.mask!.effects.push(e); });
  S.effect = e.id; S.target = 'mask'; bus.emit('layers');
  return e;
}

export function beginStroke(mode: 'paint' | 'erase', o: { useDepth?: boolean; opacity?: number; alpha?: boolean; kind?: 'stencil' | 'clone' | 'smudge' | null } = {}): boolean {
  liveHooks.settle();
  const L = activeLayer(); const md = M.model;
  if (!md || !L) { toast('Add a layer first'); return false; }
  if (!L.visible) { toast('The selected layer is hidden. Show it to paint.'); return false; }
  if (L.type === 'folder' && S.target !== 'mask') { toast('Folders hold layers. Select a layer, or the folder’s mask, to paint.'); return false; }
  let keys: string[]; let chs: Ch[]; let effect: MaskEffect | null = null; let holder: Record<string, RT | undefined>;
  // a decal layer holds its decal: brush paint goes onto its own paint layer just above (made the first time)
  if (L.type === 'paint' && S.target !== 'mask' && mode === 'paint' && (L as any).decalLayer && decalPaintHook.fn?.(L)) return beginStroke(mode, o);
  if (L.type === 'paint' && S.target !== 'mask') {
    keys = PAINT_CH.filter((c) => (S.ch as any)[c].on); chs = keys.slice() as Ch[]; holder = L.rt as any;
    // the Normal channel: the layer gets a normal texture the first time it is painted (empty: no normal anywhere)
    const nb = S.brush.nrm; const nrmOn = !!nb?.on && (nb.mode === 'shape' || !!nb.url) && !o.kind && !(['stencil', 'clone', 'smudge'] as string[]).includes(S.tool);
    if (nrmOn) { if (!L.rt.normal) { L.rt.normal = layerRT('normal'); fillRT(L.rt.normal, [0, 0, 0, 0]); } keys.push('normal'); chs.push('normal'); }
    else if (mode === 'erase' && L.rt.normal && nb?.on) { keys.push('normal'); chs.push('normal'); }
    if (!keys.length) { toast('Turn on at least one channel in the brush material'); return false; }
    // the eraser also takes away live path / decal paint (kept in the layer's path-erase mask until baked)
    if (mode === 'erase' && (L.paths?.length || (L as any).decals?.length)) { ensurePathErase(L); keys.push('pe'); for (const c of PAINT_CH) if (!chs.includes(c)) chs.push(c); }
  } else {
    const was = S.target === 'mask' ? S.effect : null; effect = maskTarget(L); if (!effect) return false;
    keys = ['m']; chs = layerChannels(L); holder = effect.rts as any; S.target = 'mask';
    // the selection goes where the paint goes: Layers and Properties show the mask from the first stroke on
    if (was !== S.effect) { bus.emit('layers'); bus.emit('layer-props'); }
  }
  const modeCode = mode === 'erase' ? 1 : 0;
  const values: Record<string, number[]> = {}; for (const c of PAINT_CH) values[c] = chValue(c, (S.ch as any)[c]);
  const mv = S.brush.maskValue; values.m = [mv, mv, mv, 1]; values.pe = [1, 1, 1, 1];
  const variants = symVariants();
  const useDepth = o.useDepth ?? S.brush.occlusion;
  fillRT(G.stroke, [0, 0, 0, 0]);
  if (useDepth) renderDepthMaps(variants);
  const al = o.alpha === false ? null : S.brush.alpha;
  const alpha = al ? getTex(al.url) : null;
  live.stroke = { layer: L, mode, modeCode, keys, chs, values, opacity: o.opacity ?? S.brush.opacity, variants, useDepth, pending: [], any: false, alpha, alphaA: !!al?.useAlphaChannel, effect, maskValue: mv, holder, pending2: [] };
  const st = live.stroke;
  if (mode === 'paint' && keys.includes('normal')) {
    // the stroke's normals: a buffer like the coverage one, read by the commit (and the live view) as the normal value
    if (!strokeN || strokeN.width !== RES) { strokeN?.dispose(); strokeN = makeRT(RES, RES, { type: HF }); }
    fillRT(strokeN, [0, 0, 0, 0]); st.nrm = true; values.normal = [0.5, 0.5, 1, 1]; nrmTex();
    st.src = { mode: { normal: 4 }, tex: { normal: strokeN.texture }, off: new THREE.Vector2(), needOff: false, owned: [] };
  } else if (keys.includes('normal')) values.normal = [0.5, 0.5, 1, 1];
  const kind = o.kind ?? (mode === 'paint' && (S.tool === 'stencil' || S.tool === 'clone' || S.tool === 'smudge') ? S.tool : null);
  if (kind === 'stencil') {
    const rt = stencilUV(); if (!rt) { live.stroke = null; toast('Pick a projection image first (Properties, or drag one from the assets).'); return false; }
    const m: Record<string, number> = {}; const t: Record<string, THREE.Texture | null> = {};
    for (const k of keys) { m[k] = k === 'color' ? 1 : k === 'm' ? 3 : k === 'pe' ? 0 : 2; t[k] = rt.texture; }
    st.src = { mode: m, tex: t, off: new THREE.Vector2(), needOff: false, owned: [rt] };
  } else if (kind === 'clone') {
    if (!PT.cloneSrc) { live.stroke = null; toast('Ctrl+click the model to set where the clone tool copies from.'); return false; }
    const m: Record<string, number> = {}; const t: Record<string, THREE.Texture | null> = {}; const owned: RT[] = [];
    for (const k of keys) {
      if (k === 'pe') { m[k] = 0; t[k] = null; continue; }
      if (k === 'm') { m[k] = 1; t[k] = holder.m!.texture; continue; }
      const out = G.out[k as Ch]; if (!out) { m[k] = 0; t[k] = null; continue; }
      const cp = makeRT(RES, RES, { type: HF }); const c = matCopy.uniforms; c.uSrc.value = out.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, cp);
      owned.push(cp); m[k] = 1; t[k] = cp.texture;
    }
    const aligned = S.clone.aligned && PT.cloneOff;
    st.src = { mode: m, tex: t, off: aligned ? PT.cloneOff!.clone() : new THREE.Vector2(), needOff: !aligned, owned };
  } else if (kind === 'smudge') {
    st.keys = st.keys.filter((k) => k !== 'pe');
    st.smudge = { orig: {}, prev: null, cur: null };
    for (const k of st.keys) st.smudge.orig[k] = holder[k]!;
  }
  return true;
}

let strokeN: RT | null = null;
/** The normal-map picture the brush stamps (null while it loads). */
const nrmTex = () => { const nb = S.brush.nrm; return nb?.mode === 'image' && nb.url ? getTex(nb.url) : null; };
/** Symmetry copies of the stamps: each stamp's mirrored (or turned) spot moved onto the nearest surface, given back
 *  in the original side's frame (the shader applies the copy's matrix). On an exactly symmetrical mesh this changes
 *  nothing; on one that is not, the copy still lands on the skin instead of floating above or inside it. */
function onSurface(ds: Dab[], m: THREE.Matrix4): Dab[] {
  const mi = m.clone().invert(); const bb = M.model?.bbox; const lim = bb ? bb.getSize(new THREE.Vector3()).length() * 0.08 : Infinity;
  const q = new THREE.Vector3(), nn = new THREE.Vector3(); const rng = snapRange();
  const bt = (M.model!.geometry as any).boundsTree; const ray = new THREE.Ray(); const o2 = new THREE.Vector3();
  return ds.map((d) => {
    q.copy(d.p).applyMatrix4(m);
    // a stamp from the cursor: cast its camera ray mirrored (the mirrored camera, looking through the mirrored cursor)
    // and stamp where that ray meets the model, as Substance mirrors a stroke. On a part that sits a little off its
    // mirror image (form1's legs are 4 units apart from it) the copy lands on the matching visible spot instead of
    // inside the part or on a neighboring facet.
    if (d.ray && bt) {
      ray.origin.copy(d.ray.o).applyMatrix4(m); o2.copy(d.ray.o).add(d.ray.d).applyMatrix4(m); ray.direction.subVectors(o2, ray.origin).normalize();
      const h = bt.raycastFirst(ray, THREE.DoubleSide) as { point: THREE.Vector3; faceIndex: number } | null;
      if (h && h.point.distanceTo(q) <= lim) {
        const n = paintNormalAt(h.faceIndex, h.point) || triNormal(h.faceIndex);
        return { ...d, p: h.point.clone().applyMatrix4(mi), n: n.transformDirection(mi) };
      }
    }
    // otherwise (path stamps, or nothing on the mirrored ray): along the stamp's own mirrored normal
    const sn = snapAlong(q, nn.copy(d.n).transformDirection(m), rng);
    if (!sn || sn.p.distanceTo(q) > lim) return d;   // nothing close: keep the plain mirror
    return { ...d, p: sn.p.clone().applyMatrix4(mi) };
  });
}
export function flushDabs() {
  const st = live.stroke;
  if (!st || (!st.pending.length && !st.pending2.length)) return;
  if (st.smudge) fillRT(G.stroke, [0, 0, 0, 0]);
  if (st.pending2.length) {
    setEdge(matDab2D.uniforms);
    const u2 = matDab2D.uniforms; u2.uHard.value = Math.min(0.97, S.brush.hardness); u2.uShape.value.set(Math.max(0.02, S.brush.stretch ?? 1), S.brush.skew ?? 0, (S.brush.angle * Math.PI) / 180);
    u2.uUseAlpha.value = st.alpha ? 1 : 0; u2.uAlpha.value = st.alpha; u2.uAlphaA.value = st.alphaA ? 1 : 0;
    for (let i = 0; i < st.pending2.length; i += MAXD2) {
      const batch = st.pending2.slice(i, i + MAXD2);
      let anyIsl = false;
      batch.forEach((d, j) => { dab2Arr[j].set(d.u, d.v, d.r, d.f); const m = d.m; if (m) dab2M[j].set(m[0], m[1], m[2], m[3]); else dab2M[j].set(1, 0, 0, 1); dab2I[j] = d.isl || 0; if (d.isl) anyIsl = true; });
      u2.uCount.value = batch.length; u2.uPix.value = S.brush.pixel ? 1 : 0;
      const im = anyIsl ? islandMap() : null; u2.uUseIsl.value = im ? 1 : 0; u2.uIsl.value = im ? im.rt.texture : null;
      const ac = renderer.autoClear; renderer.autoClear = false; pass(matDab2D, G.stroke);
      // a normal-map picture: the same stamps paint their normals (the shape mode works from the coverage, below)
      const nt = st.nrm && strokeN && S.brush.nrm.mode === 'image' ? nrmTex() : null;
      if (nt) { const un = matDab2DN.uniforms as any; for (const k in u2) if (un[k]) un[k].value = (u2 as any)[k].value; un.uNTex.value = nt; un.uNStr.value = S.brush.nrm.strength; un.uNFlipG.value = S.brush.nrm.flipG ? 1 : 0; pass(matDab2DN, strokeN!); }
      renderer.autoClear = ac;
    }
    st.pending2.length = 0; st.any = true;
    clampToSelection(G.stroke);
  }
  if (st.pending.length) {
    const u = matDab.uniforms; const cam = view.camera;
    cam.updateMatrixWorld();
    u.uProj.value.copy(cam.projectionMatrix); u.uFar.value = cam.far; u.uUseDepth.value = st.useDepth ? 1 : 0;
    u.uBias.value = (0.012 * 1.6) / cam.far; u.uHard.value = Math.min(0.97, S.brush.hardness); u.uPix.value = S.brush.pixel ? 1 : 0;
    u.uWrap.value = Math.cos(THREE.MathUtils.degToRad(S.brush.wrap));
    u.uUseAlpha.value = st.alpha ? 1 : 0; u.uAlpha.value = st.alpha; u.uAlphaA.value = st.alphaA ? 1 : 0;
    u.uShape.value.set(Math.max(0.02, S.brush.stretch ?? 1), S.brush.skew ?? 0);
    // geometry mask: dabs skip the triangles of parts this layer (or a folder around it) hides, so paint cannot bleed onto them
    const gf = strokeGeoFlags(st.layer); u.uHasGeo.value = gf ? 1 : 0; u.uGeoFlags.value = gf;
    setEdge(u);
    const sc = S.brush.screen; const stex = sc.on && sc.url ? getTex(sc.url) : null;
    u.uScrOn.value = stex ? 1 : 0; u.uScr.value = stex; u.uScrScale.value = sc.scale; u.uScrInv.value = sc.invert ? 1 : 0;
    { const vr = view.rect3D(); const img: any = stex?.image; u.uScrAsp.value = (vr.width / Math.max(1, vr.height)) / (img ? img.width / Math.max(1, img.height) : 1); }
    // many dabs (particles, fast strokes): group them by place so each batch touches only a small part of the model,
    // then draw just the triangles near that batch instead of the whole mesh (the expensive part on big models)
    if (st.pending.length > MAXD && !st.smudge) sortDabsByCell(st.pending);
    const ext = Math.max(1, S.brush.stretch ?? 1) * (1 + Math.abs(S.brush.skew ?? 0)) * (st.alpha ? 1.45 : 1.02);
    st.variants.forEach((m, vi) => {
      u.uRefl.value.copy(m); u.uTolAbs.value = 0;
      // the mirrored / turned copies (like Substance): each stamp is mirrored, then put onto the surface that is
      // really there (meshes are rarely an exact mirror), and painted exactly like the original stamp
      const list = vi === 0 ? st.pending : onSurface(st.pending, m);
      u.uMV.value.copy(cam.matrixWorldInverse).multiply(modelMesh.matrixWorld).multiply(m);
      u.uDepth.value = st.useDepth ? depthRTs[vi].texture : null;
      for (let i = 0; i < list.length; i += MAXD) {
        const to = Math.min(list.length, i + MAXD);
        for (let k = i; k < to; k++) {
          const d = list[k], j = k - i;
          dabArr[j].set(d.p.x, d.p.y, d.p.z, d.r); dabNArr[j].set(d.n.x, d.n.y, d.n.z, d.f);
          const t = d.t || anyPerp(d.n); dabTArr[j].set(t.x, t.y, t.z, 0);
        }
        u.uCount.value = to - i;
        // the triangles near this batch's stamps, where this copy lands (a mirrored or turned copy is elsewhere)
        const near = nearMesh(list, i, to, ext, m);
        renderUV(matDab, G.stroke, near, true);
        // (a picture still loading paints no normals rather than the shape's)
        if (st.nrm && strokeN && S.brush.nrm.mode === 'image' && nrmTex()) {
          // the same dabs, painting their normals (same shape, occlusion and geometry mask)
          const un = matDabN.uniforms as any; for (const k in u) if (un[k]) un[k].value = (u as any)[k].value;
          const nb = S.brush.nrm; const nt = nrmTex();
          un.uNMode.value = 1; un.uNTex.value = nt; un.uNStr.value = nb.strength; un.uNSunk.value = nb.sunk ? 1 : 0; un.uNFlipG.value = nb.flipG ? 1 : 0;
          renderUV(matDabN, strokeN, near, true); near.material = matDab;
        }
      }
    });
    st.pending.length = 0; st.any = true; clampToSelection(G.stroke);
  }
  if (S.brush.seamPad && !st.smudge && !S.brush.pixel) padSeams();   // (the pixel brush keeps hard texels)
  // normal detail from the shape: from the whole stroke so far (one smooth bevel, not a bump per dab)
  if (st.nrm && strokeN && S.brush.nrm.mode !== 'image') {
    const nb = S.brush.nrm; const u = matCovNormal.uniforms; u.uStroke.value = G.stroke.texture; u.uTexel.value.set(1 / RES, 1 / RES);
    u.uStr.value = nb.strength * 8 * (RES / 1024); u.uSunk.value = nb.sunk ? 1 : 0; pass(matCovNormal, strokeN);
  }
  if (st.smudge) applySmudge(st);
  if (st.effect && st.layer.mask) st.layer.mask.dirty = true;
  markDirty(st.chs);
}

/** Near-dab subsets: a few reusable meshes sharing the model's vertex buffers, each with its own small index list. */
const nearPool: THREE.Mesh[] = [];
let nearBuf: Uint32Array[] = [];
const _nb = new THREE.Box3(), _tb = new THREE.Box3();
export const flushStats = { batches: 0, tris: 0, full: 0, off: false };
function nearMesh(list: Dab[], from: number, to: number, ext: number, where: THREE.Matrix4, slot = 0): THREE.Mesh {
  const full = M.model?.geometry as any; const bt = full?.boundsTree; const src = uvMesh.geometry;
  flushStats.batches++;
  if (!bt || !full.index || flushStats.off) { flushStats.full++; return uvMesh; }
  _nb.makeEmpty();
  for (let k = from; k < to; k++) { const d = list[k]; const r = d.r * ext; _nb.expandByPoint(_v.set(d.p.x - r, d.p.y - r, d.p.z - r)); _nb.expandByPoint(_v.set(d.p.x + r, d.p.y + r, d.p.z + r)); }
  _nb.applyMatrix4(where);   // the symmetry copy being drawn (mirror / rotation): its stamps sit elsewhere on the model
  // which faces belong to the texture set being painted (uvMesh holds only that set's index range)
  const t = TS.sets.length > 1 ? TS.sets[TS.cur] : null; const lo = t ? t.range.start : 0, hi = t ? t.range.start + t.range.count : Infinity;
  const total = (src.index ? src.index.count : full.index.count) / 3;
  const idx = full.index.array as ArrayLike<number>;
  let buf = nearBuf[slot]; if (!buf) buf = nearBuf[slot] = new Uint32Array(3072);
  let n = 0; const limit = total * 0.55;
  let tooMany = false;
  bt.shapecast({
    intersectsBounds: (box: THREE.Box3) => (tooMany ? 0 : _nb.intersectsBox(box) ? (_nb.containsBox(box) ? 2 : 1) : 0),
    intersectsTriangle: (tri: any, f: number) => {
      if (f < lo || f >= hi) return false;
      _tb.makeEmpty(); _tb.expandByPoint(tri.a); _tb.expandByPoint(tri.b); _tb.expandByPoint(tri.c);
      if (!_tb.intersectsBox(_nb)) return false;
      if (n * 3 + 3 > buf.length) { const nb2 = new Uint32Array(buf.length * 2); nb2.set(buf); buf = nearBuf[slot] = nb2; }
      buf[n * 3] = idx[f * 3]; buf[n * 3 + 1] = idx[f * 3 + 1]; buf[n * 3 + 2] = idx[f * 3 + 2]; n++;
      if (n > limit) { tooMany = true; return true; }
      return false;
    },
  });
  if (tooMany) { flushStats.full++; return uvMesh; }
  flushStats.tris += n;
  let mesh = nearPool[slot];
  if (!mesh) { mesh = nearPool[slot] = new THREE.Mesh(new THREE.BufferGeometry(), matMask); mesh.frustumCulled = false; }
  let g = mesh.geometry;
  // one index buffer per slot, reused (re-uploaded only for the part that changed); a bigger one replaces it when needed
  const ia = g.index;
  if (!ia || ia.array.length < n * 3) {
    g.dispose(); g = mesh.geometry = new THREE.BufferGeometry();
    const cap = Math.max(3072, 1 << Math.ceil(Math.log2(n * 3)));
    const at = new THREE.BufferAttribute(new Uint32Array(cap), 1); at.setUsage(THREE.DynamicDrawUsage); g.setIndex(at);
  }
  for (const [k, a] of Object.entries(src.attributes)) if (g.attributes[k] !== a) g.setAttribute(k, a);
  for (const k of Object.keys(g.attributes)) if (!src.attributes[k]) g.deleteAttribute(k);
  const at = g.index!; (at.array as Uint32Array).set(buf.subarray(0, n * 3));
  at.clearUpdateRanges(); at.addUpdateRange(0, n * 3); at.needsUpdate = true;
  g.setDrawRange(0, n * 3);
  return mesh;
}
const _v = new THREE.Vector3();
/** Sort dabs into spatial cells (z-order-ish) so neighboring dabs land in the same batch. Order inside a flush does
 *  not change the result for normal paint (dabs combine by max/accumulate into the stroke buffer). */
function sortDabsByCell(list: Dab[]) {
  let rmax = 0; for (const d of list) rmax = Math.max(rmax, d.r);
  const c = 1 / Math.max(1e-6, rmax * 6);
  const key = (d: Dab) => { const x = Math.floor(d.p.x * c) & 1023, y = Math.floor(d.p.y * c) & 1023, z = Math.floor(d.p.z * c) & 1023; return part(x) | (part(y) << 1) | (part(z) << 2); };
  const keyed = list.map((d) => [key(d), d] as const); keyed.sort((a, b) => a[0] - b[0]);
  for (let i = 0; i < list.length; i++) list[i] = keyed[i][1];
}
function part(v: number) { v &= 1023; v = (v | (v << 16)) & 0x030000ff; v = (v | (v << 8)) & 0x0300f00f; v = (v | (v << 4)) & 0x030c30c3; v = (v | (v << 2)) & 0x09249249; return v; }
/** Seams: carry the stroke a few texels past the UV island borders (into the empty space around them),
 *  so texture filtering at a seam never reads unpainted pixels and no gap shows across a UV split. */
let padA: RT | null = null, padB: RT | null = null;
function padSeams() {
  if (!padA || padA.width !== RES) { padA?.dispose(); padB?.dispose(); padA = makeRT(RES, RES, { type: HF, nearest: true }); padB = makeRT(RES, RES, { type: HF, nearest: true }); }
  const u = matDilate.uniforms; u.uMask.value = G.mask.texture; u.uTexel.value.set(1 / RES, 1 / RES);
  u.uTex.value = G.stroke.texture; u.uStep.value = 1; u.uFirst.value = 1; pass(matDilate, padA);
  u.uTex.value = padA.texture; u.uStep.value = 2; u.uFirst.value = 0; pass(matDilate, padB);
  const c = matCopy.uniforms; c.uSrc.value = padB.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, G.stroke);
}
/** Smudge: pull each touched texel from where the brush was a moment ago (in texture space). */
function applySmudge(st: LiveStroke) {
  const sm = st.smudge!; if (!sm.cur) return;
  const d = sm.prev ? sm.cur.clone().sub(sm.prev) : new THREE.Vector2(); sm.prev = sm.cur.clone();
  if (d.lengthSq() > 0.01) return; // jumped across a seam or between parts
  const u = matSmudge.uniforms; u.uStroke.value = G.stroke.texture; u.uD.value.copy(d); u.uStr.value = S.smudge.strength * st.opacity;
  const gc = strokeGeo(st.layer); u.uHasGeo.value = gc ? 1 : 0; u.uGeoT.value = gc ? gc.texture : null;
  for (const k of st.keys) {
    const old = st.holder[k]!; const nu = layerRT(k === 'm' ? 'mask' : k);
    u.uOld.value = old.texture; pass(matSmudge, nu); st.holder[k] = nu;
    if (old !== sm.orig[k]) old.dispose();
  }
  u.uHasGeo.value = 0; u.uGeoT.value = null;
  if (st.layer.type === 'paint') st.layer.thumbDirty = true;
}

/** The mask that hides erased parts of a paint layer's live paths and decals (white = keep). */
export function ensurePathErase(L: PaintLayer) {
  const r = L.rt as any; if (!r.pe) { r.pe = layerRT('pe'); fillRT(r.pe, [1, 1, 1, 1]); }
  return r.pe as RT;
}
/** The geometry mask a stroke on this layer obeys: its own, or the nearest folder's around it. */
function strokeGeo(L: Layer) {
  const v = hiddenCover(L); if (v) return v;   // parts hidden in the view take no paint either
  let X: Layer | null = L;
  while (X) { const c = geoCover(X); if (c) return c; X = parentOf(X); }
  return null;
}
const parentOf = (L: Layer): Layer | null => { for (const F of allLayers()) if (F.type === 'folder' && F.children.includes(L)) return F; return null; };
export function endStroke(label?: string) {
  if (REC.on && REC.cur) { REC.cur = null; bus.emit('recorder'); }
  const st = live.stroke;
  if (!st) { stampSt.on = false; return; }
  if (stampSt.on) placeStamp();
  flushDabs();
  live.stroke = null;
  const L = st.layer;
  const done = () => { if (st.src) for (const r of st.src.owned) r.dispose(); };
  if (!st.any) { done(); if (st.effect) markMaskDirty(L); markDirty(st.chs); return; }
  if (st.smudge) {
    const e = { type: 'pixels' as const, layer: L, holder: st.holder, effect: st.effect || undefined, rts: { ...st.smudge.orig } as Record<string, RT>, label: label || 'smudge' };
    L.thumbDirty = true; if (st.effect) { st.effect.thumbDirty = true; markMaskDirty(L); }
    pushHistory(e as any); markDirty(st.chs); return;
  }
  if (st.src?.needOff === false && S.tool === 'clone') PT.cloneOff = st.src.off.clone();
  clampToSelection(G.stroke);   // fills and gradients write the buffer directly: keep them inside the selection too
  const e = { type: 'pixels' as const, layer: L, holder: st.holder, effect: st.effect || undefined, rts: {} as Record<string, RT>, label: label || (st.mode === 'erase' ? 'erase' : st.effect ? 'paint mask' : 'stroke') };
  const u = matCommit.uniforms; u.uStroke.value = G.stroke.texture; u.uOpacity.value = st.opacity; u.uMode.value = st.modeCode;
  // geometry mask: the stroke is dropped on mesh parts this layer (or a folder around it) hides
  const gc = strokeGeo(L); u.uHasGeo.value = gc ? 1 : 0; u.uGeoT.value = gc ? gc.texture : null;
  for (const k of st.keys) {
    const old = st.holder[k]!; const nu = layerRT(k === 'm' ? 'mask' : k);
    u.uOld.value = old.texture; u.uVal.value.fromArray(st.values[k]);
    setSrc(u, st, k);
    pass(matCommit, nu); st.holder[k] = nu; e.rts[k] = old;
  }
  setSrc(u, null, ''); done();
  u.uHasGeo.value = 0; u.uGeoT.value = null;
  L.thumbDirty = true;
  if (st.effect) { st.effect.thumbDirty = true; markMaskDirty(L); }
  pushHistory(e as any); markDirty(st.chs);
}
export function cancelStroke() { const st = live.stroke; live.stroke = null; if (st) { if (st.src) for (const r of st.src.owned) r.dispose(); if (st.smudge) for (const k of st.keys) { if (st.holder[k] !== st.smudge.orig[k]) st.holder[k]!.dispose(); st.holder[k] = st.smudge.orig[k]; } if (st.effect) markMaskDirty(st.layer); markDirty(st.chs); } }

// ---------------------------------------------------------------- surface queries
const raycaster = new THREE.Raycaster(); (raycaster as any).firstHitOnly = true;
const _ndc = new THREE.Vector2();
export interface Hit { world: THREE.Vector3; local: THREE.Vector3; n: THREE.Vector3; uv: THREE.Vector2 | null; face: number; dist: number }
/** Is this triangle in a texture set that is shown? (hidden sets are not there for the mouse or the brush) */
export function faceShown(f: number) {
  if (faceHidden(f)) return false;
  if (!TS.sets.some((t) => !t.visible)) return true;
  for (const t of TS.sets) if (f >= t.range.start && f < t.range.start + t.range.count) return t.visible;
  return true;
}
/** Ray hits on the model, nearest first, skipping hidden texture sets. */
export function intersectShown(rc: THREE.Raycaster) {
  if (!HIDDEN.size && !TS.sets.some((t) => !t.visible)) return rc.intersectObject(modelMesh, false);
  const fo = (rc as any).firstHitOnly; (rc as any).firstHitOnly = false;
  const hits = rc.intersectObject(modelMesh, false).filter((h) => faceShown(h.faceIndex!));
  (rc as any).firstHitOnly = fo; return hits.slice(0, 1);
}
/** The smooth paint normal at a point of a face (the 'snormal' corners, blended by where the point is). */
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _pc = new THREE.Vector3(), _pw = new THREE.Vector3(); const _ptri = new THREE.Triangle();
export function paintNormalAt(face: number, p: THREE.Vector3): THREE.Vector3 | null {
  const g = M.model?.geometry; const SN = g?.getAttribute('snormal') as THREE.BufferAttribute | undefined; if (!g?.index || !SN) return null;
  const P = g.attributes.position as THREE.BufferAttribute; const i0 = g.index.getX(face * 3), i1 = g.index.getX(face * 3 + 1), i2 = g.index.getX(face * 3 + 2);
  _ptri.set(_pa.fromBufferAttribute(P, i0), _pb.fromBufferAttribute(P, i1), _pc.fromBufferAttribute(P, i2));
  if (!_ptri.getBarycoord(p, _pw)) return null;
  const n = new THREE.Vector3(SN.getX(i0) * _pw.x + SN.getX(i1) * _pw.y + SN.getX(i2) * _pw.z, SN.getY(i0) * _pw.x + SN.getY(i1) * _pw.y + SN.getY(i2) * _pw.z, SN.getZ(i0) * _pw.x + SN.getZ(i1) * _pw.y + SN.getZ(i2) * _pw.z);
  return n.lengthSq() > 1e-12 ? n.normalize() : null;
}
/** The cursor ray of the last raycastAt, in model space. */
const _rl = new THREE.Vector3();
function localRay(): { o: THREE.Vector3; d: THREE.Vector3 } {
  const o = modelMesh.worldToLocal(raycaster.ray.origin.clone());
  const d = modelMesh.worldToLocal(_rl.copy(raycaster.ray.origin).add(raycaster.ray.direction)).sub(o).normalize();
  return { o, d: d.clone() };
}
export function raycastAt(x: number, y: number): Hit | null {
  if (!M.model) return null;
  const r = view.rect3D();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  _ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(_ndc, view.camera);
  const hits = intersectShown(raycaster);
  if (!hits.length) return null;
  const hh = hits[0]; const local = modelMesh.worldToLocal(hh.point.clone());
  return { world: hh.point.clone(), local, n: hh.face!.normal.clone(), uv: hh.uv ? hh.uv.clone() : null, face: hh.faceIndex!, dist: hh.distance };
}
/** Where the cursor ray meets a plane given in model space (for handles that lie off the mesh). */
export function rayPlaneAt(x: number, y: number, p: THREE.Vector3, n: THREE.Vector3): THREE.Vector3 | null {
  const r = view.rect3D();
  _ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(_ndc, view.camera);
  const wp = modelMesh.localToWorld(p.clone()); const wn = n.clone().transformDirection(modelMesh.matrixWorld).normalize();
  const hit = raycaster.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(wn, wp), new THREE.Vector3());
  return hit ? modelMesh.worldToLocal(hit) : null;
}
export function worldPerPixel(worldPoint: THREE.Vector3) {
  const cam = view.camera; const camDir = new THREE.Vector3(); cam.getWorldDirection(camDir);
  const depth = Math.max(0.01, worldPoint.clone().sub(cam.position).dot(camDir));
  return (2 * depth * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2))) / Math.max(1, view.rect3D().height);
}
function triNormal(face: number) {
  const g = M.model!.geometry!; const idx = g.index!; const P = g.attributes.position as THREE.BufferAttribute;
  const a = new THREE.Vector3().fromBufferAttribute(P, idx.getX(face * 3));
  const b = new THREE.Vector3().fromBufferAttribute(P, idx.getX(face * 3 + 1));
  const c = new THREE.Vector3().fromBufferAttribute(P, idx.getX(face * 3 + 2));
  return b.sub(a).cross(c.sub(a)).normalize();
}
/** Like snapToSurface, but for a point that should land on a surface facing `n` (a symmetry copy): when the nearest
 *  surface faces another way (a separate piece lying over the body, the inside of a thin part), the surface along
 *  `n` within `maxDist` that faces the same way is taken instead. */
const _ray = new THREE.Ray();
export function snapOriented(p: THREE.Vector3, n: THREE.Vector3, maxDist: number): { p: THREE.Vector3; n: THREE.Vector3; face: number } | null {
  const bt = (M.model!.geometry as any).boundsTree; const res = bt.closestPointToPoint(p, {});
  if (res && triNormal(res.faceIndex).dot(n) > 0.35) return { p: res.point.clone(), n: triNormal(res.faceIndex), face: res.faceIndex };
  _ray.origin.copy(p).addScaledVector(n, maxDist); _ray.direction.copy(n).negate();
  let best: { p: THREE.Vector3; n: THREE.Vector3; face: number } | null = null; let bd = Infinity;
  for (const h of bt.raycast(_ray, THREE.DoubleSide) as { point: THREE.Vector3; faceIndex: number }[]) {
    const tn = triNormal(h.faceIndex); if (tn.dot(n) <= 0.35) continue;
    const d = h.point.distanceTo(p); if (d < bd && d <= maxDist) { bd = d; best = { p: h.point.clone(), n: tn, face: h.faceIndex }; }
  }
  return best || (res ? { p: res.point.clone(), n: triNormal(res.faceIndex), face: res.faceIndex } : null);
}
/** Where the line through `p` along `n` meets a surface facing like `n`, nearest to `p` (within `maxDist`): how a
 *  mirrored brush stamp finds the skin on the other side. It travels along its own (mirrored) normal, the direction
 *  it is stamped in, so it never jumps sideways onto a nearby part (a leg next to the body) like the nearest-point
 *  snap could. Null when nothing is on that line. */
export function snapAlong(p: THREE.Vector3, n: THREE.Vector3, maxDist: number): { p: THREE.Vector3; n: THREE.Vector3; face: number } | null {
  const bt = (M.model!.geometry as any).boundsTree;
  _ray.origin.copy(p).addScaledVector(n, maxDist); _ray.direction.copy(n).negate();
  let best: { p: THREE.Vector3; n: THREE.Vector3; face: number } | null = null; let bd = Infinity;
  for (const h of bt.raycast(_ray, THREE.DoubleSide) as { point: THREE.Vector3; faceIndex: number }[]) {
    const tn = triNormal(h.faceIndex); if (tn.dot(n) <= 0.2) continue;
    const d = h.point.distanceTo(p); if (d < bd && d <= maxDist) { bd = d; best = { p: h.point.clone(), n: tn, face: h.faceIndex }; }
  }
  return best;
}
const snapRange = () => { const bb = M.model?.bbox; return bb ? bb.getSize(new THREE.Vector3()).length() * 0.04 : 1; };
export function snapToSurface(p: THREE.Vector3) {
  const res = (M.model!.geometry as any).boundsTree.closestPointToPoint(p, {});
  if (!res) return null;
  return { p: res.point.clone() as THREE.Vector3, n: triNormal(res.faceIndex), face: res.faceIndex as number };
}
/** Stretched or skewed brushes need the stamp's direction even without an alpha. */
export const brushShaped = () => Math.abs((S.brush.stretch ?? 1) - 1) > 1e-4 || Math.abs(S.brush.skew ?? 0) > 1e-4;
function anyPerp(n: THREE.Vector3) { const a = Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0); return a.cross(n).normalize(); }
const _camR = new THREE.Vector3();
/** Stamp orientation: camera-right projected on the surface, rotated by the brush angle. */
export function stampTangent(n: THREE.Vector3, angleDeg: number, dirLocal?: THREE.Vector3) {
  let t: THREE.Vector3;
  if (dirLocal && dirLocal.lengthSq() > 1e-12) t = dirLocal.clone();
  else {
    _camR.setFromMatrixColumn(view.camera.matrixWorld, 0);
    const inv = new THREE.Matrix4().copy(modelMesh.matrixWorld).invert();
    t = _camR.clone().transformDirection(inv);
  }
  t.addScaledVector(n, -t.dot(n));
  if (t.lengthSq() < 1e-10) t = anyPerp(n); else t.normalize();
  if (angleDeg) { const a = THREE.MathUtils.degToRad(angleDeg); const b = new THREE.Vector3().crossVectors(n, t); t.multiplyScalar(Math.cos(a)).addScaledVector(b, Math.sin(a)).normalize(); }
  return t;
}

// ---------------------------------------------------------------- freehand
/** Pen pressure through the brush's curve (cubic Bézier from 0,0 to 1,1 with two inner points). */
export function pressureCurve(p: number) {
  const c = S.brush.pCurve; if (!c || p >= 1 || (c[0] === c[1] && c[2] === c[3])) return p;
  const bx = (t: number) => 3 * (1 - t) * (1 - t) * t * c[0] + 3 * (1 - t) * t * t * c[2] + t * t * t;
  const by = (t: number) => 3 * (1 - t) * (1 - t) * t * c[1] + 3 * (1 - t) * t * t * c[3] + t * t * t;
  let lo = 0, hi = 1; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (bx(m) < p) lo = m; else hi = m; }
  return clamp(by((lo + hi) / 2), 0, 1);
}
export const drag = { last: { x: 0, y: 0 }, rem: 0, lastLocal: null as THREE.Vector3 | null, lazy: { x: 0, y: 0 }, dir: { x: 1, y: 0 } };
const brushPx = (pr: number) => S.brush.size * (S.brush.pressureSize ? clamp(pr, S.brush.minSize, 1) : 1);

// ---- brush size: on the model (default; zooming does not change what it covers) or on the screen (Preferences)
export const sizeOnModel = () => PREFS.brushSpace !== 'screen';
let sizeRef: { md: unknown; wpp: number; dens: number } | null = null;
/** For the model: how much surface one "size pixel" covers (local units: the model's size ÷ 900, about a pixel when
 *  the whole model fills the view), and its average UV per surface length (to size 2D strokes the same). */
function ref() {
  const md = M.model; if (sizeRef && sizeRef.md === md) return sizeRef;
  let wpp = 0.001, dens = 1;
  if (md?.bbox) {
    wpp = md.bbox.getSize(new THREE.Vector3()).length() / 900;
    const U = md.uv; const g = md.geometry; let a2 = 0, a3 = 0;
    if (g?.index && U) { const idx = g.index; const P = g.attributes.position as THREE.BufferAttribute; const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
      const T = Math.min(idx.count / 3, U.length / 6); const stepT = Math.max(1, Math.floor(T / 20000));
      for (let t = 0; t < T; t += stepT) { A.fromBufferAttribute(P, idx.getX(t * 3)); B.fromBufferAttribute(P, idx.getX(t * 3 + 1)); C.fromBufferAttribute(P, idx.getX(t * 3 + 2));
        a3 += B.sub(A).cross(C.sub(A)).length(); const j = t * 6; a2 += Math.abs((U[j + 2] - U[j]) * (U[j + 5] - U[j + 1]) - (U[j + 4] - U[j]) * (U[j + 3] - U[j + 1])); } }
    if (a3 > 0 && a2 > 0) dens = Math.sqrt(a2 / a3);
  }
  return (sizeRef = { md, wpp, dens });
}
/** Brush radius in the model's local units at a surface point (world position), for `px` size pixels. */
export function brushLocalR(px: number, world?: THREE.Vector3) {
  if (sizeOnModel() || !world) return (px / 2) * ref().wpp;
  return ((px / 2) * worldPerPixel(world)) / modelScale();
}
/** How many screen pixels the brush spans at a surface point (for spacing and the cursor). */
export function brushScreenPx(px: number, world?: THREE.Vector3) {
  if (!sizeOnModel() || !world) return px;
  return (px * ref().wpp * modelScale()) / Math.max(1e-12, worldPerPixel(world));
}
/** Brush radius in UV units in the 2D view (`zoom`: screen pixels per UV unit). */
export function brushUVR(px: number, zoom: number) { return sizeOnModel() ? (px / 2) * ref().wpp * ref().dens : px / 2 / zoom; }
let lastWorld: THREE.Vector3 | null = null;
function dabAtScreen(x: number, y: number, pr: number) {
  const st = live.stroke!; const B = S.brush; pr = pressureCurve(pr);
  if (B.posJitter > 0) { const a = Math.random() * Math.PI * 2, r = Math.random() * B.posJitter * B.size; x += Math.cos(a) * r; y += Math.sin(a) * r; }
  const hit = raycastAt(x, y); if (!hit) return null;
  if (hit.uv) {
    if (st.src?.needOff && PT.cloneSrc) { st.src.off.copy(PT.cloneSrc).sub(hit.uv); st.src.needOff = false; }
    if (st.smudge) st.smudge.cur = hit.uv.clone();
  }
  lastWorld = hit.world.clone();
  let wr = brushLocalR(brushPx(pr), hit.world) * modelScale();
  if (S.tool === 'particle' && st.mode === 'paint') { spawnParticles(hit, wr / modelScale()); drag.lastLocal = hit.local.clone(); return null; }
  if (B.sizeJitter > 0) wr *= 1 - B.sizeJitter * Math.random();
  let f = B.flow * (B.pressureFlow ? clamp(pr, B.minFlow, 1) : 1);
  if (B.flowJitter > 0) f *= 1 - B.flowJitter * Math.random();
  const d: Dab = { p: hit.local, n: paintNormalAt(hit.face, hit.local) || hit.n, r: wr / modelScale(), f, ray: localRay() };
  // turned stamps (alpha, shaped brush, a normal map picture: it has to face the brush's angle)
  if (st.alpha || brushShaped() || st.nrm) {
    let ang = B.angle + (B.angleJitter ? (Math.random() * 2 - 1) * B.angleJitter : 0);
    if (B.followPath) ang += THREE.MathUtils.radToDeg(Math.atan2(-drag.dir.y, drag.dir.x));
    d.t = stampTangent(d.n, ang);
  }
  st.pending.push(d); drag.lastLocal = hit.local.clone();
  if (REC.on && REC.cur) REC.cur.push(hit.local.x, hit.local.y, hit.local.z, d.r);
  return d;
}

// ---------------------------------------------------------------- stroke recorder
/** While recording, every brush stroke on the model is kept as its points on the surface (model space, so the same
 *  strokes can go onto any layer or texture set). Replay paints them again with the brush as it is now; the size
 *  follows the brush size relative to when they were recorded. */
export const REC = { on: false, strokes: [] as { pts: number[]; size: number }[], cur: null as number[] | null };
export function setRecording(on: boolean) { REC.on = on; REC.cur = null; bus.emit('recorder'); }
export function clearRecording() { REC.strokes = []; REC.cur = null; bus.emit('recorder'); }
export const recordedCount = () => REC.strokes.filter((s) => s.pts.length >= 8).length;
/** Paint the recorded strokes again on the selected layer (one undo step). */
export function replayRecording(): boolean {
  const list = REC.strokes.filter((s) => s.pts.length >= 8); if (!list.length) return false;
  const mode = S.tool === 'eraser' ? 'erase' : 'paint'; let any = false;
  beginGroup();
  try {
    for (const s of list) {
      const pts: THREE.Vector3[] = []; let r = 0;
      for (let i = 0; i < s.pts.length; i += 4) { pts.push(new THREE.Vector3(s.pts[i], s.pts[i + 1], s.pts[i + 2])); r += s.pts[i + 3]; }
      r = (r / pts.length) * (S.brush.size / Math.max(1, s.size));
      if (!beginStroke(mode, { useDepth: false })) break;
      live.stroke!.pending.push(...pathDabs(pts, { radius: r })); endStroke('replay stroke'); any = true;
    }
  } finally { endGroup(`replay ${list.length} stroke${list.length === 1 ? '' : 's'}`); }
  return any;
}
// Stamp mode: one stamp per press. It goes down when the button is let go; dragging first sets its size (the edge
// follows the cursor) and its turn (it points where you drag). The brush's own size and angle come back afterwards.
const stampSt = { on: false, x: 0, y: 0, pr: 1, size: 0, angle: 0, moved: false };
export const stamping = () => stampSt.on;
export function strokeStart(x: number, y: number, pr: number) {
  if (REC.on && (S.tool === 'brush' || S.tool === 'eraser')) { REC.cur = []; REC.strokes.push({ pts: REC.cur, size: S.brush.size }); bus.emit('recorder'); }
  drag.last = { x, y }; drag.lazy = { x, y }; drag.rem = 0; drag.dir = { x: 1, y: 0 };
  if (S.brush.stamp && (S.tool === 'brush' || S.tool === 'eraser')) { Object.assign(stampSt, { on: true, x, y, pr, size: S.brush.size, angle: S.brush.angle, moved: false }); return; }
  lastWorld = null; dabAtScreen(x, y, pr); drag.rem = Math.max(1, S.brush.spacing * brushScreenPx(brushPx(pr), lastWorld || undefined));
}
function stampDrag(x: number, y: number) {
  const dx = x - stampSt.x, dy = y - stampSt.y, d = Math.hypot(dx, dy);
  if (!stampSt.moved && d < 6) return; stampSt.moved = true;
  S.brush.size = Math.max(4, Math.min(1200, d * 2)); S.brush.angle = Math.round(THREE.MathUtils.radToDeg(Math.atan2(-dy, dx)));
}
function placeStamp() {
  stampSt.on = false;
  const sx = S.brush.size, sa = S.brush.angle, sj = S.brush.posJitter; S.brush.posJitter = 0;
  dabAtScreen(stampSt.x, stampSt.y, stampSt.pr);
  S.brush.posJitter = sj;
  if (stampSt.moved) { S.brush.size = stampSt.size; S.brush.angle = stampSt.angle; void sx; void sa; }
}
export function strokeTo(x: number, y: number, pr: number) {
  if (stampSt.on) { stampDrag(x, y); return; }
  const step = Math.max(1, S.brush.spacing * brushScreenPx(brushPx(pr), lastWorld || undefined));
  const dx = x - drag.last.x, dy = y - drag.last.y, d = Math.hypot(dx, dy);
  if (d <= 0) return;
  drag.dir = { x: dx / d, y: dy / d };
  let travelled = 0;
  while (travelled + drag.rem <= d) { travelled += drag.rem; const t = travelled / d; dabAtScreen(drag.last.x + dx * t, drag.last.y + dy * t, pr); drag.rem = step; }
  drag.rem -= d - travelled;
  drag.last = { x, y };
}

// ---------------------------------------------------------------- 2D view painting (UV space)
export function dab2D(u: number, v: number, rUV: number, pr: number) {
  const st = live.stroke; if (!st) return; pr = pressureCurve(pr);
  const B = S.brush;
  const f = B.flow * (B.pressureFlow ? clamp(pr, B.minFlow, 1) : 1);
  let r = rUV * (B.pressureSize ? clamp(pr, B.minSize, 1) : 1);
  // pixel brush: the stamp sits on a texel and covers whole texels
  if (B.pixel) { const N = RES; u = (Math.floor(u * N) + 0.5) / N; v = (Math.floor(v * N) + 0.5) / N; r = Math.max(0.55, Math.round(r * N * 2) / 2) / N; }
  // clone: the copy offset is set by the first dab (like a 3D stroke's first hit)
  if (st.src?.needOff && PT.cloneSrc && S.tool === 'clone') { st.src.off.set(PT.cloneSrc.x - u, PT.cloneSrc.y - v); st.src.needOff = false; }
  // islands: each dab paints only the UV island under it (so islands packed close together take no paint from their
  // neighbors) and continues across the seams it reaches onto the island on the other side; or only the start island
  const mode = B.islands ?? 'each';
  const isl = mode === 'free' ? 0 : mode === 'start' ? (st.isl0 ??= islandAt(u, v, r)) : islandAt(u, v, r);
  st.pending2.push({ u, v, r, f, isl });
  if (mode === 'each' && isl) for (const c of seamCopies(u, v, r, isl)) st.pending2.push({ u: c.u, v: c.v, r: r * c.s, f, m: c.m, isl: c.isl });
  // symmetry in the 2D view goes through the model (like Substance): the spot is found on the surface, mirrored in 3D
  // and put back into the UVs there, with the size scaled to that island's texel density, so islands of different
  // sizes (or not mirrored in the UV layout) still get a matching stroke
  if (st.variants.length > 1) for (const m of mirrorUV(u, v, st.variants)) {
    const mi = mode === 'free' ? 0 : islandAt(m.u, m.v, r * m.s);
    st.pending2.push({ u: m.u, v: m.v, r: r * m.s, f, isl: mi });
    if (mode === 'each' && mi) for (const c of seamCopies(m.u, m.v, r * m.s, mi)) st.pending2.push({ u: c.u, v: c.v, r: r * m.s * c.s, f, m: c.m, isl: c.isl });
  }
}

// ---- UV ↔ surface lookups for the 2D view's symmetry
let uvGrid: { md: unknown; n: number; cells: number[][] } | null = null;
function uvCells() {
  const md = M.model!; if (uvGrid && uvGrid.md === md) return uvGrid;
  const n = 96; const cells: number[][] = Array.from({ length: n * n }, () => []); const U = md.uv; const T = U.length / 6;
  for (let t = 0; t < T; t++) {
    const j = t * 6; const x0 = Math.min(U[j], U[j + 2], U[j + 4]), x1 = Math.max(U[j], U[j + 2], U[j + 4]), y0 = Math.min(U[j + 1], U[j + 3], U[j + 5]), y1 = Math.max(U[j + 1], U[j + 3], U[j + 5]);
    const cx0 = clamp(Math.floor(x0 * n), 0, n - 1), cx1 = clamp(Math.floor(x1 * n), 0, n - 1), cy0 = clamp(Math.floor(y0 * n), 0, n - 1), cy1 = clamp(Math.floor(y1 * n), 0, n - 1);
    for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) cells[y * n + x].push(t);
  }
  return (uvGrid = { md, n, cells });
}
/** The triangle under a UV point (of the current texture set) and the point's barycentric weights. */
function locateUV(u: number, v: number): { t: number; w: [number, number, number] } | null {
  const md = M.model; if (!md) return null; const g = uvCells(); const U = md.uv;
  const cx = Math.floor(u * g.n), cy = Math.floor(v * g.n); if (cx < 0 || cy < 0 || cx >= g.n || cy >= g.n) return null;
  const r = activeRange();
  for (const t of g.cells[cy * g.n + cx]) {
    if (r && (t < r.start || t >= r.start + r.count)) continue;
    const j = t * 6; const ax = U[j], ay = U[j + 1], bx = U[j + 2], by = U[j + 3], cx2 = U[j + 4], cy2 = U[j + 5];
    const d = (by - cy2) * (ax - cx2) + (cx2 - bx) * (ay - cy2); if (Math.abs(d) < 1e-14) continue;
    const l1 = ((by - cy2) * (u - cx2) + (cx2 - bx) * (v - cy2)) / d, l2 = ((cy2 - ay) * (u - cx2) + (ax - cx2) * (v - cy2)) / d;
    if (l1 >= -1e-6 && l2 >= -1e-6 && l1 + l2 <= 1 + 1e-6) return { t, w: [l1, l2, 1 - l1 - l2] };
  }
  return null;
}
const _A = new THREE.Vector3(), _B = new THREE.Vector3(), _C = new THREE.Vector3();
function triPts(t: number) { const g = M.model!.geometry!; const idx = g.index!; const P = g.attributes.position as THREE.BufferAttribute; _A.fromBufferAttribute(P, idx.getX(t * 3)); _B.fromBufferAttribute(P, idx.getX(t * 3 + 1)); _C.fromBufferAttribute(P, idx.getX(t * 3 + 2)); }
/** UV size per surface size of a triangle (its texel density, as a length ratio). */
function density(t: number) {
  const U = M.model!.uv; const j = t * 6; triPts(t);
  const a3 = _B.clone().sub(_A).cross(_C.clone().sub(_A)).length(); const a2 = Math.abs((U[j + 2] - U[j]) * (U[j + 5] - U[j + 1]) - (U[j + 4] - U[j]) * (U[j + 3] - U[j + 1]));
  return a3 > 1e-20 ? Math.sqrt(a2 / a3) : 0;
}
/** The surface point under a UV point of the current set (model space), its face normal and the UV size per model
 *  unit there (to size a marker like the 2D brush). Null outside the islands. */
export function surfaceAtUV(u: number, v: number): { p: THREE.Vector3; n: THREE.Vector3; d: number; t: number } | null {
  const loc = locateUV(u, v); if (!loc) return null; triPts(loc.t);
  const p = _A.clone().multiplyScalar(loc.w[0]).add(_B.clone().multiplyScalar(loc.w[1])).add(_C.clone().multiplyScalar(loc.w[2]));
  const n = _B.clone().sub(_A).cross(_C.clone().sub(_A)).normalize(); const d = density(loc.t); if (!d) return null;
  return { p, n, d, t: loc.t };
}
/** UV size per model unit of a triangle (0 = degenerate). */
export const uvPerUnit = (t: number) => density(t);
/** Where the symmetry copies of a UV point land in the UVs, with the radius scale for each. */
function mirrorUV(u: number, v: number, vars: THREE.Matrix4[]): { u: number; v: number; s: number }[] {
  const out: { u: number; v: number; s: number }[] = []; const loc = locateUV(u, v); if (!loc) return out;
  triPts(loc.t); const p = _A.clone().multiplyScalar(loc.w[0]).add(_B.clone().multiplyScalar(loc.w[1])).add(_C.clone().multiplyScalar(loc.w[2]));
  const d0 = density(loc.t); if (!d0) return out; const r = activeRange(); const U = M.model!.uv;
  for (let i = 1; i < vars.length; i++) {
    const sn = snapToSurface(p.clone().applyMatrix4(vars[i])); if (!sn) continue; const t = sn.face;
    if (r && (t < r.start || t >= r.start + r.count)) continue;
    triPts(t); const tri = new THREE.Triangle(_A, _B, _C); const bc = tri.getBarycoord(sn.p, new THREE.Vector3()); if (!bc) continue;
    const j = t * 6; const d1 = density(t); if (!d1) continue;
    const mu = U[j] * bc.x + U[j + 2] * bc.y + U[j + 4] * bc.z, mv = U[j + 1] * bc.x + U[j + 3] * bc.y + U[j + 5] * bc.z;
    if (Math.abs(mu - u) < 1e-7 && Math.abs(mv - v) < 1e-7) continue;   // a point on the mirror plane itself
    out.push({ u: mu, v: mv, s: d1 / d0 });
  }
  return out;
}

// ---------------------------------------------------------------- dabs along a 3D polyline (path tool, straight lines)
export function pathDabs(pts: THREE.Vector3[], o: { dash?: number; gap?: number; taperStart?: number; taperEnd?: number; radius?: number; closed?: boolean; profile?: string; dots?: number } = {}): Dab[] {
  if (pts.length < 2) return [];
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const Ltot = cum[cum.length - 1]; if (Ltot <= 0) return [];
  const centroid = new THREE.Vector3(); pts.forEach((p) => centroid.add(p)); centroid.multiplyScalar(1 / pts.length);
  const cw = modelMesh.localToWorld(centroid.clone());
  const rBase = o.radius ?? brushLocalR(S.brush.size, cw);
  let step = Math.max(rBase * Math.max(0.05, S.brush.spacing), Ltot / 20000);
  // a closed path: the spacing is evened out so the stamps go round in equal steps, and none lands twice on the
  // start (the last step comes back to the first stamp instead)
  const closedRun = !!o.closed && pts.length > 2 && pts[0].distanceTo(pts[pts.length - 1]) < Ltot * 1e-4;
  if (o.dots) step = Math.max(step, o.dots * rBase * 2);   // dotted: one stamp every (gap + 1) sizes
  if (closedRun) step = Ltot / Math.max(1, Math.round(Ltot / step));
  const end = closedRun ? Ltot - step * 0.5 : Ltot + 1e-9;
  const diam = rBase * 2; const dash = o.dash || 0; const dashOn = dash > 0; const period = (dash + (o.gap ?? 1)) * diam;
  const out: Dab[] = []; let seg = 0; const useAlpha = !!S.brush.alpha;
  for (let s = 0; s <= end; s += step) {
    if (dashOn && s % period > dash * diam) continue;
    while (seg < cum.length - 2 && cum[seg + 1] < s) seg++;
    const t = (s - cum[seg]) / Math.max(1e-12, cum[seg + 1] - cum[seg]);
    const p = pts[seg].clone().lerp(pts[seg + 1], clamp(t, 0, 1));
    const sn = snapToSurface(p); if (!sn) continue;
    const uu = s / Ltot; let f = 1;
    if (o.taperStart) f = Math.min(f, uu / o.taperStart);
    if (o.taperEnd) f = Math.min(f, (1 - uu) / o.taperEnd);
    // width profile along the path (vector stroke styles)
    const pf = o.profile === 'bulge' ? 0.15 + 0.85 * Math.sin(Math.PI * uu) : o.profile === 'pinch' ? 1 - 0.85 * Math.sin(Math.PI * uu) : o.profile === 'wave' ? 0.6 + 0.4 * Math.sin(uu * Math.PI * 8) : 1;
    const d: Dab = { p: sn.p, n: sn.n, r: rBase * Math.max(0.06, clamp(f, 0, 1)) * pf, f: S.brush.flow };
    if (useAlpha || brushShaped()) d.t = stampTangent(sn.n, S.brush.angle, pts[seg + 1].clone().sub(pts[seg]));
    out.push(d);
  }
  return out;
}
/** The UV (current texture set) of a point on the surface, or null. */
export function uvAtSurface(p: THREE.Vector3): THREE.Vector2 | null {
  const g = M.model?.geometry as any; if (!g?.boundsTree || !g.attributes.uv) return null;
  const res = g.boundsTree.closestPointToPoint(p, {}); if (!res) return null;
  const idx = g.index.array, P = g.attributes.position, U = g.attributes.uv; const f = res.faceIndex;
  const a = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3]), b = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 1]), c = new THREE.Vector3().fromBufferAttribute(P, idx[f * 3 + 2]);
  const w = new THREE.Triangle(a, b, c).getBarycoord(res.point, new THREE.Vector3()); if (!w) return null;
  const ua = new THREE.Vector2().fromBufferAttribute(U, idx[f * 3]), ub = new THREE.Vector2().fromBufferAttribute(U, idx[f * 3 + 1]), uc = new THREE.Vector2().fromBufferAttribute(U, idx[f * 3 + 2]);
  return ua.multiplyScalar(w.x).add(ub.multiplyScalar(w.y)).add(uc.multiplyScalar(w.z));
}
/** Smudge along a curve on the selected layer, like dragging the Smudge tool along it (one undo step). */
export function smudgeAlong(pts: THREE.Vector3[], radius: number, label = 'smudge along path'): boolean {
  if (pts.length < 2) return false;
  if (!beginStroke('paint', { useDepth: false, kind: 'smudge' })) return false;
  const st = live.stroke!;
  for (const d of pathDabs(pts, { radius })) {
    const uv = uvAtSurface(d.p); if (!uv) continue;
    st.smudge!.cur = uv; st.pending.push(d); flushDabs();
  }
  endStroke(label); return true;
}
export function straightLine(a: THREE.Vector3, b: THREE.Vector3) { const pts = []; for (let i = 0; i <= 64; i++) pts.push(a.clone().lerp(b, i / 64)); return pts; }

// ---------------------------------------------------------------- path tool data
export interface Anchor { p: THREE.Vector3; n: THREE.Vector3; sharp: boolean }
export const path = { anchors: [] as Anchor[] };
/** The path as one point list per segment (cubic Béziers through the anchors). */
export function pathSegments(A: Anchor[] = path.anchors, closedOpt = S.path.closed): THREE.Vector3[][] {
  const n = A.length; if (n < 2) return [];
  const closed = closedOpt && n > 2; const segs = closed ? n : n - 1;
  const T = A.map((a, i) => {
    if (a.sharp) return new THREE.Vector3();
    const prev = closed ? A[(i - 1 + n) % n].p : A[Math.max(i - 1, 0)].p;
    const next = closed ? A[(i + 1) % n].p : A[Math.min(i + 1, n - 1)].p;
    return next.clone().sub(prev).multiplyScalar(0.5);
  });
  const out: THREE.Vector3[][] = [];
  for (let s = 0; s < segs; s++) {
    const i = s, j = (s + 1) % n; const P0 = A[i].p, P3 = A[j].p;
    const P1 = P0.clone().addScaledVector(T[i], 1 / 3), P2 = P3.clone().addScaledVector(T[j], -1 / 3);
    const steps = 28; const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= steps; k++) {
      const t = k / steps, mt = 1 - t;
      pts.push(new THREE.Vector3().addScaledVector(P0, mt * mt * mt).addScaledVector(P1, 3 * mt * mt * t).addScaledVector(P2, 3 * mt * t * t).addScaledVector(P3, t * t * t));
    }
    out.push(pts);
  }
  return out;
}
export function pathCurve(A: Anchor[] = path.anchors, closed = S.path.closed): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  pathSegments(A, closed).forEach((seg, i) => pts.push(...(i ? seg.slice(1) : seg)));
  return pts;
}
/** Brush radius in model units for the current brush size at a point (paths keep it fixed once made). */
export function brushRadiusAt(local: THREE.Vector3) { return brushLocalR(S.brush.size, modelMesh.localToWorld(local.clone())); }
// ---- path editing history: every click, drag, insert and delete can be undone
// an arc path keeps its arc on the point list (anchors.arc): snapshots carry it too
const arcCopy = (a: any) => (a ? { c: a.c.clone(), ex: a.ex.clone(), ey: a.ey.clone(), start: a.start, sweep: a.sweep, rev: a.rev } : undefined);
export const pathSnap = () => { const s: any = path.anchors.map((a) => ({ p: a.p.clone(), n: a.n.clone(), sharp: a.sharp })); const arc = arcCopy((path.anchors as any).arc); if (arc) s.arc = arc; return s as Anchor[]; };
/** Hooks set by the live path module: which stored path the editor is on, and how to bring it back. */
export const pathHooks = { current: () => null as any, select: (_ps: any) => {} };
function pathRestore(s: Anchor[], ps: any) {
  if (ps && pathHooks.current() !== ps) pathHooks.select(ps);
  const A = ps ? ps.anchors : path.anchors;
  A.length = 0; for (const a of s) A.push({ p: a.p.clone(), n: a.n.clone(), sharp: a.sharp });
  const arc = arcCopy((s as any).arc); if (arc) (A as any).arc = arc; else delete (A as any).arc;
  if (arc && A === path.anchors) S.path.closed = arc.sweep >= 359.5;
  bus.emit('path');
}
export function commitPathEdit(before: Anchor[], label: string) {
  const after = pathSnap();
  const arcSig = (x: any) => (x.arc ? JSON.stringify([x.arc.c, x.arc.ex, x.arc.ey, x.arc.start, x.arc.sweep, x.arc.rev]) : '');
  const same = arcSig(before) === arcSig(after) && before.length === after.length && before.every((a, i) => a.sharp === after[i].sharp && a.p.distanceToSquared(after[i].p) < 1e-14);
  if (same) return;
  const ps = pathHooks.current();
  pushHistory(structEntry(label, () => pathRestore(after, ps), () => pathRestore(before, ps)));
}
export function clearPath() { const b = pathSnap(); path.anchors.length = 0; bus.emit('path'); if (b.length) commitPathEdit(b, 'clear path'); }
export function removeLastPathPoint() { if (!path.anchors.length) return; const b = pathSnap(); path.anchors.pop(); bus.emit('path'); commitPathEdit(b, 'remove path point'); }
export function applyPath() {
  if (pathHooks.current()) { pathHooks.select(null); toast('Path finished. Click its line later to edit it again.'); return; }
  const pts = pathCurve(); if (pts.length < 2) { toast('Place at least two points on the model'); return; }
  if (!beginStroke(S.path.erase ? 'erase' : 'paint', { useDepth: false })) return;
  live.stroke!.pending.push(...pathDabs(pts, S.path)); endStroke('path');
  if (!S.path.keep) { path.anchors.length = 0; bus.emit('path'); }
  toast('Path painted');
}

// ---------------------------------------------------------------- polygon fill
// Modes, like Substance's polygon fill: one triangle, a flat face (neighbors within an angle),
// a UV island, a connected mesh element, or a whole mesh/material part.
function flood(seed: number, accept: (t: number, n: number) => boolean) {
  const { nb } = ensureAdjacency();
  const seen = new Uint8Array(nb.length / 3); const out: number[] = []; const st = [seed]; seen[seed] = 1;
  while (st.length) {
    const t = st.pop()!; out.push(t);
    for (let e = 0; e < 3; e++) { const n = nb[t * 3 + e]; if (n >= 0 && !seen[n] && accept(t, n)) { seen[n] = 1; st.push(n); } }
  }
  return out;
}
/** UV island id per triangle: triangles that share a corner with the same position and UV. */
function uvIslandIds(): Int32Array {
  const md = M.model as any; if (md._islands) return md._islands;
  const g = md.geometry as THREE.BufferGeometry; const idx = g.index!.array; const P = g.attributes.position.array as Float32Array, U = g.attributes.uv.array as Float32Array;
  const T = idx.length / 3; const par = new Int32Array(T); for (let i = 0; i < T; i++) par[i] = i;
  const find = (x: number): number => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const q = (v: number) => Math.round(v * 1e5);
  const owner = new Map<string, number>();
  for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) {
    const v = idx[t * 3 + k]; const key = q(P[v * 3]) + ',' + q(P[v * 3 + 1]) + ',' + q(P[v * 3 + 2]) + '|' + q(U[v * 2]) + ',' + q(U[v * 2 + 1]);
    const o = owner.get(key); if (o === undefined) owner.set(key, t); else { const a = find(o), b = find(t); if (a !== b) par[a] = b; }
  }
  const ids = new Int32Array(T); for (let t = 0; t < T; t++) ids[t] = find(t);
  md._islands = ids; return ids;
}
/** Distance from the click to edge e of triangle t (3D or UV, depending on where the click was). */
export type EdgeDist = (t: number, e: number) => number;
export const polyInfo = { key: '' };
export function polyFaces(face: number, near?: EdgeDist): number[] {
  const md = M.model!; const mode = S.poly.mode;
  if (mode === 'tri') return [face];
  if (mode === 'polygon') { const pg = polygons(); return pg.tris[pg.of[face]]; }
  if (mode === 'loop') return loopFaces(face, near);
  if (mode === 'face') {
    const { fn } = ensureAdjacency(); const cosT = Math.cos(THREE.MathUtils.degToRad(S.poly.angle));
    return flood(face, (t, n) => fn[n * 3] * fn[t * 3] + fn[n * 3 + 1] * fn[t * 3 + 1] + fn[n * 3 + 2] * fn[t * 3 + 2] >= cosT);
  }
  if (mode === 'element') return flood(face, () => true);
  const ids: ArrayLike<number> | undefined = mode === 'island' ? uvIslandIds() : md.part;
  if (!ids) return [face];
  const id = ids[face]; const out: number[] = []; for (let t = 0; t < ids.length; t++) if (ids[t] === id) out.push(t);
  return out;
}

// ---------------------------------------------------------------- polygons and edge loops
// The mesh arrives as triangles. Quads and n-gons come back from the triangle order: loaders split each
// polygon into a fan of consecutive triangles that share an edge, its first corner and its plane.
interface Polys { of: Int32Array; tris: number[][] }
function polygons(): Polys {
  const md = M.model as any; if (md._polys) return md._polys;
  const { nb, vid, fn } = ensureAdjacency(); const T = nb.length / 3;
  const of = new Int32Array(T).fill(-1); const tris: number[][] = [];
  const shares = (a: number, b: number) => { for (let e = 0; e < 3; e++) if (nb[a * 3 + e] === b) return true; return false; };
  const dot = (a: number, b: number) => fn[a * 3] * fn[b * 3] + fn[a * 3 + 1] * fn[b * 3 + 1] + fn[a * 3 + 2] * fn[b * 3 + 2];
  for (let t = 0; t < T; t++) {
    if (of[t] >= 0) continue;
    const id = tris.length; const list = [t]; of[t] = id; const apex = vid[t * 3];
    let k = t + 1;
    while (k < T && of[k] < 0 && shares(k - 1, k) && vid[k * 3] === apex && dot(t, k) > 0.995 && list.length < 64) { list.push(k); of[k] = id; k++; }
    tris.push(list);
  }
  // meshes without fans (already triangulated in another order): pair each triangle with the neighbor across its longest edge
  const quads = tris.filter((x) => x.length === 2).length;
  if (quads < T * 0.15) {
    const g = md.geometry as THREE.BufferGeometry; const idx = g.index!.array; const P = g.attributes.position.array as Float32Array;
    const len = (t: number, e: number) => { const a = idx[t * 3 + e] * 3, b = idx[t * 3 + ((e + 1) % 3)] * 3; return Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]); };
    const longest = new Int8Array(T); for (let t = 0; t < T; t++) { let best = 0, bl = -1; for (let e = 0; e < 3; e++) { const l = len(t, e); if (l > bl) { bl = l; best = e; } } longest[t] = best; }
    of.fill(-1); tris.length = 0;
    for (let t = 0; t < T; t++) {
      if (of[t] >= 0) continue;
      const e = longest[t]; const n = nb[t * 3 + e];
      if (n >= 0 && of[n] < 0 && nb[n * 3 + longest[n]] === t && dot(t, n) > 0.7) { of[t] = of[n] = tris.length; tris.push([t, n]); }
      else { of[t] = tris.length; tris.push([t]); }
    }
  }
  md._polys = { of, tris }; return md._polys;
}
interface BEdge { t: number; e: number; a: number; b: number }
/** Outline edges of a polygon (its triangles' edges whose neighbor is another polygon). */
function outline(pid: number, pg: Polys): BEdge[] {
  const { nb, vid } = ensureAdjacency(); const out: BEdge[] = [];
  for (const t of pg.tris[pid]) for (let e = 0; e < 3; e++) { const n = nb[t * 3 + e]; if (n >= 0 && pg.of[n] === pid) continue; out.push({ t, e, a: vid[t * 3 + e], b: vid[t * 3 + ((e + 1) % 3)] }); }
  return out;
}
const sameEdge = (x: BEdge, y: BEdge) => (x.a === y.a && x.b === y.b) || (x.a === y.b && x.b === y.a);
const opposite = (es: BEdge[], E: BEdge) => es.find((x) => x !== E && x.a !== E.a && x.a !== E.b && x.b !== E.a && x.b !== E.b) || null;
/**
 * Face loop, like Blender's Alt+click: the ring of quads that runs along the edge nearest the cursor.
 * It stops at triangles, n-gons, open borders and where it meets itself.
 */
function loopFaces(face: number, near?: EdgeDist): number[] {
  const pg = polygons(); const { nb } = ensureAdjacency(); const p0 = pg.of[face];
  const es0 = outline(p0, pg);
  if (es0.length !== 4) return pg.tris[p0];
  let E = es0[0], bd = Infinity; if (near) for (const x of es0) { const d = near(x.t, x.e); if (d < bd) { bd = d; E = x; } }
  const oppE = opposite(es0, E); if (!oppE) return pg.tris[p0];
  polyInfo.key = face + ':' + E.a + '-' + E.b;
  const seen = new Set<number>([p0]);
  for (const side of es0.filter((x) => x !== E && x !== oppE)) {
    let exit: BEdge | null = side;
    for (let guard = 0; exit && guard < 100000; guard++) {
      const n = nb[exit.t * 3 + exit.e]; if (n < 0) break;
      const pn = pg.of[n]; if (seen.has(pn)) break;
      const es = outline(pn, pg); if (es.length !== 4) break;
      seen.add(pn);
      const entry = es.find((x) => sameEdge(x, exit!)); if (!entry) break;
      exit = opposite(es, entry);
    }
  }
  const out: number[] = []; for (const p of seen) out.push(...pg.tris[p]); return out;
}
/** Edge distances from a point on the model (3D) or in the UV square (2D). */
export function edgeDist3D(local: THREE.Vector3): EdgeDist {
  const g = M.model!.geometry!; const idx = g.index!.array; const P = g.attributes.position.array as Float32Array;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), ln = new THREE.Line3(), q = new THREE.Vector3();
  return (t, e) => { a.fromArray(P, idx[t * 3 + e] * 3); b.fromArray(P, idx[t * 3 + ((e + 1) % 3)] * 3); ln.set(a, b); ln.closestPointToPoint(local, true, q); return q.distanceTo(local); };
}
export function edgeDistUV(u: number, v: number): EdgeDist {
  const U = M.model!.uv;
  return (t, e) => {
    const ax = U[t * 6 + e * 2], ay = U[t * 6 + e * 2 + 1], bx = U[t * 6 + ((e + 1) % 3) * 2], by = U[t * 6 + ((e + 1) % 3) * 2 + 1];
    const dx = bx - ax, dy = by - ay; const k = Math.max(0, Math.min(1, ((u - ax) * dx + (v - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(ax + dx * k - u, ay + dy * k - v);
  };
}
/** Triangles of the texture set being painted (filling other sets' faces would paint the wrong texture). */
function activeRange() { const t = TS.sets[TS.cur]; return t && TS.sets.length > 1 ? t.range : null; }
/** Faces a click would fill, including mirrored copies. */
/** The faces a polygon-fill click picks on the side you click (grown from the face under the cursor by the selection
 *  mode). Symmetry is added when filling (polyFillFaces) as the exact mirror image of that area, and for the
 *  highlight as the faces that mostly cover it (withSymmetryFaces). */
export function polyFacesAt(hit: Hit): Set<number> {
  return polyFacesFrom([hit.face], [edgeDist3D(hit.local)]);
}
export function polyFacesFrom(seeds: number[], nears: (EdgeDist | undefined)[] = []): Set<number> {
  const r = activeRange(); const inSet = (f: number) => !r || (f >= r.start && f < r.start + r.count);
  polyInfo.key = '';
  const faces = new Set<number>(); seeds.forEach((sd, i) => { if (inSet(sd)) for (const f of polyFaces(sd, nears[i])) if (inSet(f)) faces.add(f); });
  return faces;
}
/** The active set's triangle under a point of the 2D (UV) view, or -1. */
export function faceAtUV(u: number, v: number): number {
  const md = M.model; if (!md) return -1; const U = md.uv; const T = U.length / 6;
  const r = activeRange(); const a0 = r ? r.start : 0, a1 = r ? r.start + r.count : T;
  for (let t = a0; t < a1; t++) {
    const j = t * 6; const ax = U[j], ay = U[j + 1], bx = U[j + 2], by = U[j + 3], cx = U[j + 4], cy = U[j + 5];
    if (u < Math.min(ax, bx, cx) || u > Math.max(ax, bx, cx) || v < Math.min(ay, by, cy) || v > Math.max(ay, by, cy)) continue;
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(d) < 1e-14) continue;
    const l1 = ((by - cy) * (u - cx) + (cx - bx) * (v - cy)) / d, l2 = ((cy - ay) * (u - cx) + (ax - cx) * (v - cy)) / d;
    if (l1 >= -1e-6 && l2 >= -1e-6 && l1 + l2 <= 1 + 1e-6) return t;
  }
  return -1;
}
/** Flat UV-space copy of some faces, for the 2D view highlight. */
export function facesUVGeometry(faces: Iterable<number>) {
  const U = M.model!.uv; const list = [...faces]; const pos = new Float32Array(list.length * 9); let o = 0;
  for (const f of list) for (let k = 0; k < 3; k++) { pos[o++] = U[f * 6 + k * 2]; pos[o++] = U[f * 6 + k * 2 + 1]; pos[o++] = 0.3; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); return g;
}
export function facesGeometry(faces: Iterable<number>) {
  const g = M.model!.geometry!; const idx = g.index!.array; const P = g.attributes.position.array as Float32Array, N = g.attributes.normal.array as Float32Array, U = g.attributes.uv.array as Float32Array;
  const list = [...faces]; const n = list.length * 3; const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  let o = 0; for (const f of list) for (let k = 0; k < 3; k++) { const v = idx[f * 3 + k]; pos.set(P.subarray(v * 3, v * 3 + 3), o * 3); nrm.set(N.subarray(v * 3, v * 3 + 3), o * 3); uv.set(U.subarray(v * 2, v * 2 + 2), o * 2); o++; }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); sg.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return sg;
}
/** Fill by color: every texel of the texture set whose color (or roughness / metallic) is close to the one at `uv`
 *  takes the brush material (or the mask value); `contig` keeps it to the area connected to the click (in the texture). */
/** Edge brush uniforms (brush and eraser strokes; off without a baked curvature map). */
function setEdge(u: Record<string, THREE.IUniform>) {
  const E = S.brush.edge; const cv = meshMaps.curvature;
  const on = !!E?.on && !!cv && (S.tool === 'brush' || S.tool === 'eraser');
  u.uEdgeOn.value = on ? 1 : 0; u.uCurvT.value = on ? cv!.texture : null;
  if (!on) return;
  const lo = (E.level / 100) * 0.6; u.uEdgeLo.value = lo; u.uEdgeHi.value = lo + Math.max(0.004, (E.soft / 100) * 0.4);
  u.uEdgeMode.value = E.mode === 'cavities' ? 1 : E.mode === 'both' ? 2 : 0;
}
/**
 * Where a color is (Fill by color and the magic wand): the texels like the one at `uv` (in the active layer or the
 * whole material, per `F.src`; one channel for `F.ch` other than color), within the tolerance, with a soft edge; only
 * the connected ones when `F.contig`. A new RES×RES target (the caller disposes it), or null when nothing matches.
 */
export function colorRegion(uv: THREE.Vector2, F: { src: string; ch: Ch; tol: number; soft: number; contig: boolean }): RT | null {
  const L = activeLayer();
  const lrt = F.src === 'layer' && L?.type === 'paint' ? (L as PaintLayer).rt[F.ch] : null;
  const src = lrt || G.out[F.ch];
  // the reference: the texel under the click
  const px = new Uint8Array(4); const pk = matPickA.uniforms; pk.uSrc.value = src.texture; pk.uAt.value.copy(uv); pass(matPickA, pickRT);
  renderer.readRenderTargetPixels(pickRT, 0, 0, 1, 1, px);
  const u = matColorSim.uniforms; u.uRef.value.set(px[0] / 255, px[1] / 255, px[2] / 255, px[3] / 255);
  u.uTol.value = F.tol / 100; u.uSoft.value = F.soft / 100; u.uMode.value = F.ch !== 'color' ? 2 : lrt ? 1 : 0; u.uSrc.value = src.texture;
  const out = makeRT(RES, RES); fillRT(out, [0, 0, 0, 0]);
  if (F.contig) {
    // similarity everywhere, then a flood fill from the clicked texel (4 neighbors; stops at UV seams)
    renderUV(matColorSim, out, uvMesh, true);
    const d = readRT(out);
    const N = RES; const sx = Math.min(N - 1, Math.max(0, Math.floor(uv.x * N))), sy = Math.min(N - 1, Math.max(0, Math.floor(uv.y * N)));
    const res = new Uint8Array(N * N * 4); const seen = new Uint8Array(N * N); const q = new Int32Array(N * N);
    let h = 0, t = 0; const s0 = sy * N + sx;
    if (d[s0 * 4] > 127) { q[t++] = s0; seen[s0] = 1; }
    while (h < t) {
      const k = q[h++]; res[k * 4] = d[k * 4]; const x = k % N, y = (k - x) / N;
      const nb = [x > 0 ? k - 1 : -1, x < N - 1 ? k + 1 : -1, y > 0 ? k - N : -1, y < N - 1 ? k + N : -1];
      for (const j of nb) if (j >= 0 && !seen[j]) { seen[j] = 1; if (d[j * 4] > 0) { if (d[j * 4] > 127) q[t++] = j; else res[j * 4] = d[j * 4]; } }
    }
    if (!t) { out.dispose(); u.uSrc.value = null; return null; }
    const mask = new THREE.DataTexture(res, N, N, THREE.RGBAFormat); mask.needsUpdate = true;
    fillRT(out, [0, 0, 0, 0]); u.uMode.value = 3; u.uSrc.value = mask; renderUV(matColorSim, out, uvMesh, true); mask.dispose();
  } else renderUV(matColorSim, out, uvMesh, true);
  u.uSrc.value = null;
  return out;
}
export function colorFill(uv: THREE.Vector2, erase: boolean): boolean {
  if (!activeLayer()) return false;
  const reg = colorRegion(uv, S.cfill); if (!reg) return false;
  if (!beginStroke(erase ? 'erase' : 'paint', { useDepth: false, alpha: false })) { reg.dispose(); return false; }
  const c = matCopy.uniforms; c.uSrc.value = reg.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, G.stroke); reg.dispose();
  live.stroke!.any = true; endStroke(erase ? 'fill by color (erase)' : 'fill by color');
  return true;
}
export function polyFillFaces(faces: Set<number>, erase: boolean) {
  if (!faces.size) return;
  subsetMesh.geometry.dispose(); subsetMesh.geometry = facesGeometry(faces);
  if (!beginStroke(erase ? 'erase' : 'paint', { useDepth: false, alpha: false })) return;
  matSolidUV.uniforms.uV.value = 1; renderUV(matSolidUV, G.stroke, subsetMesh, true);
  mirrorFill(faces);
  live.stroke!.any = true; endStroke(erase ? 'polygon erase' : 'polygon fill');
}

// ---- polygon fill with symmetry: the mirror image of the filled area, texel by texel
// The picked faces are drawn into a mask in texture space. Then, on the other side, every triangle near the mirrored
// area is drawn (split into small pieces) with, at each corner, the UV of its mirror point on the picked side; each
// texel reads the mask there. So the other side gets exactly the mirrored area even where its triangles are split
// differently, sit a little off or have their UV seams elsewhere (as Substance does).
const matMirrorFill = uvMat(`uniform sampler2D uSel; varying vec3 vSrc;
void main(){ if(vSrc.z < 0.999) discard; float c = smoothstep(0.3, 0.7, texture2D(uSel, vSrc.xy).r); if(c <= 0.0) discard; gl_FragColor = vec4(c); }`,
  { uSel: { value: null } }, ACCUM,
  `attribute vec3 srcuv; varying vec3 vSrc; void main(){ vSrc = srcuv; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`);
function mirrorFill(faces: Set<number>) {
  const vars = symVariants(); if (vars.length < 2) return;
  const g = M.model?.geometry as any; if (!g?.index || !g.boundsTree) return;
  const idx = g.index.array as ArrayLike<number>, P = g.attributes.position as THREE.BufferAttribute, U = g.attributes.uv as THREE.BufferAttribute;
  const r = activeRange(); const inSet = (f: number) => !r || (f >= r.start && f < r.start + r.count);
  const diag = M.model!.bbox!.getSize(new THREE.Vector3()).length(); const { nb } = ensureAdjacency();
  const sel = makeRT(RES, RES); fillRT(sel, [0, 0, 0, 0]);
  matSolidUV.uniforms.uV.value = 1; renderUV(matSolidUV, sel, subsetMesh, true);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), q = new THREE.Vector3(), bc = new THREE.Vector3(); const tri = new THREE.Triangle();
  const ua = new THREE.Vector2(), ub = new THREE.Vector2(), uc = new THREE.Vector2();
  try {
    for (let i = 1; i < vars.length; i++) {
      const m = vars[i], mi = m.clone().invert();
      // the triangles near the mirrored area: where the picked faces' points land, two rings around
      let cand = new Set<number>(); const rng = snapRange(); const nn = new THREE.Vector3();
      for (const f of faces) {
        A.fromBufferAttribute(P, idx[f * 3]); B.fromBufferAttribute(P, idx[f * 3 + 1]); C.fromBufferAttribute(P, idx[f * 3 + 2]); nn.copy(triNormal(f)).transformDirection(m);
        for (const w of [[1 / 3, 1 / 3, 1 / 3], [0.7, 0.15, 0.15], [0.15, 0.7, 0.15], [0.15, 0.15, 0.7]]) {
          q.set(A.x * w[0] + B.x * w[1] + C.x * w[2], A.y * w[0] + B.y * w[1] + C.y * w[2], A.z * w[0] + B.z * w[1] + C.z * w[2]).applyMatrix4(m);
          const sn = snapOriented(q, nn, rng); if (sn) cand.add(sn.face);
        }
      }
      for (let ring = 0; ring < 2; ring++) { const add: number[] = []; for (const t of cand) for (let e = 0; e < 3; e++) { const n = nb[t * 3 + e]; if (n >= 0) add.push(n); } for (const n of add) cand.add(n); }
      cand = new Set([...cand].filter(inSet));
      // each candidate triangle in 4×4 pieces; every piece reads through the picked-side triangle under its middle
      const pos: number[] = [], uv: number[] = [], src: number[] = []; const N = 4;
      const pv = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]; const pu = [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()];
      const ta = new THREE.Vector3(), tb = new THREE.Vector3(), tc = new THREE.Vector3(), Ua = new THREE.Vector2(), Ub = new THREE.Vector2(), Uc = new THREE.Vector2();
      const at = (i2: number, j2: number, o: THREE.Vector3, ou: THREE.Vector2) => { const wa = 1 - (i2 + j2) / N, wb = i2 / N, wc = j2 / N; o.set(0, 0, 0).addScaledVector(ta, wa).addScaledVector(tb, wb).addScaledVector(tc, wc); ou.set(0, 0).addScaledVector(Ua, wa).addScaledVector(Ub, wb).addScaledVector(Uc, wc); };
      const piece = (k: number[][]) => {
        for (let j = 0; j < 3; j++) at(k[j][0], k[j][1], pv[j], pu[j]);
        q.copy(pv[0]).add(pv[1]).add(pv[2]).multiplyScalar(1 / 3).applyMatrix4(mi);
        const res = snapOriented(q, tnBack, rng); const ok = !!res && res.p.distanceTo(q) < diag * 0.03 && nearSel(res.face);
        let f = -1; if (ok) { f = res!.face; A.fromBufferAttribute(P, idx[f * 3]); B.fromBufferAttribute(P, idx[f * 3 + 1]); C.fromBufferAttribute(P, idx[f * 3 + 2]); tri.set(A, B, C); ua.fromBufferAttribute(U, idx[f * 3]); ub.fromBufferAttribute(U, idx[f * 3 + 1]); uc.fromBufferAttribute(U, idx[f * 3 + 2]); }
        for (let j = 0; j < 3; j++) {
          pos.push(pv[j].x, pv[j].y, pv[j].z); uv.push(pu[j].x, pu[j].y);
          if (f < 0) { src.push(0, 0, 0); continue; }
          tri.getBarycoord(q.copy(pv[j]).applyMatrix4(mi), bc);
          src.push(ua.x * bc.x + ub.x * bc.y + uc.x * bc.z, ua.y * bc.x + ub.y * bc.y + uc.y * bc.z, 1);
        }
      };
      // the picked faces and their direct neighbors can be read from (a piece may reach just past the picked area)
      const near = new Set<number>(faces); for (const f of faces) for (let e = 0; e < 3; e++) { const n = nb[f * 3 + e]; if (n >= 0) near.add(n); }
      function nearSel(f: number) { return near.has(f); }
      const tnBack = new THREE.Vector3();
      for (const t of cand) {
        tnBack.copy(triNormal(t)).transformDirection(mi);
        ta.fromBufferAttribute(P, idx[t * 3]); tb.fromBufferAttribute(P, idx[t * 3 + 1]); tc.fromBufferAttribute(P, idx[t * 3 + 2]);
        Ua.fromBufferAttribute(U, idx[t * 3]); Ub.fromBufferAttribute(U, idx[t * 3 + 1]); Uc.fromBufferAttribute(U, idx[t * 3 + 2]);
        for (let i2 = 0; i2 < N; i2++) for (let j2 = 0; j2 < N - i2; j2++) {
          piece([[i2, j2], [i2 + 1, j2], [i2, j2 + 1]]);
          if (i2 + j2 < N - 1) piece([[i2 + 1, j2], [i2 + 1, j2 + 1], [i2, j2 + 1]]);
        }
      }
      if (!pos.length) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setAttribute('srcuv', new THREE.Float32BufferAttribute(src, 3));
      const mesh = new THREE.Mesh(geo, matMirrorFill); mesh.frustumCulled = false; matMirrorFill.uniforms.uSel.value = sel.texture;
      renderUV(matMirrorFill, G.stroke, mesh, true); geo.dispose();
    }
  } finally { sel.dispose(); }
}
/** Faces whose center lies inside a screen-space shape (rectangle or lasso, client pixels), facing the camera and,
 *  with visibleOnly, not hidden behind other faces. Limited to the current texture set. */
export function facesInScreenShape(shape: [number, number][], visibleOnly = true): Set<number> {
  const out = new Set<number>(); const md = M.model; if (!md?.geometry || shape.length < 3) return out;
  const g = md.geometry; const idx = g.index!; const P = g.attributes.position as THREE.BufferAttribute;
  const r = view.rect3D(); const cam = view.camera; cam.updateMatrixWorld(); modelMesh.updateMatrixWorld();
  const mvp = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).multiply(modelMesh.matrixWorld);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of shape) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const inside = (x: number, y: number) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    let c = false; for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) { const [xi, yi] = shape[i], [xj, yj] = shape[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; }
    return c;
  };
  const camL = modelMesh.worldToLocal(cam.position.clone());
  const rng = activeRange(); const t0 = rng ? rng.start : 0, t1 = rng ? rng.start + rng.count : idx.count / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ce = new THREE.Vector3(), n = new THREE.Vector3(), sp = new THREE.Vector3();
  const size = md.bbox ? md.bbox.getSize(new THREE.Vector3()).length() : 1;
  for (let t = t0; t < t1; t++) {
    a.fromBufferAttribute(P, idx.getX(t * 3)); b.fromBufferAttribute(P, idx.getX(t * 3 + 1)); c.fromBufferAttribute(P, idx.getX(t * 3 + 2));
    ce.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    n.subVectors(b, a).cross(sp.subVectors(c, a));
    if (n.dot(sp.subVectors(camL, ce)) <= 0) continue;
    sp.copy(ce).applyMatrix4(mvp); if (sp.z < -1 || sp.z > 1) continue;
    const sx = r.left + ((sp.x + 1) / 2) * r.width, sy = r.top + ((1 - sp.y) / 2) * r.height;
    if (!inside(sx, sy)) continue;
    if (visibleOnly) {
      const hit = raycastAt(sx, sy); if (!hit) continue;
      if (hit.face !== t) { const wd = modelMesh.localToWorld(ce.clone()).distanceTo(cam.position); if (Math.abs(hit.dist - wd) > size * 0.004) continue; }
    }
    out.add(t);
  }
  return out;
}
export function polyFill(hit: Hit, erase: boolean) { polyFillFaces(polyFacesAt(hit), erase); }
/** With symmetry on: the faces plus their mirrored / turned copies (each face's middle, moved by every symmetry copy,
 *  lands on a face of the other side). Used by the rectangle and lasso selections, as clicks already do. */
export function withSymmetryFaces(faces: Set<number>): Set<number> {
  const vars = symVariants(); if (vars.length < 2 || !faces.size) return faces;
  const g = M.model?.geometry as any; if (!g?.index) return faces;
  const idx = g.index.array as ArrayLike<number>, P = g.attributes.position as THREE.BufferAttribute;
  const r = activeRange(); const inSet = (f: number) => !r || (f >= r.start && f < r.start + r.count);
  const { nb } = ensureAdjacency();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), q = new THREE.Vector3();
  // points spread over a face (its middle, towards each corner, and the middle of each edge's half)
  const W = [[1 / 3, 1 / 3, 1 / 3], [0.66, 0.17, 0.17], [0.17, 0.66, 0.17], [0.17, 0.17, 0.66], [0.42, 0.42, 0.16], [0.16, 0.42, 0.42], [0.42, 0.16, 0.42]];
  const rng = snapRange(); const nn = new THREE.Vector3();
  const samples = (f: number, fn: (p: THREE.Vector3) => void) => {
    a.fromBufferAttribute(P, idx[f * 3]); b.fromBufferAttribute(P, idx[f * 3 + 1]); c.fromBufferAttribute(P, idx[f * 3 + 2]);
    for (const w of W) { q.set(a.x * w[0] + b.x * w[1] + c.x * w[2], a.y * w[0] + b.y * w[1] + c.y * w[2], a.z * w[0] + b.z * w[1] + c.z * w[2]); fn(q); }
  };
  const out = new Set(faces);
  for (let i = 1; i < vars.length; i++) {
    const m = vars[i], mi = m.clone().invert();
    // candidates: the faces the selection's points land on across the mirror, and their neighbors
    const cand = new Set<number>();
    for (const f of faces) { nn.copy(triNormal(f)).transformDirection(m); samples(f, (p) => { const sn = snapOriented(p.clone().applyMatrix4(m), nn, rng); if (sn) { cand.add(sn.face); for (let e = 0; e < 3; e++) { const n = nb[sn.face * 3 + e]; if (n >= 0) cand.add(n); } } }); }
    // a candidate is copied when most of it mirrors back onto the selection: the other side gets the same area even
    // where its triangles are split differently, its vertices sit a little off, or its normals differ (Substance-like)
    for (const t of cand) {
      if (out.has(t) || !inSet(t)) continue;
      nn.copy(triNormal(t)).transformDirection(mi);
      let hit = 0; samples(t, (p) => { const sn = snapOriented(p.clone().applyMatrix4(mi), nn, rng); if (sn && faces.has(sn.face)) hit++; });
      if (hit * 2 > W.length) out.add(t);
    }
  }
  return out;
}
export function fillWholeLayer() {
  if (!M.model) return;
  if (!beginStroke('paint', { useDepth: false, alpha: false })) return;
  matSolidUV.uniforms.uV.value = 1; renderUV(matSolidUV, G.stroke, uvMesh, true);
  live.stroke!.any = true; endStroke('fill layer');
}

// ---------------------------------------------------------------- picker
const pickRT = makeRT(1, 1);
export function pickAt(uv: THREE.Vector2) {
  const px = new Uint8Array(4);
  const read = (rt: RT) => { matPick.uniforms.uSrc.value = rt.texture; matPick.uniforms.uAt.value.copy(uv); pass(matPick, pickRT); renderer.readRenderTargetPixels(pickRT, 0, 0, 1, 1, px); return [px[0] / 255, px[1] / 255, px[2] / 255]; };
  const c = read(G.out.color); S.ch.color.v = rgbToHex(c[0], c[1], c[2]);
  S.ch.rough.v = +read(G.out.rough)[0].toFixed(2); S.ch.metal.v = +read(G.out.metal)[0].toFixed(2);
  S.ch.emis.v = +read(G.out.emis)[0].toFixed(2); S.ch.height.v = +read(G.out.height)[0].toFixed(2);
  bus.emit('brush-material');
  toast(`Picked ${S.ch.color.v.toUpperCase()} · roughness ${S.ch.rough.v} · metallic ${S.ch.metal.v}`);
}

export const _nrmDbg = () => ({ err: S.brush.nrm?.url ? String(texError(S.brush.nrm.url)) : 'no url', url: S.brush.nrm?.url, tex: !!nrmTex(), img: (nrmTex() as any)?.image?.width ?? null, buf: strokeN ? strokeN.width : 0 });
