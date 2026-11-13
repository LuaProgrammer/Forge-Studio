// Gradient tool, live: a drag lays a gradient that stays editable until it is applied (Enter, another tool, another
// layer, a new gradient, saving) or dropped (Esc). It is an ordinary stroke kept open: the coverage covers the texture
// set and the stroke takes its values from a texture of the gradient (color stops and opacity), so the view shows it
// as it will be, and applying it is the stroke's commit (one undo step). In 3D its ends live in model space (symmetry
// mirrors it); a gradient drawn in the 2D view lives in UV space.
import * as THREE from 'three';
import { S, activeLayer, liveHooks } from '../core/state';
import { G, RES, uvMesh, markDirty, requestRender } from '../core/core';
import { makeRT, renderUV, type RT } from '../gl/gpu';
import { fillRT } from '../layers/layers';
import { matGradTex, matSolidUV, matMask } from '../gl/shaders';
import { beginStroke, endStroke, cancelStroke, live } from './stroke';
import { symVariants } from './symmetry';
import { insertLayer, newPaintLayer, nextLayerName } from '../layers/layers';
import { gradAt } from '../ui/gradient';
import { bus } from '../util';

export interface GradLive { space: '3d' | 'uv'; a: THREE.Vector3; b: THREE.Vector3; erase: boolean; rt: RT }
export const GL = { cur: null as GradLive | null };

const ramp = (() => { const t = new THREE.DataTexture(new Uint8Array(256 * 4), 256, 1, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.colorSpace = THREE.NoColorSpace; return t; })();
const hexRgb = (x: string) => { const n = parseInt(x.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
/** The color strip: the stops, eased by their smoothness like the gradient editor shows them (reversed with Reverse). */
function fillRamp() {
  const g = S.grad; const d = ramp.image.data as Uint8Array; const st = [...(g.stops?.length >= 2 ? g.stops : [[0, '#000000'], [1, '#ffffff']] as [number, string][])].sort((p, q) => p[0] - q[0]);
  const sm = g.stopsSmooth || 0;
  for (let i = 0; i < 256; i++) {
    let t = i / 255; if (g.reverse) t = 1 - t;
    // smoothness: between two keys the blend eases (like gradientCss)
    let k = 0; while (k < st.length - 1 && t > st[k + 1][0]) k++;
    let hex: string;
    if (t <= st[0][0]) hex = st[0][1]; else if (k >= st.length - 1) hex = st[st.length - 1][1];
    else { const a = st[k], b = st[k + 1]; let u = (t - a[0]) / Math.max(1e-6, b[0] - a[0]); u = u + (u * u * (3 - 2 * u) - u) * sm; hex = gradAt([[0, a[1]], [1, b[1]]], u); }
    const c = hexRgb(hex); d.set([c[0], c[1], c[2], 255], i * 4);
  }
  ramp.needsUpdate = true;
}
/** The live gradient's texture, drawn again (after any change of its ends or settings). */
/** The stroke's coverage: the whole texture set (the gradient's opacity limits it through the source texture). */
function cover() { fillRT(G.stroke, [0, 0, 0, 0]); matSolidUV.uniforms.uV.value = 1; renderUV(matSolidUV, G.stroke, uvMesh, true); uvMesh.material = matMask; }
function draw() {
  const g = GL.cur; const st = live.stroke; if (!g || !st) return;
  cover(); fillRamp();
  const u = matGradTex.uniforms; const R = S.grad;
  u.uRamp.value = ramp; u.uSpace.value = g.space === 'uv' ? 1 : 0; u.uShape.value = R.shape === 'radial' ? 1 : R.shape === 'reflected' ? 2 : 0;
  u.uEase.value = R.smooth ? 1 : 0; u.uFrom.value = (R.reverse ? R.to : R.from) / 100; u.uTo.value = (R.reverse ? R.from : R.to) / 100;
  const vs = g.space === 'uv' ? [new THREE.Matrix4()] : symVariants().slice(0, 8);
  vs.forEach((m, i) => { u.uA.value[i].copy(g.a).applyMatrix4(m); u.uB.value[i].copy(g.b).applyMatrix4(m); }); u.uN.value = vs.length;
  renderUV(matGradTex, g.rt, uvMesh); uvMesh.material = matMask;
  markDirty(st.chs); requestRender(); bus.emit('gradient-live');
}
/** Lay a new gradient (the one being edited is applied first). No layer selected (or a folder): a new paint layer
 *  "Gradient n" takes it. */
export function startGradient(space: '3d' | 'uv', a: THREE.Vector3, b: THREE.Vector3, erase: boolean): boolean {
  applyGradient();
  const L = activeLayer();
  if (!L || (L.type === 'folder' && S.target !== 'mask')) insertLayer(newPaintLayer(nextLayerName('Gradient')), undefined, 'new gradient layer');
  if (!beginStroke(erase ? 'erase' : 'paint', { useDepth: false, alpha: false, opacity: 1 })) return false;
  const st = live.stroke!;
  const rt = makeRT(RES, RES);
  const mode: Record<string, number> = {}; const tex: Record<string, THREE.Texture | null> = {};
  for (const k of st.keys) {
    if (k === 'normal' && st.src?.mode.normal) { mode[k] = st.src.mode.normal; tex[k] = st.src.tex.normal; continue; }   // the brush's normals: none painted, so untouched
    mode[k] = k === 'color' ? (S.grad.colors === 'material' ? 2 : 1) : k === 'm' ? (S.grad.colors === 'material' ? 2 : 3) : k === 'pe' ? 2 : 2; tex[k] = rt.texture;
  }
  st.src = { mode, tex, off: new THREE.Vector2(), needOff: false, owned: [rt] };
  st.any = true;
  GL.cur = { space, a: a.clone(), b: b.clone(), erase, rt };
  draw();
  return true;
}
/** Settings or ends changed: show it again (stops, shape, opacity, colors from the material or the stops). */
export function updateGradient() {
  const g = GL.cur; const st = live.stroke; if (!g || !st) return;
  for (const k of st.keys) if (k === 'color' || k === 'm') st.src!.mode[k] = S.grad.colors === 'material' ? 2 : k === 'color' ? 1 : 3;
  draw();
}
export function moveGradientEnd(which: 'a' | 'b' | 'both', p: THREE.Vector3, delta?: THREE.Vector3) {
  const g = GL.cur; if (!g) return;
  if (which === 'both' && delta) { g.a.add(delta); g.b.add(delta); } else if (which === 'a') g.a.copy(p); else if (which === 'b') g.b.copy(p);
  draw();
}
/** Apply the gradient being edited (one undo step). */
export function applyGradient() {
  const g = GL.cur; if (!g) return; GL.cur = null;
  if (live.stroke) { cover(); endStroke(g.erase ? 'gradient erase' : 'gradient'); }
  bus.emit('gradient-live');
}
/** Drop the gradient being edited (the layer is as it was). */
export function cancelGradient() {
  const g = GL.cur; if (!g) return; GL.cur = null;
  const chs = live.stroke?.chs; cancelStroke(); if (chs) markDirty(chs); requestRender();
  bus.emit('gradient-live');
}
// another stroke, undo, a layer / set / tool change or saving: the gradient is applied first
liveHooks.settle = applyGradient;
bus.on('tool', () => { if (S.tool !== 'gradient') applyGradient(); });
