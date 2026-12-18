// Every GPU program SurfacePaint uses. Texture-space programs render the mesh with its UVs as positions,
// so each texel knows its 3D position, normal and tangent.
import * as THREE from 'three';

// ---------------------------------------------------------------- Hide parts (view only)
// Part ids switched off in uHideT are not drawn, left out of the brush's depth and of the wireframe. Materials get it
// through hideVS/hideFS (the vertex shader must not declare aPart itself).
const hideTex = (() => { const d = new Uint8Array(1024 * 4).fill(255); const t = new THREE.DataTexture(d, 1024, 1, THREE.RGBAFormat); t.magFilter = t.minFilter = THREE.NearestFilter; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; return t; })();
export const HIDE_U = { uHideT: { value: hideTex }, uHideOn: { value: 0 } };
const MAIN_RE = /void\s+main\s*\(\s*\)\s*\{/;
export const hideVS = (vs: string) => 'attribute float aPart;\nvarying float vHidePart;\n' + vs.replace(MAIN_RE, (m) => m + ' vHidePart = aPart;');
export const hideFS = (fs: string) => 'uniform sampler2D uHideT; uniform float uHideOn; varying float vHidePart;\n'
  + fs.replace(MAIN_RE, (m) => m + ' if (uHideOn > 0.5 && texture2D(uHideT, vec2((floor(vHidePart + 0.5) + 0.5) / 1024.0, 0.5)).r < 0.5) discard;');
/** Adds Hide parts to a three.js built-in material (keeps its own onBeforeCompile). */
export function hideInMaterial(m: THREE.Material) {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => { prev.call(m, sh, r); Object.assign(sh.uniforms, HIDE_U); sh.vertexShader = hideVS(sh.vertexShader); sh.fragmentShader = hideFS(sh.fragmentShader); };
  const key = m.customProgramCacheKey.bind(m); m.customProgramCacheKey = () => key() + '|hide';
}
/** Pixel view: the 3D view's materials read each map at its texel centers (crisp texels, for pixel art). */
export const PIX_U = { uPixView: { value: 0 } };
const PIX_CHUNKS = ['map_fragment', 'roughnessmap_fragment', 'metalnessmap_fragment', 'normal_fragment_maps', 'emissivemap_fragment'];
export function pixelInMaterial(m: THREE.Material) {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r); Object.assign(sh.uniforms, PIX_U);
    let fs = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uPixView;\nvec2 pxq(vec2 uv, vec2 sz){ return uPixView > 0.5 ? (floor(uv*sz) + 0.5)/sz : uv; }');
    for (const c of PIX_CHUNKS) fs = fs.replace(`#include <${c}>`, (THREE.ShaderChunk as any)[c].replace(/texture2D\(\s*(\w+),\s*(v\w+Uv)\s*\)/g, 'texture2D( $1, pxq( $2, vec2( textureSize( $1, 0 ) ) ) )'));
    sh.fragmentShader = fs;
  };
  const key = m.customProgramCacheKey.bind(m); m.customProgramCacheKey = () => key() + '|pix';
}
function hideInShader(m: THREE.ShaderMaterial) { m.vertexShader = hideVS(m.vertexShader); m.fragmentShader = hideFS(m.fragmentShader); Object.assign(m.uniforms, HIDE_U); }

export const GLSL_SRGB = /* glsl */`
vec3 linToSrgb(vec3 c){ c = clamp(c,0.0,1.0); return mix(c*12.92, 1.055*pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }
vec3 srgbToLin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(vec3(0.04045), c)); }`;

// mode 0 paint (over), 1 erase, 2 reveal mask, 3 hide mask
/** Uniforms of the stroke-source part of GLSL_STROKE (each material gets its own set). */
export const srcU = () => ({ uSrcTex: { value: null as THREE.Texture | null }, uSrcMode: { value: 0 }, uSrcOff: { value: new THREE.Vector2() } });
export const GLSL_STROKE = /* glsl */`
// stroke value from a texture instead of one color: 1 its color (projection, clone), 2 the brush value with its
// coverage, 3 its luminance (masks), 4 a premultiplied color (the brush's painted normals). Its alpha limits where
// the stroke lands.
uniform sampler2D uSrcTex; uniform int uSrcMode; uniform vec2 uSrcOff;
vec4 srcVal(vec4 val, inout float k, vec2 uv){
  if(uSrcMode==0) return val;
  vec4 t = texture2D(uSrcTex, uv + uSrcOff);
  // the normals were painted by the same dabs as the coverage: only where they reached (no unset normals at seams)
  // (barely covered texels are left alone: a premultiplied half-float value divided by a tiny alpha is noise)
  if(uSrcMode==4){ if(t.a < 0.01){ k = 0.0; return vec4(0.5, 0.5, 1.0, 1.0); } k = min(k, t.a); return vec4(normalize(t.rgb/t.a*2.0 - 1.0)*0.5 + 0.5, 1.0); }
  k *= t.a;
  if(uSrcMode==1) return vec4(t.rgb, 1.0);
  if(uSrcMode==3){ float l = dot(t.rgb, vec3(.2126,.7152,.0722)); return vec4(l,l,l,1.0); }
  return val;
}
vec4 applyStroke(vec4 o, float k, int mode, vec4 val){
  if(mode==0){ float a = k + o.a*(1.0-k); vec3 c = a>1e-4 ? (val.rgb*k + o.rgb*o.a*(1.0-k))/a : val.rgb; return vec4(c,a); }
  if(mode==1) return vec4(o.rgb, o.a*(1.0-k));
  if(mode==2){ float m = mix(o.r,1.0,k); return vec4(m,m,m,1.0); }
  // vector booleans for paths: 4 intersect (keeps what is under the path), 5 exclude (either, not both)
  if(mode==4) return vec4(o.rgb, o.a*k);
  if(mode==5){ float a = o.a*(1.0-k) + k*(1.0-o.a); vec3 c = a>1e-4 ? (o.rgb*o.a*(1.0-k) + val.rgb*k*(1.0-o.a))/a : val.rgb; return vec4(c,a); }
  float m = mix(o.r,0.0,k); return vec4(m,m,m,1.0);
}`;

export const GLSL_NOISE = /* glsl */`
float hash3(vec3 p){ p = fract(p*0.3183099 + 0.1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float vnoise(vec3 x){ vec3 i=floor(x), f=fract(x); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(hash3(i),hash3(i+vec3(1,0,0)),f.x), mix(hash3(i+vec3(0,1,0)),hash3(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash3(i+vec3(0,0,1)),hash3(i+vec3(1,0,1)),f.x), mix(hash3(i+vec3(0,1,1)),hash3(i+vec3(1,1,1)),f.x),f.y), f.z); }
float fbm(vec3 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec3(1.7,9.2,3.1); a*=0.5; } return s/0.97; }`;

const VS_FS = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const VS_UV = /* glsl */`varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv;
void main(){ vPos = position; vNrm = normal; vUv = uv; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`;
const VS_UV_T = /* glsl */`attribute vec4 tangent; varying vec3 vPos; varying vec3 vNrm; varying vec4 vTan; varying vec2 vUv;
void main(){ vPos = position; vNrm = normal; vTan = tangent; vUv = uv; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`;

/** UV-space vertex shader that also passes the mesh part id (geometry mask). */
// (painting reads the smooth paint normals when the mesh has them: see smoothPaintNormals)
const VS_UV_P = /* glsl */`attribute float aPart; attribute vec3 snormal; varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv; varying float vPart;
void main(){ vPos = position; vNrm = dot(snormal, snormal) > 0.25 ? snormal : normal; vUv = uv; vPart = aPart; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`;
type U = Record<string, { value: any }>;
export const passMat = (fs: string, uniforms: U, extra: Partial<THREE.ShaderMaterialParameters> = {}) =>
  new THREE.ShaderMaterial({ vertexShader: VS_FS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, ...extra });
export const uvMat = (fs: string, uniforms: U, extra: Partial<THREE.ShaderMaterialParameters> = {}, vs = VS_UV) =>
  new THREE.ShaderMaterial({ vertexShader: vs, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false, side: THREE.DoubleSide, ...extra });

// Accumulates coverage: result = 1 - (1-a)(1-b)
export const ACCUM: Partial<THREE.ShaderMaterialParameters> = {
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
};

export const matConst = passMat(`uniform vec4 uC; void main(){ gl_FragColor = uC; }`, { uC: { value: new THREE.Vector4() } });

// generic copy / channel conversion
export const matCopy = passMat(`${GLSL_SRGB}
uniform sampler2D uSrc; uniform float uFlipV, uLin; uniform int uMode, uChan; varying vec2 vUv;
void main(){
  vec2 uv = vec2(vUv.x, uFlipV>0.5 ? 1.0-vUv.y : vUv.y);
  vec4 t = texture2D(uSrc, uv);
  if(uLin>0.5) t.rgb = linToSrgb(t.rgb);
  if(uMode==1){ float s = uChan==0?t.r:uChan==1?t.g:uChan==2?t.b:uChan==3?dot(t.rgb,vec3(.2126,.7152,.0722)):t.a; t = vec4(vec3(s),1.0); }
  else if(uMode==2){ float hh = clamp(t.r,0.0,1.0); float v = floor(hh*65535.0+0.5); float hi = floor(v/256.0); float lo = v-hi*256.0; t = vec4(hi/255.0, lo/255.0, t.a, 1.0); }
  else if(uMode==3){ float v = floor(t.r*255.0+0.5)*256.0 + floor(t.g*255.0+0.5); float hh = v/65535.0; t = vec4(hh,hh,hh,t.b); }
  else if(uMode==4){ t = vec4(t.rgb, 1.0); }
  else if(uMode==5){ t = vec4(1.0-t.r, 1.0-t.r, 1.0-t.r, 1.0); }
  gl_FragColor = t;
}`, { uSrc: { value: null }, uFlipV: { value: 0 }, uLin: { value: 0 }, uMode: { value: 0 }, uChan: { value: 0 } });

