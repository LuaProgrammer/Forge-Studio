// Flattens the layer tree into the six output channels (plus the final normal map).
import { S, CH, Ch, BASE, Layer, FillLayer, allLayers, findLayer, walk } from '../core/state';
import { anchorIsBelow } from './anchors';
import { G, RES, dirty, requestRender, chainRT, meshMaps, layerRT } from '../core/core';
import { pass, makeRT, HF } from '../gl/gpu';
import { matComp, matDilate, matNormal, matMaskOp, matCopy, passMat } from '../gl/shaders';
import { M } from '../core/model';
import { fillRT, renderFill, fillUniform, copyInto, refreshColorLinks } from './layers';
import { evalMask, maskRefsChanged, usesAnchor, anchorUse } from './masks';
import { live, setSrc } from '../painting/stroke';
import { geoCover } from './geomask';
import { hasCfx, applyCfx, constTex } from './contentfx';
import { chainXf, xfTexture, type XfState } from './layerxf';
import type { RT } from '../gl/gpu';

function dilateInto(src: RT, other: RT, final: RT, first: boolean) {
  const u = matDilate.uniforms; u.uMask.value = G.mask.texture; u.uTexel.value.set(1 / RES, 1 / RES);
  const steps = [1, 2, 4, 8]; let a = src, b = other;
  steps.forEach((s, i) => {
    u.uTex.value = a.texture; u.uStep.value = s; u.uFirst.value = i === 0 && first ? 1 : 0;
    const dst = i === steps.length - 1 ? final : b; pass(matDilate, dst); [a, b] = [dst, a];
  });
}

interface Leaf { L: Layer; op: Record<Ch, number>; chain: RT | null; xf: XfState | null }
/** Visible leaves bottom to top, with folder opacity and folder masks folded in. */
function leaves(): Leaf[] {
  const out: Leaf[] = [];
  const rec = (list: Layer[], op: Record<Ch, number>, chain: RT | null, depth: number, xf: XfState | null) => {
    for (const L of list) {
      if (!L.visible) continue;
      const o = {} as Record<Ch, number>; for (const c of CH) o[c] = op[c] * L.cho[c];
      if (L.type === 'folder') {
        let ch = chain;
        // a folder's mask and geometry mask reach everything inside it
        const mul = (src: RT, slot: number) => {
          if (!ch) { ch = src; return; }
          const t = chainRT(slot); const u = matMaskOp.uniforms; u.uKind.value = 0; u.uOp.value = 1; u.uOpacity.value = 1; u.uSOn.value = 0; u.uPrev.value = ch.texture; u.uSrc.value = src.texture; pass(matMaskOp, t); ch = t;
        };
        if (L.mask && L.mask.enabled) mul(L.mask.rt, depth * 2);
        const gc = geoCover(L); if (gc) mul(gc, depth * 2 + 1);
        rec(L.children, o, ch, depth + 1, chainXf(xf, L));
      } else out.push({ L, op: o, chain, xf: chainXf(xf, L) });
    }
  };
  const one = {} as Record<Ch, number>; for (const c of CH) one[c] = 1;
  rec(S.layers, one, null, 0, null);
  return out;
}

