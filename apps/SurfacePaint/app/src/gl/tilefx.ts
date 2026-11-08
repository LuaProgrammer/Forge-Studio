// Five filters shared by Texture Painting (layer effects and mask filters, in the UV square) and Material Lab (on
// its seamless tiles, where everything wraps round the edges):
//  slope blur   – smears the picture along the slope of itself (or of a noise): eroded, melted, dripping looks
//  per-tile     – finds every separate shape (tile, plank, stone) and gives each its own random brightness, color,
//                 tilt, or a random gray / gradient (Substance's Flood fill)
//  grow/shrink  – shapes made thicker or thinner by a distance, or turned into outlines
//  bevel        – shape edges rounded or chamfered in the height
//  mirror       – one half mirrored onto the other, four ways, or a kaleidoscope
// Shapes are whatever is lighter than a level. The shape passes (labels, distances) run at most at 2048 square.
import * as THREE from 'three';
import { pass, RT, GPU } from './gpu';
import { passMat } from './shaders';

const MAXW = 2048;
const COMMON = `
uniform float uWrap; uniform int uN;
float LUM(vec4 c){ return dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)); }
vec2 WUV(vec2 uv){ return uWrap > 0.5 ? fract(uv) : clamp(uv, 0.0, 1.0); }
ivec2 WP(ivec2 p){ return uWrap > 0.5 ? ivec2((p.x % uN + uN) % uN, (p.y % uN + uN) % uN) : clamp(p, ivec2(0), ivec2(uN - 1)); }
// a random number per shape id (an integer hash: ids run into the millions, where sin() loses its precision)
float H1(float n){ uint x = uint(max(n, 0.0)); x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return float(x & 0xffffffu)/16777215.0; }
`;

// ---- slope blur: walk downhill from each pixel, averaging (or keeping the darkest / lightest) of what it passes
const slopeMat = passMat(`${COMMON}
uniform sampler2D uSrc, uSlope; uniform float uInt, uMode, uNoise, uScale, uSeed; uniform int uSteps; uniform vec2 uTx; varying vec2 vUv;
float hh(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed*7.13)*43758.5453); }
float vn(vec2 x, float per){ vec2 i = floor(x), f = fract(x); f = f*f*(3.0 - 2.0*f);
  return mix(mix(hh(mod(i, per)), hh(mod(i + vec2(1.0, 0.0), per)), f.x), mix(hh(mod(i + vec2(0.0, 1.0), per)), hh(mod(i + vec2(1.0), per)), f.x), f.y); }
float noiseAt(vec2 uv){ float per = max(1.0, floor(uScale)); float v = 0.0, a = 0.5; for(int o = 0; o < 5; o++){ v += a*vn(uv*per, per); per *= 2.0; a *= 0.5; } return v; }
float slope(vec2 uv){ return uNoise > 0.5 ? noiseAt(WUV(uv)) : LUM(texture2D(uSlope, WUV(uv))); }
void main(){
  vec2 p = vUv; vec4 acc = vec4(0.0), mn = vec4(1e9), mx = vec4(-1e9); float st = uInt/float(uSteps); vec2 e = uTx*1.5;
  for(int i = 0; i < 48; i++){
    if(i >= uSteps) break;
    vec2 g = vec2(slope(p + vec2(e.x, 0.0)) - slope(p - vec2(e.x, 0.0)), slope(p + vec2(0.0, e.y)) - slope(p - vec2(0.0, e.y)));
    float gl = length(g); p -= (gl > 1e-7 ? g/gl : vec2(0.0))*st;
    vec4 c = texture2D(uSrc, WUV(p)); acc += c; mn = min(mn, c); mx = max(mx, c);
  }
  vec4 o = uMode < 0.5 ? acc/float(uSteps) : uMode < 1.5 ? mn : mx;
  gl_FragColor = vec4(o.rgb, texture2D(uSrc, vUv).a);
}`, { uSrc: { value: null }, uSlope: { value: null }, uInt: { value: 0.02 }, uMode: { value: 0 }, uNoise: { value: 0 }, uScale: { value: 4 }, uSeed: { value: 0 }, uSteps: { value: 16 }, uTx: { value: new THREE.Vector2() }, uWrap: { value: 0 }, uN: { value: 1 } });

