// Mask stacks: each layer mask starts white or black and runs its effects bottom to top
// (paint, fill, generator, levels, filter, color selection, compare mask).
import { anchorIsBelow } from './anchors';
import { filterTexture } from './contentfx';
/** Mask filters that run through the layer-effect filters (see contentfx). */
export const NEW_MASK_FILTERS = new Set(['highpass', 'posterize', 'edge', 'emboss', 'grain', 'pixelate', 'sharpen', 'warp', 'bevel', 'stylize', 'transform', 'slopeblur', 'pertile', 'grow', 'mirror']);
import { keepLevelsInput } from './levelshist';
import * as THREE from 'three';
import { Layer, MaskEffect, findLayer } from '../core/state';
import { G, RES, layerRT, uvMesh, meshMaps } from '../core/core';
import { makeRT, pass, renderUV, HF, RT, renderer, fsCam } from '../gl/gpu';
import { passMat, matMaskOp, matBlur, matColorSel, matGen, matFill, matCopy, matAnchor, matInk, matGenIn, matGenInMix } from '../gl/shaders';
import { GEN_BY_ID, migrateGen } from './generators';
import { inkData, inkMesh, inkReady, inkBusy, inkQuiet, inkCurrent, type InkData, type InkOpts } from './inklines';
import { allLayers } from '../core/state';
import { markMaskDirty } from './layers';
import { TS } from './sets';
import { PAINT_CH } from '../core/state';
import { M } from '../core/model';
import { fillRT, setProjection } from './layers';
import { getTex } from '../core/textures';
import { live, setSrc } from '../painting/stroke';
import { hexToRgb } from '../util';

let mC: RT | null = null;
const scratch = () => { if (!mC || mC.width !== RES) { mC?.dispose(); mC = makeRT(RES, RES, { type: HF }); } return mC; };
const grey = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1); grey.needsUpdate = true;
const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;

export function needsMeshMap(e: MaskEffect): string | null {
  if (e.type === 'colorsel' && !meshMaps.id) return 'id';
  if (e.type !== 'generator') return null;
  migrateGen(e.p);
  const need = GEN_BY_ID.get(e.p.type)?.needs;
  if (need && !meshMaps[need]) return need;
  if (e.p.type === 16 && (e.p.inkDetail ?? 0) > 0 && !meshMaps.curvature && !meshMaps.normal) return 'curvature';
  return null;
}

const DIRS = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
/** What a generator renders onto: normally the model being painted; the thumbnail renderer passes its own little mesh. */
export interface GenTarget { mesh: THREE.Mesh; bbox: THREE.Box3; maps: { curvature?: RT; ao?: RT; thickness?: RT; height?: RT } }
function renderGenerator(p: any, target: RT, input: RT | null = null, forceMode?: number) {
  const md = M.model; if (!md) { fillRT(target, [1, 1, 1, 1]); return; }
  migrateGen(p);
  // an image input used as the curvature: the edge-based generators (wear, stitches' detail…) follow it instead
  const mode = input ? (forceMode ?? +(p.inMode ?? 1)) : 0;
  const maps = mode === 2 ? { ...meshMaps, curvature: input! } : meshMaps;
  if (p.type === 16 || p.type === 23) { const size = new THREE.Vector3(); md.bbox!.getSize(size); const keep = meshMaps.curvature; if (mode === 2) meshMaps.curvature = input!; try { renderInk(p, target, size.length()); } finally { meshMaps.curvature = keep; } }
  else renderGeneratorOn(p, target, { mesh: uvMesh, bbox: md.bbox!, maps });
  // the other ways: masked by it, combined with it, or cut out by it
  if (mode === 1 || mode === 3 || mode === 4) {
    if (!genTmp || genTmp.width !== target.width) { genTmp?.dispose(); genTmp = makeRT(target.width, target.height); }
    const c = matCopy.uniforms; c.uSrc.value = target.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, genTmp);
    const u = matGenInMix.uniforms; u.uA.value = genTmp.texture; u.uB.value = input!.texture; u.uMode.value = mode; pass(matGenInMix, target);
  }
}
let genTmp: RT | null = null;
/** Where a generator's image input can come from. */
export const GEN_INPUTS = [{ v: '', l: 'None' }, { v: 'bake:curvature', l: 'Curvature (baked)' }, { v: 'bake:ao', l: 'Ambient occlusion (baked)' }, { v: 'bake:thickness', l: 'Thickness (baked)' }, { v: 'bake:height', l: 'Height (baked)' }, { v: 'img', l: 'Picture from the Library' }];
/** Does this generator read another layer's mask? (then it updates when that mask does) */
export const genInputLayer = (e: MaskEffect): number | null => (e.type === 'generator' && typeof e.p.inSrc === 'string' && e.p.inSrc.startsWith('layer:') ? +e.p.inSrc.slice(6) : null);
/** A generator's image input, ready as gray in UV space (null: none, or not loaded yet). */
/** On a decal layer (unless its decal properties say otherwise), a generator with no input of its own follows the
 *  decal instead of the model: the decal's outline stands in for the model's curvature, so edge wear, stitches and
 *  ink lines run along the letters or the picture's edge. */