export function composite() {
  if (!M.model) { dirty.clear(); return; }
  const all = allLayers();
  if (refreshColorLinks()) dirty.add('color');
  for (const L of all) if (L.type === 'fill' && L.fillDirty && below.stroke) dropBelow();
  for (const L of all) if (L.type === 'fill' && L.fillDirty) { if (L.mat || Object.keys(L.fillRT).length || CH.some((c) => L.fill.ch[c]?.img)) for (const c of CH) dirty.add(c); renderFill(L); }
  const st = live.stroke;
  // the kept stack below a stroke: gone when the stroke has ended, or when something below has to update
  if (below.stroke && below.stroke !== st) dropBelow();
  const maskDue = (L: Layer) => !!L.mask && (maskRefsChanged(L) || L.mask.dirty || !!(st && st.layer === L && st.effect));
  // masks that read anchor points wait until the anchors are captured
  const anchored = all.filter((L) => usesAnchor(L));
  for (const L of all) if (!anchored.includes(L) && maskDue(L)) { if (!(st && st.layer === L)) dropBelow(); evalMask(L); for (const c of CH) dirty.add(c); }
  // fill layers whose channels read an anchor point (anchors only feed layers above them)
  const fillAnch: { L: FillLayer; ch: Ch; A: Layer }[] = [];
  for (const L of all) if (L.type === 'fill') for (const ch of CH) { const id = L.fill.ch[ch]?.on ? L.fill.ch[ch].anchor : null; const A = id != null ? findLayer(id)?.L : null; if (A?.anchor && anchorIsBelow(A, L) && ch !== 'normal') fillAnch.push({ L, ch, A });
    // a broken reference (the anchor gone or above): the channel gives nothing, once
    else if (id != null && L.fillRT[ch] && (L as any)._anch?.[ch] !== -1) { fillRT(L.fillRT[ch]!, [0, 0, 0, 0]); ((L as any)._anch ||= {})[ch] = -1; dirty.add(ch); } }
  keepOff = anchored.length > 0 || fillAnch.length > 0; if (keepOff) dropBelow();
  const list = leaves();
  if (anchored.length || fillAnch.length) {
    const need = new Map<Layer, Set<Ch>>();
    const want = (A: Layer, ch: Ch) => { if (!need.has(A)) need.set(A, new Set()); need.get(A)!.add(ch); };
    for (const L of anchored) for (const e of L.mask!.effects) {
      const u = e.visible ? anchorUse(e) : null; const A = u ? findLayer(u.layer)?.L : null; if (!u || !A?.anchor) continue;
      // a reference breaks (or mends) when the order changes: read again
      const below = anchorIsBelow(A, L); if ((e as any)._anchOk !== below) { (e as any)._anchOk = below; e.srcDirty = true; L.mask!.dirty = true; }
      if (!below) continue;
      if (u.ch === 'mask') { const v = (A.mask as any)?._ver || 0; if (e._anchVer !== v) { e._anchVer = v; e.srcDirty = true; L.mask!.dirty = true; } continue; }
      want(A, u.ch as Ch);
    }
    for (const f of fillAnch) want(f.A, f.ch);
    for (const [A, chs] of need) for (const ch of chs) {
      const fresh = !A.anchorRT?.[ch] || dirty.has(ch);
      if (fresh) captureAnchor(A, ch, list);
      for (const L of anchored) for (const e of L.mask!.effects) { const u = anchorUse(e); if (fresh && u && u.layer === A.id && u.ch === ch) { e.srcDirty = true; L.mask!.dirty = true; } }
      // fill channels take a copy of the capture (their own texture, so blend, opacity and the mask apply as usual)
      for (const f of fillAnch) if (f.A === A && f.ch === ch) {
        let rt = f.L.fillRT[ch]; const stale = !rt || rt.width !== RES || (f.L as any)._anch?.[ch] !== A.id;
        if (!fresh && !stale) continue;
        if (!rt || rt.width !== RES) { rt?.dispose(); rt = f.L.fillRT[ch] = layerRT(ch === 'height' ? 'height' : 'c'); }
        ((f.L as any)._anch ||= {})[ch] = A.id;
        const cu = matCopy.uniforms; cu.uSrc.value = A.anchorRT![ch]!.texture; cu.uMode.value = 0; cu.uFlipV.value = 0; cu.uLin.value = 0; pass(matCopy, rt);
        dirty.add(ch);
      }
    }
    for (const L of anchored) if (maskDue(L)) { evalMask(L); for (const c of CH) dirty.add(c); }
  }
  if (!dirty.size) return;
  const chs = [...dirty] as Ch[]; dirty.clear();
  for (const ch of CH) {
    if (!chs.includes(ch)) continue;
    const [src, dst] = compositeChannel(ch, list);
    if (ch === 'normal') dilateInto(src, dst, G.stackN, true);
    else dilateInto(src, dst, G.out[ch], true);
  }
  if (chs.includes('normal') || chs.includes('height')) {
    const n = matNormal.uniforms; n.uH.value = G.out.height.texture; n.uMask.value = G.mask.texture; n.uBase.value = G.stackN.texture;
    n.uMeshN.value = meshMaps.normal?.texture || null; n.uHasMeshN.value = meshMaps.normal ? 1 : 0;
    n.uTexel.value.set(1 / RES, 1 / RES); n.uStrength.value = (S.disp.normalStrength * RES) / 128;
    pass(matNormal, G.ppA); dilateInto(G.ppA, G.ppB, G.out.normal, false);
  }
  requestRender();
}

