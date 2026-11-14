// A picture laid along a path's curve, texel by texel (like Substance's ribbon path): every texel finds the nearest
// point of the curve, which gives how far along the path it is and how far to the side. The picture is drawn in
// those coordinates, so it bends with the curve however big the mesh's triangles are (working on the vertices made
// it act like a flat projection on low-poly meshes). Used for text along a path and the Ribbon type's strips.
import * as THREE from 'three';
import { M } from '../core/model';
import { uvMesh } from '../core/core';
import { renderUV, RT } from '../gl/gpu';
import { snapToSurface } from '../painting/stroke';

const MAXP = 512;
const data = new Float32Array(MAXP * 2 * 4);
const ptsTex = new THREE.DataTexture(data, MAXP, 2, THREE.RGBAFormat, THREE.FloatType);
ptsTex.minFilter = ptsTex.magFilter = THREE.NearestFilter; ptsTex.generateMipmaps = false;
const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;

const mat = new THREE.ShaderMaterial({
  vertexShader: `varying vec3 vPos; varying vec3 vNrm; void main(){ vPos = position; vNrm = normal; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`,
  fragmentShader: `precision highp float;
  uniform sampler2D uPts, uTex; uniform int uN, uMode, uOrient; uniform float uRot, uAsp; uniform float uTotal, uHalfW, uS0, uLen, uPeriod, uFlip, uUseA, uClosed;
  uniform vec3 uMin, uMax; uniform vec4 uCrack, uCrack2; varying vec3 vPos; varying vec3 vNrm;
  float h1(float x){ return fract(sin(x*127.1 + uCrack2.z*13.7)*43758.5453); }
  float n1(float x){ float i = floor(x), f = fract(x); f = f*f*(3.0 - 2.0*f); return mix(h1(i), h1(i + 1.0), f); }
  float f1(float x){ return n1(x)*0.55 + n1(x*2.13 + 3.1)*0.28 + n1(x*4.37 + 7.7)*0.17; }
  float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)) + uCrack2.z*7.3)*43758.5453); }
  float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
  vec4 P(int i){ return texture2D(uPts, vec2((float(i)+0.5)/${MAXP}.0, 0.25)); }
  vec3 Nn(int i){ return texture2D(uPts, vec2((float(i)+0.5)/${MAXP}.0, 0.75)).xyz; }
  void main(){
    if(any(lessThan(vPos, uMin)) || any(greaterThan(vPos, uMax))) discard;   // far from the path: nothing to do
    float best = 1e20, along = 0.0, side = 0.0; int bi = 1; float bt = 0.0;
    vec4 a = P(0);
    for(int i = 1; i < ${MAXP}; i++){
      if(i >= uN) break;
      vec4 b = P(i); vec3 ab = b.xyz - a.xyz; float l2 = max(dot(ab, ab), 1e-20);
      float t = clamp(dot(vPos - a.xyz, ab)/l2, 0.0, 1.0); vec3 q = a.xyz + ab*t; vec3 d = vPos - q; float dd = dot(d, d);
      if(dd < best){ best = dd; bi = i; bt = t; along = mix(a.w, b.w, t);
        vec3 n = normalize(mix(Nn(i-1), Nn(i), t)); vec3 sd = cross(n, ab/sqrt(l2)); side = dot(d, sd); }
      a = b;
    }
    // the open ends: nothing past them
    if(uClosed < 0.5 && ((bi == 1 && bt <= 0.0) || (bi == uN-1 && bt >= 1.0))) discard;
    if(abs(side) > uHalfW) discard;
    // only the surface the path lies on (not the back of a thin part next to it)
    vec3 cn = normalize(mix(Nn(bi-1), Nn(bi), bt)); if(dot(normalize(vNrm), cn) < 0.15) discard;
    float v = side/(2.0*uHalfW)*uFlip + 0.5; float u;
    if(uMode == 0){ u = (along - uS0)/uLen + 0.5; if(u < 0.0 || u > 1.0) discard; }        // one picture (text)
    else if(uMode == 1){ float k = mod(along, uPeriod); if(k > uLen) discard; u = k/uLen; }   // tiled, with spacing
    else if(uMode == 2) u = along/max(uTotal, 1e-9);                                        // stretched over the path
    else {
      // a crack carved along the path (like Substance's crack paths): the line wanders across the band, its width
      // changes along it, the edges are jagged and the walls go down in steps (stratification). Coverage = depth.
      float W = 2.0*uHalfW; float s = along/W; float t = side/uHalfW; float typ = uCrack2.y;
      bool cer = typ > 0.5 && typ < 1.5, wood = typ > 1.5;
      float irr = uCrack.y; float fq = mix(0.3, 3.0, uCrack.z);
      // how wide it opens (a share of the band), varying slowly along it; the open ends close to a point
      float w = uCrack.x*(cer ? 0.3 : 0.6)*(0.45 + 0.55*f1(s*fq*0.5 + 2.0));
      if(uClosed < 0.5){ float e = min(along, uTotal - along)/W; w *= smoothstep(0.0, 2.5, e); }
      // the crack's line wanders across the band (ceramic: straight runs with sharp turns), never out of it
      float room = max(0.0, 1.0 - w);
      float wan = (f1(s*fq*0.7 + 11.0) - 0.5)*2.0*irr*0.6*room;
      if(cer){ float k = s*fq*0.6; float a = h1(floor(k) + 5.0), bb = h1(floor(k) + 6.0); wan = (mix(a, bb, fract(k)) - 0.5)*2.0*irr*0.5*room; }
      // each rim is broken up on its own: fine jags (rock), short splinters along the grain (wood), barely (ceramic)
      float jf = cer ? 10.0 : wood ? 3.0 : 7.0;
      float rimL = w*(1.0 + (f1(s*fq*jf + 3.0) - 0.5)*irr*(cer ? 0.4 : 1.1) + (wood ? (n2(vec2(s*fq*1.5, 1.0)) - 0.5)*irr*0.8 : 0.0));
      float rimR = w*(1.0 + (f1(s*fq*jf + 17.0) - 0.5)*irr*(cer ? 0.4 : 1.1) + (wood ? (n2(vec2(s*fq*1.5, 9.0)) - 0.5)*irr*0.8 : 0.0));
      float tt = t - wan; float rim = max(tt < 0.0 ? rimL : rimR, 1e-3);
      float x = abs(tt)/rim;                                   // 0 in the middle, 1 at the rim
      if(x >= 1.0) discard;
      // steep walls and a deep middle; a crisp rim (antialiased over about a pixel)
      float aa = clamp(fwidth(x)*1.5, 1e-3, 0.5);
      float depth = pow(1.0 - x, cer ? 0.25 : 0.45)*smoothstep(1.0, 1.0 - aa, x);
      // stratification: the walls go down in steps, like layered stone (the steps shift along the crack)
      float steps = 2.0 + floor(uCrack.w*4.0);
      float sh = uCrack2.x + (n2(vec2(s*fq*0.6, 3.0)) - 0.5)*0.6;
      float terr = clamp((floor(depth*steps + sh) + 0.15)/steps, 0.0, 1.0);
      depth = mix(depth, max(terr, depth*0.35), uCrack.w);
      if(depth <= 0.0) discard;
      gl_FragColor = vec4(depth); return;
    }
    // Rotation: the picture turns inside its tile around the tile's middle (in true proportions); what turns out of it is cut
    if (uRot != 0.0) { vec2 q = vec2((u - 0.5) * uAsp, v - 0.5); float cr = cos(uRot), sr = sin(uRot); q = vec2(cr*q.x + sr*q.y, -sr*q.x + cr*q.y);
      u = q.x / uAsp + 0.5; v = q.y + 0.5; if (u < 0.0 || u > 1.0 || v < 0.0 || v > 1.0) discard; }
    vec2 tuv = uOrient == 0 ? vec2(u, v) : uOrient == 1 ? vec2(1.0-u, 1.0-v) : uOrient == 2 ? vec2(1.0-v, u) : vec2(v, 1.0-u);
    vec4 t = texture2D(uTex, tuv);
    float c = uUseA > 0.5 ? t.a : dot(t.rgb, vec3(0.2126, 0.7152, 0.0722));
    if(c <= 0.0) discard;
    gl_FragColor = vec4(c);
  }`,
  uniforms: {
    uPts: { value: ptsTex }, uTex: { value: null }, uN: { value: 0 }, uMode: { value: 0 }, uOrient: { value: 0 }, uRot: { value: 0 }, uAsp: { value: 1 }, uTotal: { value: 1 }, uHalfW: { value: 0.1 },
    uS0: { value: 0 }, uLen: { value: 1 }, uPeriod: { value: 1 }, uFlip: { value: 1 }, uUseA: { value: 1 }, uClosed: { value: 0 }, uCrack: { value: new THREE.Vector4(0.6, 0.6, 0.5, 0.5) }, uCrack2: { value: new THREE.Vector4() }, uMin: { value: new THREE.Vector3() }, uMax: { value: new THREE.Vector3() },
  },
  depthTest: false, depthWrite: false, side: THREE.DoubleSide, transparent: true,
  blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendEquationAlpha: THREE.MaxEquation,
});