// export: 0 rgb, 1 scalar, 2 normal (optional green flip), 3 emissive rgb = mask*albedo*tint
export const matExport = passMat(`uniform sampler2D uSrc, uAlb, uAO, uOpa; uniform int uKind; uniform float uFlipG, uAOAmt, uUseOpa; uniform vec3 uTint; varying vec2 vUv;
void main(){
  vec4 t = texture2D(uSrc, vUv); vec3 c = t.rgb;
  if(uKind==0 && uAOAmt>0.0) c *= mix(1.0, texture2D(uAO, vUv).r, uAOAmt);
  if(uKind==1) c = vec3(t.r);
  if(uKind==2){ if(uFlipG>0.5) c.g = 1.0-c.g; }
  if(uKind==3){ c = clamp(t.r * texture2D(uAlb, vUv).rgb * uTint, 0.0, 1.0); }
  gl_FragColor = vec4(c, uKind==0 && uUseOpa>0.5 ? texture2D(uOpa, vUv).r : 1.0);
}`, { uSrc: { value: null }, uAlb: { value: null }, uAO: { value: null }, uAOAmt: { value: 0 }, uKind: { value: 0 }, uFlipG: { value: 0 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uOpa: { value: null }, uUseOpa: { value: 0 } });

// ---------------------------------------------------------------- brush dabs (3D sphere or projected alpha stamp)
export const MAXD = 32;
export const dabArr = Array.from({ length: MAXD }, () => new THREE.Vector4());
export const dabNArr = Array.from({ length: MAXD }, () => new THREE.Vector4());
export const dabTArr = Array.from({ length: MAXD }, () => new THREE.Vector4());
/** The brush's dab shader. With NRM it paints the dabs' normals instead of their coverage (the brush's Normal channel):
 *  each dab's normal comes from a normal-map picture laid over the stamp, or from the slope of the stamp's shape (its
 *  alpha, or the round brush) as a raised or sunk bevel; it is turned into the mesh's tangent space, and later dabs lie
 *  over earlier ones. Output: premultiplied normal, coverage in alpha. */
/** Edge brush: dabs only land where the baked curvature says edge (mode 0), cavity (1) or either (2). */
const EDGE_GLSL = `uniform sampler2D uCurvT; uniform float uEdgeOn, uEdgeLo, uEdgeHi; uniform int uEdgeMode;
float edgeK(vec2 uv){ float c = (texture2D(uCurvT, uv).r - 0.5)*2.0; float e = uEdgeMode == 0 ? c : uEdgeMode == 1 ? -c : abs(c); return smoothstep(uEdgeLo, uEdgeHi, e); }`;
const edgeUniforms = () => ({ uCurvT: { value: null }, uEdgeOn: { value: 0 }, uEdgeLo: { value: 0.05 }, uEdgeHi: { value: 0.15 }, uEdgeMode: { value: 0 } });
const DAB_FS = (NRM: boolean) => `#define GEO_N 1024.0
${EDGE_GLSL}
${NRM ? `#define NRM 1
uniform int uNMode; uniform sampler2D uNTex; uniform float uNStr, uNSunk, uNFlipG; varying vec4 vTan;` : ''}
uniform vec4 uDabs[${MAXD}]; uniform vec4 uDabN[${MAXD}]; uniform vec4 uDabT[${MAXD}]; uniform int uCount;
uniform vec2 uShape; uniform float uTolAbs, uPix; uniform mat4 uRefl, uMV, uProj; uniform sampler2D uDepth, uAlpha, uGeoFlags, uScr; uniform float uUseDepth, uBias, uFar, uHard, uWrap, uUseAlpha, uAlphaA, uHasGeo, uScrOn, uScrScale, uScrAsp, uScrInv;
varying vec3 vPos; varying vec3 vNrm; varying float vPart; varying vec2 vUv;
void main(){
  // geometry mask: this triangle belongs to a mesh part the layer hides
  if(uHasGeo>0.5 && texture2D(uGeoFlags, vec2((floor(vPart+0.5)+0.5)/GEO_N, 0.5)).r < 0.5) discard;
  vec3 n = normalize(vNrm);
  float keep = 1.0;
  if(uUseDepth>0.5){
    vec4 mv = uMV * vec4(vPos,1.0); vec4 clip = uProj * mv;
    if(clip.w <= 0.0) discard;
    vec2 suv = clip.xy/clip.w*0.5+0.5;
    if(suv.x<0.0||suv.x>1.0||suv.y<0.0||suv.y>1.0) discard;
    float d = texture2D(uDepth, suv).r;
    float vd = -mv.z/uFar;
    if(vd > d + uBias + vd*0.004) discard;
    vec3 vn = normalize(mat3(uMV)*n);
    float facing = dot(vn, normalize(-mv.xyz));
    keep = smoothstep(-0.05, 0.2, facing);
    if(keep<=0.0) discard;
  }
  float inv = 1.0;
  mat3 R = mat3(uRefl);
#ifdef NRM
  vec3 nacc = vec3(0.0); float aacc = 0.0;
  vec3 TT = vTan.xyz; float tl = length(TT);
  TT = tl > 1e-6 ? TT/tl : normalize(abs(n.y) < 0.99 ? cross(vec3(0,1,0), n) : cross(vec3(1,0,0), n));
  TT = normalize(TT - n*dot(n, TT)); vec3 BB = cross(n, TT)*(vTan.w < 0.0 ? -1.0 : 1.0);
#endif
  for(int i=0;i<${MAXD};i++){
    if(i>=uCount) break;
    vec3 c = (uRefl*vec4(uDabs[i].xyz,1.0)).xyz;
    float r = uDabs[i].w;
    vec3 dn = normalize(R*uDabN[i].xyz);
    if(dot(n, dn) < uWrap) continue;
    vec3 L = vPos - c;
    float f;
    // brush shape: stretch along the stamp's direction (uShape.x) and skew (uShape.y); the angle is in the tangent
    bool shaped = abs(uShape.x - 1.0) > 1e-4 || abs(uShape.y) > 1e-4;
    if(uUseAlpha>0.5 || shaped){
      vec3 t = normalize(R*uDabT[i].xyz); vec3 b = cross(dn, t);
      vec2 q = vec2(dot(L,t), dot(L,b))/r;
      if(abs(dot(L,dn)) > r*max(uShape.x, 1.0)*(1.0 + abs(uShape.y))) continue;
      q.x -= uShape.y*q.y; q.x /= uShape.x;
      if(uUseAlpha>0.5){
        if(abs(q.x)>1.0||abs(q.y)>1.0) continue;
        vec4 a = texture2D(uAlpha, q*0.5+0.5);
        f = uAlphaA>0.5 ? a.a : dot(a.rgb, vec3(0.333));
        f *= 1.0 - smoothstep(0.92, 1.0, max(abs(q.x),abs(q.y)));
      } else { float d = length(q); if(d>=1.0) continue; f = 1.0 - smoothstep(uHard, 1.0, d); }
    } else {
      float d = length(L)/r;
      if(d>=1.0) continue;
      f = 1.0 - smoothstep(uHard, 1.0, d);
    }
    if(uPix > 0.5) f = step(0.5, f);   // pixel brush: hard texels, no soft edge
    inv *= 1.0 - f*uDabN[i].w;
#ifdef NRM
    {
      // the stamp's frame on the surface and the point in it (-1..1 across the stamp)
      vec3 t = normalize(R*uDabT[i].xyz); vec3 b = cross(dn, t);
      vec2 q = vec2(dot(L,t), dot(L,b))/r; q.x -= uShape.y*q.y; q.x /= uShape.x;
      vec3 nd;
      if(uNMode == 1){
        // a normal-map picture over the stamp
        vec4 m = texture2D(uNTex, clamp(q*0.5+0.5, 0.0, 1.0)); nd = m.xyz*2.0 - 1.0; if(uNFlipG > 0.5) nd.y = -nd.y;
        nd.xy *= uNStr; nd = normalize(vec3(nd.xy, max(nd.z, 0.05)));
      } else {
        // the stamp's shape as a height: its slope gives the normal (a bevel, raised or sunk)
        float e = 0.03; vec2 ex = vec2(e, 0.0), ey = vec2(0.0, e);
        float hx, hy;
        if(uUseAlpha > 0.5){
          vec4 a1 = texture2D(uAlpha, (q+ex)*0.5+0.5), a2 = texture2D(uAlpha, (q-ex)*0.5+0.5), a3 = texture2D(uAlpha, (q+ey)*0.5+0.5), a4 = texture2D(uAlpha, (q-ey)*0.5+0.5);
          hx = uAlphaA > 0.5 ? a1.a - a2.a : dot(a1.rgb - a2.rgb, vec3(0.333)); hy = uAlphaA > 0.5 ? a3.a - a4.a : dot(a3.rgb - a4.rgb, vec3(0.333));
        } else {
          hx = smoothstep(uHard, 1.0, length(q-ex)) - smoothstep(uHard, 1.0, length(q+ex)); hy = smoothstep(uHard, 1.0, length(q-ey)) - smoothstep(uHard, 1.0, length(q+ey));
        }
        vec2 g = vec2(hx, hy)/(2.0*e)*uNStr*0.35*(uNSunk > 0.5 ? -1.0 : 1.0);
        nd = normalize(vec3(-g, 1.0));
      }
      vec3 w = normalize(nd.x*t + nd.y*b + nd.z*dn);
      vec3 nts = normalize(vec3(dot(w, TT), dot(w, BB), dot(w, n)));
      float wi = f*uDabN[i].w; float an = wi + aacc*(1.0 - wi);
      nacc = an > 1e-5 ? (nts*wi + nacc*aacc*(1.0 - wi))/an : nacc; aacc = an;
    }
#endif
  }
  float a = (1.0-inv)*keep;
  // screen stencil: the brush only paints where the tiled image over the view is white (like a spray-paint stencil)
  if(uScrOn > 0.5){
    vec4 cl = uProj * (uMV * vec4(vPos,1.0)); vec2 su = cl.xy/max(cl.w,1e-6)*0.5+0.5;
    vec4 st = texture2D(uScr, vec2(su.x*uScrAsp, su.y)*uScrScale);
    float sv = dot(st.rgb, vec3(0.333))*st.a; if(uScrInv > 0.5) sv = 1.0-sv;
    a *= sv;
  }
  if(uEdgeOn > 0.5) a *= edgeK(vUv);
  if(a<=0.0) discard;
#ifdef NRM
  float na = aacc*(a/max(1.0-inv, 1e-5)); if(na < 0.004) discard;
  gl_FragColor = vec4(normalize(nacc)*0.5 + 0.5, na);
#else
  gl_FragColor = vec4(a);
#endif
}`;
const dabUniforms = () => ({
  uDabs: { value: dabArr }, uDabN: { value: dabNArr }, uDabT: { value: dabTArr }, uCount: { value: 0 }, uRefl: { value: new THREE.Matrix4() }, uTolAbs: { value: 0 }, uShape: { value: new THREE.Vector2(1, 0) },
  uMV: { value: new THREE.Matrix4() }, uProj: { value: new THREE.Matrix4() }, uDepth: { value: null }, uAlpha: { value: null },
  uUseDepth: { value: 0 }, uUseAlpha: { value: 0 }, uAlphaA: { value: 0 }, uBias: { value: 0.01 }, uFar: { value: 100 }, uHard: { value: 0.5 }, uWrap: { value: -0.5 },
  ...edgeUniforms(), uPix: { value: 0 }, uGeoFlags: { value: null }, uHasGeo: { value: 0 }, uScr: { value: null }, uScrOn: { value: 0 }, uScrScale: { value: 4 }, uScrAsp: { value: 1 }, uScrInv: { value: 0 },
});
export const matDab = uvMat(DAB_FS(false), dabUniforms(), ACCUM, VS_UV_P);
/** The brush's Normal channel "from the shape": the whole stroke's coverage as a height, its slope in texture space
 *  giving the normal (texture-space axes are the mesh's tangent-space axes), so overlapping dabs make one smooth bevel.
 *  Premultiplied, coverage in alpha (like matDabN). */
export const matCovNormal = passMat(`uniform sampler2D uStroke; uniform vec2 uTexel; uniform float uStr, uSunk; varying vec2 vUv;
float hgt(vec2 uv){ return clamp(texture2D(uStroke, uv).r, 0.0, 1.0); }
void main(){
  float h = hgt(vUv); if(h <= 0.0){ gl_FragColor = vec4(0.0); return; }
  float gx = (hgt(vUv + vec2(uTexel.x, 0.0)) - hgt(vUv - vec2(uTexel.x, 0.0)))*0.5;
  float gy = (hgt(vUv + vec2(0.0, uTexel.y)) - hgt(vUv - vec2(0.0, uTexel.y)))*0.5;
  vec2 g = vec2(gx, gy)*uStr*(uSunk > 0.5 ? -1.0 : 1.0);
  vec3 n = normalize(vec3(-g, 1.0));
  gl_FragColor = vec4((n*0.5 + 0.5)*h, h);
}`, { uStroke: { value: null }, uTexel: { value: new THREE.Vector2() }, uStr: { value: 8 }, uSunk: { value: 0 } });
/** The brush's normals (see DAB_FS), layered premultiplied into the stroke's normal buffer. */
export const matDabN = uvMat(DAB_FS(true), { ...dabUniforms(), uNMode: { value: 0 }, uNTex: { value: null }, uNStr: { value: 1 }, uNSunk: { value: 0 }, uNFlipG: { value: 0 } }, {
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
}, `attribute float aPart; attribute vec3 snormal; attribute vec4 tangent; varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv; varying float vPart; varying vec4 vTan;
void main(){ vPos = position; vNrm = dot(snormal, snormal) > 0.25 ? snormal : normal; vUv = uv; vPart = aPart; vTan = tangent; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`);

/** Gradient tool: rgb from the color strip, alpha the opacity; Steps bands it and a texture style (uStyle) turns the
 *  gradient's value into coverage: 1 halftone (uShape 0 circle, 1 square, 2 diamond, 3 line, 4 cross, 5 ring, 6 custom
 *  picture), 2 hatching, 3 dither (ordered), 4 stipple, 5 grain. Cells are laid in UV or on the model (uMap 1: the
 *  box-projected face, so no UV seams). */
export const matGradTex = uvMat(`uniform int uSpace, uN, uShape, uStyle, uMap, uForm; uniform vec3 uA[8]; uniform vec3 uB[8]; uniform float uEase, uFrom, uTo, uSteps;
uniform float uScale, uAngle, uSoft, uWidth, uInv, uSolid, uRev; uniform vec3 uC; uniform float uDiag; uniform sampler2D uRamp, uImg;
varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv;
float h21(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x*p.y); }
float b2(vec2 a){ a = floor(a); return fract(dot(a, vec2(0.5, a.y*0.75))); }
float b4(vec2 a){ return b2(0.5*a)*0.25 + b2(a); }
float b8(vec2 a){ return b4(0.5*a)*0.25 + b2(a); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float cov(float d, float aa){ return 1.0 - smoothstep(-aa, aa, d); }
float halftone(vec2 q, float k){
  vec2 f = fract(q) - 0.5; float d;
  if (uShape == 0) { float r = k < 0.785 ? sqrt(k/3.14159) : mix(0.5, 0.7072, (k-0.785)/0.215); d = length(f) - r; }
  else if (uShape == 1) d = max(abs(f.x), abs(f.y)) - 0.5*sqrt(k);
  else if (uShape == 2) { float a = k < 0.5 ? sqrt(k*0.5) : 1.0 - sqrt((1.0-k)*0.5); d = abs(f.x) + abs(f.y) - a; }
  else if (uShape == 3) d = abs(f.y) - 0.5*k;
  else if (uShape == 4) d = min(abs(f.x), abs(f.y)) - 0.5*(1.0 - sqrt(max(0.0, 1.0-k)));
  else if (uShape == 5) d = abs(length(f) - 0.3) - k*0.42;
  else { float s = max(sqrt(k), 1e-3); vec2 u = f/s + 0.5;
    float v = (u.x < 0.0 || u.y < 0.0 || u.x > 1.0 || u.y > 1.0) ? 0.0 : texture2D(uImg, u).r; d = 0.5 - v; }
  if (k <= 0.001) return 0.0; if (k >= 0.999 && uShape != 6 && uShape != 5) return 1.0;
  return cov(d, fwidth(d)*0.75 + uSoft*0.25 + 1e-4); }
float pattern(vec2 q, float k){
  if (uStyle == 1) return halftone(q, k);
  if (uStyle == 2) { float c = 0.0;   // hatching: up to four directions, each fading in as it gets darker
    for (int j = 0; j < 4; j++) { float w = uWidth*0.5*clamp((k - float(j)*0.25)*4.0, 0.0, 1.0); if (w <= 0.0) break;
      float an = j == 0 ? 0.0 : j == 1 ? 1.5708 : j == 2 ? 0.7854 : -0.7854; vec2 r = rot(an)*q; float d = abs(fract(r.y) - 0.5) - w;
      c = max(c, cov(d, fwidth(d)*0.75 + uSoft*0.25 + 1e-4)); }
    return c; }
  if (uStyle == 3) return k > b8(q) + 1e-4 ? 1.0 : 0.0;
  if (uStyle == 4) { vec2 i = floor(q); float c = 0.0;   // stipple: one dot per cell at a random spot, there when its number is under the value
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 cc = i + vec2(x, y);
      if (h21(cc + 7.1) >= k) continue; vec2 o = cc + 0.5 + (vec2(h21(cc), h21(cc + 3.3)) - 0.5)*0.7;
      float d = length(q - o) - uWidth*1.6; c = max(c, cov(d, fwidth(d)*0.75 + uSoft*0.25 + 1e-4)); }
    return c; }
  float n = vn(q)*0.55 + vn(q*2.13 + 5.1)*0.3 + vn(q*4.37 + 9.7)*0.15; n = clamp((n - 0.5)*1.6 + 0.5, 0.0, 1.0);
  float aa = fwidth(n) + uSoft*0.3 + 1e-4; return smoothstep(n - aa, n + aa, k); }
void main(){
  vec3 P = uSpace == 1 ? vec3(vUv, 0.0) : vPos; float ab = -1.0, tb = 0.0, sb = -1e9;
  for (int i = 0; i < 8; i++) { if (i >= uN) break;
    vec3 d = uB[i] - uA[i]; float l2 = max(dot(d, d), 1e-12); float t = dot(P - uA[i], d) / l2;
    if (uForm == 1) t = length(P - uA[i]) / sqrt(l2); else if (uForm == 2) t = abs(t);
    t = clamp(t, 0.0, 1.0); if (uEase > 0.5) t = t * t * (3.0 - 2.0 * t);
    if (uSteps > 1.5) t = min(floor(t * uSteps), uSteps - 1.0) / (uSteps - 1.0);
    float a = mix(uFrom, uTo, t); float s = a - t * 1e-3; if (s > sb) { sb = s; ab = a; tb = t; } }
  vec3 col = texture2D(uRamp, vec2(tb * 0.996 + 0.002, 0.5)).rgb;
  if (uStyle > 0) {
    float k = uRev > 0.5 ? 1.0 - tb : tb; if (uInv > 0.5) k = 1.0 - k;
    vec2 q;
    if (uMap == 1) { vec3 n = abs(normalize(vNrm)); vec3 p = (vPos - uC) / max(uDiag, 1e-6);
      q = n.x >= n.y && n.x >= n.z ? p.zy : n.y >= n.z ? p.xz : p.xy; }
    else q = vUv;
    q = rot(uAngle) * (q * uScale);
    ab *= pattern(q, k);
    if (uSolid > 0.5) col = texture2D(uRamp, vec2(uRev > 0.5 ? 0.002 : 0.998, 0.5)).rgb; }
  gl_FragColor = vec4(col, ab); }`,
  { uSpace: { value: 0 }, uN: { value: 1 }, uShape: { value: 0 }, uA: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) }, uB: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) },
    uEase: { value: 0 }, uFrom: { value: 1 }, uTo: { value: 1 }, uRamp: { value: null }, uSteps: { value: 0 }, uStyle: { value: 0 }, uMap: { value: 0 },
    uScale: { value: 48 }, uAngle: { value: 0 }, uSoft: { value: 0.1 }, uWidth: { value: 0.12 }, uInv: { value: 0 }, uSolid: { value: 0 }, uRev: { value: 0 },
    uC: { value: new THREE.Vector3() }, uDiag: { value: 1 }, uImg: { value: null }, uForm: { value: 0 } }, { blending: THREE.NoBlending });
/** Fill by color: coverage where the source matches uRef (uMode 0 color, 1 color + alpha, 2 one channel, 3 copy a mask's red). */
export const matColorSim = uvMat(`uniform sampler2D uSrc; uniform vec4 uRef; uniform float uTol, uSoft; uniform int uMode; varying vec2 vUv;
void main(){ vec4 c = texture2D(uSrc, vUv); float k;
  if (uMode == 3) k = c.r;
  else { vec4 e = abs(c - uRef); float d = uMode == 2 ? e.r : max(max(e.r, e.g), e.b); if (uMode == 1) d = max(d, e.a);
    k = 1.0 - smoothstep(uTol, uTol + uSoft + 1e-4, d); }
  gl_FragColor = vec4(k); }`,
  { uSrc: { value: null }, uRef: { value: new THREE.Vector4() }, uTol: { value: 0.1 }, uSoft: { value: 0.05 }, uMode: { value: 0 } },
  { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquationAlpha: THREE.MaxEquation, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor });
/** One texel, all four channels (Fill by color's reference). */
export const matPickA = passMat(`uniform sampler2D uSrc; uniform vec2 uAt; varying vec2 vUv; void main(){ gl_FragColor = texture2D(uSrc, uAt); }`,
  { uSrc: { value: null }, uAt: { value: new THREE.Vector2() } });
export const matSolidUV = uvMat(`uniform float uV; void main(){ gl_FragColor = vec4(uV); }`, { uV: { value: 1 } }, ACCUM);
export const matMask = uvMat(`void main(){ gl_FragColor = vec4(1.0); }`, {});
export const matOverlap = uvMat(`void main(){ gl_FragColor = vec4(0.125,0.125,0.125,1.0); }`, {}, { blending: THREE.AdditiveBlending, transparent: true });
export const matTransfer = new THREE.ShaderMaterial({
  vertexShader: `attribute vec2 uvOld; varying vec2 vOld; void main(){ vOld = uvOld; gl_Position = vec4(uv*2.0-1.0,0.0,1.0); }`,
  fragmentShader: `uniform sampler2D uSrc; varying vec2 vOld; void main(){ gl_FragColor = texture2D(uSrc, vOld); }`,
  uniforms: { uSrc: { value: null } }, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
});

export const matCommit = passMat(`${GLSL_STROKE}
uniform sampler2D uOld, uStroke, uGeoT; uniform vec4 uVal; uniform float uOpacity, uHasGeo; uniform int uMode; varying vec2 vUv;
void main(){
  float k = clamp(texture2D(uStroke, vUv).r, 0.0, 1.0)*uOpacity;
  if(uHasGeo>0.5) k *= texture2D(uGeoT, vUv).r;   // hidden mesh parts take no paint
  vec4 v = srcVal(uVal, k, vUv);
  gl_FragColor = applyStroke(texture2D(uOld, vUv), k, uMode, v); }`,
{ uOld: { value: null }, uStroke: { value: null }, uVal: { value: new THREE.Vector4() }, uOpacity: { value: 1 }, uMode: { value: 0 }, uGeoT: { value: null }, uHasGeo: { value: 0 }, ...srcU() });