// ---------------------------------------------------------------- painting: the layers below, kept
// While a stroke goes on, nothing under the painted layer changes: the stack up to it is kept per channel, so each
// update only blends the painted layer and the ones above it (a tall stack paints as fast as a short one). Dropped
// when anything below has to update (a mask or fill), and when the stroke ends. Only for stacks where it pays. Up to
// 2K it is kept exactly (half-float); at 4K the 8-bit channels (color, roughness, metal, emissive, opacity: their
// maps are 8-bit anyway) are kept in 8 bits to spare video memory (64 MB each instead of 134), height and normals exact.
const below = { stroke: null as unknown, idx: -1, rts: {} as Partial<Record<Ch, RT>> };
function dropBelow() { for (const k in below.rts) below.rts[k as Ch]!.dispose(); below.rts = {}; below.stroke = null; below.idx = -1; }
export const _belowStats = { hits: 0, fills: 0, off: false, lowp: false };
let keepOff = false;   // anchor points in the stack: their captures read the stack mid-way, keep nothing

/** Run the stack for one channel (up to and including `stopAfter` when given). Returns [result, spare] buffers. */
function compositeChannel(ch: Ch, list: Leaf[], stopAfter?: Layer, base?: number[]): [RT, RT] {
  const u = matComp.uniforms; const st = live.stroke;
  let src = G.ppA, dst = G.ppB;
  fillRT(src, base || BASE[ch]);
  const order = stopAfter ? new Map(allLayers().map((x, i) => [x, i] as [Layer, number])) : null; // a folder's anchor point sits after everything inside it
  const stopIdx = !stopAfter ? 0 : stopAfter.type === 'folder' ? Math.max(order!.get(stopAfter)!, ...[...walk(stopAfter.children)].map((x) => order!.get(x.L)!)) : order!.get(stopAfter)!;
  // the kept stack below the painted layer: start from it
  let from = 0, keepAt = -1;
  const si = st && !stopAfter && !base && !keepOff && !_belowStats.off ? list.findIndex((x) => x.L === st.layer) : -1;
  if (si >= 3) {
    if (below.stroke !== st || below.idx !== si) { dropBelow(); below.stroke = st; below.idx = si; }
    const kept = below.rts[ch];
    if (kept) { copyInto(kept, src); from = si; _belowStats.hits++; } else keepAt = si;
  }
    for (let li = from; li < list.length; li++) {
      const { L, op, chain, xf } = list[li];
      // the layer's transform (its own and its folders'): content and, unless turned off, its mask
      const mT = (L: Layer) => (xf && xf.mask ? xfTexture(L.mask!.rt.texture, xf, 1, 'mask') : L.mask!.rt.texture);
      const cT = (t: import('three').Texture) => (xf ? xfTexture(t, xf, 0, ch) : t);
      if (li === keepAt) {
        const lowp = (RES > 2048 || _belowStats.lowp) && ch !== 'height' && ch !== 'normal';
        const k = below.rts[ch] = makeRT(RES, RES, lowp ? {} : { type: HF }); copyInto(src, k); _belowStats.fills++;
      }
      if (order && order.get(L)! > stopIdx) break;
      const gc = geoCover(L); u.uHasGeo.value = gc ? 1 : 0; u.uGeoT.value = gc ? gc.texture : null;
      // emission: an opaque base color on top covers the glow underneath, even when the layer paints no emissive itself
      if (ch === 'emis' && S.disp.glowCover !== false && op.color > 0 && (L.chb.color === 0 || L.chb.color === 9)) {
        const fillCovers = L.type === 'fill' && L.fill.ch.color.on && !L.fill.ch.emis.on;
        const paintCovers = L.type === 'paint' && !!L.rt.color;
        if (fillCovers || paintCovers) {
          u.uPrev.value = src.texture; u.uOpacity.value = op.color; u.uBlend.value = 0; u.uOcc.value = 1; u.uSOn.value = 0; u.uHasErase.value = 0; u.uHasPErase.value = 0;
          const hasMask = !!(L.mask && L.mask.enabled);
          u.uHasLMask.value = hasMask ? 1 : 0; u.uMaskT.value = hasMask ? mT(L) : null;
          u.uHasChain.value = chain ? 1 : 0; u.uChain.value = chain ? chain.texture : null;
          if (L.type === 'paint') { u.uKind.value = 0; u.uLayer.value = cT(L.rt.color!.texture); }
          else { const ft = L.fillRT.color; u.uKind.value = ft ? 2 : 1; u.uFillTex.value = ft ? cT(ft.texture) : null; u.uFill.value.set(0, 0, 0, 1); }
          pass(matComp, dst); [src, dst] = [dst, src]; u.uOcc.value = 0;
        }
      }
      if (op[ch] <= 0) continue;
      // a paint layer's normals: painted with the brush's Normal channel (L.rt.normal) and its decals' normal maps (L.prt)
      if (L.type === 'paint' && ch === 'normal' && !L.prt?.normal && !L.rt.normal) continue;
      if (L.type === 'fill' && !L.fill.ch[ch].on) continue;
      u.uPrev.value = src.texture; u.uOpacity.value = op[ch]; u.uBlend.value = L.chb[ch] ?? 0;
      const hasMask = !!(L.mask && L.mask.enabled);
      u.uHasLMask.value = hasMask ? 1 : 0; u.uMaskT.value = hasMask ? mT(L) : null;
      u.uHasChain.value = chain ? 1 : 0; u.uChain.value = chain ? chain.texture : null;
      const isLive = !!st && !st.smudge && st.layer === L && !st.effect && L.type === 'paint' && st.keys.includes(ch);
      // live paths and decals of a paint layer sit under its brush strokes, with the same blend, opacity and mask;
      // the eraser reaches them through the layer's path-erase mask
      const pr = L.type === 'paint' ? L.prt?.[ch] : undefined;
      const per = L.type === 'paint' ? ((L as any).perase as RT | undefined) : undefined;
      u.uHasPErase.value = per ? 1 : 0; u.uPErase.value = per ? per.texture : null;
      if (pr) {
        const pe = (L as any).rt.pe as RT | undefined; const erasing = !!st && st.layer === L && !st.effect && st.mode === 'erase';
        u.uKind.value = 0; u.uLayer.value = xf ? xfTexture(pr.texture, xf, 2, ch) : pr.texture; u.uHasErase.value = 1; u.uErase.value = pe ? pe.texture : null;
        if (!pe) u.uHasErase.value = 0;
        u.uSOn.value = erasing && pe ? 1 : 0; if (erasing) { u.uStroke.value = G.stroke.texture; u.uSMode.value = 1; u.uSOpacity.value = st!.opacity; }
        pass(matComp, dst); [src, dst] = [dst, src];
        u.uPrev.value = src.texture; u.uHasErase.value = 0;
      }
      if (L.type === 'paint' && ch === 'normal' && !L.rt.normal) continue;
      const fx = hasCfx(L, ch);
      if (L.type === 'paint') { u.uKind.value = 0; u.uLayer.value = cT(fx ? applyCfx(L, ch, L.rt[ch]!.texture) : L.rt[ch]!.texture); }
      else if (L.type === 'fill') {
        const ft = L.fillRT[ch]; u.uKind.value = ft ? 2 : 1; u.uFillTex.value = ft ? cT(ft.texture) : null; u.uFill.value.fromArray(fillUniform(L, ch));
        // content effects work on a texture: a single-value fill becomes one first
        if (fx) { u.uKind.value = 2; u.uFillTex.value = cT(applyCfx(L, ch, ft ? ft.texture : constTex(fillUniform(L, ch)))); }
        // a plain value moved with gaps left empty: a texture too
        else if (!ft && xf && xf.wrap === 'none') { u.uKind.value = 2; u.uFillTex.value = cT(constTex(fillUniform(L, ch))); }
      }
      u.uSOn.value = isLive ? 1 : 0;
      if (isLive) { u.uStroke.value = G.stroke.texture; u.uSMode.value = st!.modeCode; u.uSOpacity.value = st!.opacity; u.uSVal.value.fromArray(st!.values[ch]); }
      setSrc(u, isLive ? st : null, ch);
      pass(matComp, dst); [src, dst] = [dst, src];
      u.uHasPErase.value = 0;
    }
  setSrc(u, null, '');
  u.uHasGeo.value = 0; u.uGeoT.value = null;
  return [src, dst];
}
/** Capture the stack at an anchor point for one channel. */
function captureAnchor(A: Layer, ch: Ch, list: Leaf[]) {
  const [src] = compositeChannel(ch, list, A);
  if (!A.anchorRT) A.anchorRT = {};
  let rt = A.anchorRT[ch]; if (!rt || rt.width !== RES) { rt?.dispose(); rt = A.anchorRT[ch] = makeRT(RES, RES, { type: HF }); }
  const c = matCopy.uniforms; c.uSrc.value = src.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, rt);
}

