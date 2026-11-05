// Layer transform: every paint layer, fill layer and folder can be moved, turned and scaled in the UV square (like a
// Transform filter in Substance, but a plain setting of the layer). A folder's transform reaches everything inside it,
// on top of their own. The layer's content moves; its mask moves along unless "Move the mask too" is off.
import * as THREE from 'three';
import { Layer, Ch } from '../core/state';
import { RES } from '../core/core';
import { makeRT, pass, RT, HF } from '../gl/gpu';
import { passMat } from '../gl/shaders';

export interface LayerXf {
  ox: number; oy: number;   // offset in the UV square (1 = its full width)
  rot: number;              // degrees, around the pivot
  sx: number; sy: number;   // scale (negative mirrors)
  px: number; py: number;   // pivot in the UV square
  wrap: 'repeat' | 'none';  // what shows where the moved content leaves a gap: it again (tiled), or nothing
  mask: boolean;            // the layer's mask moves along
}
export const XF0: LayerXf = { ox: 0, oy: 0, rot: 0, sx: 1, sy: 1, px: 0.5, py: 0.5, wrap: 'repeat', mask: true };
export const xfOf = (L: Layer): LayerXf => ({ ...XF0, ...((L as any).xf || {}) });
export const xfIsIdentity = (x: LayerXf) => !x.ox && !x.oy && !x.rot && x.sx === 1 && x.sy === 1;
export const hasXf = (L: Layer) => !!(L as any).xf && !xfIsIdentity(xfOf(L));

/** The transform as a matrix that takes a point of the layer to where it shows (UV square). */
export function xfForward(x: LayerXf): THREE.Matrix3 {
  const c = Math.cos((x.rot * Math.PI) / 180), s = Math.sin((x.rot * Math.PI) / 180);
  // translate(pivot + offset) · rotate · scale · translate(-pivot)
  const toP = new THREE.Matrix3().set(1, 0, -x.px, 0, 1, -x.py, 0, 0, 1);
  const sc = new THREE.Matrix3().set(x.sx || 1e-4, 0, 0, 0, x.sy || 1e-4, 0, 0, 0, 1);
  const ro = new THREE.Matrix3().set(c, -s, 0, s, c, 0, 0, 0, 1);
  const back = new THREE.Matrix3().set(1, 0, x.px + x.ox, 0, 1, x.py + x.oy, 0, 0, 1);
  return back.multiply(ro).multiply(sc).multiply(toP);
}
/** One leaf's whole transform (its folders' and its own), or null when nothing moves. `wrap` comes from the layer. */
export interface XfState { fwd: THREE.Matrix3; wrap: 'repeat' | 'none'; mask: boolean }
/** Fold a layer's own transform under a folder's (`outer` applies after `L`'s own). */
export function chainXf(outer: XfState | null, L: Layer): XfState | null {
  const own = hasXf(L) ? xfOf(L) : null;
  if (!own) return outer;
  const fwd = xfForward(own);
  if (outer) fwd.premultiply(outer.fwd);
  return { fwd, wrap: outer?.wrap === 'none' ? 'none' : own.wrap, mask: own.mask && (outer ? outer.mask : true) };
}

const mat = passMat(`uniform sampler2D uSrc; uniform mat3 uInv; uniform int uWrap, uNrm; uniform mat2 uN; varying vec2 vUv;
void main(){
  vec2 p = (uInv * vec3(vUv, 1.0)).xy;
  if(uWrap==1 && (p.x<0.0 || p.y<0.0 || p.x>1.0 || p.y>1.0)){ gl_FragColor = uNrm==1 ? vec4(0.5,0.5,1.0,0.0) : vec4(0.0); return; }
  vec4 s = texture2D(uSrc, fract(p));
  if(uNrm==1){ vec3 n = s.rgb*2.0-1.0; float l = length(n.xy); vec2 d = uN*n.xy; n.xy = length(d)>1e-6 ? normalize(d)*l : n.xy; s.rgb = n*0.5+0.5; }
  gl_FragColor = s;
}`, { uSrc: { value: null }, uInv: { value: new THREE.Matrix3() }, uWrap: { value: 0 }, uNrm: { value: 0 }, uN: { value: new THREE.Matrix2() } });

const pool: RT[] = [];
function slot(i: number) { if (!pool[i] || pool[i].width !== RES) { pool[i]?.dispose(); pool[i] = makeRT(RES, RES, { type: HF }); } return pool[i]; }
/** `src` as it shows after the transform (valid until the same slot is used again: 0 content, 1 mask, 2 live paths). */
export function xfTexture(src: THREE.Texture, x: XfState, i: number, ch: Ch | 'mask'): THREE.Texture {
  const u = mat.uniforms; const inv = x.fwd.clone().invert();
  u.uSrc.value = src; u.uInv.value.copy(inv); u.uWrap.value = x.wrap === 'none' ? 1 : 0;
  u.uNrm.value = ch === 'normal' ? 1 : 0;
  if (ch === 'normal') {
    // tangent-space normals turn with the content: the inverse transpose of the 2×2 part
    const e = x.fwd.elements; const a = e[0], b = e[3], c = e[1], d = e[4];   // column-major: [a b; c d]
    const det = a * d - b * c || 1e-6;
    (u.uN.value as THREE.Matrix2).set(d / det, -c / det, -b / det, a / det);
  }
  const t = slot(i); pass(mat, t); return t.texture;
}