// ---------------------------------------------------------------- extra blend modes (index 10 and up)
const GLSL_BLENDX = `
vec3 rgb2hsv(vec3 c){ vec4 K=vec4(0.0,-1.0/3.0,2.0/3.0,-1.0); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r));
  float d=q.x-min(q.w,q.y); float e=1.0e-10; return vec3(abs(q.z+(q.w-q.y)/(6.0*d+e)), d/(q.x+e), q.x); }
vec3 hsv2rgb(vec3 c){ vec3 p=abs(fract(c.xxx+vec3(1.0,2.0/3.0,1.0/3.0))*6.0-3.0); return c.z*mix(vec3(1.0),clamp(p-1.0,0.0,1.0),c.y); }
vec3 colorBurn(vec3 p, vec3 l){ return mix(1.0-min(vec3(1.0),(1.0-p)/max(l,vec3(1e-4))), vec3(1.0), step(1.0-1e-4,p)); }
vec3 colorDodge(vec3 p, vec3 l){ return mix(min(vec3(1.0),p/max(1.0-l,vec3(1e-4))), vec3(0.0), step(p,vec3(1e-5))); }
vec3 blendX(int m, vec3 p, vec3 l);
/** Every layer blend mode (the plain ones too), for masks: the result before opacity. */
vec3 blendAny(int m, vec3 p, vec3 l){
  if(m>=10) return blendX(m,p,l);
  if(m==1) return p*l; if(m==2) return min(p+l,1.0); if(m==3) return 1.0-(1.0-p)*(1.0-l);
  if(m==4) return mix(2.0*p*l, 1.0-2.0*(1.0-p)*(1.0-l), step(0.5,p)); if(m==5) return clamp(p+2.0*l-1.0,0.0,1.0);
  if(m==6) return max(p-l,0.0); if(m==7) return min(p,l); if(m==8) return max(p,l);
  return l;
}
vec3 blendX(int m, vec3 p, vec3 l){
  if(m==10) return p;                                              // disable
  if(m==11) return clamp(p/max(l,vec3(1e-4)),0.0,1.0);              // divide
  if(m==12) return clamp(l/max(p,vec3(1e-4)),0.0,1.0);              // inverse divide
  if(m==13) return max(l-p,0.0);                                    // inverse subtract
  if(m==14) return abs(p-l);                                        // difference
  if(m==15) return p+l-2.0*p*l;                                     // exclusion
  if(m==16) return clamp(p+2.0*l-1.0,0.0,1.0);                      // signed addition
  if(m==17) return max(p+l-1.0,0.0);                                // linear burn
  if(m==18) return colorBurn(p,l);
  if(m==19) return colorDodge(p,l);
  if(m==20) return mix(2.0*p*l+p*p*(1.0-2.0*l), sqrt(p)*(2.0*l-1.0)+2.0*p*(1.0-l), step(0.5,l));   // soft light
  if(m==21) return mix(2.0*p*l, 1.0-2.0*(1.0-p)*(1.0-l), step(0.5,l));                           // hard light
  if(m==22) return mix(colorBurn(p,2.0*l), colorDodge(p,2.0*(l-0.5)), step(0.5,l));              // vivid light
  if(m==23) return mix(min(p,2.0*l), max(p,2.0*(l-0.5)), step(0.5,l));                           // pin light
  if(m==31) return step(1.0,p+l);                                  // hard mix
  if(m==32) return dot(p,vec3(0.2126,0.7152,0.0722)) < dot(l,vec3(0.2126,0.7152,0.0722)) ? p : l;   // darker color
  if(m==33) return dot(p,vec3(0.2126,0.7152,0.0722)) > dot(l,vec3(0.2126,0.7152,0.0722)) ? p : l;   // lighter color
  if(m==34) return (p+l)*0.5;                                       // average
  if(m==35) return min(p+l*dot(l,vec3(0.2126,0.7152,0.0722)),1.0); // luminous add
  if(m==36) return mix(p,1.0-p,l);                                  // negation by the layer
  if(m==37) return 1.0-abs(1.0-p-l);                                // negation
  if(m==38) return clamp(p*p/max(1.0-l,vec3(1e-4)),0.0,1.0);      // reflect
  if(m==39) return clamp(l*l/max(1.0-p,vec3(1e-4)),0.0,1.0);      // glow
vec3 hp=rgb2hsv(p), hl=rgb2hsv(l);
  if(m==24) return hsv2rgb(vec3(hl.x, hp.y, hp.z));                 // tint: the layer's hue
  if(m==25) return hsv2rgb(vec3(hp.x, hl.y, hp.z));                 // saturation
  if(m==26) return hsv2rgb(vec3(hl.x, hl.y, hp.z));                 // color: hue and saturation
  if(m==27) return hsv2rgb(vec3(hp.x, hp.y, hl.z));                 // value
  vec3 n1=p*2.0-1.0, n2=l*2.0-1.0;
  if(m==28) return normalize(vec3(n1.xy+n2.xy, n1.z*n2.z))*0.5+0.5;  // normal map combine (whiteout)
  vec3 base = m==29 ? n1 : n2, det = m==29 ? n2 : n1;               // detail: reoriented normal mapping
  vec3 t = base+vec3(0.0,0.0,1.0), u = det*vec3(-1.0,-1.0,1.0);
  return normalize(t*dot(t,u)/max(t.z,1e-4)-u)*0.5+0.5;
}`;

// ---------------------------------------------------------------- layer compositing
// uKind: 0 paint layer, 1 fill (uniform value), 2 fill (texture-driven)
// coverage = content alpha x layer mask x folder masks (chain) x opacity
export const matComp = passMat(`${GLSL_STROKE}
${GLSL_BLENDX}
uniform sampler2D uPrev, uLayer, uMaskT, uChain, uStroke, uFillTex, uErase, uPErase, uGeoT; uniform int uKind, uBlend, uSMode; uniform vec4 uFill, uSVal;
uniform float uOpacity, uSOn, uSOpacity, uHasLMask, uHasChain, uHasErase, uHasPErase, uOcc, uHasGeo; varying vec2 vUv;
void main(){
  vec4 prev = texture2D(uPrev, vUv);
  vec3 lv; float cov;
  if(uKind==0){
    vec4 L = texture2D(uLayer, vUv);
    if(uHasErase>0.5){
      // live path paint: what the eraser took away (and the eraser stroke in progress)
      float e = texture2D(uErase, vUv).a;
      if(uSOn>0.5 && uSMode==1) e *= 1.0 - clamp(texture2D(uStroke, vUv).r,0.0,1.0)*uSOpacity;
      L.a *= e;
    } else if(uSOn>0.5){ float k = clamp(texture2D(uStroke, vUv).r,0.0,1.0)*uSOpacity; vec4 sv = srcVal(uSVal, k, vUv); L = applyStroke(L, k, uSMode, sv); }
    if(uHasPErase>0.5) L.a *= 1.0 - texture2D(uPErase, vUv).a;   // live erase paths
    lv = L.rgb; cov = L.a; }
  else if(uKind==2){ vec4 f = texture2D(uFillTex, vUv); lv = f.rgb; cov = f.a; }
  else { lv = uFill.rgb; cov = 1.0; }
  if(uHasLMask>0.5) cov *= texture2D(uMaskT, vUv).r;
  if(uHasChain>0.5) cov *= texture2D(uChain, vUv).r;
  if(uHasGeo>0.5) cov *= texture2D(uGeoT, vUv).r;   // geometry mask: only the mesh parts this layer reaches
  if(uOcc>0.5) lv = vec3(0.0); // a layer's paint covering the glow of the layers below
  vec3 p = prev.rgb, b = lv;
  if(uBlend>=10){ b = blendX(uBlend, p, lv); }
  else if(uBlend==1) b = p*lv;
  else if(uBlend==2) b = min(p+lv, 1.0);
  else if(uBlend==3) b = 1.0-(1.0-p)*(1.0-lv);
  else if(uBlend==4) b = mix(2.0*p*lv, 1.0-2.0*(1.0-p)*(1.0-lv), step(0.5,p));
  else if(uBlend==5) b = p + lv - 0.5;
  else if(uBlend==6) b = max(p - lv, 0.0);
  else if(uBlend==7) b = min(p, lv);
  else if(uBlend==8) b = max(p, lv);
  float a = clamp(cov*uOpacity,0.0,1.0);
  if(uBlend==9) a = a > 0.0 ? 1.0 : 0.0;
  if(uBlend==10) a = 0.0;
  gl_FragColor = vec4(mix(p, b, a), 1.0);
}`, {
  uPrev: { value: null }, uLayer: { value: null }, uMaskT: { value: null }, uChain: { value: null }, uStroke: { value: null }, uFillTex: { value: null },
  uKind: { value: 0 }, uBlend: { value: 0 }, uSMode: { value: 0 }, uFill: { value: new THREE.Vector4() }, uSVal: { value: new THREE.Vector4() },
  uOpacity: { value: 1 }, uSOn: { value: 0 }, uSOpacity: { value: 1 }, uHasLMask: { value: 0 }, uHasChain: { value: 0 }, uErase: { value: null }, uHasErase: { value: 0 }, uPErase: { value: null }, uHasPErase: { value: 0 }, uOcc: { value: 0 }, uGeoT: { value: null }, uHasGeo: { value: 0 }, ...srcU(),
});

/** Put a picture under another: top over (bottom x erase alpha). Used to bake live paths and decals into their layer. */
export const matUnder = passMat(`uniform sampler2D uTop, uBot, uE, uX; uniform float uHasE, uHasX; varying vec2 vUv;
void main(){
  vec4 t = texture2D(uTop, vUv), b = texture2D(uBot, vUv);
  if(uHasE>0.5) b.a *= texture2D(uE, vUv).a;
  float a = t.a + b.a*(1.0-t.a);
  vec3 c = a>1e-5 ? (t.rgb*t.a + b.rgb*b.a*(1.0-t.a))/a : t.rgb;
  if(uHasX>0.5) a *= 1.0 - texture2D(uX, vUv).a;   // erase paths being baked
  gl_FragColor = vec4(c, a);
}`, { uTop: { value: null }, uBot: { value: null }, uE: { value: null }, uHasE: { value: 0 }, uX: { value: null }, uHasX: { value: 0 } });

// ---------------------------------------------------------------- mask stacks
// uKind 0: blend a source (value r, coverage a) onto prev; 1: levels; 2: invert; 3: threshold; 4: contrast; 5: fill with uVal
export const matMaskOp = passMat(`${GLSL_STROKE}
${GLSL_BLENDX}
uniform sampler2D uPrev, uSrc, uStroke; uniform int uKind, uOp, uSMode; uniform float uOpacity, uSOn, uSOpacity, uVal;
uniform vec4 uLv; uniform float uGamma; uniform vec4 uSVal; varying vec2 vUv;
void main(){
  float p = texture2D(uPrev, vUv).r;
  float r;
  if(uKind==5){ r = uVal; gl_FragColor = vec4(r,r,r,1.0); return; }
  if(uKind==0){
    vec4 s = texture2D(uSrc, vUv);
    if(uSOn>0.5){ float k = clamp(texture2D(uStroke, vUv).r,0.0,1.0)*uSOpacity; vec4 sv = srcVal(uSVal, k, vUv); s = applyStroke(s, k, uSMode, sv); }
    float v = s.r, a = s.a*uOpacity, b = v;
    if(uOp>=100){ b = blendAny(uOp-100, vec3(p), vec3(v)).r; if(uOp==109) a = a > 0.0 ? 1.0 : 0.0; if(uOp==110) a = 0.0; }
    else if(uOp==1) b = p*v; else if(uOp==2) b = min(p+v,1.0); else if(uOp==3) b = max(p-v,0.0); else if(uOp==4) b = max(p,v); else if(uOp==5) b = min(p,v);
    r = mix(p, b, clamp(a,0.0,1.0));
  } else if(uKind==1){
    float v = clamp((p-uLv.x)/max(uLv.y-uLv.x,1e-4), 0.0, 1.0); v = pow(v, 1.0/max(uGamma,1e-3)); v = mix(uLv.z, uLv.w, v);
    r = mix(p, v, uOpacity);
  } else if(uKind==2){ r = mix(p, 1.0-p, uOpacity); }
  else if(uKind==3){ float v = smoothstep(uLv.x - uLv.y*0.5, uLv.x + uLv.y*0.5 + 1e-4, p); r = mix(p, v, uOpacity); }
  else { float v = clamp((p-0.5)*uLv.x + 0.5 + uLv.y, 0.0, 1.0); r = mix(p, v, uOpacity); }
  gl_FragColor = vec4(r,r,r,1.0);
}`, { uPrev: { value: null }, uSrc: { value: null }, uStroke: { value: null }, uKind: { value: 0 }, uOp: { value: 0 }, uSMode: { value: 0 }, uOpacity: { value: 1 }, uSOn: { value: 0 }, uSOpacity: { value: 1 }, uVal: { value: 0 }, uLv: { value: new THREE.Vector4(0, 1, 0, 1) }, uGamma: { value: 1 }, uSVal: { value: new THREE.Vector4(1, 1, 1, 1) }, ...srcU() });

export const matBlur = passMat(`uniform sampler2D uSrc; uniform vec2 uDir; uniform float uRadius; varying vec2 vUv;
void main(){
  float sigma = max(uRadius*0.5, 0.5); float acc = 0.0, w = 0.0;
  for(int i=-16;i<=16;i++){ float fi = float(i); float x = fi*uRadius/16.0; float k = exp(-0.5*x*x/(sigma*sigma)); acc += texture2D(uSrc, vUv + uDir*x).r*k; w += k; }
  float r = acc/w; gl_FragColor = vec4(r,r,r,1.0);
}`, { uSrc: { value: null }, uDir: { value: new THREE.Vector2() }, uRadius: { value: 4 } });

// select regions of the baked ID map by color
export const matColorSel = passMat(`uniform sampler2D uId; uniform vec3 uCols[8]; uniform int uCount; uniform float uTol; varying vec2 vUv;
void main(){
  vec3 c = texture2D(uId, vUv).rgb; float m = 0.0;
  for(int i=0;i<8;i++){ if(i>=uCount) break; float d = distance(c, uCols[i]); m = max(m, 1.0 - smoothstep(uTol*0.5, uTol + 1e-3, d)); }
  gl_FragColor = vec4(m,m,m,1.0);
}`, { uId: { value: null }, uCols: { value: Array.from({ length: 8 }, () => new THREE.Vector3()) }, uCount: { value: 0 }, uTol: { value: 0.1 } });

// 2D-view painting: round dabs placed directly in UV space
export const MAXD2 = 32;
export const dab2Arr = Array.from({ length: MAXD2 }, () => new THREE.Vector4());
/** Per 2D dab: a 2×2 map into the stamp's own frame (a copy carried across a seam is turned / flipped) and the UV
 *  island it may paint on (0 = anywhere), checked against the island map uIsl. */
export const dab2M = Array.from({ length: MAXD2 }, () => new THREE.Vector4(1, 0, 0, 1));
export const dab2I = new Array(MAXD2).fill(0);
/** Dabs painted in the 2D view (in the UV square). With NRM: a normal-map picture over each stamp, turned with it; the
 *  UV axes are the tangent-space axes, so its normal only turns with the stamp (premultiplied, coverage in alpha). */
const DAB2D_FS = (NRM: boolean) => `${EDGE_GLSL}
uniform vec4 uD[${MAXD2}]; uniform vec4 uDM[${MAXD2}]; uniform float uDI[${MAXD2}]; uniform int uCount; uniform float uHard, uPix, uUseIsl; uniform sampler2D uAlpha, uIsl; uniform float uUseAlpha, uAlphaA; uniform vec3 uShape; varying vec2 vUv;
${NRM ? 'uniform sampler2D uNTex; uniform float uNStr, uNFlipG;' : ''}
void main(){
  float inv = 1.0; float cs = cos(uShape.z), sn = sin(uShape.z);
  ${NRM ? 'vec3 nacc = vec3(0.0); float aacc = 0.0;' : ''}
  float isl = 0.0;
  if(uUseIsl > 0.5){ vec4 ic = texture2D(uIsl, vUv); isl = floor(ic.r*255.0 + 0.5) + floor(ic.g*255.0 + 0.5)*256.0 + floor(ic.b*255.0 + 0.5)*65536.0; }
  for(int i=0;i<${MAXD2};i++){ if(i>=uCount) break;
    if(uUseIsl > 0.5 && uDI[i] > 0.5 && abs(isl - uDI[i]) > 0.5) continue;   // this dab stays on its island
    vec2 q = (vUv - uD[i].xy)/uD[i].z; float f;
    q = mat2(uDM[i].x, uDM[i].z, uDM[i].y, uDM[i].w) * q;
    q = vec2(cs*q.x + sn*q.y, -sn*q.x + cs*q.y); q.x -= uShape.y*q.y; q.x /= uShape.x;
    if(uUseAlpha>0.5){ if(abs(q.x)>1.0||abs(q.y)>1.0) continue; vec4 a = texture2D(uAlpha, q*0.5+0.5); f = uAlphaA>0.5 ? a.a : dot(a.rgb, vec3(0.333)); }
    else { float d = length(q); if(d>=1.0) continue; f = 1.0 - smoothstep(uHard, 1.0, d); }
    if(uPix > 0.5) f = step(0.5, f);
    inv *= 1.0 - f*uD[i].w;
    ${NRM ? `{
      vec4 m = texture2D(uNTex, clamp(q*0.5+0.5, 0.0, 1.0)); vec3 nd = m.xyz*2.0 - 1.0; if(uNFlipG > 0.5) nd.y = -nd.y;
      nd.xy *= uNStr; nd = normalize(vec3(nd.xy, max(nd.z, 0.05)));
      vec3 nts = normalize(vec3(nd.x*cs - nd.y*sn, nd.x*sn + nd.y*cs, nd.z));
      float wi = f*uD[i].w; float an = wi + aacc*(1.0 - wi);
      nacc = an > 1e-5 ? (nts*wi + nacc*aacc*(1.0 - wi))/an : nacc; aacc = an;
    }` : ''}
  }
  float a = 1.0-inv; if(uEdgeOn > 0.5) a *= edgeK(vUv); if(a<=0.0) discard;
  ${NRM ? 'if(aacc < 0.004) discard; gl_FragColor = vec4(normalize(nacc)*0.5 + 0.5, aacc);' : 'gl_FragColor = vec4(a);'}
}`;
const dab2DUniforms = () => ({ ...edgeUniforms(), uD: { value: dab2Arr }, uDM: { value: dab2M }, uDI: { value: dab2I }, uPix: { value: 0 }, uUseIsl: { value: 0 }, uIsl: { value: null }, uCount: { value: 0 }, uHard: { value: 0.5 }, uAlpha: { value: null }, uUseAlpha: { value: 0 }, uAlphaA: { value: 0 }, uShape: { value: new THREE.Vector3(1, 0, 0) } });
export const matDab2D = passMat(DAB2D_FS(false), dab2DUniforms(), ACCUM);
export const matDab2DN = passMat(DAB2D_FS(true), { ...dab2DUniforms(), uNTex: { value: null }, uNStr: { value: 1 }, uNFlipG: { value: 0 } }, {
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
});

// push color into the empty gutter around UV islands so mip-mapping and filtering never sample black
export const matDilate = passMat(`uniform sampler2D uTex, uMask; uniform vec2 uTexel; uniform float uStep, uFirst; varying vec2 vUv;
float filled(vec2 uv){ return uFirst>0.5 ? texture2D(uMask, uv).r : texture2D(uTex, uv).a; }
void main(){
  vec4 c = texture2D(uTex, vUv);
  if(filled(vUv)>0.5){ gl_FragColor = vec4(c.rgb,1.0); return; }
  vec3 acc = vec3(0.0); float n = 0.0;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){
    if(x==0&&y==0) continue;
    vec2 o = vUv + vec2(float(x),float(y))*uTexel*uStep;
    if(filled(o)>0.5){ acc += texture2D(uTex,o).rgb; n += 1.0; }
  }
  gl_FragColor = n>0.0 ? vec4(acc/n,1.0) : vec4(c.rgb,0.0);
}`, { uTex: { value: null }, uMask: { value: null }, uTexel: { value: new THREE.Vector2() }, uStep: { value: 1 }, uFirst: { value: 1 } });