// ---- shapes: label every connected shape with the smallest pixel index in it (spread to neighbors, then jump)
const labInit = passMat(`${COMMON}
uniform sampler2D uSrc; uniform float uLevel; varying vec2 vUv;
void main(){ ivec2 p = ivec2(gl_FragCoord.xy); bool inside = LUM(texture2D(uSrc, vUv)) > uLevel; gl_FragColor = vec4(inside ? float(p.y*uN + p.x) : -1.0, 0.0, 0.0, 1.0); }`,
{ uSrc: { value: null }, uLevel: { value: 0.5 }, uWrap: { value: 0 }, uN: { value: 1 } });
const labStep = passMat(`${COMMON}
uniform sampler2D uLab;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy); float m = texelFetch(uLab, p, 0).r;
  if(m < 0.0){ gl_FragColor = vec4(-1.0, 0.0, 0.0, 1.0); return; }
  ivec2 D[4] = ivec2[4](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1));
  for(int i = 0; i < 4; i++){ float q = texelFetch(uLab, WP(p + D[i]), 0).r; if(q >= 0.0) m = min(m, q); }
  int id = int(m + 0.5); float j = texelFetch(uLab, ivec2(id % uN, id / uN), 0).r; if(j >= 0.0) m = min(m, j);
  gl_FragColor = vec4(m, 0.0, 0.0, 1.0);
}`, { uLab: { value: null }, uWrap: { value: 0 }, uN: { value: 1 } });
// each shape's extent, as distances from the pixel to its box's edges (so shapes across the tile's edge work too)
const boxInit = passMat(`void main(){ gl_FragColor = vec4(0.0); }`, {});
const boxStep = passMat(`${COMMON}
uniform sampler2D uLab, uBox; uniform int uK;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy); float l = texelFetch(uLab, p, 0).r; vec4 b = texelFetch(uBox, p, 0);
  if(l >= 0.0){
    ivec2 D[4] = ivec2[4](ivec2(uK, 0), ivec2(-uK, 0), ivec2(0, uK), ivec2(0, -uK));
    for(int i = 0; i < 4; i++){
      ivec2 q = p + D[i]; if(uWrap < 0.5 && (q.x < 0 || q.y < 0 || q.x >= uN || q.y >= uN)) continue;
      q = WP(q); if(abs(texelFetch(uLab, q, 0).r - l) > 0.5) continue;
      vec4 o = texelFetch(uBox, q, 0) + vec4(vec2(D[i]), vec2(D[i]));
      b = vec4(min(b.xy, o.xy), max(b.zw, o.zw));
    }
  }
  gl_FragColor = b;
}`, { uLab: { value: null }, uBox: { value: null }, uK: { value: 1 }, uWrap: { value: 0 }, uN: { value: 1 } });
const floodOut = passMat(`${COMMON}
uniform sampler2D uSrc, uLab, uBox; uniform float uMode, uBright, uGrad, uHue, uSeed, uColor; varying vec2 vUv;
vec3 hueRot(vec3 c, float a){ const vec3 k = vec3(0.57735); float ca = cos(a); return c*ca + cross(k, c)*sin(a) + k*dot(k, c)*(1.0 - ca); }
void main(){
  vec4 s = texture2D(uSrc, vUv); float l = texture2D(uLab, vUv).r;
  if(l < 0.0){ gl_FragColor = uMode > 0.5 ? vec4(0.0, 0.0, 0.0, s.a) : s; return; }
  float sd = floor(uSeed)*7919.0; float r1 = H1(l + sd), r2 = H1(l + sd + 5000011.0), r3 = H1(l + sd + 10000019.0);
  vec4 b = texture2D(uBox, vUv); vec2 c = (b.xy + b.zw)*0.5; vec2 hs = max((b.zw - b.xy)*0.5, vec2(1.0));
  vec2 loc = clamp(-c/hs, -1.0, 1.0); float a = r3*6.2831853; float g = dot(loc, vec2(cos(a), sin(a)));
  vec3 o;
  if(uMode < 0.5){ o = s.rgb + (r1 - 0.5)*2.0*uBright + g*0.5*uGrad; if(uColor > 0.5 && uHue > 0.0) o = hueRot(o, (r2 - 0.5)*uHue*6.2831853); }
  else if(uMode < 1.5) o = vec3(r1);
  else o = vec3(clamp(g*0.5 + 0.5, 0.0, 1.0));
  gl_FragColor = vec4(o, uMode > 0.5 ? 1.0 : s.a);
}`, { uSrc: { value: null }, uLab: { value: null }, uBox: { value: null }, uMode: { value: 0 }, uBright: { value: 0.2 }, uGrad: { value: 0 }, uHue: { value: 0 }, uSeed: { value: 0 }, uColor: { value: 0 }, uWrap: { value: 0 }, uN: { value: 1 } });