/** The curve resampled evenly (at most 512 points), with the surface normal and the distance along it at each. */
function upload(pts: THREE.Vector3[], closed: boolean) {
  const cum = [0]; for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const total = cum[cum.length - 1];
  const n = Math.min(MAXP, Math.max(2, pts.length * 2)); let seg = 0;
  for (let k = 0; k < n; k++) {
    const s = (total * k) / (n - 1);
    while (seg < cum.length - 2 && cum[seg + 1] < s) seg++;
    const t = (s - cum[seg]) / Math.max(1e-12, cum[seg + 1] - cum[seg]);
    const p = pts[seg].clone().lerp(pts[seg + 1], Math.min(1, Math.max(0, t)));
    const sn = snapToSurface(p); const nr = sn ? sn.n : new THREE.Vector3(0, 1, 0);
    data.set([p.x, p.y, p.z, s], k * 4); data.set([nr.x, nr.y, nr.z, 0], (MAXP + k) * 4);
  }
  ptsTex.needsUpdate = true;
  const box = new THREE.Box3().setFromPoints(pts);
  return { n, total, box, closed };
}

/** A crack along a path: 0 rock, 1 ceramic, 2 wood; thickness, irregularity and its scale, stratification (stepped
 *  walls) and its shift, and a seed. */