// final normal = baked mesh normal, then the layer-stack normal, then the height channel (whiteout blends)
export const matNormal = passMat(`uniform sampler2D uH, uMask, uBase, uMeshN; uniform vec2 uTexel; uniform float uStrength, uHasMeshN; varying vec2 vUv;
float h(vec2 o){ return texture2D(uH, vUv + o*uTexel).r; }
vec3 wo(vec3 a, vec3 b){ return normalize(vec3(a.xy + b.xy, a.z*b.z)); }
void main(){
  vec3 nh = normalize(vec3((h(vec2(-1.0,0.0))-h(vec2(1.0,0.0)))*uStrength, (h(vec2(0.0,-1.0))-h(vec2(0.0,1.0)))*uStrength, 1.0));
  vec3 b = normalize(texture2D(uBase, vUv).xyz*2.0-1.0);
  vec3 n = wo(b, nh);
  if(uHasMeshN>0.5) n = wo(normalize(texture2D(uMeshN, vUv).xyz*2.0-1.0), n);
  gl_FragColor = vec4(n*0.5+0.5, texture2D(uMask, vUv).r);
}`, { uH: { value: null }, uMask: { value: null }, uBase: { value: null }, uMeshN: { value: null }, uTexel: { value: new THREE.Vector2() }, uStrength: { value: 1 }, uHasMeshN: { value: 0 } });