// ---------------------------------------------------------------- merging layers into one paint layer
// The chosen layers are run through the stack twice, once over black and once over white. Every blend that changes
// what is underneath in a straight line (normal, multiply, add, screen…) turns underneath u into k·u + m, and the
// two runs give m (over black) and k + m (over white). A normal paint layer does the same with cover a and value c:
// (1 − a)·u + a·c. So a = 1 − k and c = m / a: the merged layer looks the same over anything.
const matCopyRaw = passMat(`uniform sampler2D uT; varying vec2 vUv; void main(){ gl_FragColor = texture2D(uT, vUv); }`, { uT: { value: null } });
const matMergeOut = passMat(`uniform sampler2D uB, uW; varying vec2 vUv;
void main(){
  vec4 b = texture2D(uB, vUv), w = texture2D(uW, vUv);
  vec3 k = clamp(w.rgb - b.rgb, 0.0, 1.0); float a = clamp(1.0 - (k.r + k.g + k.b) / 3.0, 0.0, 1.0);
  vec3 c = a > 1e-4 ? clamp(b.rgb / a, 0.0, 1.0) : vec3(0.0);
  gl_FragColor = vec4(c, a);
}`, { uB: { value: null }, uW: { value: null } });
/** Bake the given layers (bottom to top; folders count with their contents and opacity) into `into`'s channels. */
export function mergeLayersInto(layers: Layer[], into: { rt: Partial<Record<Ch, RT>> }, chs: readonly Ch[]) {
  const list: Leaf[] = [];
  const rec = (ls: Layer[], op: Record<Ch, number>, xf: XfState | null) => {
    for (const L of ls) {
      if (!L.visible) continue;
      const o = {} as Record<Ch, number>; for (const c of CH) o[c] = op[c] * (L.cho[c] ?? 1);
      if (L.type === 'folder') rec(L.children, o, chainXf(xf, L)); else list.push({ L, op: o, chain: null, xf: chainXf(xf, L) });
    }
  };
  const one = {} as Record<Ch, number>; for (const c of CH) one[c] = 1;
  rec(layers, one, null);
  for (const L of list.map((x) => x.L)) if (L.type === 'fill' && L.fillDirty) renderFill(L);
  const tmp = makeRT(RES, RES, { type: HF });
  try {
    for (const ch of chs) {
      const dst = into.rt[ch]; if (!dst) continue;
      // normals do not blend linearly: the merged normals are a whole map over flat (a "combine" layer: flat changes nothing)
      if (ch === 'normal') { const [n] = compositeChannel(ch, list, undefined, [0.5, 0.5, 1, 1]); matCopyRaw.uniforms.uT.value = n.texture; pass(matCopyRaw, dst); continue; }
      let [r] = compositeChannel(ch, list, undefined, [0, 0, 0, 1]);
      matCopyRaw.uniforms.uT.value = r.texture; pass(matCopyRaw, tmp);
      [r] = compositeChannel(ch, list, undefined, [1, 1, 1, 1]);
      matMergeOut.uniforms.uB.value = tmp.texture; matMergeOut.uniforms.uW.value = r.texture; pass(matMergeOut, dst);
    }
  } finally { tmp.dispose(); }
  for (const c of CH) dirty.add(c); requestRender();
}