export const followsDecal = (L: Layer, e: MaskEffect) => e.type === 'generator' && !e.p.inSrc && !!(L as any).decalLayer && (L as any).fxDecal !== false && !!decalCover(L);
function decalCover(L: Layer): THREE.Texture | null { const prt = (L as any).prt as Record<string, RT | undefined> | undefined; const r = prt?.color || (prt ? Object.values(prt).find(Boolean) : null); return r?.texture || null; }
const matDecalEdge = passMat(`uniform sampler2D uSrc; uniform vec2 uTexel; varying vec2 vUv;
float a(vec2 o){ return texture2D(uSrc, vUv + o*uTexel).a; }
void main(){
  float gx = 0.0, gy = 0.0;
  for (int i = 1; i <= 3; i++) { float k = float(i); gx += a(vec2(k, 0.0)) - a(vec2(-k, 0.0)); gy += a(vec2(0.0, k)) - a(vec2(0.0, -k)); }
  float e = clamp(length(vec2(gx, gy)) * 0.6, 0.0, 1.0);
  // like a curvature map: 0.5 is flat, the decal's outline reads as a sharp convex edge
  gl_FragColor = vec4(vec3(0.5 + 0.5 * e), 1.0);
}`, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
function decalEdges(L: Layer, e: MaskEffect): RT | null {
  const tex = decalCover(L); if (!tex) return null;
  const ex = e as any; if (!ex._in || ex._in.width !== RES) { ex._in?.dispose(); ex._in = layerRT('mask'); }
  const u = matDecalEdge.uniforms; u.uSrc.value = tex; u.uTexel.value.set(1 / RES, 1 / RES); pass(matDecalEdge, ex._in); return ex._in;
}
function genInput(L: Layer, e: MaskEffect, guard: Set<number>): RT | null {
  const p = e.p; const src: string = p.inSrc || ''; if (!src) return null;
  let tex: THREE.Texture | null = null; let tile = false, lum = false;
  if (src.startsWith('bake:')) tex = (meshMaps as any)[src.slice(5)]?.texture || null;
  else if (src.startsWith('layer:')) {
    const other = findLayer(+src.slice(6))?.L; if (!other || other === L || !other.mask) return null;
    if (!guard.has(other.id)) evalMask(other, guard);
    tex = other.mask.rt.texture;
  } else if (src === 'img' && p.inImgUrl) { tex = getTex(p.inImgUrl); tile = true; lum = true; if (!tex) { p._waitImg = true; return null; } }
  if (!tex) return null;
  const ex = e as any; if (!ex._in || ex._in.width !== RES) { ex._in?.dispose(); ex._in = layerRT('mask'); }
  const u = matGenIn.uniforms; u.uSrc.value = tex; u.uTile.value = tile ? 1 : 0; u.uScale.value = p.inScale ?? 1; u.uLum.value = lum ? 1 : 0;
  u.uInv.value = p.inInv ? 1 : 0; u.uContrast.value = p.inContrast ?? 1; u.uBias.value = p.inBias ?? 0;
  pass(matGenIn, ex._in); return ex._in;
}
/** Generator programs already prepared (or being prepared). */
const warmed = new Set<number>(); const warmMats: THREE.Material[] = []; let warmRT: RT | null = null;
/**
 * Prepare the programs of these generator types ahead of time, all at once: the graphics driver can compile them in
 * parallel (KHR_parallel_shader_compile) instead of the app stalling on each one the first time it is drawn.
 * The prepared programs are the very ones matGen switches to (same source, same GEN_TYPE).
 */
export async function warmGenerators(types: number[]) {
  const want = [...new Set(types.map((t) => Math.round(+t) || 1))].filter((t) => t !== 16 && t !== 23 && !warmed.has(t));
  if (!want.length) return;
  const scene = new THREE.Scene();
  for (const t of want) {
    warmed.add(t);
    // the same source, settings and GEN_TYPE as matGen (so the same program), without copying its textures
    const m = new THREE.ShaderMaterial({ vertexShader: matGen.vertexShader, fragmentShader: matGen.fragmentShader, side: matGen.side, depthTest: false, depthWrite: false, defines: { ...(matGen.defines || {}), GEN_TYPE: t } });
    warmMats.push(m);  // kept: disposing would drop the program
    const me = new THREE.Mesh(uvMesh.geometry, m); me.frustumCulled = false; scene.add(me);
  }
  // generators draw into textures (linear color, no tone mapping): prepare them for that, not for the screen. The
  // program settings are taken when compileAsync is called, so the target can be put back straight away.
  if (!warmRT) warmRT = makeRT(4, 4);
  const back = renderer.getRenderTarget(); renderer.setRenderTarget(warmRT);
  let job: Promise<unknown>;
  try { job = renderer.compileAsync(scene, fsCam); } finally { renderer.setRenderTarget(back); }
  try { await job; } catch (e) { console.warn('could not prepare generators ahead', e); }
}
/** Render a (non-ink) generator into `target` in the UV space of `on.mesh`. */
export function renderGeneratorOn(p: any, target: RT, on: GenTarget) {
  migrateGen(p);
  const bb = on.bbox; const size = new THREE.Vector3(); bb.getSize(size);
  const u = matGen.uniforms; const mm = on.maps;
  // each generator is its own small program (gl/shaders.ts, GEN_TYPE): switch to this one's
  const gt = Math.round(+p.type) || 1;
  if (matGen.defines?.GEN_TYPE !== gt) { matGen.defines = { ...(matGen.defines || {}), GEN_TYPE: gt }; matGen.needsUpdate = true; }
  u.uType.value = p.type; u.uMin.value.copy(bb.min); u.uSize.value.copy(size).max(new THREE.Vector3(1e-5, 1e-5, 1e-5));
  // "Custom angle": a turn around Y and a height above the horizon
  if (p.dir === 6) { const az = THREE.MathUtils.degToRad(p.dAz ?? 30), el = THREE.MathUtils.degToRad(p.dEl ?? 45); u.uDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)); }
  else u.uDir.value.fromArray(DIRS[p.dir] || DIRS[0]);
  u.uAxis.value.fromArray([[1, 0, 0], [0, 1, 0], [0, 0, 1]][p.axis ?? 1] || [0, 1, 0]);
  u.uScale.value = p.scale ?? 6; u.uSeed.value = p.seed ?? 1; u.uInvert.value = p.invert ? 1 : 0;
  const P = u.uP.value as number[]; P.fill(0); (GEN_BY_ID.get(p.type)?.pack(p) || []).forEach((v, i) => { if (i < 32) P[i] = v; });
  u.uCurv.value = mm.curvature?.texture || grey; u.uAO.value = mm.ao?.texture || white; u.uHasAO.value = mm.ao ? 1 : 0;
  u.uThick.value = mm.thickness?.texture || grey; u.uHgt.value = mm.height?.texture || grey;
  const img = p.type === 17 && p.tShape === 15 && p.tImgUrl ? getTex(p.tImgUrl) : null;
  if (p.type === 17 && p.tShape === 15 && p.tImgUrl && !img) (p as any)._waitImg = true;
  u.uTileImg.value = img || white; u.uImgSize.value = (img?.image as any)?.width || 256;
  const an = on.mesh === uvMesh && p.anchor != null ? anchorRT(p.anchor, 'height') : null;
  u.uMicroOn.value = an ? 1 : 0; u.uMicro.value = an ? an.texture : grey; u.uMicroAmt.value = p.micro ?? 0.6;
  const cm = mm.curvature; u.uTexel.value.set(1 / (cm?.width || target.width), 1 / (cm?.height || target.height));
  renderUV(matGen, target, on.mesh);
}