// mask generators evaluated in texture space (some read baked mesh maps). Each generator reads its own controls
// from uP (packed by engine/generators.ts); the ink lines have their own pass (matInk).
export const matGen = uvMat(`${GLSL_NOISE}
// One small program per generator: GEN_TYPE picks which one is compiled (layers/masks.ts sets it), so the graphics
// driver never has to prepare every generator at once (slow on Windows, where it could stall the app).
#ifndef GEN_TYPE
#define GEN_TYPE 1
#endif
#define uType GEN_TYPE
uniform vec3 uMin, uSize, uDir, uAxis; uniform float uScale, uSeed, uInvert, uHasAO, uImgSize;
uniform sampler2D uCurv, uAO, uThick, uHgt, uMicro, uTileImg; uniform float uMicroOn, uMicroAmt; uniform vec2 uTexel;
uniform float uP[32];
varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv;
// curvature, plus micro details from an anchor point's height (painted bolts, seams…)
float curv(){
  float c = texture2D(uCurv, vUv).r;
  if(uMicroOn > 0.5){
    float h = texture2D(uMicro, vUv).r, a = 0.0;
    for(int i=0;i<8;i++){ float t = float(i)*0.785398; a += texture2D(uMicro, vUv + vec2(cos(t),sin(t))*uTexel*2.5).r; }
    c += (h - a/8.0)*14.0*uMicroAmt;
  }
  return c;
}
float lvl(float g, float l, float s){ return clamp((g-l)*s + 0.5, 0.0, 1.0); }
float aoV(){ return uHasAO > 0.5 ? texture2D(uAO, vUv).r : 1.0; }
float brk(float g, float amt, vec3 p){ return amt <= 0.0 ? g : g*mix(1.0, smoothstep(0.38, 0.62, fbm(p*uScale*1.7 + uSeed*7.1 + 3.0)), amt); }
// ---- noise kinds
float fbmN(vec3 p, int oct, float rough){ float a=0.5, s=0.0, t=0.0; for(int i=0;i<8;i++){ if(i>=oct) break; s+=a*vnoise(p); t+=a; p=p*2.03+vec3(1.7,9.2,3.1); a*=rough; } return s/max(t,1e-4); }
float billowN(vec3 p, int oct, float rough){ float a=0.5, s=0.0, t=0.0; for(int i=0;i<8;i++){ if(i>=oct) break; s+=a*abs(vnoise(p)*2.0-1.0); t+=a; p=p*2.03+vec3(1.7,9.2,3.1); a*=rough; } return s/max(t,1e-4); }
float ridgeN(vec3 p, int oct, float rough){ float a=0.5, s=0.0, t=0.0; for(int i=0;i<8;i++){ if(i>=oct) break; float r = 1.0-abs(vnoise(p)*2.0-1.0); s+=a*r*r; t+=a; p=p*2.03+vec3(1.7,9.2,3.1); a*=rough; } return s/max(t,1e-4); }
vec2 worley(vec3 p){ vec3 i=floor(p), f=fract(p); float d1=8.0, d2=8.0;
  for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec3 g=vec3(float(x),float(y),float(z));
    vec3 o=vec3(hash3(i+g), hash3(i+g+17.13), hash3(i+g+31.71)); float d=length(g+o-f); if(d<d1){ d2=d1; d1=d; } else if(d<d2) d2=d; }
  return vec2(d1, d2); }
// ---- gradient (Perlin) noise, voronoi with jitter, and a frame around a direction
vec3 grad3(vec3 c){ return vec3(hash3(c), hash3(c + 17.13), hash3(c + 31.71))*2.0 - 1.0; }
float pnoise(vec3 x){ vec3 i = floor(x), f = fract(x); vec3 u = f*f*f*(f*(f*6.0 - 15.0) + 10.0);
  float n000 = dot(grad3(i), f), n100 = dot(grad3(i + vec3(1,0,0)), f - vec3(1,0,0)), n010 = dot(grad3(i + vec3(0,1,0)), f - vec3(0,1,0)), n110 = dot(grad3(i + vec3(1,1,0)), f - vec3(1,1,0));
  float n001 = dot(grad3(i + vec3(0,0,1)), f - vec3(0,0,1)), n101 = dot(grad3(i + vec3(1,0,1)), f - vec3(1,0,1)), n011 = dot(grad3(i + vec3(0,1,1)), f - vec3(0,1,1)), n111 = dot(grad3(i + vec3(1,1,1)), f - vec3(1,1,1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z); }
// nearest and second distances, and the nearest cell's random value; jitter 0 is a regular grid, 1 fully random
vec3 vor3(vec3 p, float jit){ vec3 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0, id = 0.0;
  for(int z=-1;z<=1;z++) for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec3 g = vec3(float(x),float(y),float(z));
    vec3 o = 0.5 + (vec3(hash3(i+g), hash3(i+g+17.13), hash3(i+g+31.71)) - 0.5)*jit; float d = length(g + o - f);
    if(d < d1){ d2 = d1; d1 = d; id = hash3(i + g + 5.37); } else if(d < d2) d2 = d; }
  return vec3(d1, d2, id); }
void frame(vec3 dn, out vec3 t1, out vec3 t2){ t1 = normalize(abs(dn.y) < 0.9 ? cross(dn, vec3(0.0,1.0,0.0)) : cross(dn, vec3(1.0,0.0,0.0))); t2 = cross(dn, t1); }
// ---- tiles
float sdBox(vec2 p, vec2 b){ vec2 d=abs(p)-b; return length(max(d,0.0)) + min(max(d.x,d.y), 0.0); }
float shape(int s, vec2 l, float soft, float rnd, float aa){
  vec2 a = abs(l); float r = length(l); float sd = 1.0;
  if(s==0) sd = sdBox(l, vec2(1.0-rnd)) - rnd;
  else if(s==1) sd = r - 1.0;
  else if(s==2) sd = max(a.x, 0.8660254*a.y + 0.5*a.x) - 1.0;
  else if(s==3) sd = (a.x + a.y - 1.0)*0.7071;
  else if(s==4) return max(0.0, 1.0 - r*r);
  else if(s==5) return r < 1.0 ? 0.5 + 0.5*cos(3.14159265*r) : 0.0;
  else if(s==6) return exp(-r*r*4.0) * (1.0 - smoothstep(0.85, 1.0, r));
  else if(s==7) return pow(max(0.0, 1.0 - r), 3.0);
  else if(s==8) return max(0.0, 1.0 - max(a.x, a.y));
  else if(s==9){ float d = sdBox(l, vec2(1.0-rnd)) - rnd; return clamp(-d / max(soft*2.0, 0.04), 0.0, 1.0); }
  else if(s==10) return (1.0 - smoothstep(-aa, aa, max(a.x,a.y) - 1.0)) * clamp(l.x*0.5 + 0.5, 0.0, 1.0);
  else if(s==11){ sd = length(vec2(max(a.x - 0.5, 0.0), a.y)) - 0.5; }
  else if(s==12) sd = abs(r - 0.75) - 0.25;
  else if(s==13) sd = min(sdBox(l, vec2(1.0, 0.3)), sdBox(l, vec2(0.3, 1.0)));
  else if(s==14) sd = a.y - 1.0;
  else if(s==15){ if(a.x > 1.0 || a.y > 1.0) return 0.0; vec4 t = textureLod(uTileImg, l*0.5 + 0.5, max(0.0, log2(aa*uImgSize*0.5))); return dot(t.rgb, vec3(0.3333)) * t.a; }
  return 1.0 - smoothstep(-soft - aa, aa, sd);
}
// outline distance of a shape (<0 inside), used for strokes; the soft shapes use the outline they fade to
float shapeSD(int s, vec2 l, float rnd, float aa){
  vec2 a = abs(l); float r = length(l);
  if(s==0 || s==9) return sdBox(l, vec2(1.0-rnd)) - rnd;
  if(s==2) return max(a.x, 0.8660254*a.y + 0.5*a.x) - 1.0;
  if(s==3) return (a.x + a.y - 1.0)*0.7071;
  if(s==8 || s==10) return max(a.x, a.y) - 1.0;
  if(s==11) return length(vec2(max(a.x - 0.5, 0.0), a.y)) - 0.5;
  if(s==12) return abs(r - 0.75) - 0.25;
  if(s==13) return min(sdBox(l, vec2(1.0, 0.3)), sdBox(l, vec2(0.3, 1.0)));
  if(s==14) return a.y - 1.0;
  if(s==15){ if(a.x > 1.0 || a.y > 1.0) return 1.0; vec4 t = textureLod(uTileImg, l*0.5 + 0.5, max(0.0, log2(aa*uImgSize*0.5))); return (0.5 - dot(t.rgb, vec3(0.3333))*t.a)*0.25; }
  return r - 1.0;
}
vec4 h4(vec2 c){ vec3 q = vec3(c, uSeed*1.37 + 0.5); return vec4(hash3(q + 0.13), hash3(q + vec3(7.1,3.3,1.9)), hash3(q + vec3(2.7,9.4,5.3)), hash3(q + vec3(4.9,1.2,8.6))); }
float tilesAt(vec2 q, float aa0){
  int shp = int(uP[0]+0.5), lay = int(uP[1]+0.5);
  bool cols = lay == 2; if(cols) q = q.yx;
  float off = (lay >= 1 && lay <= 3) ? uP[6] : 0.0;
  float asp = lay == 3 ? uP[4]/max(uP[5], 1e-4) : 1.0;
  vec2 sz = vec2(uP[7], uP[8]) * 0.5;
  float res = 0.0, best = -1.0;
  for(int dy=-1; dy<=1; dy++) for(int dx=-1; dx<=1; dx++){
    float r = floor(q.y) + float(dy);
    float ox = mod(r, 2.0) * off;
    float c = floor(q.x - ox) + float(dx);
    vec2 cell = vec2(c, r);
    if(lay == 4 && mod(c + r, 2.0) > 0.5) continue;
    vec4 h = h4(cell);
    if(h.x < uP[18]) continue;
    vec4 h2 = h4(cell + 71.3);
    vec2 d = q - (vec2(c + 0.5 + ox, r + 0.5) + (h.yz - 0.5)*uP[13]);
    d.y *= asp;
    if(cols) d = d.yx;
    float ang = uP[11] + (uP[15] > 0.0 ? (uP[16] > 0.5 ? floor(h2.x*4.0)*1.5707963 : (h2.x*2.0 - 1.0)*uP[15]) : 0.0);
    float cs = cos(ang), sn = sin(ang); d = vec2(cs*d.x + sn*d.y, -sn*d.x + cs*d.y);
    float sc = max(1.0 - uP[14]*h2.y, 0.02);
    vec2 l = d / max(sz*sc, vec2(1e-4));
    float aa = aa0 / max(min(sz.x, sz.y)*sc, 1e-4);
    float v;
    if(uP[23] > 0.5){   // stroke: a band of width uP[24] around the outline, outside / centered / inside (uP[25] = 1 / 0 / -1)
      float sd = shapeSD(shp, l, uP[9], aa) - uP[25]*uP[24]*0.5;
      v = 1.0 - smoothstep(-uP[10]*0.5 - aa, aa, abs(sd) - uP[24]*0.5);
    } else v = shape(shp, l, uP[10], uP[9], aa);
    v *= uP[12] * (1.0 - uP[17]*h2.z);
    if(uP[19] < 0.5) res = max(res, v); else if(uP[19] < 1.5) res += v; else if(v > 0.002 && h2.w > best){ best = h2.w; res = v; }
  }
  return clamp(res, 0.0, 1.0);
}
vec2 tileXf(vec2 q){ float c = cos(uP[20]), s = sin(uP[20]); q -= 0.5; q = vec2(c*q.x - s*q.y, s*q.x + c*q.y) + 0.5; return (q + vec2(uP[21], uP[22])) * vec2(uP[4], uP[5]); }
float tileProj(vec2 q2){ vec2 q = tileXf(q2); float aa = length(fwidth(q))*0.7; return tilesAt(q, aa); }
float tiles(vec3 p, vec3 N){
  int pr = int(uP[2]+0.5);
  if(pr == 1) return tileProj(vUv);
  if(pr == 2) return tileProj(p.zy);
  if(pr == 3) return tileProj(p.xz);
  if(pr == 4) return tileProj(p.xy);
  float m = max(max(uSize.x,uSize.y),uSize.z);
  vec3 c = vPos - (uMin + uSize*0.5);
  if(pr == 5) return tileProj(vec2((atan(c.x, c.z)/6.2831853 + 0.5) * 3.14159265*max(uSize.x, uSize.z)/m, p.y));
  if(pr == 6){ vec3 d = normalize(c + 1e-6); return tileProj(vec2((atan(d.x, d.z)/6.2831853 + 0.5)*2.0, acos(clamp(d.y, -1.0, 1.0))/3.14159265)); }
  vec3 w = pow(abs(N) + 1e-4, vec3(uP[3])); w /= (w.x + w.y + w.z);
  float a = tileProj(p.zy), b = tileProj(p.xz), e = tileProj(p.xy);
  return a*w.x + b*w.y + e*w.z;
}
void main(){
  float m = max(max(uSize.x,uSize.y),uSize.z);
  vec3 p = (vPos-uMin)/m; vec3 N = normalize(vNrm);
  float g = 1.0;
#if GEN_TYPE==1
  {   // noise
    int kind = int(uP[0]+0.5); int oct = int(uP[1]+0.5); vec3 q = p*uScale;
    float s = uP[4]; float f = s < 0.0 ? 1.0 + s : 1.0/(1.0 - s); q += uAxis*dot(q, uAxis)*(f - 1.0);
    if(uP[3] > 0.0) q += (vec3(fbmN(q + 3.1, 3, 0.5), fbmN(q + 11.7, 3, 0.5), fbmN(q + 23.3, 3, 0.5)) - 0.5)*2.0*uP[3];
    q += uSeed*13.7;
    float v;
    if(kind==1) v = billowN(q, oct, uP[2]);
    else if(kind==2) v = ridgeN(q, oct, uP[2]);
    else if(kind==3) v = 1.0 - clamp(worley(q).x, 0.0, 1.0);
    else if(kind==4){ vec2 w = worley(q); v = clamp((w.y - w.x)*2.0, 0.0, 1.0); }
    else if(kind==5){ v = pow(1.0 - abs(2.0*fract(fbmN(q*0.35, oct, uP[2])*7.0) - 1.0), 3.0); }
    else v = fbmN(q, oct, uP[2]);
    g = lvl(v, uP[5], uP[6]);
  }
#elif GEN_TYPE==2
  {   // position gradient
    float t = dot(vPos-uMin, uAxis)/max(dot(uSize,uAxis),1e-5);
    if(uP[3] > 0.5) t = abs(2.0*t - 1.0);
    if(uP[4] > 0.0) t += (fbm(p*uScale + uSeed*13.7) - 0.5)*2.0*uP[4];
    float den = uP[1] - uP[0];
    g = abs(den) < 1e-4 ? step(uP[0], t) : clamp((t - uP[0])/den, 0.0, 1.0);
    g = pow(g, uP[2]);
  }
#elif GEN_TYPE==3
  {   // facing
    float ang = acos(clamp(dot(N, uDir), -1.0, 1.0));
    g = 1.0 - smoothstep(uP[0] - uP[1]*0.5, uP[0] + uP[1]*0.5 + 1e-4, ang);
    g = brk(g, uP[2], p);
  }
#elif GEN_TYPE==4 || GEN_TYPE==5
  {
    float e = uType==4 ? clamp((curv()-0.5)*2.0*(1.0+uP[0]*4.0), 0.0, 1.0) : clamp((0.5-curv())*2.0*(1.0+uP[0]*4.0), 0.0, 1.0);
    g = brk(lvl(e, uP[1], uP[2]), uP[3], p);
  }
#elif GEN_TYPE==6 || GEN_TYPE==7 || GEN_TYPE==10
  {
    float v = uType==6 ? 1.0 - aoV() : uType==7 ? texture2D(uThick, vUv).r : texture2D(uHgt, vUv).r;
    g = brk(lvl(pow(clamp(v, 0.0, 1.0), uP[0]), uP[1], uP[2]), uP[3], p);
  }
#elif GEN_TYPE==8
  {   // edge wear: noise eats into the edge
    float e = clamp((curv()-0.5)*2.0*(1.0+uP[0]*4.0), 0.0, 1.0);
    float ng = fbm(p*uScale + uSeed*13.7);
    g = lvl(e - (ng - 0.5)*uP[3]*1.4, uP[1], uP[2]);
  }
#elif GEN_TYPE==9
  {   // dirt: occlusion + creases, gathered on chosen faces, wiped off edges, two sizes of grunge
    float c = curv();
    float v = pow(clamp(1.0 - aoV(), 0.0, 1.0), uP[0]);
    v = max(v, clamp((0.5 - c)*2.6, 0.0, 1.0)*uP[4]);
    if(uP[6] > 0.0) v *= mix(1.0, clamp(dot(N, uDir)*0.5 + 0.5, 0.0, 1.0)*1.6, uP[6]);
    v *= 1.0 - clamp((c - 0.5)*3.0, 0.0, 1.0)*uP[5];
    vec3 q = p*uScale + uSeed*13.7;
    float ng = fbm(q)*0.7 + vnoise(q*2.7 + 5.1)*0.3;
    float fine = fbm(q*uP[8] + 31.7);
    float gr = (ng - 0.5)*uP[3]*1.4 + (fine - 0.5)*uP[7]*0.9*uP[3];
    g = lvl(v - gr, uP[1], uP[2]);
  }
#elif GEN_TYPE==11
  {   // light: wrap, falloff, occlusion, edge highlights, breakup
    float lit = clamp((dot(N, uDir) + uP[0])/(1.0 + uP[0]), 0.0, 1.0);
    lit = pow(lit, uP[1]) * mix(1.0, aoV(), uP[2]);
    if(uP[5] > 0.0) lit = clamp(lit + (curv() - 0.5)*1.6*uP[5]*(0.35 + lit), 0.0, 1.0);
    g = brk(lvl(lit, uP[3], uP[4]), uP[6], p);
  }
#elif GEN_TYPE==12
  {   // chipped
    float e = clamp((curv()-0.5)*2.0*(1.0+uP[0]*4.0), 0.0, 1.0);
    float ch = fbm(p*uScale*2.3 + uSeed*5.3);
    float w = mix(0.2, 0.004, uP[2]);
    g = smoothstep(0.45 - w, 0.45 + w, e*(0.35 + ch)*(0.4 + uP[1]*1.2));
  }
#elif GEN_TYPE==13
  {   // soft wear: curvature averaged over a ring
    float a = 0.0;
    for(int i=0;i<12;i++){ float t = float(i)*0.5235988; vec2 o = vec2(cos(t),sin(t))*uTexel*uP[0]; a += texture2D(uCurv, vUv + o).r + texture2D(uCurv, vUv + o*0.5).r; }
    float v = clamp((a/24.0 - 0.5)*2.0, 0.0, 1.0);
    g = clamp((v - (uP[1] - 0.5)*0.5)*uP[2], 0.0, 1.0);
  }
#elif GEN_TYPE==14
  {   // sun bleach
    float ang = acos(clamp(dot(N, uDir), -1.0, 1.0));
    g = 1.0 - smoothstep(uP[0] - uP[1]*0.5, uP[0] + uP[1]*0.5 + 1e-4, ang);
    g *= mix(1.0, clamp(fbm(p*uScale + uSeed*13.7)*1.5, 0.0, 1.0), uP[2]);
    g *= mix(1.0, aoV(), uP[3]);
  }
#elif GEN_TYPE==15
  {   // grime streaks
    vec3 ax = abs(uDir); vec3 q = p*uScale; q = q*(vec3(1.0) - ax*(1.0 - 1.0/uP[0]));
    float st = fbm(q + uSeed*9.1);
    float side = sqrt(clamp(1.0 - abs(dot(N, uDir)), 0.0, 1.0));
    g = lvl(st, uP[1], uP[2]) * side * mix(1.0, clamp(1.3 - aoV(), 0.0, 1.0), uP[3]);
  }
#elif GEN_TYPE==17
   g = tiles(p, N);
#elif GEN_TYPE==24
  {   // peel paint: big patches that start at the edges, cracked into flakes along the boundary
    float e = clamp((curv()-0.5)*2.0*(1.0 + uP[1]*4.0), 0.0, 1.0);
    vec3 q = p*uScale + uSeed*13.7;
    float big = fbmN(q*0.5, 5, 0.55);
    float jag = fbmN(q*5.0 + 7.3, 4, 0.6);
    vec2 w = worley(q*uP[2]*0.3 + 3.3);
    float field = big + e*uP[1]*0.9 + (jag - 0.5)*uP[3]*0.35 + (w.y - w.x - 0.25)*0.12*uP[3];
    float t = 0.35 + uP[0]*0.55;
    float aa = max(fwidth(field), 1e-4);
    float area = smoothstep(t - aa, t + aa, field);
    int outp = int(uP[4] + 0.5);
    if(outp == 1) g = (1.0 - area) * (1.0 - smoothstep(0.0, uP[5] + aa, t - field));
    else if(outp == 2) g = 1.0 - area;
    else g = area;
  }
#elif GEN_TYPE==25
  {   // 3D linear gradient between two points of the model's box
    vec3 r = (vPos - uMin)/uSize;
    vec3 a = vec3(uP[0], uP[1], uP[2]), b = vec3(uP[3], uP[4], uP[5]); vec3 ab = (b - a)*uSize;
    float t = dot((r - a)*uSize, ab)/max(dot(ab, ab), 1e-10);
    if(uP[9] > 0.0) t += (fbm(p*uScale + uSeed*13.7) - 0.5)*2.0*uP[9];
    int md = int(uP[7] + 0.5);
    if(md == 1) t = 1.0 - abs(2.0*clamp(t, 0.0, 1.0) - 1.0);
    else if(md == 2) t = fract(t*uP[8]);
    g = pow(clamp(t, 0.0, 1.0), uP[6]);
  }
#elif GEN_TYPE==26
  {   // dripping rust: columns of drips running towards uDir from creases, a drop at the end
    vec3 dn = normalize(uDir); vec3 t1 = normalize(abs(dn.y) < 0.9 ? cross(dn, vec3(0.0,1.0,0.0)) : cross(dn, vec3(1.0,0.0,0.0))); vec3 t2 = cross(dn, t1);
    float up = -dot(p, dn);                 // height against the flow
    float side = sqrt(clamp(1.0 - abs(dot(N, dn)), 0.0, 1.0));
    float src = clamp(max((1.0 - aoV())*1.6, (0.5 - curv())*2.4), 0.0, 1.0);
    float acc = 0.0;
    for(int ax=0; ax<2; ax++){
      float h = ax == 0 ? dot(p, t1) : dot(p, t2); float wt = ax == 0 ? abs(dot(N, t2)) : abs(dot(N, t1));
      float cx = h*uScale; float col = floor(cx);
      for(int k=-1;k<=1;k++){
        float c = col + float(k); float r1 = hash3(vec3(c, float(ax)*7.1, uSeed)), r2 = hash3(vec3(c, 3.7, uSeed + float(ax))), r3 = hash3(vec3(c, 9.3, uSeed*1.7 + float(ax)));
        if(r1 < uP[0]) continue;              // fewer drips with less rust
        float top = r2*1.4 - 0.2;             // where this drip starts (in model heights)
        float len = uP[1]*(0.4 + r3*0.9);
        float f = (top - up)/max(len, 1e-4);  // 0 at the source, 1 at the tip
        if(f < 0.0 || f > 1.15) continue;
        float wdt = uP[2]*0.5*(1.0 - mix(0.55, 0.97, uP[6])*clamp(f, 0.0, 1.0)) + uP[3]*0.35*smoothstep(0.8, 1.0, f)*(1.0 - smoothstep(1.0, 1.12, f));
        float dx = abs(cx - (c + 0.5 + (r3 - 0.5)*0.4));
        float v = (1.0 - smoothstep(wdt*0.7, wdt, dx)) * (1.0 - smoothstep(1.0, 1.12, f)) * mix(1.0, 0.55, clamp(f, 0.0, 1.0));
        acc = max(acc, v*wt);
      }
    }
    float srcGate = mix(1.0, smoothstep(0.05, 0.6, fbm(p*3.0 + uSeed) + src*0.8), uP[4]);
    float stain = src*uP[5]*smoothstep(0.3, 0.7, fbm(p*uScale*0.15 + uSeed*3.0 + 11.0));
    g = clamp(max(acc*side*srcGate, stain), 0.0, 1.0);
  }
#elif GEN_TYPE==27
  {   // mask editor: several sources, each with its amount
    float c = curv();
    float e = clamp((c - 0.5)*2.0*(1.0 + uP[2]*4.0), 0.0, 1.0)*uP[1];
    float cv = clamp((0.5 - c)*2.0*(1.0 + uP[4]*4.0), 0.0, 1.0)*uP[3];
    float ao = pow(clamp(1.0 - aoV(), 0.0, 1.0), 1.0/max(uP[6], 0.05))*uP[5];
    float ang = acos(clamp(dot(N, uDir), -1.0, 1.0));
    float dr = (1.0 - smoothstep(uP[8]*0.75, uP[8]*1.25 + 1e-4, ang))*uP[7];
    float t = dot(vPos - uMin, uAxis)/max(dot(uSize, uAxis), 1e-5); float den = uP[11] - uP[10];
    float gr = (abs(den) < 1e-4 ? step(uP[10], t) : clamp((t - uP[10])/den, 0.0, 1.0))*uP[9];
    float nz = fbm(p*uScale + uSeed*13.7);
    int cm = int(uP[0] + 0.5); float v;
    if(cm == 1) v = max(max(max(e, cv), max(ao, dr)), max(gr, nz*uP[12]));
    else if(cm == 2){ v = 1.0; if(uP[1] > 0.0) v *= mix(1.0, e/uP[1], uP[1]); if(uP[3] > 0.0) v *= mix(1.0, cv/uP[3], uP[3]); if(uP[5] > 0.0) v *= mix(1.0, ao/uP[5], uP[5]); if(uP[7] > 0.0) v *= mix(1.0, dr/uP[7], uP[7]); if(uP[9] > 0.0) v *= mix(1.0, gr/uP[9], uP[9]); v *= mix(1.0, nz, uP[12]); }
    else v = e + cv + ao + dr + gr + (nz - 0.5)*2.0*uP[12];
    g = lvl(clamp(v, 0.0, 1.0), uP[13], uP[14]);
  }
#elif GEN_TYPE==28
  {   // Perlin noise: smooth gradient noise, one layer or a fractal sum of finer ones
    vec3 q = p*uScale + uSeed*7.31; int oct = uP[0] > 0.5 ? int(uP[1] + 0.5) : 1;
    if(uP[3] > 0.0) q += vec3(pnoise(q*0.5 + 3.1), pnoise(q*0.5 + 11.7), pnoise(q*0.5 + 23.3))*uP[3]*2.0;
    float a = 1.0, s = 0.0, t = 0.0;
    for(int i=0;i<10;i++){ if(i >= oct) break; s += a*pnoise(q); t += a; q = q*2.0 + vec3(1.7,9.2,3.1); a *= uP[2]; }
    g = lvl(0.5 + s/max(t, 1e-4)*(oct > 1 ? 1.6 : 1.1), uP[4], uP[5]);
  }
#elif GEN_TYPE==29
  {   // Voronoi: cells around random points; distance, borders, flat cells or distance to the borders; fractal sum
    vec3 q = p*uScale + uSeed*5.17; int oct = uP[1] > 0.5 ? int(uP[2] + 0.5) : 1; int md = int(uP[0] + 0.5);
    float a = 1.0, s = 0.0, t = 0.0;
    for(int i=0;i<8;i++){ if(i >= oct) break; vec3 w = vor3(q, uP[4]); float v;
      if(md == 0) v = clamp(w.x*1.15, 0.0, 1.0);
      else if(md == 1){ float e = w.y - w.x; float aa = fwidth(e) + 1e-4; v = 1.0 - smoothstep(uP[7] - aa, uP[7] + aa, e); }
      else if(md == 2) v = w.z;
      else v = clamp((w.y - w.x)*1.6, 0.0, 1.0);
      s += a*v; t += a; q = q*2.0 + vec3(1.7,9.2,3.1); a *= uP[3]; }
    g = lvl(s/max(t, 1e-4), uP[5], uP[6]);
  }
#elif GEN_TYPE==30
  {   // anisotropic noise: thin streaks along a direction (brushed metal, wood grain); radial makes rays or rings around it
    vec3 dn = normalize(uDir); vec3 t1, t2; frame(dn, t1, t2); vec3 q; float st = max(uP[1], 1.0);
    if(uP[0] > 0.5){
      vec3 c = 0.5*uSize/max(max(uSize.x,uSize.y),uSize.z); vec3 d = p - c; float hh = dot(d, dn); vec2 rp = vec2(dot(d, t1), dot(d, t2));
      float r = length(rp); float th = atan(rp.y, rp.x);
      if(uP[5] < 0.5) q = vec3(cos(th)*uScale*2.0, sin(th)*uScale*2.0, (r + hh)*uScale/st);    // rays from the center
      else q = vec3((r + hh*0.2)*uScale*4.0, cos(th)*uScale*4.0/st, sin(th)*uScale*4.0/st);    // rings around it
    } else q = vec3(dot(p, t1)*uScale*4.0, dot(p, t2)*uScale*4.0, dot(p, dn)*uScale*4.0/st);
    q += uSeed*3.71;
    float v = fbmN(q, int(uP[2] + 0.5), 0.55);
    g = lvl(v, uP[4], uP[3]);
  }
#elif GEN_TYPE==31
  {   // clouds: large soft noise; soft, puffy (billows) or wispy (swirled)
    vec3 q = p*uScale + uSeed*9.13; int st = int(uP[0] + 0.5); int oct = int(uP[1] + 0.5); float v;
    if(st == 1) v = 1.0 - billowN(q, oct, uP[2])*0.9;
    else if(st == 2){ q += (vec3(fbmN(q*0.7 + 3.1, 4, 0.5), fbmN(q*0.7 + 11.7, 4, 0.5), fbmN(q*0.7 + 23.3, 4, 0.5)) - 0.5)*3.0; v = fbmN(q*vec3(1.0, 2.2, 1.0), oct, uP[2]); }
    else v = fbmN(q, oct, uP[2]);
    g = lvl(v, uP[3], uP[4]);
  }
#elif GEN_TYPE==32
  {   // directional noise: soft noise smeared along a direction
    vec3 dn = normalize(uDir); vec3 t1, t2; frame(dn, t1, t2); float st = max(uP[0], 1.0);
    vec3 q = vec3(dot(p, t1), dot(p, t2), dot(p, dn))*uScale + uSeed*4.17; q.z /= st;
    if(uP[5] > 0.0) q.xy += (vec2(fbmN(q*vec3(0.5,0.5,2.0) + 7.1, 3, 0.5), fbmN(q*vec3(0.5,0.5,2.0) + 19.3, 3, 0.5)) - 0.5)*uP[5]*2.0;
    g = lvl(fbmN(q, int(uP[1] + 0.5), uP[2]), uP[3], uP[4]);
  }
#elif GEN_TYPE==33
  {   // fiberglass edge wear: worn edges that fray into glass fibers
    float e = clamp((curv()-0.5)*2.0*(1.0 + uP[0]*4.0), 0.0, 1.0);
    vec3 q = p*uP[4] + uSeed*6.1;
    // fibers: thin strands running in a few random directions, crossing like a mat
    float fib = 0.0;
    for(int k=0;k<3;k++){ vec3 dd = normalize(vec3(hash3(vec3(float(k), uSeed, 1.0)), hash3(vec3(float(k), uSeed, 2.0)), hash3(vec3(float(k), uSeed, 3.0))) - 0.5);
      vec3 a, b; frame(dd, a, b); float l = vnoise(vec3(dot(q, a)*6.0, dot(q, b)*6.0, dot(q, dd)*0.4) + float(k)*13.0);
      fib = max(fib, pow(1.0 - abs(l*2.0 - 1.0), 10.0)); }
    float ng = fbm(p*uScale + uSeed*7.1 + 3.0);
    float v = e*(1.0 + uP[3]*fib*1.5) - (ng - 0.5)*uP[5]*1.4;
    g = lvl(v, uP[1], uP[2]);
    g = max(g, fib*uP[3]*smoothstep(0.15, 0.6, e)*0.85);
  }
#elif GEN_TYPE==34
  {   // metal edge wear: thin bright edges, nicked by fine scratches, less in occluded corners
    float e = clamp((curv()-0.5)*2.0*(1.0 + uP[0]*4.0), 0.0, 1.0);
    float ng = fbm(p*uScale + uSeed*7.1 + 3.0); float fine = fbm(p*uScale*4.3 + uSeed*2.3 + 9.0);
    float v = e - (ng - 0.5)*uP[3]*1.3 - (fine - 0.5)*uP[3]*0.5;
    g = lvl(v, uP[1], uP[2]);
    vec3 q = p*uP[5] + uSeed*3.3; float sc = 0.0;
    for(int k=0;k<2;k++){ vec3 dd = normalize(vec3(hash3(vec3(float(k), uSeed, 4.0)), hash3(vec3(float(k), uSeed, 5.0)), hash3(vec3(float(k), uSeed, 6.0))) - 0.5);
      vec3 a, b; frame(dd, a, b); float l = vnoise(vec3(dot(q, a)*8.0, dot(q, b)*8.0, dot(q, dd)*0.25) + float(k)*7.0);
      sc = max(sc, pow(1.0 - abs(l*2.0 - 1.0), 18.0)*step(0.45, vnoise(q*0.7 + float(k)*5.0))); }
    g = max(g, sc*uP[4]*smoothstep(0.05, 0.5, e + 0.15));
    g *= mix(1.0, aoV(), uP[6]);
  }
#endif
  if(uInvert>0.5) g = 1.0-g;
  gl_FragColor = vec4(vec3(g),1.0);
}`, {
  uType: { value: 0 }, uMin: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector3(1, 1, 1) }, uDir: { value: new THREE.Vector3(0, 1, 0) },
  uAxis: { value: new THREE.Vector3(0, 1, 0) }, uScale: { value: 6 }, uSeed: { value: 1 }, uInvert: { value: 0 }, uHasAO: { value: 0 }, uImgSize: { value: 256 },
  uCurv: { value: null }, uAO: { value: null }, uThick: { value: null }, uHgt: { value: null }, uTileImg: { value: null },
  uMicro: { value: null }, uMicroOn: { value: 0 }, uMicroAmt: { value: 0.5 }, uTexel: { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
  uP: { value: new Array(32).fill(0) },
});