// ---- distances to the shapes' edges (jump flooding from the pixels on either side of an edge)
const jfaInit = passMat(`${COMMON}
uniform sampler2D uSrc; uniform float uLevel; varying vec2 vUv;
bool ins(vec2 uv){ return LUM(texture2D(uSrc, WUV(uv))) > uLevel; }
void main(){
  float t = 1.0/float(uN); bool a = ins(vUv);
  bool edge = ins(vUv + vec2(t, 0.0)) != a || ins(vUv - vec2(t, 0.0)) != a || ins(vUv + vec2(0.0, t)) != a || ins(vUv - vec2(0.0, t)) != a;
  gl_FragColor = edge ? vec4(0.0, 0.0, 1.0, a ? 1.0 : 0.0) : vec4(1e4, 1e4, 0.0, a ? 1.0 : 0.0);
}`, { uSrc: { value: null }, uLevel: { value: 0.5 }, uWrap: { value: 0 }, uN: { value: 1 } });
const jfaStep = passMat(`${COMMON}
uniform sampler2D uJ; uniform int uK;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy); vec4 me = texelFetch(uJ, p, 0); vec2 best = me.xy; float bd = me.z > 0.5 ? dot(best, best) : 1e12;
  for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){
    if(x == 0 && y == 0) continue; ivec2 d = ivec2(x, y)*uK; ivec2 q = p + d;
    if(uWrap < 0.5 && (q.x < 0 || q.y < 0 || q.x >= uN || q.y >= uN)) continue;
    vec4 e = texelFetch(uJ, WP(q), 0); if(e.z < 0.5) continue;
    vec2 c = e.xy + vec2(d); float dd = dot(c, c); if(dd < bd){ bd = dd; best = c; }
  }
  gl_FragColor = vec4(best, bd < 1e11 ? 1.0 : 0.0, me.w);
}`, { uJ: { value: null }, uK: { value: 1 }, uWrap: { value: 0 }, uN: { value: 1 } });
// signed distance in pixels of the shape pass (negative inside), then grow / shrink / outline or a bevel
const sdfOut = passMat(`${COMMON}
uniform sampler2D uSrc, uJ; uniform float uKind, uAmt, uSoft, uWidth, uRound, uLevel, uScl; varying vec2 vUv;
void main(){
  vec4 s = texture2D(uSrc, vUv); vec4 j = texture2D(uJ, vUv);
  float d = (length(j.xy) + 0.5)*uScl; float sd = j.w > 0.5 ? -d : d;   // in pixels of the output
  float o;
  if(uKind < 0.5) o = 1.0 - smoothstep(-uSoft, uSoft, sd - uAmt);                         // grow (+) or shrink (−)
  else if(uKind < 1.5) o = 1.0 - smoothstep(uWidth - uSoft, uWidth + uSoft, abs(sd - uAmt));   // outline
  else {                                                                                    // bevel the height
    float t = clamp(-sd/max(uAmt, 0.5), 0.0, 1.0); float pr = mix(t, sqrt(max(0.0, 1.0 - (1.0 - t)*(1.0 - t))), uRound);
    // it slopes down to the height just outside the shape (read across the nearest edge), so it meets the gap
    float h = LUM(s);
    if(j.w > 0.5){
      vec2 dir = length(j.xy) > 0.0 ? normalize(j.xy) : vec2(0.0); vec2 at = gl_FragCoord.xy/uScl + j.xy; float w = max(uAmt/uScl, 2.0);
      // the lowest of a few points outside, out to the bevel's width (soft-edged shapes reach the gap further out)
      float hb = h; for(int i = 1; i <= 3; i++){ vec2 e = (at + dir*mix(2.0, w, float(i - 1)/2.0))/float(uN); hb = min(hb, LUM(texture2D(uSrc, WUV(e)))); }
      o = mix(hb, h, pr); }
    else o = h;
  }
  gl_FragColor = vec4(vec3(o), s.a);
}`, { uSrc: { value: null }, uJ: { value: null }, uKind: { value: 0 }, uAmt: { value: 0 }, uSoft: { value: 0.75 }, uWidth: { value: 2 }, uRound: { value: 0.5 }, uLevel: { value: 0.5 }, uScl: { value: 1 }, uWrap: { value: 0 }, uN: { value: 1 } });