const lastInk = new Map<number, InkData>();
let inkTimer = 0;
/** Redraw every ink line and stitch mask once the slider has been still for a moment. */
function scheduleInkRefresh() {
  clearTimeout(inkTimer);
  inkTimer = window.setTimeout(() => {
    if (!inkQuiet()) { scheduleInkRefresh(); return; }
    for (const L of allLayers()) { const es = L.mask?.effects.filter((e) => e.type === 'generator' && (e.p.type === 16 || e.p.type === 23)) || []; if (!es.length) continue; for (const e of es) (e as any).srcDirty = true; markMaskDirty(L); }
  }, 320);
}
function renderInk(p: any, target: RT, diag: number) {
  const st = p.type === 23;
  // stitches: thread width, inset from the seam and stitch length are shares of the model's size
  const sz = st ? (p.stSize ?? 1) : 1;   // stitch size scales the whole stitch pattern
  const w = (st ? (p.stW ?? 0.003) : (p.inkW ?? 0.003)) * diag * sz;
  const off = st ? (p.stOff ?? 0.008) * diag * sz : 0;
  const o: InkOpts = st
    ? { angle: p.stAngle ?? 30, convex: !!p.stConvex, concave: p.stConcave !== false, borders: p.stBorder !== false, parts: p.stParts !== false, seams: p.stSeams !== false, reach: off + w * 1.5 }
    : { angle: p.inkAngle ?? 20, convex: p.inkConvex !== false, concave: p.inkConcave !== false, borders: p.inkBorder !== false, parts: p.partLines !== false, seams: !!p.inkSeam, reach: w * (1.2 + (p.inkWob ?? 0) * 1.4) };
  // while a slider is being dragged (a rebuild just finished and another one is asked for), draw with the last
  // edge data and rebuild once the dragging pauses: the line or stitch looks follow the slider without stalling
  const prev = lastInk.get(p.type);
  let d: InkData | null;
  if (prev && inkCurrent(prev) && !inkReady(o) && inkBusy()) { d = prev; scheduleInkRefresh(); }
  else d = inkData(o);
  if (!d) { fillRT(target, [0, 0, 0, 1]); return; }
  lastInk.set(p.type, d);
  const u = matInk.uniforms;
  u.uStitch.value = st ? 1 : 0;
  if (st) { u.uStOff.value = off; u.uStLen.value = Math.max(1e-6, (p.stLen ?? 0.012) * diag * sz); u.uStRound.value = p.stRound ?? 1; u.uStJit.value = p.stJit ?? 0; u.uStPos.value = p.stPos ?? 0; u.uStPuff.value = p.stPuff ?? 0.5; u.uStDuty.value = p.stDuty ?? 0.65; u.uStSlant.value = Math.tan(((p.stSlant ?? 0) * Math.PI) / 180); u.uStSeam.value = p.stSeam ?? 0; }
  u.uSeg.value = d.tex; u.uSegSize.value.set(d.w, d.h); u.uW.value = w; u.uDiag.value = diag;
  u.uSoft.value = p.inkSoft ?? 0.1; u.uTaper.value = p.inkTaper ?? 0.5; u.uWob.value = p.inkWob ?? 0; u.uGap.value = p.inkGap ?? 0;
  u.uScale.value = p.scale ?? 20; u.uSeed.value = p.seed ?? 1; u.uInvert.value = p.invert ? 1 : 0;
  const nm = meshMaps.normal; u.uNrm.value = nm?.texture || grey; u.uHasN.value = nm ? 1 : 0; u.uCurv.value = meshMaps.curvature?.texture || grey; u.uHasC.value = meshMaps.curvature ? 1 : 0; u.uDetail.value = p.inkDetail ?? 0; u.uDetThr.value = p.inkDetThr ?? 0.25;
  u.uTexel.value.set(1 / (nm?.width || RES), 1 / (nm?.height || RES));
  inkMesh.geometry = d.geo;
  // only this texture set's triangles (the sets share UV space)
  const rg = (TS.sets[TS.cur] as any)?.range; if (rg && TS.sets.length > 1) d.geo.setDrawRange(rg.start * 3, rg.count * 3); else d.geo.setDrawRange(0, Infinity);
  renderUV(matInk, target, inkMesh);
}

