// Selections (the Select tool): a mask over the current texture set's UV square (white = selected). While one is
// active, every stroke, fill and gradient stays inside it (flushDabs and endStroke clamp the stroke buffer with it).
// Made with a rectangle or lasso (2D view: in the UV square; 3D view: the faces inside the shape), a UV island, or the
// magic wand (a color); Shift adds, Ctrl takes away. Shown dimmed outside, with a dashed border, in both views.
import * as THREE from 'three';
import { S, activeLayer } from '../core/state';
import { G, RES, modelMesh, requestRender, uvMesh } from '../core/core';
import { M } from '../core/model';
import { renderer, makeRT, renderUV, pass, RT } from '../gl/gpu';
import { passMat, uvMat, matCopy, matMask } from '../gl/shaders';
import { TS } from '../layers/sets';
import { fillRT } from '../layers/layers';
import { bus } from '../util';
import { toast } from '../ui/toast';
import { islandMap, islandAt } from './uvislands';

export type SelOp = 'set' | 'add' | 'sub';
export const SEL = { rt: null as RT | null, on: false, ver: 0 };
const ensure = () => { if (!SEL.rt || SEL.rt.width !== RES) { SEL.rt?.dispose(); SEL.rt = makeRT(RES, RES); fillRT(SEL.rt, [0, 0, 0, 0]); } return SEL.rt; };
let tmp: RT | null = null;
const scratch = () => { if (!tmp || tmp.width !== RES) { tmp?.dispose(); tmp = makeRT(RES, RES); } return tmp; };

/** Combine a new region (r channel) into the selection: replace, add (max) or take away. */
const matCombine = passMat(`uniform sampler2D uOld, uNew; uniform int uOp; varying vec2 vUv;
void main(){ float o = texture2D(uOld, vUv).r, n = texture2D(uNew, vUv).r;
  float r = uOp == 0 ? n : uOp == 1 ? max(o, n) : o*(1.0 - n); gl_FragColor = vec4(r); }`, { uOld: { value: null }, uNew: { value: null }, uOp: { value: 0 } });
function combine(region: RT, op: SelOp) {
  const sel = ensure(); const old = scratch();
  const c = matCopy.uniforms; c.uSrc.value = sel.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, old);
  const u = matCombine.uniforms; u.uOld.value = old.texture; u.uNew.value = region.texture; u.uOp.value = op === 'set' ? 0 : op === 'add' ? 1 : 2; pass(matCombine, sel);
  changed(true);
}
function changed(on: boolean) { SEL.on = on; SEL.ver++; showOverlays(); bus.emit('selection'); requestRender(); }

// ---------------------------------------------------------------- making selections
const matFill = uvMat(`void main(){ gl_FragColor = vec4(1.0); }`, {});
/** A polygon in the UV square (2D view rectangle or lasso). */
export function selectUVPolygon(pts: { u: number; v: number }[], op: SelOp) {
  if (pts.length < 3 || !M.model) return;
  const shape = pts.map((p) => new THREE.Vector2(p.u, p.v)); const tris = THREE.ShapeUtils.triangulateShape(shape, []);
  const pos = new Float32Array(tris.length * 9), uv = new Float32Array(tris.length * 6);
  tris.forEach((t, i) => t.forEach((k, j) => { uv[i * 6 + j * 2] = shape[k].x; uv[i * 6 + j * 2 + 1] = shape[k].y; }));
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  const m = new THREE.Mesh(g); m.frustumCulled = false; const r = scratchRegion(); renderUV(matFill, r, m); g.dispose();
  combine(r, op);
}
/** Faces of the model (3D view rectangle or lasso, an island picked in 3D): their UV triangles. */
export function selectFaces(geo: THREE.BufferGeometry, op: SelOp) {
  const m = new THREE.Mesh(geo); m.frustumCulled = false; const r = scratchRegion(); renderUV(matFill, r, m); geo.dispose(); combine(r, op);
}
let region: RT | null = null;
const scratchRegion = () => { if (!region || region.width !== RES) { region?.dispose(); region = makeRT(RES, RES); } fillRT(region, [0, 0, 0, 0]); return region; };
/** The UV island under a point (with the few texels it is grown by). */
const matIsl = passMat(`uniform sampler2D uIsl; uniform float uId; varying vec2 vUv;
void main(){ vec4 c = texture2D(uIsl, vUv); float id = floor(c.r*255.0 + 0.5) + floor(c.g*255.0 + 0.5)*256.0 + floor(c.b*255.0 + 0.5)*65536.0; gl_FragColor = vec4(abs(id - uId) < 0.5 ? 1.0 : 0.0); }`, { uIsl: { value: null }, uId: { value: 0 } });
export function selectIsland(u: number, v: number, op: SelOp) {
  const id = islandAt(u, v); const m = islandMap(); if (!id || !m) { toast('No UV island there.'); return; }
  const r = scratchRegion(); const k = matIsl.uniforms; k.uIsl.value = m.rt.texture; k.uId.value = id; pass(matIsl, r); combine(r, op);
}
/** The magic wand: where the color under the point is (Fill by color's tolerance and source settings). */
export async function selectColor(u: number, v: number, op: SelOp) {
  const { colorRegion } = await import('./stroke');
  const r = colorRegion(new THREE.Vector2(u, v), { ...S.cfill, tol: S.select.tol, soft: 0, contig: S.select.contig });
  if (!r) { toast('Nothing like that color there.'); return; }
  combine(r, op); r.dispose();
}
export function selectAll() { const r = scratchRegion(); renderUV(matFill, r, uvMesh); uvMesh.material = matMask; combine(r, 'set'); }
export function deselect() { if (SEL.rt) fillRT(SEL.rt, [0, 0, 0, 0]); changed(false); }
export function invertSelection() {
  const sel = ensure(); const r = scratchRegion(); renderUV(matFill, r, uvMesh); uvMesh.material = matMask;   // inside the islands only
  const old = scratch(); const c = matCopy.uniforms; c.uSrc.value = sel.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, old);
  const u = matCombine.uniforms; u.uOld.value = r.texture; u.uNew.value = old.texture; u.uOp.value = 2; pass(matCombine, sel); changed(true);
}
/** Grow (n > 0) or shrink (n < 0) the selection by |n| texels. */
const matGrowSel = passMat(`uniform sampler2D uT; uniform vec2 uTx; uniform float uDir; varying vec2 vUv;
void main(){ float v = texture2D(uT, vUv).r;
  for(int i=0;i<8;i++){ float a = float(i)*0.785398; float n = texture2D(uT, vUv + vec2(cos(a), sin(a))*uTx).r; v = uDir > 0.0 ? max(v, n) : min(v, n); }
  gl_FragColor = vec4(v); }`, { uT: { value: null }, uTx: { value: new THREE.Vector2() }, uDir: { value: 1 } });