// ---- mirror and kaleidoscope
const mirrorMat = passMat(`${COMMON}
uniform sampler2D uSrc; uniform float uMode, uSeg, uRot, uFlip, uSeam; varying vec2 vUv;
void main(){
  vec2 uv = vUv; bool f = uFlip > 0.5;
  if(uMode < 0.5 || (uMode > 1.5 && uMode < 2.5)){ if(f ? uv.x < 0.5 : uv.x > 0.5) uv.x = 1.0 - uv.x; }
  if(uMode > 0.5 && uMode < 2.5){ if(f ? uv.y < 0.5 : uv.y > 0.5) uv.y = 1.0 - uv.y; }
  if(uMode > 2.5){
    // seamless: an even number of segments with the fold's mirror lines on the tile's axes (so the left and right edges, and the
    // top and bottom, see the same pattern); the rotation then only turns what is sampled
    vec2 d = uv - 0.5; float r = length(d); float ns = uSeam > 0.5 ? 2.0*max(1.0, floor(uSeg*0.5 + 0.5)) : max(uSeg, 2.0); float seg = 6.2831853/ns;
    float a = mod(atan(d.y, d.x) - (uSeam > 0.5 ? 0.0 : uRot), seg); if(a > seg*0.5) a = seg - a; a += uRot;
    uv = 0.5 + r*vec2(cos(a), sin(a));
  }
  gl_FragColor = texture2D(uSrc, WUV(uv));
}`, { uSrc: { value: null }, uMode: { value: 0 }, uSeg: { value: 6 }, uRot: { value: 0 }, uFlip: { value: 0 }, uSeam: { value: 1 }, uWrap: { value: 0 }, uN: { value: 1 } });

// ---- working targets: exact float labels (one channel) and half-float boxes / distances, at most 2048 square
const work = new Map<string, RT>();
function wrt(key: string, n: number, exact: boolean): RT {
  const k = key + n; let r = work.get(k);
  if (!r) {
    const t = new THREE.WebGLRenderTarget(n, n, { type: exact ? THREE.FloatType : THREE.HalfFloatType, format: exact ? THREE.RedFormat : THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false }) as RT;
    // counted in the graphics memory shown in the status bar
    t._bytes = n * n * (exact ? 4 : 8); GPU.bytes += t._bytes; const disp = t.dispose.bind(t); let gone = false;
    t.dispose = () => { if (!gone) { gone = true; GPU.bytes -= t._bytes; } disp(); };
    r = t; work.set(k, r);
  }
  return r;
}
/** Free the shape passes' working targets (when leaving Material Lab, or for a smaller document size). */
export function trimTileFx() { for (const r of work.values()) r.dispose(); work.clear(); }
const setU = (m: THREE.ShaderMaterial, o: Record<string, any>) => { const u = m.uniforms; for (const [k, v] of Object.entries(o)) if (u[k]) u[k].value = v; };

export type TileFx = 'slopeblur' | 'pertile' | 'grow' | 'bevelsdf' | 'mirror';
/** One of the filters over `src` into `out` (n × n). Distances and amounts are in pixels of a `ref`-wide picture, so
 * a setting looks the same at any working size. `color`: the color channel (per-tile hue variation applies). */
