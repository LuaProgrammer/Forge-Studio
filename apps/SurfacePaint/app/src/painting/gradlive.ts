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
import { toast } from '../ui/toast';
import { M } from '../core/model';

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
export const STYLE_IDS = ['none', 'halftone', 'hatch', 'dither', 'stipple', 'grain'] as const;
export const SHAPE_IDS = ['circle', 'square', 'diamond', 'line', 'cross', 'ring', 'custom'] as const;
/** The custom halftone picture as a mask (red): its alpha when it has see-through parts, otherwise its darker or brighter
 *  side, whichever is not the background (read from the border). */
const imgTex = (() => { const t = new THREE.DataTexture(new Uint8Array(4 * 4), 2, 2, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.LinearFilter; t.colorSpace = THREE.NoColorSpace; return t; })();
let imgKey = ''; let imgLoading = '';
function customMask(url: string) {
  if (!url || url === imgKey || url === imgLoading) return;
  imgLoading = url; const im = new Image();
  im.onload = () => {
    if (imgLoading !== url) return; imgLoading = '';
    const N = 256; const c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d', { willReadFrequently: true })!;
    const sc = Math.min(N / im.width, N / im.height); const w = im.width * sc, hh = im.height * sc;
    x.drawImage(im, (N - w) / 2, (N - hh) / 2, w, hh);
    const d = x.getImageData(0, 0, N, N).data; let see = false, edge = 0, ne = 0;
    for (let i = 0; i < N * N; i++) { if (d[i * 4 + 3] < 250) see = true; const px = i % N, py = (i / N) | 0; if (px === 0 || py === 0 || px === N - 1 || py === N - 1) { edge += (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3; ne++; } }
    const darkShape = edge / ne > 127; const out = new Uint8Array(N * N * 4);
    for (let i = 0; i < N * N; i++) {
      const a = d[i * 4 + 3] / 255, l = (d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114) / 255;
      const v = see ? a : darkShape ? 1 - l : l; const yy = N - 1 - ((i / N) | 0); const o = (yy * N + (i % N)) * 4;
      out[o] = out[o + 1] = out[o + 2] = Math.round(v * 255); out[o + 3] = 255;
    }
    (imgTex as any).image = { data: out, width: N, height: N }; imgTex.needsUpdate = true; imgKey = url; updateGradient();
  };
  im.onerror = () => { if (imgLoading === url) imgLoading = ''; toast('That picture could not be read', 'bad'); };
  im.src = url;
}
function setPattern(u: Record<string, { value: any }>, R: typeof S.grad) {
  const P = R.pat; u.uSteps.value = R.steps || 0;
  u.uStyle.value = P ? Math.max(0, STYLE_IDS.indexOf(P.style as any)) : 0;
  if (!P || P.style === 'none') return;
  u.uShape.value = Math.max(0, SHAPE_IDS.indexOf(P.shape as any));
  if (P.shape === 'custom' && P.style === 'halftone') { if (!P.image) u.uShape.value = 0; else { customMask(P.image); u.uImg.value = imgTex; } }
  u.uScale.value = P.scale; u.uAngle.value = P.style === 'dither' ? 0 : (P.angle * Math.PI) / 180; u.uSoft.value = P.soft; u.uWidth.value = P.width;
  u.uInv.value = P.invert ? 1 : 0; u.uSolid.value = P.solid ? 1 : 0; u.uRev.value = R.reverse ? 1 : 0;
  u.uMap.value = P.map === 'model' ? 1 : 0;
  const geo = M.model?.geometry; if (geo) { if (!geo.boundingBox) geo.computeBoundingBox(); const b = geo.boundingBox!; b.getCenter(u.uC.value); u.uDiag.value = b.getSize(new THREE.Vector3()).length() / 1.7321; }
}
/** The live gradient's texture, drawn again (after any change of its ends or settings). */
/** The stroke's coverage: the whole texture set (the gradient's opacity limits it through the source texture). */
function cover() { fillRT(G.stroke, [0, 0, 0, 0]); matSolidUV.uniforms.uV.value = 1; renderUV(matSolidUV, G.stroke, uvMesh, true); uvMesh.material = matMask; }
function draw() {
  const g = GL.cur; const st = live.stroke; if (!g || !st) return;
  cover(); fillRamp();
  const u = matGradTex.uniforms; const R = S.grad;
  u.uRamp.value = ramp; u.uSpace.value = g.space === 'uv' ? 1 : 0; u.uForm.value = R.shape === 'radial' ? 1 : R.shape === 'reflected' ? 2 : 0;
  u.uEase.value = R.smooth ? 1 : 0; u.uFrom.value = (R.reverse ? R.to : R.from) / 100; u.uTo.value = (R.reverse ? R.from : R.to) / 100;
  const vs = g.space === 'uv' ? [new THREE.Matrix4()] : symVariants().slice(0, 8);
  vs.forEach((m, i) => { u.uA.value[i].copy(g.a).applyMatrix4(m); u.uB.value[i].copy(g.b).applyMatrix4(m); }); u.uN.value = vs.length;
  setPattern(u, R);
  renderUV(matGradTex, g.rt, uvMesh); uvMesh.material = matMask;
  markDirty(st.chs); requestRender(); track(); bus.emit('gradient-live');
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
  past = []; future = []; cur = null; revive = null;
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
  revive = null;
  const g = GL.cur; if (!g) return; GL.cur = null;
  const chs = live.stroke?.chs; cancelStroke(); if (chs) markDirty(chs); requestRender();
  bus.emit('gradient-live');
}
// ---- its own undo / redo while it is live: every step (drawn, an end or the middle moved, a stop added, moved,
// recolored or removed, a setting changed) is one step; undoing past the first drops the gradient (redo brings it back)
type Snap = { a: THREE.Vector3; b: THREE.Vector3; g: string };
let past: Snap[] = [], future: Snap[] = [], cur: Snap | null = null; let lastKind = '', lastT = 0, lastGroup = 0;
let revive: { space: '3d' | 'uv'; erase: boolean; cur: Snap; future: Snap[] } | null = null;
/** Drags set a group id: all their moves are one step. */
export const gradGroup = { id: 0 };
const snap = (): Snap => ({ a: GL.cur!.a.clone(), b: GL.cur!.b.clone(), g: JSON.stringify(S.grad) });
function kindOf(p: Snap, n: Snap): string {
  if (!p.a.equals(n.a) || !p.b.equals(n.b)) return 'ends';
  if (p.g === n.g) return '';
  const A = JSON.parse(p.g), B = JSON.parse(n.g); return Object.keys(B).filter((k) => JSON.stringify(A[k]) !== JSON.stringify(B[k])).join(',');
}
function track() {
  if (!GL.cur) return; const n = snap(); if (!cur) { cur = n; return; }
  const k = kindOf(cur, n); if (!k) return;
  const now = performance.now();
  const same = k === lastKind && (gradGroup.id ? gradGroup.id === lastGroup : now - lastT < 700 && k !== 'ends');
  if (!same) { past.push(cur); future = []; }
  cur = n; lastKind = k; lastT = now; lastGroup = gradGroup.id;
}
function restore(s: Snap) {
  const g = GL.cur!; g.a.copy(s.a); g.b.copy(s.b);
  const o = JSON.parse(s.g); for (const k of Object.keys(o)) { if (k === 'stops') S.grad.stops.splice(0, S.grad.stops.length, ...o.stops); else (S.grad as any)[k] = o[k]; }
  cur = s; lastKind = ''; draw(); bus.emit('gradient-edit');
}
function undoGradient(): boolean {
  if (!GL.cur) { revive = null; return false; }
  if (!past.length) { const g = GL.cur; const r = { space: g.space, erase: g.erase, cur: cur || snap(), future: [...future] }; cancelGradient(); revive = r; toast('Undo: gradient dropped (Redo brings it back)'); return true; }
  future.push(cur || snap()); restore(past.pop()!); toast('Undo gradient step'); return true;
}
function redoGradient(): boolean {
  if (GL.cur) { if (future.length) { past.push(cur || snap()); restore(future.pop()!); toast('Redo gradient step'); } else toast('Nothing to redo'); return true; }
  if (!revive) return false;
  const r = revive; revive = null; const o = JSON.parse(r.cur.g);
  for (const k of Object.keys(o)) { if (k === 'stops') S.grad.stops.splice(0, S.grad.stops.length, ...o.stops); else (S.grad as any)[k] = o[k]; }
  if (startGradient(r.space, r.cur.a, r.cur.b, r.erase)) { future = r.future; toast('Redo: gradient'); bus.emit('gradient-edit'); }
  return true;
}
// ---- color stops edited on the canvas (the gizmo): positions 0…1 along start → end
export function addStop(t: number): number {
  const st = S.grad.stops; if (st.length >= 16) { toast('A gradient holds 16 colors at most'); return -1; }
  st.push([Math.max(0, Math.min(1, t)), gradAt(st, t)]); updateGradient(); bus.emit('gradient-edit'); return st.length - 1;
}
export function moveStop(i: number, t: number) { const s = S.grad.stops[i]; if (!s) return; s[0] = Math.max(0, Math.min(1, t)); updateGradient(); }
export function removeStop(i: number) { const st = S.grad.stops; if (st.length <= 2) { toast('A gradient needs two colors at least'); return; } st.splice(i, 1); updateGradient(); bus.emit('gradient-edit'); }
export function setStopColor(i: number, hex: string) { const s = S.grad.stops[i]; if (!s) return; s[1] = hex; updateGradient(); }

// another stroke, undo, a layer / set / tool change or saving: the gradient is applied first
liveHooks.settle = () => { revive = null; applyGradient(); };
liveHooks.undo = undoGradient; liveHooks.redo = redoGradient;
bus.on('tool', () => { if (S.tool !== 'gradient') applyGradient(); });