/** The effect's own gray image (value in R, coverage in A); null when the effect works on the stack below. */
function effectSource(L: Layer, e: MaskEffect, guard: Set<number>): RT | null {
  if (e.type === 'paint') return e.rts.m || null;
  if (e.type === 'compare') {
    const other = findLayer(e.p.layer)?.L;
    if (!other || other === L) return null;
    if (e.p.source === 'layer') return layerCoverage(e, other, guard);
    if (!other.mask) return null;
    if (!guard.has(other.id)) evalMask(other, guard);
    return other.mask.rt;
  }
  if (e.type === 'levels' || e.type === 'filter') return null;
  if (e.type === 'anchor') {
    if (!e.src || e.src.width !== RES) { e.src?.dispose(); e.src = layerRT('mask'); e.srcDirty = true; }
    if (!e.srcDirty) return e.src;
    e.srcDirty = false; e.thumbDirty = true;
    const rt = e.p.layer != null ? anchorRT(e.p.layer, e.p.channel, L) : null;
    if (!rt) { fillRT(e.src, [0, 0, 0, 1]); return e.src; }
    const u = matAnchor.uniforms; u.uSrc.value = rt.texture; u.uLum.value = e.p.channel === 'color' ? 1 : 0;
    u.uMode.value = e.p.mode === 'edges' ? 1 : e.p.mode === 'cavity' ? 2 : 0; u.uTexel.value.set(1 / RES, 1 / RES);
    u.uRadius.value = e.p.radius; u.uContrast.value = e.p.contrast; u.uBias.value = e.p.bias; u.uInvert.value = e.p.invert ? 1 : 0;
    pass(matAnchor, e.src); return e.src;
  }
  if (!e.src || e.src.width !== RES) { e.src?.dispose(); e.src = layerRT('mask'); e.srcDirty = true; }
  if (!e.srcDirty) return e.src;
  e.srcDirty = false; e.thumbDirty = true;
  if (e.type === 'generator') { if (followsDecal(L, e)) renderGenerator(e.p, e.src, decalEdges(L, e), 2); else renderGenerator(e.p, e.src, genInput(L, e, guard)); if (e.p._waitImg) { delete e.p._waitImg; e.srcDirty = true; } }
  else if (e.type === 'colorsel') {
    const u = matColorSel.uniforms; const cols: string[] = e.p.colors || [];
    u.uId.value = meshMaps.id?.texture || grey; u.uCount.value = Math.min(8, cols.length); u.uTol.value = e.p.tolerance;
    cols.slice(0, 8).forEach((c, i) => u.uCols.value[i].fromArray(hexToRgb(c)));
    pass(matColorSel, e.src);
  } else if (e.type === 'fill' && e.p.mode === 'anchor') {
    // Grayscale from an anchor point (a channel's brightness, or the anchored layer's mask), like Substance's Fill effect
    const rt = e.p.anchor != null ? anchorRT(e.p.anchor, e.p.anchorCh || 'color', L) : null;
    if (!rt) { fillRT(e.src, [0, 0, 0, 1]); return e.src; }
    const u = matAnchor.uniforms; u.uSrc.value = rt.texture; u.uLum.value = (e.p.anchorCh || 'color') === 'color' ? 1 : 0;
    u.uMode.value = 0; u.uTexel.value.set(1 / RES, 1 / RES); u.uRadius.value = 1; u.uContrast.value = 1; u.uBias.value = 0; u.uInvert.value = e.p.invert ? 1 : 0;
    pass(matAnchor, e.src);
  } else if (e.type === 'fill') {
    const tex = e.p.mode === 'image' && e.p.imageUrl ? getTex(e.p.imageUrl) : null;
    if (e.p.mode === 'image' && e.p.imageUrl && !tex) { e.srcDirty = true; fillRT(e.src, [0, 0, 0, 1]); return e.src; }
    if (tex && M.model) {
      const u = matFill.uniforms; u.uTex.value = tex; setProjection(u, e.p as any);
      u.uCh.value = 1; u.uSel.value = e.p.useAlpha ? 4 : 3; u.uInvert.value = e.p.invert ? 1 : 0; u.uMul.value = 1; u.uAdd.value = 0; u.uHasAO.value = 0;
      renderUV(matFill, e.src, uvMesh);
    } else { const v = e.p.invert ? 1 - e.p.value : e.p.value; fillRT(e.src, [v, v, v, 1]); }
  }
  return e.src;
}