export function growSelection(n: number) {
  if (!SEL.on || !SEL.rt) return; const sel = SEL.rt; const t = scratch(); const u = matGrowSel.uniforms; u.uTx.value.set(1 / RES, 1 / RES); u.uDir.value = Math.sign(n);
  for (let i = 0; i < Math.abs(n); i++) { u.uT.value = sel.texture; pass(matGrowSel, t); const c = matCopy.uniforms; c.uSrc.value = t.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, sel); }
  changed(true);
}
/** Fill the selection with the brush's material (or clear it: erase) on the active layer. */
export async function fillSelection(erase: boolean) {
  if (!SEL.on || !SEL.rt) { toast('Select something first.'); return; }
  if (!activeLayer()) return;
  const { beginStroke, endStroke, live } = await import('./stroke');
  if (!beginStroke(erase ? 'erase' : 'paint', { useDepth: false, alpha: false })) return;
  const c = matCopy.uniforms; c.uSrc.value = SEL.rt.texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, G.stroke);
  live.stroke!.any = true; endStroke(erase ? 'clear selection' : 'fill selection');
}

// ---------------------------------------------------------------- clamping strokes
/** Keep a stroke buffer inside the selection (min, so repeating it changes nothing). */
const matClamp = passMat(`uniform sampler2D uSel; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(uSel, vUv).r); }`, { uSel: { value: null } }, {
  blending: THREE.CustomBlending, blendEquation: THREE.MinEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.MinEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor,
});
export function clampToSelection(rt: RT) {
  if (!SEL.on || !SEL.rt) return;
  matClamp.uniforms.uSel.value = SEL.rt.texture; const ac = renderer.autoClear; renderer.autoClear = false; pass(matClamp, rt); renderer.autoClear = ac;
}

// ---------------------------------------------------------------- showing it
const OVER_FS = `uniform sampler2D uSel; uniform float uOn; varying vec2 vUv;
void main(){ if(uOn < 0.5) discard; float m = texture2D(uSel, vUv).r;
  // the border: where the selection changes within a screen pixel, dashed black and white
  float e = fwidth(m); float edge = smoothstep(0.08, 0.3, e);
  float dash = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y)/10.0));
  if(edge > 0.01) { gl_FragColor = vec4(vec3(dash), 0.9*edge); return; }
  gl_FragColor = vec4(0.0, 0.0, 0.0, 0.45*(1.0 - m)); }`;
const overU = { uSel: { value: null as THREE.Texture | null }, uOn: { value: 0 } };
const over2D = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0), new THREE.ShaderMaterial({
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`, fragmentShader: OVER_FS, uniforms: overU, transparent: true, depthTest: false, depthWrite: false,
}));
over2D.renderOrder = 3; over2D.visible = false;
const over3D = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`, fragmentShader: OVER_FS, uniforms: overU,
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
}));
over3D.renderOrder = 2; over3D.visible = false; over3D.frustumCulled = false;
let scene2D: THREE.Scene | null = null;
/** Called by the viewport with its 2D scene. */
export function initSelectionView(s2: THREE.Scene) { scene2D = s2; s2.add(over2D); }
function showOverlays() {
  const on = SEL.on && !!SEL.rt; overU.uSel.value = SEL.rt?.texture || null; overU.uOn.value = on ? 1 : 0;
  over2D.visible = on && !!scene2D;
  if (on && M.model?.geometry) {
    // the current texture set's triangles only (the others share the UV square)
    const src = M.model.geometry; const t = TS.sets[TS.cur];
    if ((over3D.geometry as any)._src !== src || (over3D.geometry as any)._set !== TS.cur) {
      over3D.geometry.dispose(); const g = new THREE.BufferGeometry(); g.setIndex(src.index); g.setAttribute('position', src.attributes.position); g.setAttribute('uv', src.attributes.uv);
      if (t && TS.sets.length > 1) g.setDrawRange(t.range.start * 3, t.range.count * 3); (g as any)._src = src; (g as any)._set = TS.cur; over3D.geometry = g;
    }
    if (!over3D.parent) modelMesh.add(over3D); over3D.visible = true;
  } else over3D.visible = false;
}
// a new mesh or another texture set: the selection belongs to the old one
bus.on('model', () => deselect());
bus.on('texset-switch', () => { if (SEL.on) deselect(); });