// ink lines: distance (in model space) to the feature edges found on the mesh. Each triangle carries the indices of
// up to 8 nearby edges (aS0, aS1); the edges' end points live in a float texture (2 texels per edge).
const VS_INK = /* glsl */`attribute vec4 aS0, aS1; varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv; varying vec4 vS0, vS1;
void main(){ vPos = position; vNrm = normal; vUv = uv; vS0 = aS0; vS1 = aS1; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`;
export const matInk = uvMat(`${GLSL_NOISE}
uniform sampler2D uSeg, uNrm, uCurv; uniform vec2 uSegSize, uTexel; uniform float uW, uSoft, uTaper, uWob, uGap, uScale, uSeed, uDetail, uDetThr, uHasN, uHasC, uInvert, uDiag;
uniform float uStitch, uStOff, uStLen, uStDuty, uStSlant, uStSeam, uStRound, uStJit, uStPos, uStPuff;
varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv; varying vec4 vS0, vS1;
vec4 segT(float i, float k){ float t = i*2.0 + k; vec2 c = vec2(mod(t, uSegSize.x), floor(t/uSegSize.x)); return texture2D(uSeg, (c + 0.5)/uSegSize); }
float segD(float fi){
  float i = floor(fi + 0.5); if(i < 0.0) return 1e9;
  vec4 a = segT(i, 0.0), b = segT(i, 1.0); vec3 ab = b.xyz - a.xyz;
  float h = clamp(dot(vPos - a.xyz, ab)/max(dot(ab, ab), 1e-20), 0.0, 1.0);
  float w = uW * mix(1.0, 0.25 + 0.75*a.w, uTaper);
  return length(vPos - a.xyz - ab*h) / max(w, 1e-12);
}
// stitches: the nearest edge's distance and the length along its chain at the closest point
void segNear(float fi, inout float bd, inout float ba){
  float i = floor(fi + 0.5); if(i < 0.0) return;
  vec4 a = segT(i, 0.0), b = segT(i, 1.0); vec3 ab = b.xyz - a.xyz; float L = length(ab);
  float h = clamp(dot(vPos - a.xyz, ab)/max(L*L, 1e-20), 0.0, 1.0);
  float d = length(vPos - a.xyz - ab*h); if(d < bd){ bd = d; ba = b.w + h*L; }
}
void main(){
  if(uStitch > 0.5){
    float bd = 1e9, ba = 0.0;
    segNear(vS0.x, bd, ba); segNear(vS0.y, bd, ba); segNear(vS0.z, bd, ba); segNear(vS0.w, bd, ba);
    segNear(vS1.x, bd, ba); segNear(vS1.y, bd, ba); segNear(vS1.z, bd, ba); segNear(vS1.w, bd, ba);
    // a row of stitches either side of the seam, uStOff from it; each stitch a rounded dash (capsule) of thread width uW
    float row = bd - uStOff; float along = ba + row*uStSlant;
    // path position slides the stitches along the seam; jitter gives each stitch its own small offset, length and lean
    float ca = along/uStLen + uStPos; float ci = floor(ca); float cell = fract(ca) - 0.5;
    float j1 = hash3(vec3(ci, 3.1, uSeed)) - 0.5, j2 = hash3(vec3(ci, 7.7, uSeed)) - 0.5, j3 = hash3(vec3(ci, 1.3, uSeed + 4.0)) - 0.5;
    cell += j1*uStJit*0.25; row += j2*uStJit*uW*0.7;
    float halfL = uStDuty*uStLen*0.5*(1.0 - uStJit*0.35*(j3 + 0.5));
    float x = cell*uStLen; float lean = j3*uStJit*0.35; vec2 q = vec2(x + row*lean, row);
    // roundness: square-ended (0) to a capsule (1)
    float rr = uW*0.5*clamp(uStRound, 0.0, 1.0);
    vec2 bq = abs(q) - vec2(max(halfL - rr, 0.0), uW*0.5 - rr);
    float cd = length(max(bq, 0.0)) + min(max(bq.x, bq.y), 0.0) - rr;
    float aa = max(fwidth(cd), 1e-6);
    // height profile across the thread: flat (0) to puffy and rounded (1), highest in the middle of each stitch
    float g = clamp(-cd/(uW*0.5), 0.0, 1.0); g = pow(g, mix(1.0, 0.25, clamp(uStPuff, 0.0, 1.0)));
    g *= mix(1.0, 1.0 - 0.35*pow(abs(x)/max(halfL, 1e-9), 2.0), uStPuff);
    g *= smoothstep(-aa, aa, -cd + aa);
    if(uStSeam > 0.0) g = max(g, (1.0 - smoothstep(uW*0.15, uW*0.15 + aa*2.0, bd))*uStSeam);
    if(bd > 1e8) g = 0.0;
    if(uInvert > 0.5) g = 1.0 - g;
    gl_FragColor = vec4(vec3(g), 1.0); return;
  }
  float d = 1e9;
  d = min(d, segD(vS0.x)); d = min(d, segD(vS0.y)); d = min(d, segD(vS0.z)); d = min(d, segD(vS0.w));
  d = min(d, segD(vS1.x)); d = min(d, segD(vS1.y)); d = min(d, segD(vS1.z)); d = min(d, segD(vS1.w));
  vec3 p = vPos/uDiag;
  if(uWob > 0.0) d /= max(0.05, 1.0 + (fbm(p*uScale + uSeed*7.3) - 0.5)*2.4*uWob);
  float aa = max(fwidth(d), 1e-4);
  float g = 1.0 - smoothstep(1.0 - max(uSoft, aa), 1.0 + aa, d);
  if(uGap > 0.0) g *= smoothstep(uGap - 0.06, uGap + 0.06, fbm(p*uScale*0.6 + uSeed*3.1 + 17.0));
  if(uDetail > 0.0 && uHasC > 0.5){   // ridges and valleys of the baked curvature (bevels, sculpted creases)
    float c = abs(texture2D(uCurv, vUv).r - 0.5)*2.0;
    g = max(g, smoothstep(uDetThr, uDetThr*1.6 + 0.02, c) * uDetail);
  }
  if(uDetail > 0.0 && uHasN > 0.5){   // creases of the baked normal map (Sobel on the normal vectors)
    vec2 t = uTexel*1.5;
    vec3 n00 = texture2D(uNrm, vUv + vec2(-t.x, -t.y)).xyz, n10 = texture2D(uNrm, vUv + vec2(0.0, -t.y)).xyz, n20 = texture2D(uNrm, vUv + vec2(t.x, -t.y)).xyz;
    vec3 n01 = texture2D(uNrm, vUv + vec2(-t.x, 0.0)).xyz, n21 = texture2D(uNrm, vUv + vec2(t.x, 0.0)).xyz;
    vec3 n02 = texture2D(uNrm, vUv + vec2(-t.x, t.y)).xyz, n12 = texture2D(uNrm, vUv + vec2(0.0, t.y)).xyz, n22 = texture2D(uNrm, vUv + vec2(t.x, t.y)).xyz;
    vec3 gx = (n20 + 2.0*n21 + n22) - (n00 + 2.0*n01 + n02), gy = (n02 + 2.0*n12 + n22) - (n00 + 2.0*n10 + n20);
    float e = sqrt(dot(gx, gx) + dot(gy, gy));
    g = max(g, smoothstep(uDetThr, uDetThr*1.6 + 0.02, e) * uDetail);
  }
  if(uInvert > 0.5) g = 1.0 - g;
  gl_FragColor = vec4(vec3(g), 1.0);
}`, { uStitch: { value: 0 }, uStRound: { value: 1 }, uStJit: { value: 0 }, uStPos: { value: 0 }, uStPuff: { value: 0.5 }, uStOff: { value: 0 }, uStLen: { value: 0.01 }, uStDuty: { value: 0.6 }, uStSlant: { value: 0 }, uStSeam: { value: 0 },
  uSeg: { value: null }, uNrm: { value: null }, uSegSize: { value: new THREE.Vector2(2, 1) }, uTexel: { value: new THREE.Vector2(1 / 1024, 1 / 1024) },
  uW: { value: 0.01 }, uSoft: { value: 0.1 }, uTaper: { value: 0.5 }, uWob: { value: 0 }, uGap: { value: 0 }, uScale: { value: 20 }, uSeed: { value: 1 },
  uDetail: { value: 0 }, uDetThr: { value: 0.25 }, uHasN: { value: 0 }, uHasC: { value: 0 }, uCurv: { value: null }, uInvert: { value: 0 }, uDiag: { value: 1 },
}, {}, VS_INK);

// a generator's image input, made ready: a picture tiled (uScale) or a map in UV space, as gray (luminance × alpha)
export const matGenIn = passMat(`uniform sampler2D uSrc; uniform float uScale, uTile, uInv, uLum, uContrast, uBias; varying vec2 vUv;
void main(){ vec4 t = texture2D(uSrc, uTile > 0.5 ? fract(vUv*uScale) : vUv);
  float g = uLum > 0.5 ? dot(t.rgb, vec3(.2126,.7152,.0722))*t.a : t.r;
  g = clamp((g - 0.5)*uContrast + 0.5 + uBias, 0.0, 1.0); if(uInv > 0.5) g = 1.0 - g; gl_FragColor = vec4(g, g, g, 1.0); }`,
  { uSrc: { value: null }, uScale: { value: 1 }, uTile: { value: 0 }, uInv: { value: 0 }, uLum: { value: 0 }, uContrast: { value: 1 }, uBias: { value: 0 } });
// combine a generator's result with its input: 1 multiply (only where the input is white), 3 lighter (max), 4 subtract
export const matGenInMix = passMat(`uniform sampler2D uA, uB; uniform float uMode; varying vec2 vUv;
void main(){ float a = texture2D(uA, vUv).r, b = texture2D(uB, vUv).r;
  float g = uMode < 1.5 ? a*b : uMode < 3.5 ? max(a, b) : a*(1.0 - b); gl_FragColor = vec4(g, g, g, 1.0); }`, { uA: { value: null }, uB: { value: null }, uMode: { value: 1 } });

// anchor reference: a mask from what the stack looked like at an anchor point (value, or its edges / cavities)
export const matAnchor = passMat(`uniform sampler2D uSrc; uniform int uLum, uMode; uniform vec2 uTexel; uniform float uRadius, uContrast, uBias, uInvert; varying vec2 vUv;
float v(vec2 uv){ vec4 t = texture2D(uSrc, uv); return uLum==1 ? dot(t.rgb, vec3(.2126,.7152,.0722)) : t.r; }
void main(){
  float c = v(vUv), g;
  if(uMode==0) g = (c-0.5)*uContrast + 0.5 + uBias;
  else {
    float a = 0.0; for(int i=0;i<12;i++){ float t = float(i)*0.5236; a += v(vUv + vec2(cos(t),sin(t))*uTexel*uRadius); } a /= 12.0;
    float d = (c - a)*uContrast*12.0; g = (uMode==1 ? d : -d) + uBias;
  }
  g = clamp(g, 0.0, 1.0); if(uInvert>0.5) g = 1.0-g;
  gl_FragColor = vec4(g,g,g,1.0);
}`, { uSrc: { value: null }, uLum: { value: 0 }, uMode: { value: 0 }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 3 }, uContrast: { value: 1 }, uBias: { value: 0 }, uInvert: { value: 0 } });

// ---------------------------------------------------------------- material fill: texture-driven channels
// uCh: 0 color, 1 scalar (rough/metal/height/emissive), 2 normal
// uSel: which component the scalar comes from (0 r, 1 g, 2 b, 3 luminance)
export const matFill = uvMat(`${GLSL_SRGB}
uniform sampler2D uTex, uAO; uniform int uCh, uSel, uProj, uPAxis; uniform float uHasAO, uAOAmt; uniform vec3 uCtr;
uniform float uScale, uRot, uSharp, uInvert, uMul, uAdd, uFlipY, uNStr, uHue, uSat, uBright, uContrast, uWorld;
uniform vec2 uOff; uniform vec3 uMin, uTint; uniform float uSize;
varying vec3 vPos; varying vec3 vNrm; varying vec4 vTan; varying vec2 vUv;

vec2 rot2(vec2 v, float a){ float c=cos(a), s=sin(a); return vec2(c*v.x - s*v.y, s*v.x + c*v.y); }
uniform float uScaleY;   // tiling across Y (the same as uScale unless the pair's lock is open)
uniform vec2 uFl;   // 1: every tile turned over in its own place (left to right, top to bottom)
vec2 xf(vec2 uv){ vec2 t = rot2(uv*vec2(uScale, uScaleY), uRot) + uOff; return mix(t, 1.0 - t, uFl); }

vec3 rgb2hsv(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); float e=1e-10; return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)),d/(q.x+e),q.x); }
vec3 hsv2rgb(vec3 c){ vec4 K=vec4(1.,2./3.,1./3.,3.); vec3 p=abs(fract(c.xxx+K.xyz)*6.-K.www); return c.z*mix(K.xxx,clamp(p-K.xxx,0.,1.),c.y); }

// hide repetition (stochastic tiling): every tile gets its own random shift, and neighboring tiles blend across the
// joins, so a repeating picture no longer shows a grid (uStoch: 0 off … 1 widest blend)
uniform float uStoch;
vec2 sto2(vec2 p){ return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3))))*43758.5453); }
vec4 TX(sampler2D t, vec2 uv){
  if(uStoch <= 0.0) return texture2D(t, uv);
  vec2 gx = dFdx(uv), gy = dFdy(uv);
  vec2 g = uv - 0.5; vec2 i = floor(g); vec2 f = fract(g);
  float b = 0.04 + 0.42*uStoch; vec2 w = smoothstep(0.5 - b, 0.5 + b, f);
  vec4 a = textureGrad(t, uv + sto2(i), gx, gy), c = textureGrad(t, uv + sto2(i + vec2(1.0, 0.0)), gx, gy);
  vec4 d = textureGrad(t, uv + sto2(i + vec2(0.0, 1.0)), gx, gy), e = textureGrad(t, uv + sto2(i + vec2(1.0, 1.0)), gx, gy);
  return mix(mix(a, c, w.x), mix(d, e, w.x), w.y);
}
vec4 sampleUV(sampler2D t, vec2 uv){ return TX(t, xf(uv)); }
// the projection turned and moved in 3D (step 5): uPR takes object space into the projection's, around uPC; off (uPXf 0)
// nothing is computed at all, so layers without a turn or move look exactly as before
uniform int uPXf; uniform mat3 uPR; uniform vec3 uPC;
vec3 PP(){ return uPXf==1 ? uPR*(vPos - uPC) + uCtr : vPos; }
vec3 PN(vec3 n){ return uPXf==1 ? uPR*n : n; }
// planar, spherical and cylindrical projections (object space); the wrap seam keeps sharp mips (smaller of two gradients)
vec2 projUV(){
  vec3 q = PP(); vec3 p = (q-uMin)/uSize; vec3 d = q-uCtr;
  vec3 a = uPAxis==0 ? d.yxz : uPAxis==2 ? d.xzy : d;   // the projection axis becomes y
  if(uProj==2) return uPAxis==0 ? p.zy : uPAxis==1 ? p.xz : p.xy;
  float u = atan(a.z, a.x)/6.2831853 + 0.5;
  if(uProj==3) return vec2(u, 1.0 - acos(clamp(a.y/max(length(a),1e-6), -1.0, 1.0))/3.1415927);
  return vec2(u, a.y/uSize + 0.5);
}
vec4 sampleProj(sampler2D t){
  vec2 uv = projUV(); vec2 A = xf(uv), B = xf(vec2(fract(uv.x+0.5), uv.y));
  vec2 dx = dFdx(A), dy = dFdy(A), dx2 = dFdx(B), dy2 = dFdy(B);
  if(uProj!=2 && dot(dx2,dx2)+dot(dy2,dy2) < dot(dx,dx)+dot(dy,dy)){ dx = dx2; dy = dy2; }
  return textureGrad(t, A, dx, dy);
}


// triplanar weights and projected uvs (object space, scaled so the model's largest side spans uScale tiles)
vec3 triW(vec3 n){ vec3 w = pow(abs(n), vec3(uSharp)); return w/(w.x+w.y+w.z); }
void triUVs(vec3 n, out vec2 ux, out vec2 uy, out vec2 uz){
  vec3 p = (PP()-uMin)/uSize;
  vec3 s = sign(n); s = vec3(s.x==0.0?1.0:s.x, s.y==0.0?1.0:s.y, s.z==0.0?1.0:s.z);
  ux = xf(vec2(p.z*s.x, p.y)); uy = xf(vec2(p.x*s.y, p.z)); uz = xf(vec2(-p.x*s.z, p.y));
}
vec4 sampleTri(sampler2D t, vec3 n){ vec2 a,b,c; triUVs(n,a,b,c); vec3 w = triW(n); return TX(t,a)*w.x + TX(t,b)*w.y + TX(t,c)*w.z; }
vec4 sampleAny(sampler2D t, vec3 N){ return uProj==0 ? sampleUV(t, vUv) : uProj==1 ? sampleTri(t, PN(N)) : sampleProj(t); }

float pick(vec4 t){ return uSel==0?t.r:uSel==1?t.g:uSel==2?t.b:uSel==4?t.a:dot(t.rgb,vec3(.2126,.7152,.0722)); }

vec3 tnormal(vec4 t){ vec3 n = t.xyz*2.0-1.0; if(uFlipY>0.5) n.y = -n.y; n.xy *= uNStr*(1.0 - 2.0*uFl); return n; }

void main(){
  vec3 N = normalize(vNrm);
  if(uCh==2){
    vec3 T = vTan.xyz; float tl = length(T);
    T = tl>1e-6 ? T/tl : normalize(abs(N.y)<0.99 ? cross(vec3(0,1,0),N) : cross(vec3(1,0,0),N));
    T = normalize(T - N*dot(N,T));
    vec3 B = cross(N, T) * (vTan.w < 0.0 ? -1.0 : 1.0);
    vec3 n;
    if(uProj!=1){
      n = tnormal(sampleAny(uTex, N)); n.xy = rot2(n.xy, -uRot); n = normalize(n);
    } else {
      // worked out in the projection's space (turned), and turned back into the object's at the end
      vec3 Nw = N; N = PN(N);
      vec2 a,b,c; triUVs(N,a,b,c); vec3 w = triW(N);
      vec3 s = sign(N); s = vec3(s.x==0.0?1.0:s.x, s.y==0.0?1.0:s.y, s.z==0.0?1.0:s.z);
      vec3 tx = tnormal(TX(uTex,a)); tx.xy = rot2(tx.xy,-uRot); tx.x *= s.x;
      vec3 ty = tnormal(TX(uTex,b)); ty.xy = rot2(ty.xy,-uRot); ty.x *= s.y;
      vec3 tz = tnormal(TX(uTex,c)); tz.xy = rot2(tz.xy,-uRot); tz.x *= -s.z;
      // whiteout blend each plane's normal into object space
      vec3 nx = vec3(tx.xy + N.zy, abs(tx.z)*N.x).zyx;
      vec3 ny = vec3(ty.xy + N.xz, abs(ty.z)*N.y).xzy;
      vec3 nz = vec3(tz.xy + N.xy, abs(tz.z)*N.z);
      vec3 wn = normalize(nx*w.x + ny*w.y + nz*w.z);
      if(uPXf==1) wn = transpose(uPR)*wn; N = Nw;
      n = normalize(vec3(dot(wn,T), dot(wn,B), dot(wn,N)));
    }
    gl_FragColor = vec4(n*0.5+0.5, 1.0);
    return;
  }
  vec4 t = sampleAny(uTex, N);
  if(uCh==0){
    vec3 c = t.rgb;
    if(uHasAO>0.5){ vec4 ao = sampleAny(uAO, N); float a = pick(ao); c *= mix(1.0, a, uAOAmt); }
    vec3 hsv = rgb2hsv(c); hsv.x = fract(hsv.x + uHue); hsv.y = clamp(hsv.y*uSat, 0.0, 1.0); c = hsv2rgb(hsv);
    c = (c - 0.5)*uContrast + 0.5 + uBright;
    c *= uTint;
    gl_FragColor = vec4(clamp(c,0.0,1.0), 1.0);
    return;
  }
  float v = pick(t);
  if(uInvert>0.5) v = 1.0-v;
  v = v*uMul + uAdd;
  gl_FragColor = vec4(vec3(clamp(v,0.0,1.0)), 1.0);
}`, {
  uTex: { value: null }, uAO: { value: null }, uCh: { value: 0 }, uSel: { value: 0 }, uProj: { value: 0 }, uPAxis: { value: 1 }, uCtr: { value: new THREE.Vector3() }, uPXf: { value: 0 }, uPR: { value: new THREE.Matrix3() }, uPC: { value: new THREE.Vector3() }, uHasAO: { value: 0 }, uAOAmt: { value: 0 },
  uScale: { value: 1 }, uScaleY: { value: 1 }, uRot: { value: 0 }, uSharp: { value: 4 }, uInvert: { value: 0 }, uMul: { value: 1 }, uAdd: { value: 0 }, uFlipY: { value: 0 }, uNStr: { value: 1 },
  uHue: { value: 0 }, uSat: { value: 1 }, uBright: { value: 0 }, uContrast: { value: 1 }, uWorld: { value: 0 }, uStoch: { value: 0 },
  uFl: { value: new THREE.Vector2() }, uOff: { value: new THREE.Vector2() }, uMin: { value: new THREE.Vector3() }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uSize: { value: 1 },
}, {}, VS_UV_T);