/** Where another layer has paint (its painted alpha), or its mask for fill layers: used when a layer is dropped onto a mask. */
function layerCoverage(e: MaskEffect, other: Layer, guard: Set<number>): RT | null {
  if (!e.src || e.src.width !== RES) { e.src?.dispose(); e.src = layerRT('mask'); e.srcDirty = true; }
  const rev = (other as any).rev || 0;
  if (!e.srcDirty && e._rev === rev) return e.src;
  e.srcDirty = false; e._rev = rev; e.thumbDirty = true;
  if (other.type === 'paint') {
    // its brush strokes, plus its live decals and paths (drawn into their own buffer until they are baked)
    const ch = PAINT_CH.find((c) => other.rt[c]); const rt = ch ? other.rt[ch] : null;
    const pch = other.prt ? PAINT_CH.find((c) => other.prt![c]) : undefined; const prt = pch ? other.prt![pch] : null;
    if (!rt && !prt) { fillRT(e.src, [0, 0, 0, 1]); return e.src; }
    const u = matCopy.uniforms; u.uFlipV.value = 0; u.uLin.value = 0; u.uMode.value = 1; u.uChan.value = 4;
    if (rt) { u.uSrc.value = rt.texture; pass(matCopy, e.src); } else fillRT(e.src, [0, 0, 0, 1]);
    if (prt) {
      const ex = e as any; if (!ex._tmp || ex._tmp.width !== RES) { ex._tmp?.dispose(); ex._tmp = layerRT('mask'); ex._tmp2 = layerRT('mask'); }
      u.uSrc.value = prt.texture; pass(matCopy, ex._tmp);
      const o = matMaskOp.uniforms; o.uKind.value = 0; o.uOp.value = 4; o.uOpacity.value = 1; o.uSOn.value = 0; o.uStroke.value = white;
      o.uPrev.value = e.src.texture; o.uSrc.value = ex._tmp.texture; pass(matMaskOp, ex._tmp2);
      u.uMode.value = 0; u.uSrc.value = ex._tmp2.texture; pass(matCopy, e.src);
    }
  } else if (other.mask) { if (!guard.has(other.id)) evalMask(other, guard); const u = matCopy.uniforms; u.uSrc.value = other.mask.rt.texture; u.uFlipV.value = 0; u.uLin.value = 0; u.uMode.value = 1; u.uChan.value = 0; pass(matCopy, e.src); }
  else fillRT(e.src, [1, 1, 1, 1]);
  return e.src;
}
/** True when a layer this mask references has new pixels. */
export function maskRefsChanged(L: Layer) {
  let ch = false;
  for (const e of L.mask?.effects || []) if (e.type === 'compare' && e.p.source === 'layer') {
    const o = findLayer(e.p.layer)?.L; if (o && ((o as any).rev || 0) !== e._rev) { ch = true; }
  }
  if (ch && L.mask) L.mask.dirty = true;
  return ch;
}