export interface CrackOpts { type: number; thick: number; irr: number; irrScale: number; strat: number; stratShift: number; seed: number }
export interface StripOpts {
  /** Width across the path (model units). */ width: number;
  /** 0: one picture centered at `s0`, `len` long; 1: tiles `len` long every `period`; 2: stretched over the whole path; 3: a crack. */ mode: 0 | 1 | 2 | 3;
  /** for mode 3 */ crack?: CrackOpts;
  s0?: number; len?: number; period?: number;
  /** 0 along the path, 1 reversed, 2 / 3 turned a quarter. */ orient?: number;
  /** Degrees the picture turns inside each tile. */ rot?: number;
  flip?: boolean; useAlpha?: boolean; tex: THREE.Texture | null;
}
/** Draw a picture along a curve as coverage into `target` (the larger value wins where it overlaps). */
export function drawStrip(pts: THREE.Vector3[], closed: boolean, target: RT, o: StripOpts) {
  if (pts.length < 2 || !M.model) return;
  const c = upload(pts, closed); const u = mat.uniforms;
  u.uN.value = c.n; u.uTotal.value = c.total; u.uHalfW.value = Math.max(1e-6, o.width / 2); u.uMode.value = o.mode;
  u.uS0.value = o.s0 ?? c.total / 2; u.uLen.value = Math.max(1e-6, o.len ?? c.total); u.uPeriod.value = Math.max(1e-6, o.period ?? o.len ?? c.total);
  u.uOrient.value = o.orient ?? 0; u.uRot.value = ((o.rot || 0) * Math.PI) / 180;
  // a tile's length against its width (one tile: len; stretched: the whole length)
  u.uAsp.value = Math.max(1e-6, (o.mode === 2 ? c.total : (o.len ?? c.total)) / Math.max(1e-6, o.width)); u.uFlip.value = o.flip ? -1 : 1; u.uUseA.value = o.useAlpha === false ? 0 : 1; u.uClosed.value = closed ? 1 : 0;
  u.uTex.value = o.tex || white;
  const ck = o.crack; if (ck) { u.uCrack.value.set(ck.thick, ck.irr, ck.irrScale, ck.strat); u.uCrack2.value.set(ck.stratShift, ck.type, ck.seed, 0); }
  const pad = o.width; u.uMin.value.copy(c.box.min).subScalar(pad); u.uMax.value.copy(c.box.max).addScalar(pad);
  const keep = uvMesh.material; renderUV(mat, target, uvMesh, true); uvMesh.material = keep;
}
/** The length of a curve. */
export const curveLength = (pts: THREE.Vector3[]) => { let l = 0; for (let i = 1; i < pts.length; i++) l += pts[i].distanceTo(pts[i - 1]); return l; };