export function runTileFx(kind: TileFx, p: Record<string, any>, src: THREE.Texture, out: RT, n: number, o: { wrap?: boolean; color?: boolean; ref?: number; shapes?: THREE.Texture | null; slope?: THREE.Texture | null } = {}) {
  // shapes (and the slope) come from the picture itself unless another one is given (Material Lab: its height)
  const shp = o.shapes || src;
  const wrap = o.wrap ? 1 : 0; const ref = o.ref || n; const px = n / ref;   // ref pixels → output pixels
  if (kind === 'slopeblur') {
    setU(slopeMat, { uSrc: src, uSlope: o.slope || src, uInt: ((p.dist ?? 24) * px) / n, uMode: p.mode ?? 0, uNoise: p.from === 1 ? 1 : 0, uScale: p.scale ?? 4, uSeed: p.seed ?? 0, uSteps: Math.max(2, Math.min(48, Math.round(p.samples ?? 16))), uWrap: wrap, uN: n });
    slopeMat.uniforms.uTx.value.set(1 / n, 1 / n); pass(slopeMat, out); slopeMat.uniforms.uSrc.value = null; slopeMat.uniforms.uSlope.value = null; return;
  }
  if (kind === 'mirror') {
    setU(mirrorMat, { uSrc: src, uMode: p.mode ?? 0, uSeg: p.seg ?? 6, uRot: THREE.MathUtils.degToRad(p.rot ?? 0), uFlip: p.flip ? 1 : 0, uSeam: p.seam === false ? 0 : 1, uWrap: wrap, uN: n });
    pass(mirrorMat, out); mirrorMat.uniforms.uSrc.value = null; return;
  }
  const w = Math.min(n, MAXW); const sp = w / n;   // shape-pass pixels per output pixel
  if (kind === 'pertile') {
    let a = wrt('la', w, true), b = wrt('lb', w, true);
    setU(labInit, { uSrc: shp, uLevel: p.level ?? 0.5, uWrap: wrap, uN: w }); pass(labInit, a);
    // spreading the smallest index with jumps settles in a few dozen steps for tiles, planks and stones
    const steps = Math.max(24, Math.ceil(Math.log2(w)) * 4);
    for (let i = 0; i < steps; i++) { setU(labStep, { uLab: a.texture, uWrap: wrap, uN: w }); pass(labStep, b); [a, b] = [b, a]; }
    let x = wrt('ba', w, false), y = wrt('bb', w, false);
    pass(boxInit, x);
    for (let k = 1; k < w; k *= 2) { setU(boxStep, { uLab: a.texture, uBox: x.texture, uK: k, uWrap: wrap, uN: w }); pass(boxStep, y); [x, y] = [y, x]; }
    setU(floodOut, { uSrc: src, uLab: a.texture, uBox: x.texture, uMode: p.mode ?? 0, uBright: p.bright ?? 0.2, uGrad: p.grad ?? 0, uHue: p.hue ?? 0, uSeed: p.seed ?? 0, uColor: o.color ? 1 : 0, uWrap: wrap, uN: w });
    pass(floodOut, out); setU(floodOut, { uSrc: null, uLab: null, uBox: null }); labStep.uniforms.uLab.value = null; boxStep.uniforms.uLab.value = null; boxStep.uniforms.uBox.value = null; return;
  }
  // grow / shrink / outline, and bevel: distances to the shapes' edges
  let a = wrt('ja', w, false), b = wrt('jb', w, false);
  setU(jfaInit, { uSrc: shp, uLevel: p.level ?? 0.5, uWrap: wrap, uN: w }); pass(jfaInit, a);
  const ks: number[] = []; for (let k = w >> 1; k >= 1; k >>= 1) ks.push(k); ks.push(1);
  for (const k of ks) { setU(jfaStep, { uJ: a.texture, uK: k, uWrap: wrap, uN: w }); pass(jfaStep, b); [a, b] = [b, a]; }
  const amt = (kind === 'bevelsdf' ? (p.dist ?? 16) : (p.amount ?? 4)) * px;
  setU(sdfOut, { uSrc: src, uJ: a.texture, uKind: kind === 'bevelsdf' ? 2 : p.outline ? 1 : 0, uAmt: amt, uSoft: Math.max(0.5, (p.soft ?? 0.75) * px), uWidth: Math.max(0.5, (p.width ?? 2) * px), uRound: p.round ?? 0.5, uLevel: p.level ?? 0.5, uScl: 1 / sp, uWrap: wrap, uN: w });
  pass(sdfOut, out); setU(sdfOut, { uSrc: null, uJ: null }); jfaStep.uniforms.uJ.value = null;
}