export const matPick = passMat(`uniform sampler2D uSrc; uniform vec2 uAt; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(uSrc, uAt).rgb, 1.0); }`,
  { uSrc: { value: null }, uAt: { value: new THREE.Vector2() } });

export const matDepth = new THREE.ShaderMaterial({
  vertexShader: `uniform mat4 uRefl; varying float vD; void main(){ vec4 mv = modelViewMatrix * (uRefl * vec4(position,1.0)); vD = -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform float uFar; varying float vD; void main(){ gl_FragColor = vec4(vD/uFar, 0.0, 0.0, 1.0); }`,
  uniforms: { uRefl: { value: new THREE.Matrix4() }, uFar: { value: 100 } }, side: THREE.DoubleSide,
});
hideInShader(matDepth);

// viewport inspection: raw channels, UV checker, UV overlap heat
export const matInspect = new THREE.ShaderMaterial({
  vertexShader: `varying vec2 vUv; varying vec3 vVN; varying vec3 vPos; void main(){ vUv = uv; vPos = position; vVN = normalize(normalMatrix*normal); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D uTex, uOverlap; uniform int uMode; uniform float uRes, uTarget; varying vec2 vUv; varying vec3 vVN; varying vec3 vPos;
  void main(){
    vec3 c;
    if(uMode==0) c = texture2D(uTex, vUv).rgb;
    else if(uMode==1) c = vec3(texture2D(uTex, vUv).r);
    else if(uMode==5){
      // texel density: texels per model unit here, against the model's average (blue: blurrier, green: even, red: sharper)
      float uvA = abs(dFdx(vUv).x*dFdy(vUv).y - dFdx(vUv).y*dFdy(vUv).x); float wA = length(cross(dFdx(vPos), dFdy(vPos)));
      float d = sqrt(uvA/max(wA,1e-12))*uRes; float r = clamp(log2(max(d,1e-6)/max(uTarget,1e-6)), -2.0, 2.0);
      c = r < 0.0 ? mix(vec3(0.35,0.78,0.42), vec3(0.2,0.42,0.95), -r*0.5) : mix(vec3(0.35,0.78,0.42), vec3(0.93,0.3,0.25), r*0.5);
      vec2 g = floor(vUv*32.0); c *= 0.9 + 0.1*mod(g.x+g.y, 2.0); }
    else if(uMode==3){ vec2 g = floor(vUv*16.0); float k = mod(g.x+g.y, 2.0); c = mix(vec3(0.16,0.17,0.2), vec3(0.82,0.83,0.86), k);
      if(vUv.x<0.0||vUv.x>1.0||vUv.y<0.0||vUv.y>1.0) c = vec3(0.95,0.2,0.85); }
    else { float o = texture2D(uOverlap, vUv).r; c = o>0.2 ? vec3(0.93,0.33,0.28) : vec3(0.33,0.66,0.45);
      if(vUv.x<0.0||vUv.x>1.0||vUv.y<0.0||vUv.y>1.0) c = vec3(0.95,0.2,0.85); }
    if(uMode>=3) c *= 0.62 + 0.38*abs(normalize(vVN).z);
    gl_FragColor = vec4(c,1.0);
  }`,
  uniforms: { uTex: { value: null }, uOverlap: { value: null }, uMode: { value: 0 }, uRes: { value: 1024 }, uTarget: { value: 100 } },
});
hideInShader(matInspect);

// 2D texture view
export const mat2D = new THREE.ShaderMaterial({
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
  fragmentShader: `uniform sampler2D uTex, uMask; uniform int uMode; uniform float uChecker, uPix, uGrid, uSeeBg, uHideTex; varying vec2 vUv;
  void main(){
    // pixel view: each texel drawn as a flat square, with the texel grid once a texel is big enough on screen
    vec2 sz = vec2(textureSize(uTex, 0)); vec2 tc = vUv*sz; vec2 uv = uPix > 0.5 ? (floor(tc) + 0.5)/sz : vUv;
    vec3 c = uMode==1 ? vec3(textureLod(uTex,uv,0.0).r) : textureLod(uTex,uv,0.0).rgb;
    if(uMode==3){ vec2 g = floor(vUv*16.0); c = mix(vec3(0.16,0.17,0.2), vec3(0.82,0.83,0.86), mod(g.x+g.y,2.0)); }
    float m = texture2D(uMask,vUv).r;
    // a chosen 2D background (drawn behind) shows through the empty space between islands, or everywhere when the
    // texture is hidden (UV Editing)
    vec3 o = uSeeBg > 0.5 ? c : mix(c*0.3+vec3(0.02), c, m);
    float alpha = uHideTex > 0.5 ? 0.0 : uSeeBg > 0.5 ? smoothstep(0.0, 1.0, m) : 1.0;
    if(uPix > 0.5 && uGrid > 0.5){
      vec2 fw = fwidth(tc); float px = 1.0/max(max(fw.x, fw.y), 1e-6);   // screen pixels per texel
      vec2 e = abs(fract(tc + 0.5) - 0.5)/max(fw, vec2(1e-6)); float line = 1.0 - clamp(min(e.x, e.y), 0.0, 1.0);
      float l = dot(o, vec3(0.333)); o = mix(o, l > 0.5 ? o*0.45 : o*0.6 + 0.3, line*smoothstep(3.5, 7.0, px)*0.8);
    }
    gl_FragColor = vec4(o, alpha);
  }`,
  transparent: true,
  uniforms: { uTex: { value: null }, uMask: { value: null }, uMode: { value: 0 }, uSeeBg: { value: 0 }, uHideTex: { value: 0 }, uChecker: { value: 0 }, uPix: { value: 0 }, uGrid: { value: 1 } }, depthTest: false,
});

// ---------------------------------------------------------------- decals
// Renders a decal into texture space: rgb = picture color, a = coverage.
// uProj 0 planar (box projection along the normal, optional occlusion), 1 wrap / text on a path (per-vertex
// surface coordinates in dcoord), 2 placed in the UV square (2D view).
export const matDecal = new THREE.ShaderMaterial({
  vertexShader: `attribute vec3 dcoord; attribute vec4 tangent; varying vec3 vPos; varying vec3 vNrm; varying vec4 vTan; varying vec2 vUv; varying vec2 vD; varying float vOk;
  void main(){ vPos = position; vNrm = normal; vTan = tangent; vUv = uv; vD = dcoord.xy; vOk = dcoord.z; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`,
  fragmentShader: `uniform int uProj; uniform vec3 uC, uT, uB, uN; uniform vec2 uHalf; uniform float uBiasD, uDepth, uCos, uOcc, uFar, uAng, uUseA, uFlipX, uFlipY, uOutCov;
  uniform float uSoft;   // 1 - hardness: how far in from the edges (and the ends of the depth) the decal fades out
  // a channel map drawn through the same placement: 1 its color, 2 a normal map turned into the mesh's tangent space
  uniform int uMapMode; uniform sampler2D uMapT; uniform float uFlipG; varying vec4 vTan;
  uniform sampler2D uOpaT; uniform float uHasOpa;   // an opacity map: cuts the shape
  uniform float uPre;   // the picture's colors are multiplied by its opacity already
  // the picture over the whole texel: 16 sharp looks averaged, colors weighted by their opacity. One look with the usual
  // smaller copies of a picture is softer, and takes in the color of see-through parts along every edge
  vec4 look(sampler2D t, vec2 uv, vec2 dx, vec2 dy){
    vec2 h = 0.5/vec2(textureSize(t, 0)); vec4 s = vec4(0.0);
    for(int i = 0; i < 16; i++){ vec2 o = (vec2(float(i & 3), float(i >> 2)) + 0.5)*0.25 - 0.5;
      vec4 c = textureGrad(t, clamp(uv + dx*o.x + dy*o.y, h, 1.0 - h), dx*0.25, dy*0.25); if(uPre < 0.5) c.rgb *= c.a; s += c; }
    return s.a > 0.0 ? vec4(s.rgb/s.a, s.a/16.0) : vec4(0.0);
  }
  uniform vec4 uCut;   // a mirrored decal stops at the mirror plane: xyz the plane's axis (0 = no cut), w the plane; uCutSide the side it keeps
  uniform float uCutSide;
  uniform vec4 uTurn;   // the picture turned inside its frame: cos, sin, the frame's width / height, and how much smaller it gets to fit
  uniform vec4 uUV; uniform mat4 uDV, uDP; uniform sampler2D uDepthT, uTex; uniform int uTileMode; uniform vec2 uTile; uniform float uGap, uStagger; varying vec3 vPos; varying vec3 vNrm; varying vec2 vUv; varying vec2 vD; varying float vOk;
  void main(){
    vec2 q; float fade = 1.0;
    if(uCutSide != 0.0 && (dot(vPos, uCut.xyz) - uCut.w)*uCutSide < 0.0) discard;
    if(uProj==2){ vec2 d = vUv - uUV.xy; float c = cos(uAng), s = sin(uAng); q = vec2(c*d.x + s*d.y, -s*d.x + c*d.y)/uUV.zw; }
    else if(uProj==1){ if(vOk < 0.999) discard; q = vD/uHalf; }
    else {
      vec3 d = vPos - uC; q = vec2(dot(d,uT), dot(d,uB))/uHalf; float z = dot(d,uN);
      if(abs(z) > uDepth) discard;
      if(uSoft > 0.0) fade *= smoothstep(0.0, uSoft, 1.0 - abs(z)/uDepth);
      fade = smoothstep(uCos, uCos + 0.2, dot(normalize(vNrm), uN));
      if(fade <= 0.0) discard;
      if(uOcc > 0.5){ vec4 mv = uDV*vec4(vPos,1.0); vec4 cl = uDP*mv; vec2 sc = cl.xy/cl.w*0.5+0.5;
        if(sc.x>=0.0 && sc.x<=1.0 && sc.y>=0.0 && sc.y<=1.0){ float dd = texture2D(uDepthT, sc).r; if(-mv.z/uFar > dd + uBiasD) discard; } }
    }
    if(abs(q.x) > 1.0 || abs(q.y) > 1.0) discard;
    if(uSoft > 0.0) fade *= smoothstep(0.0, uSoft, 1.0 - abs(q.x)) * smoothstep(0.0, uSoft, 1.0 - abs(q.y));
    if(uTurn.y != 0.0 || uTurn.x < 0.0){ vec2 k = vec2(q.x*uTurn.z, q.y); k = vec2(uTurn.x*k.x + uTurn.y*k.y, -uTurn.y*k.x + uTurn.x*k.y); q = vec2(k.x/uTurn.z, k.y)*uTurn.w; if(uTileMode == 0 && (abs(q.x) > 1.0 || abs(q.y) > 1.0)) discard; }
    vec2 tuv = q*0.5 + 0.5; if(uFlipX > 0.5) tuv.x = 1.0 - tuv.x; if(uFlipY > 0.5) tuv.y = 1.0 - tuv.y;
    vec4 t;
    if(uTileMode > 0){
      // tile / repeat: the picture repeats uTile times across the decal (mirrored every other tile in mode 2),
      // with a gap between tiles and every other row shifted (bricks, grilles)
      vec2 g = tuv*uTile; float row = floor(g.y); g.x += uStagger*mod(row, 2.0);
      vec2 cell = floor(g); vec2 f = fract(g);
      if(uTileMode == 2) f = mix(f, 1.0 - f, mod(cell, 2.0));
      if(uGap > 0.0){ f = (f - 0.5)/(1.0 - uGap) + 0.5; if(f.x < 0.0 || f.x > 1.0 || f.y < 0.0 || f.y > 1.0) discard; }
      vec2 dg = tuv*uTile/(1.0 - uGap);
      t = look(uTex, f, dFdx(dg), dFdy(dg));
    } else t = look(uTex, tuv, dFdx(tuv), dFdy(tuv));
    float a = (uUseA > 1.5 ? 1.0 : uUseA > 0.5 ? t.a : dot(t.rgb, vec3(0.3333))) * fade;   // 2: the whole box
    // where a channel map is read: the same spot of the decal (tiling with it)
    vec2 muv = tuv; if(uTileMode > 0){ vec2 g = tuv*uTile; g.x += uStagger*mod(floor(g.y), 2.0); muv = fract(g); }
    if(uHasOpa > 0.5){ vec4 o = texture2D(uOpaT, muv); a *= uHasOpa > 1.5 ? o.a : dot(o.rgb, vec3(0.2126, 0.7152, 0.0722)); }   // 2: the picture's transparency, 1: its brightness
    if(a <= 0.0) discard;
    if(uMapMode > 0){
      // the channel map at the same spot; the main picture (and the opacity map) give the shape
      vec4 m = texture2D(uMapT, muv);
      if(uMapMode == 1){ gl_FragColor = vec4(m.rgb, a); return; }
      vec3 nd = m.xyz*2.0 - 1.0; if(uFlipG > 0.5) nd.y = -nd.y; if(uFlipX > 0.5) nd.x = -nd.x; if(uFlipY > 0.5) nd.y = -nd.y; nd.xy = vec2(uTurn.x*nd.x - uTurn.y*nd.y, uTurn.y*nd.x + uTurn.x*nd.y);
      vec3 N = normalize(vNrm);
      vec3 T = vTan.xyz; float tl = length(T);
      T = tl > 1e-6 ? T/tl : normalize(abs(N.y) < 0.99 ? cross(vec3(0,1,0), N) : cross(vec3(1,0,0), N));
      T = normalize(T - N*dot(N, T)); vec3 B = cross(N, T)*(vTan.w < 0.0 ? -1.0 : 1.0);
      vec3 n;
      if(uProj == 2){ float c = cos(uAng), s = sin(uAng); n = vec3(c*nd.x - s*nd.y, s*nd.x + c*nd.y, nd.z); }   // 2D decal: its axes are the UV axes, turned
      else {
        // the decal's right and up laid onto the surface here, then the map's normal in mesh tangent space
        vec3 dT = uT - N*dot(N, uT); dT = length(dT) > 1e-6 ? normalize(dT) : T; vec3 dB = normalize(cross(N, dT)); if(dot(dB, uB) < 0.0) dB = -dB;
        vec3 w = normalize(nd.x*dT + nd.y*dB + nd.z*N);
        n = vec3(dot(w, T), dot(w, B), dot(w, N));
      }
      gl_FragColor = vec4(normalize(n)*0.5 + 0.5, a); return;
    }
    gl_FragColor = uOutCov > 0.5 ? vec4(a) : vec4(t.rgb, a);
  }`,
  uniforms: {
    uProj: { value: 0 }, uC: { value: new THREE.Vector3() }, uT: { value: new THREE.Vector3(1, 0, 0) }, uB: { value: new THREE.Vector3(0, 1, 0) }, uN: { value: new THREE.Vector3(0, 0, 1) },
    uHalf: { value: new THREE.Vector2(1, 1) }, uBiasD: { value: 0.004 }, uDepth: { value: 1 }, uCos: { value: 0.05 }, uOcc: { value: 0 }, uFar: { value: 1 }, uAng: { value: 0 }, uUseA: { value: 1 }, uFlipX: { value: 0 }, uFlipY: { value: 0 }, uOutCov: { value: 0 }, uSoft: { value: 0 },
    uPre: { value: 0 }, uMapMode: { value: 0 }, uMapT: { value: null }, uFlipG: { value: 0 }, uOpaT: { value: null }, uHasOpa: { value: 0 }, uCut: { value: new THREE.Vector4() }, uCutSide: { value: 0 }, uTurn: { value: new THREE.Vector4(1, 0, 1, 1) },
    uUV: { value: new THREE.Vector4(0.5, 0.5, 0.1, 0.1) }, uTileMode: { value: 0 }, uTile: { value: new THREE.Vector2(1, 1) }, uGap: { value: 0 }, uStagger: { value: 0 }, uDV: { value: new THREE.Matrix4() }, uDP: { value: new THREE.Matrix4() }, uDepthT: { value: null }, uTex: { value: null },
  },
  depthTest: false, depthWrite: false, side: THREE.DoubleSide,
});
/** Lay a rendered decal (rgb color, a coverage) over one channel of a layer. */
export const matDecalApply = passMat(`${GLSL_STROKE}
uniform sampler2D uOld, uD, uM; uniform vec4 uVal; uniform float uUseColor, uOpacity, uLo, uHi; uniform int uMapMode; varying vec2 vUv;
// uMapMode: 0 the channel's value, 1 the map's color (base color, normal), 2 the map's gray (roughness, metal…),
// 3 height: white raises by the channel's value, black stays flat, 4 the decal picture's brightness between uLo (dark)
// and uHi (light), 5 the same from the channel's own map, 6 one component of the map (uLo: 0 red, 1 green, 2 blue) plus uHi
void main(){ vec4 d = texture2D(uD, vUv); vec4 v = uUseColor > 0.5 ? vec4(d.rgb, 1.0) : uVal;
  if(uMapMode == 4){ float g = dot(d.a > 1e-4 ? d.rgb/d.a : d.rgb, vec3(0.2126, 0.7152, 0.0722)); v = vec4(vec3(mix(uLo, uHi, clamp(g, 0.0, 1.0))), 1.0); }
  else if(uMapMode > 0){ vec3 m = texture2D(uM, vUv).rgb; float g = dot(m, vec3(0.2126, 0.7152, 0.0722));
    v = uMapMode == 1 ? vec4(m, 1.0) : uMapMode == 2 ? vec4(vec3(g), 1.0) : uMapMode == 5 ? vec4(vec3(mix(uLo, uHi, g)), 1.0) : uMapMode == 6 ? vec4(vec3(clamp((uLo < 0.5 ? m.r : uLo < 1.5 ? m.g : m.b) + uHi, 0.0, 1.0)), 1.0) : vec4(vec3(0.5 + g*(uVal.r - 0.5)), 1.0); }
  gl_FragColor = applyStroke(texture2D(uOld, vUv), clamp(d.a*uOpacity, 0.0, 1.0), 0, v); }`,
{ uOld: { value: null }, uD: { value: null }, uM: { value: null }, uMapMode: { value: 0 }, uVal: { value: new THREE.Vector4() }, uUseColor: { value: 0 }, uOpacity: { value: 1 }, uLo: { value: 0 }, uHi: { value: 1 }, ...srcU() });
/** A decal's outline as relief: its coverage as a height, the slope in texture space giving a tangent-space normal
 *  (uStr: strength, negative sinks). Written as a normal map for the decal's normal channel. */