/** The captured stack at an anchor point, for one channel (null when there is no such anchor). */
export function anchorRT(layerId: number, ch: string, reader?: Layer): RT | null {
  const A = findLayer(layerId)?.L; if (!A || !A.anchor) return null;
  if (reader && !anchorIsBelow(A, reader)) return null;   // moved above its reader: the reference is broken
  if (ch === 'mask') return A.mask?.rt || null;            // the anchored layer's own mask
  return (A.anchorRT as any)?.[ch] || null;
}
/** Does this effect read an anchor point? Returns the channel it needs. */
export function anchorUse(e: MaskEffect): { layer: number; ch: string } | null {
  if (e.type === 'anchor' && e.p.layer != null) return { layer: e.p.layer, ch: e.p.channel };
  if (e.type === 'fill' && e.p.mode === 'anchor' && e.p.anchor != null) return { layer: e.p.anchor, ch: e.p.anchorCh || 'color' };
  if (e.type === 'generator' && e.p.anchor != null && GEN_BY_ID.get(e.p.type)?.micro) return { layer: e.p.anchor, ch: 'height' };
  return null;
}
export const usesAnchor = (L: Layer) => !!L.mask?.effects.some((e) => e.visible && anchorUse(e));
export function evalMask(L: Layer, guard = new Set<number>()) {
  const m = L.mask; if (!m) return;
  guard.add(L.id);
  const st = live.stroke; const liveHere = !!st && st.layer === L && !!st.effect;
  if (!m.dirty && !liveHere) return;
  (m as any)._ver = ((m as any)._ver || 0) + 1;   // readers of this mask through an anchor (channel 'mask') notice
  let cur = G.mA, other = G.mB;
  const u = matMaskOp.uniforms;
  // unbind textures from the last run first: sampling the target being drawn is a feedback loop and the draw is dropped
  u.uPrev.value = white; u.uSrc.value = white; u.uStroke.value = white;
  u.uKind.value = 5; u.uVal.value = m.base; pass(matMaskOp, cur);
  for (const e of m.effects) {
    if (!e.visible) continue;
    u.uOpacity.value = e.opacity; u.uSOn.value = 0;
    if (e.type === 'levels') {
      keepLevelsInput(e, cur.texture);
      u.uKind.value = 1; u.uLv.value.set(e.p.inMin, e.p.inMax, e.p.outMin, e.p.outMax); u.uGamma.value = e.p.gamma;
    } else if (e.type === 'filter') {
      const k = e.p.kind;
      if (k === 'blur') {
        const tmp = scratch(); const b = matBlur.uniforms;
        b.uSrc.value = cur.texture; b.uDir.value.set(1 / RES, 0); b.uRadius.value = e.p.radius; pass(matBlur, tmp);
        b.uSrc.value = tmp.texture; b.uDir.value.set(0, 1 / RES); pass(matBlur, other);
        if (e.opacity < 1) { // blend the blurred result back by opacity
          u.uKind.value = 0; u.uOp.value = 0; u.uPrev.value = cur.texture; u.uSrc.value = other.texture; pass(matMaskOp, tmp);
          matCopy.uniforms.uSrc.value = tmp.texture; matCopy.uniforms.uMode.value = 0; matCopy.uniforms.uFlipV.value = 0; matCopy.uniforms.uLin.value = 0; pass(matCopy, other);
        }
        [cur, other] = [other, cur]; continue;
      }
      if (NEW_MASK_FILTERS.has(k)) {
        // the newer filters run like layer effects, then blend back by the effect's opacity
        const res = filterTexture(k, e.p, cur.texture);
        u.uKind.value = 0; u.uOp.value = 0; u.uPrev.value = cur.texture; u.uSrc.value = res; u.uStroke.value = white; pass(matMaskOp, other); [cur, other] = [other, cur]; continue;
      }
      u.uKind.value = k === 'invert' ? 2 : k === 'threshold' ? 3 : 4;
      if (k === 'threshold') u.uLv.value.set(e.p.level, e.p.soft, 0, 0); else if (k === 'contrast') u.uLv.value.set(e.p.contrast, e.p.offset, 0, 0);
    } else {
      // live paths on a paint effect go under its brush strokes
      const prt = e.type === 'paint' && ((e as any).paths?.length || (e as any).decals?.length) ? ((e as any).prt as RT | undefined) : undefined;
      if (prt) { u.uKind.value = 0; u.uOp.value = e.blend; u.uSrc.value = prt.texture; u.uStroke.value = white; u.uSOn.value = 0; u.uPrev.value = cur.texture; pass(matMaskOp, other); [cur, other] = [other, cur]; }
      const src = effectSource(L, e, guard); if (!src) continue;
      u.uKind.value = 0; u.uOp.value = e.blend; u.uSrc.value = src.texture; u.uStroke.value = white;
      if (st && st.effect === e && !st.smudge) { u.uSOn.value = 1; u.uStroke.value = G.stroke.texture; u.uSMode.value = st.modeCode; u.uSOpacity.value = st.opacity; u.uSVal.value.set(st.maskValue, st.maskValue, st.maskValue, 1); setSrc(u, st, 'm'); }
    }
    u.uPrev.value = cur.texture; pass(matMaskOp, other); [cur, other] = [other, cur]; setSrc(u, null, '');
  }
  if (m.invert) { // the mask's own invert switch: one flip of the whole result
    u.uOpacity.value = 1; u.uSOn.value = 0; u.uKind.value = 2; u.uPrev.value = cur.texture; u.uSrc.value = white; u.uStroke.value = white; pass(matMaskOp, other); [cur, other] = [other, cur];
  }
  const c = matCopy.uniforms; c.uSrc.value = cur.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, m.rt);
  m.dirty = false; L.thumbDirty = true;
}

/** Any generators or color selections that read mesh maps need recomputing after a bake. */
export function invalidateMeshMapEffects(layers: Layer[]) {
  for (const L of layers) for (const e of L.mask?.effects || []) if (e.type === 'generator' || e.type === 'colorsel') { e.srcDirty = true; if (L.mask) L.mask.dirty = true; }
}
export function invalidateAllSources(layers: Layer[]) {
  for (const L of layers) if (L.mask) { L.mask.dirty = true; for (const e of L.mask.effects) e.srcDirty = true; }
}