export const matDecalBump = passMat(`uniform sampler2D uD; uniform vec2 uTexel; uniform float uStr; varying vec2 vUv;
float hh(vec2 uv){ return texture2D(uD, uv).a; }
void main(){
  float gx = (hh(vUv + vec2(uTexel.x, 0.0)) - hh(vUv - vec2(uTexel.x, 0.0)))*0.5, gy = (hh(vUv + vec2(0.0, uTexel.y)) - hh(vUv - vec2(0.0, uTexel.y)))*0.5;
  vec3 n = normalize(vec3(-gx*uStr, -gy*uStr, 1.0)); gl_FragColor = vec4(n*0.5 + 0.5, 1.0);
}`, { uD: { value: null }, uTexel: { value: new THREE.Vector2() }, uStr: { value: 4 } });

// ---------------------------------------------------------------- geometry mask
export const GEO_MAX = 1024;
/** A layer's geometry mask as coverage: each triangle draws 1 if its part is on, 0 if hidden, with MAX blending,
 *  so a texel stays visible when any visible part uses it (parts that share UV space share their texels). */
export const matGeoCover = uvMat(`uniform sampler2D uFlags; varying float vPart;
void main(){ float on = texture2D(uFlags, vec2((floor(vPart+0.5)+0.5)/${GEO_MAX}.0, 0.5)).r; gl_FragColor = vec4(on, on, on, 1.0); }`,
{ uFlags: { value: null } }, { blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor }, VS_UV_P);

// ---------------------------------------------------------------- projection (stencil), smudge
/** The projection image as the camera sees it, laid into texture space: each texel looks up where it lands on screen
 *  and reads the image placed there (rgb color, a = inside the image). */
export const matStencilUV = uvMat(`uniform sampler2D uImg; uniform vec2 uCenter; uniform float uScale, uRot, uAspV, uAspI, uFlipY; varying vec4 vClip;
void main(){
  if(vClip.w <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec2 s = (vClip.xy/vClip.w)*0.5+0.5;
  vec2 d = s - uCenter; d.x *= uAspV;
  float c = cos(-uRot), sn = sin(-uRot); d = vec2(c*d.x - sn*d.y, sn*d.x + c*d.y);
  d /= uScale; d.x /= uAspI; vec2 q = d + 0.5;
  if(q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0) { gl_FragColor = vec4(0.0); return; }
  if(uFlipY > 0.5) q.y = 1.0 - q.y;
  gl_FragColor = texture2D(uImg, q);
}`, { uImg: { value: null }, uCenter: { value: new THREE.Vector2(0.5, 0.5) }, uScale: { value: 0.6 }, uRot: { value: 0 }, uAspV: { value: 1 }, uAspI: { value: 1 }, uFlipY: { value: 0 }, uMVP: { value: new THREE.Matrix4() } },
{}, `uniform mat4 uMVP; varying vec4 vClip; void main(){ vClip = uMVP*vec4(position,1.0); gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`);

/** Smudge: under the brush, pull the layer along the stroke (read it from where the brush came from). */
export const matSmudge = passMat(`uniform sampler2D uOld, uStroke, uGeoT; uniform vec2 uD; uniform float uStr, uHasGeo; varying vec2 vUv;
void main(){
  float k = clamp(texture2D(uStroke, vUv).r, 0.0, 1.0)*uStr; if(uHasGeo>0.5) k *= texture2D(uGeoT, vUv).r;
  vec4 o = texture2D(uOld, vUv), s = texture2D(uOld, vUv - uD);
  gl_FragColor = mix(o, s, k);
}`, { uOld: { value: null }, uStroke: { value: null }, uGeoT: { value: null }, uD: { value: new THREE.Vector2() }, uStr: { value: 0.5 }, uHasGeo: { value: 0 } });

// ---------------------------------------------------------------- layer content effects (filters on a layer's own paint / fill)
// uKind: 0 hue/sat/lightness (color), 1 levels, 2 blur (one direction), 3 sharpen, 4 warp, 5 invert, 6 brightness/contrast
// Content with coverage (paint layers) is filtered premultiplied so empty texels do not bleed in.
export const matCfx = passMat(`${GLSL_NOISE}
uniform sampler2D uSrc, uSrc2; uniform int uKind; uniform vec4 uP, uQ; uniform vec2 uTexel, uDir; uniform float uColor; varying vec2 vUv;
float lumOf(vec2 uv){ return dot(texture2D(uSrc, uv).rgb, vec3(0.2126, 0.7152, 0.0722)); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 rgb2hsv2(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); float e=1e-10; return vec3(abs(q.z+(q.w-q.y)/(6.*d+e)),d/(q.x+e),q.x); }
vec3 hsv2rgb2(vec3 c){ vec4 K=vec4(1.,2./3.,1./3.,3.); vec3 p=abs(fract(c.xxx+K.xyz)*6.-K.www); return c.z*mix(K.xxx,clamp(p-K.xxx,0.,1.),c.y); }
vec4 pm(vec2 uv){ vec4 t = texture2D(uSrc, uv); return vec4(t.rgb*t.a, t.a); }
vec4 unpm(vec4 t){ return t.a > 1e-5 ? vec4(t.rgb/t.a, t.a) : vec4(0.0); }
void main(){
  vec4 o = texture2D(uSrc, vUv);
  if(uKind==0){ vec3 h = rgb2hsv2(o.rgb); h.x = fract(h.x + uP.x); h.y = clamp(h.y*uP.y, 0.0, 1.0); vec3 c = hsv2rgb2(h); c = uP.z >= 0.0 ? mix(c, vec3(1.0), uP.z) : c*(1.0+uP.z); gl_FragColor = vec4(c, o.a); return; }
  if(uKind==1){
    vec3 v = clamp((o.rgb-uP.x)/max(uP.y-uP.x,1e-4), 0.0, 1.0); v = pow(v, vec3(1.0/max(uP.z,1e-3))); vec3 r = mix(vec3(uQ.x), vec3(uQ.y), v);
    // one color component only (R, G or B), the others stay as they were
    if (uQ.z > 0.5) { vec3 k = uQ.z < 1.5 ? vec3(1.0,0.0,0.0) : uQ.z < 2.5 ? vec3(0.0,1.0,0.0) : vec3(0.0,0.0,1.0); r = mix(o.rgb, r, k); }
    gl_FragColor = vec4(r, o.a); return; }
  if(uKind==2){
    float r = uP.x; float sigma = max(r*0.5, 0.5); vec4 acc = vec4(0.0); float w = 0.0;
    for(int i=-16;i<=16;i++){ float x = float(i)*r/16.0; float k = exp(-0.5*x*x/(sigma*sigma)); acc += pm(vUv + uDir*x)*k; w += k; }
    gl_FragColor = unpm(acc/w); return; }
  if(uKind==3){
    vec2 d = uTexel*uP.y; vec4 a = (pm(vUv+vec2(d.x,0.0))+pm(vUv-vec2(d.x,0.0))+pm(vUv+vec2(0.0,d.y))+pm(vUv-vec2(0.0,d.y)))*0.25;
    vec4 c = pm(vUv); vec4 s = c + (c-a)*uP.x*2.0; s.a = c.a; gl_FragColor = unpm(clamp(s, 0.0, 1.0)); return; }
  if(uKind==4){
    vec3 q = vec3(vUv*uP.y, uP.z*3.1);
    vec2 off = vec2(fbm(q), fbm(q + vec3(5.2, 1.3, 2.7))) - 0.5;
    gl_FragColor = texture2D(uSrc, vUv + off*uP.x); return; }
  if(uKind==5){ gl_FragColor = vec4(mix(o.rgb, 1.0-o.rgb, uP.x), o.a); return; }
  if(uKind==7){ float l = dot(o.rgb, vec3(0.2126, 0.7152, 0.0722)); gl_FragColor = vec4(mix(o.rgb, l*uQ.rgb, uP.x), o.a); return; }
  // high pass: the picture minus its blur (uSrc is the blur, uSrc2 the original), around middle gray
  if(uKind==8){ vec4 a = texture2D(uSrc2, vUv); vec3 hp = clamp(0.5 + (a.rgb - o.rgb)*uP.x, 0.0, 1.0); gl_FragColor = vec4(uP.y > 0.5 ? vec3(dot(hp, vec3(0.3333))) : hp, a.a); return; }
  // posterize: this many steps
  if(uKind==9){ float n = max(2.0, uP.x); gl_FragColor = vec4(floor(o.rgb*(n-1.0)+0.5)/(n-1.0), o.a); return; }
  // edge detect (Sobel on brightness)
  if(uKind==10){ vec2 d = uTexel*uP.y;
    float tl=lumOf(vUv+vec2(-d.x,d.y)), t=lumOf(vUv+vec2(0.0,d.y)), tr=lumOf(vUv+d), l=lumOf(vUv-vec2(d.x,0.0)), r=lumOf(vUv+vec2(d.x,0.0)), bl=lumOf(vUv-d), b=lumOf(vUv-vec2(0.0,d.y)), br=lumOf(vUv+vec2(d.x,-d.y));
    float gx = (tr+2.0*r+br)-(tl+2.0*l+bl), gy = (tl+2.0*t+tr)-(bl+2.0*b+br); float e = clamp(length(vec2(gx,gy))*uP.x, 0.0, 1.0);
    gl_FragColor = vec4(vec3(uP.z > 0.5 ? 1.0 - e : e), o.a); return; }
  // emboss: lit from an angle, around middle gray
  if(uKind==11){ vec2 dir = vec2(cos(uP.y), sin(uP.y))*uTexel*uP.z; float e = 0.5 + (lumOf(vUv+dir) - lumOf(vUv-dir))*uP.x*4.0; gl_FragColor = vec4(vec3(clamp(e, 0.0, 1.0)), o.a); return; }
  // grain: random speckle added on top
  if(uKind==12){ float n = hash12(floor(vUv/uTexel/max(1.0,uP.y)) + uP.z*17.0) - 0.5; vec3 c = uP.w > 0.5 ? o.rgb + vec3(hash12(floor(vUv/uTexel/max(1.0,uP.y))+uP.z*17.0+3.1)-0.5, n, hash12(floor(vUv/uTexel/max(1.0,uP.y))+uP.z*17.0+7.7)-0.5)*uP.x : o.rgb + n*uP.x; gl_FragColor = vec4(clamp(c, 0.0, 1.0), o.a); return; }
  // threshold: black or white by brightness
  if(uKind==13){ float l = dot(o.rgb, vec3(0.2126, 0.7152, 0.0722)); float v = smoothstep(uP.x - uP.y*0.5 - 1e-4, uP.x + uP.y*0.5 + 1e-4, l); gl_FragColor = vec4(vec3(v), o.a); return; }
  // pixelate: blocks of this many pixels
  if(uKind==14){ vec2 cell = uTexel*max(1.0, uP.x); gl_FragColor = texture2D(uSrc, (floor(vUv/cell)+0.5)*cell); return; }
  // bevel: uSrc is the shape blurred by the bevel distance, uSrc2 the shape. Inside the shape the blur rises from ~0.5
  // at the edge to 1 a distance in, which makes the slope; outwards it falls from 0.5 to 0.
  if(uKind==15){ vec4 a = texture2D(uSrc2, vUv); vec3 b = o.rgb;
    vec3 r = uP.y > 0.5 ? max(a.rgb, clamp(b*2.0, 0.0, 1.0)) : min(a.rgb, clamp(b*2.0 - 1.0, 0.0, 1.0));
    r = mix(r, sqrt(r*(2.0 - r)), uP.x);     // linear slope, or rounded like a fillet
    gl_FragColor = vec4(r, a.a); return; }
  // stylization (Kuwahara): each pixel takes the mean of the calmest of the four squares around it, which flattens
  // texture into painterly strokes while edges stay sharp
  if(uKind==16){ vec2 d = uTexel*max(uP.x, 1.0)/3.0; vec3 m[4]; vec3 s[4];
    for(int k=0;k<4;k++){ m[k] = vec3(0.0); s[k] = vec3(0.0); }
    for(int j=0;j<=3;j++) for(int i=0;i<=3;i++){
      vec3 c0 = texture2D(uSrc, vUv + vec2(-float(i), -float(j))*d).rgb; m[0] += c0; s[0] += c0*c0;
      vec3 c1 = texture2D(uSrc, vUv + vec2( float(i), -float(j))*d).rgb; m[1] += c1; s[1] += c1*c1;
      vec3 c2 = texture2D(uSrc, vUv + vec2(-float(i),  float(j))*d).rgb; m[2] += c2; s[2] += c2*c2;
      vec3 c3 = texture2D(uSrc, vUv + vec2( float(i),  float(j))*d).rgb; m[3] += c3; s[3] += c3*c3; }
    vec3 best = o.rgb; float bv = 1e9;
    for(int k=0;k<4;k++){ vec3 mu = m[k]/16.0; vec3 var = abs(s[k]/16.0 - mu*mu); float v = var.r + var.g + var.b; if(v < bv){ bv = v; best = mu; } }
    if(uP.y > 1.5){ float n = uP.y; best = floor(best*(n-1.0)+0.5)/(n-1.0); }   // fewer tones, like a poster
    gl_FragColor = vec4(mix(o.rgb, best, uP.z), o.a); return; }
  // transform: move, turn and scale the picture around the center; tiled, or nothing outside the square
  if(uKind==17){ vec2 q = vUv - 0.5 - uP.xy; float cs = cos(uP.z), sn = sin(uP.z); q = vec2(cs*q.x + sn*q.y, -sn*q.x + cs*q.y)/max(uP.w, 1e-3) + 0.5;
    if(uQ.x > 0.5) q = fract(q); else if(any(lessThan(q, vec2(0.0))) || any(greaterThan(q, vec2(1.0)))){ gl_FragColor = vec4(vec3(uQ.y), o.a); return; }
    gl_FragColor = texture2D(uSrc, q); return; }
  vec3 c = (o.rgb - 0.5)*uP.y + 0.5 + uP.x; gl_FragColor = vec4(clamp(c, 0.0, 1.0), o.a);
}`, { uSrc: { value: null }, uSrc2: { value: null }, uKind: { value: 0 }, uP: { value: new THREE.Vector4() }, uQ: { value: new THREE.Vector4(0, 1, 0, 0) }, uTexel: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2() }, uColor: { value: 1 } });
