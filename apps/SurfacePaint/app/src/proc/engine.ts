// Procedural materials: small node graphs evaluated on the GPU (like Substance's .sbsar materials, but our own).
// A material builds a graph from its settings (noises, cells, bricks, weaves, warps, blurs, levels, blends, gradient
// maps…); the graph runs pass by pass at whatever size is asked for and gives seamless tiles for each channel: base
// color, roughness, metal, height, normal and occlusion. Everything is measured in the tile (0–1), never in pixels,
// so 512 and 4K look the same, just sharper.
//
// The tiles are handed to fill layers as textures with "pmat:" urls (see ../core/textures), so all projections,
// tiling, adjustments and exports work on them like on image maps.
import * as THREE from 'three';
import { runTileFx, type TileFx } from '../gl/tilefx';
import { makeRT, pass, readRT, RT, HF, FLOAT_OK, renderer } from '../gl/gpu';
import { passMat } from '../gl/shaders';

// ---------------------------------------------------------------- shared GLSL
const LIB = /* glsl */`
uniform float uSeed;
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*.1031 + uSeed*0.0137); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y)*p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973) + uSeed*0.0213); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz)*p3.zy); }
// gradient noise that repeats every 'per' cells
float gnoise(vec2 p, vec2 per){
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f*f*f*(f*(f*6.0-15.0)+10.0);
  vec2 a = hash22(mod(i, per))*2.0-1.0, b = hash22(mod(i+vec2(1,0), per))*2.0-1.0, c = hash22(mod(i+vec2(0,1), per))*2.0-1.0, d = hash22(mod(i+vec2(1,1), per))*2.0-1.0;
  return mix(mix(dot(a,f), dot(b,f-vec2(1,0)), u.x), mix(dot(c,f-vec2(0,1)), dot(d,f-vec2(1,1)), u.x), u.y);
}
float fbm(vec2 uv, vec2 per, int oct, float gain){
  float s = 0.0, a = 1.0, n = 0.0;
  for(int i = 0; i < 10; i++){ if(i >= oct) break; s += a*gnoise(uv*per, per); n += a; a *= gain; per *= 2.0; }
  return clamp(0.5 + s/n*1.1, 0.0, 1.0);
}
// cells repeating every 'per': x nearest distance, y second minus nearest (edges), z the cell's random value
vec3 cells(vec2 uv, vec2 per, float jit){
  vec2 p = uv*per; vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0; vec2 id = vec2(0.0);
  for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){
    vec2 g = vec2(float(x), float(y)); vec2 c = mod(i + g, per); vec2 o = mix(vec2(0.5), hash22(c), jit); vec2 r = g + o - f; float d = dot(r, r);
    if(d < d1){ d2 = d1; d1 = d; id = c; } else if(d < d2) d2 = d;
  }
  d1 = sqrt(d1); d2 = sqrt(d2); return vec3(d1, d2 - d1, hash12(id + 7.0));
}
float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// every blend mode (index = BLENDS in stack.ts; a is the background, b the foreground)
vec3 bl_hsv(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-10)),d/(q.x+1e-10),q.x); }
vec3 bl_rgb(vec3 c){ vec3 p=abs(fract(c.xxx+vec3(1.,2./3.,1./3.))*6.-3.); return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y); }
vec3 bl_dodge(vec3 a, vec3 b){ return a/max(1.0 - b, vec3(1e-3)); }
vec3 bl_burn(vec3 a, vec3 b){ return 1.0 - (1.0 - a)/max(b, vec3(1e-3)); }
vec3 blendMode(vec3 a, vec3 b, float mf){
  int m = int(mf + 0.5);
  if(m == 0 || m == 27) return b;
  if(m == 1) return a*b; if(m == 2) return a + b; if(m == 3) return a - b; if(m == 4) return max(a, b); if(m == 5) return min(a, b);
  if(m == 6) return mix(2.0*a*b, 1.0 - 2.0*(1.0-a)*(1.0-b), step(0.5, a));
  if(m == 7) return 1.0 - (1.0-a)*(1.0-b); if(m == 8) return abs(a - b); if(m == 9) return a/max(b, vec3(1e-3));
  if(m == 10) return bl_dodge(a, b); if(m == 11) return bl_burn(a, b);
  if(m == 12) return mix(a - (1.0 - 2.0*b)*a*(1.0 - a), a + (2.0*b - 1.0)*(sqrt(max(a, 0.0)) - a), step(0.5, b));
  if(m == 13) return a + 2.0*b - 1.0;                                   // linear light
  if(m == 14) return b/max(a, vec3(1e-3));                              // inverse divide
  if(m == 15) return b - a;                                             // inverse subtract
  if(m == 16) return a + b - 2.0*a*b;                                   // exclusion
  if(m == 17) return a + b - 0.5;                                       // add / sub (signed addition)
  if(m == 18) return a + b - 1.0;                                       // linear burn
  if(m == 19) return mix(2.0*a*b, 1.0 - 2.0*(1.0-a)*(1.0-b), step(0.5, b)); // hard light
  if(m == 20) return mix(bl_burn(a, 2.0*b), bl_dodge(a, 2.0*b - 1.0), step(0.5, b)); // vivid light
  if(m == 21) return mix(min(a, 2.0*b), max(a, 2.0*b - 1.0), step(0.5, b));          // pin light
  if(m == 22) return step(1.0, a + b);                                  // hard mix
  if(m >= 23 && m <= 26){ vec3 ha = bl_hsv(clamp(a, 0.0, 1.0)), hb = bl_hsv(clamp(b, 0.0, 1.0));
    if(m == 23) return bl_rgb(vec3(hb.x, ha.y, ha.z));                  // tint (hue)
    if(m == 24) return bl_rgb(vec3(ha.x, hb.y, ha.z));                  // saturation
    if(m == 25) return bl_rgb(vec3(hb.x, hb.y, ha.z));                  // color
    return bl_rgb(vec3(ha.x, ha.y, hb.z)); }                            // value
  if(m == 28) return a;                                                 // disable
  if(m >= 29 && m <= 31){ vec3 n1 = a*2.0 - 1.0, n2 = b*2.0 - 1.0; vec3 r;
    if(m == 29) r = normalize(vec3(n1.xy + n2.xy, n1.z*n2.z));          // normal map combine (whiteout)
    else { vec3 t = (m == 30 ? n1 : n2) + vec3(0.0, 0.0, 1.0), u = (m == 30 ? n2 : n1)*vec3(-1.0, -1.0, 1.0); r = normalize(t*dot(t, u)/t.z - u); } // detail / inverse detail (RNM)
    return r*0.5 + 0.5; }
  if(m == 32) return lum(a) < lum(b) ? a : b;                           // darker color
  if(m == 33) return lum(a) > lum(b) ? a : b;                           // lighter color
  if(m == 34) return (a + b)*0.5;                                       // average
  if(m == 35) return a + b*lum(b);                                      // glow-ish: add weighted by brightness
  if(m == 36) return mix(a, 1.0 - a, b);                                // negation by foreground
  if(m == 37) return 1.0 - abs(1.0 - a - b);                            // negation
  if(m == 38) return clamp(a*a/max(1.0 - b, vec3(1e-3)), 0.0, 1.0);   // reflect
  if(m == 39) return clamp(b*b/max(1.0 - a, vec3(1e-3)), 0.0, 1.0);   // glow
  return b;
}
`;
const op = (body: string, uni: Record<string, any> = {}) => passMat(`${LIB}\nvarying vec2 vUv;\n${body}`, { uSeed: { value: 0 }, ...uni });
const T = () => ({ value: null as THREE.Texture | null });
const V = (v = 0) => ({ value: v });
const V2 = () => ({ value: new THREE.Vector2() });

// the Tile generator's built-in shapes over a box (-1..1), also used by Shape splatter; s is "Pattern specific"
const SHAPE_GLSL = /* glsl */`
    float shape(float k, vec2 q, float s){
      float r = length(q), m = max(abs(q.x), abs(q.y)); float soft = max(0.002, s);
      if(m > 1.0) return 0.0;
      if(k < 1.5) return clamp((1.0 - m)/soft, 0.0, 1.0);                                             // 1 square (specific: bevel)
      if(k < 2.5) return clamp((1.0 - r)/soft, 0.0, 1.0);                                             // 2 disc
      if(k < 3.5) return max(0.0, 1.0 - r*r);                                                         // 3 paraboloid
      if(k < 4.5) return r < 1.0 ? pow(0.5 + 0.5*cos(3.14159265*r), 1.0 + s*3.0) : 0.0;             // 4 bell
      if(k < 5.5) return r < 1.0 ? exp(-r*r*(3.0 + s*12.0)) : 0.0;                                    // 5 gaussian
      if(k < 6.5) return pow(max(0.0, 1.0 - r), 2.0 + s*6.0);                                         // 6 thorn
      if(k < 7.5) return 1.0 - m;                                                                     // 7 pyramid
      if(k < 8.5) return clamp((1.0 - m)/(0.04 + s*0.6), 0.0, 1.0);                                   // 8 brick (bevelled box)
      if(k < 9.5) return pow(q.x*0.5 + 0.5, 1.0 + s*4.0);                                             // 9 gradation
      if(k < 10.5) return 0.5 + 0.5*cos(3.14159265*q.x*(1.0 + floor(s*9.0)));                         // 10 waves
      if(k < 11.5) return 0.5 + 0.5*cos(3.14159265*q.y);                                              // 11 half bell (a ridge)
      if(k < 12.5) return pow(1.0 - abs(q.y), 1.5 + s*4.0);                                           // 12 ridged bell (sharp ridge)
      if(k < 13.5){ float a = clamp((1.0 - r)/0.03, 0.0, 1.0); float b = clamp((0.92 - length(q - vec2(0.0, 0.25 + s*0.6)))/0.03, 0.0, 1.0); return a*(1.0 - b); }   // 13 crescent
      if(k < 14.5){ float L = 0.15 + s*0.6, R = 1.0 - L; float d = length(vec2(max(abs(q.x) - L, 0.0), q.y)); return clamp((R - d)/0.03, 0.0, 1.0); }   // 14 capsule
      return max(0.0, 1.0 - r);                                                                       // 15 cone
    }
`;
const OPS: Record<string, THREE.ShaderMaterial> = {
  noise: op(`uniform vec2 uPer; uniform float uOct, uGain; void main(){ float v = fbm(vUv, uPer, int(uOct), uGain); gl_FragColor = vec4(vec3(v), 1.0); }`, { uPer: V2(), uOct: V(5), uGain: V(0.5) }),
  cells: op(`uniform vec2 uPer; uniform float uJit; void main(){ vec3 c = cells(vUv, uPer, uJit); gl_FragColor = vec4(c, 1.0); }`, { uPer: V2(), uJit: V(1) }),
  // bricks / tiles: R the raised face (bevelled), G a random value per brick, B the mortar, A distance to the edge
  bricks: op(`uniform float uRows, uCols, uOff, uMortar, uBevel, uJitOff;
    void main(){
      float row = floor(vUv.y*uRows); float sh = mod(row, 2.0)*uOff + hash12(vec2(row, 3.1))*uJitOff;
      vec2 p = vec2(vUv.x*uCols + sh, vUv.y*uRows); vec2 cell = floor(p); vec2 f = fract(p);
      float d = min(min(f.x, 1.0-f.x)/uCols, min(f.y, 1.0-f.y)/uRows);
      float m = uMortar*0.5; float face = smoothstep(m, m + uBevel + 1e-5, d);
      gl_FragColor = vec4(face, hash12(vec2(mod(cell.x, uCols), mod(cell.y, uRows)) + 1.7), 1.0 - step(m, d), d);
    }`, { uRows: V(8), uCols: V(4), uOff: V(0.5), uMortar: V(0.01), uBevel: V(0.01), uJitOff: V(0) }),
  // over-under weave: R height of the threads, G which way the thread under the point runs
  weave: op(`uniform float uCount, uWidth;
    void main(){
      vec2 p = vUv*uCount; vec2 c = floor(p); vec2 f = fract(p); float k = mod(c.x + c.y, 2.0);
      float across = k < 0.5 ? f.y : f.x; float along = k < 0.5 ? f.x : f.y;
      float prof = smoothstep(0.0, 1.0, 1.0 - abs(across - 0.5)*2.0/uWidth);
      float h = prof*(0.55 + 0.45*sin(3.14159*along));
      gl_FragColor = vec4(h, k, prof, 1.0);
    }`, { uCount: V(32), uWidth: V(0.9) }),
  // fine scratches: R strength
  scratches: op(`uniform float uCount, uLen, uWidth, uAngle, uSpread;
    void main(){
      float v = 0.0;
      for(int i = 0; i < 96; i++){
        if(float(i) >= uCount) break;
        vec2 r = hash22(vec2(float(i), 1.3)); vec2 r2 = hash22(vec2(float(i), 9.7));
        float a = uAngle + (r2.x - 0.5)*uSpread; vec2 dir = vec2(cos(a), sin(a));
        vec2 q = vUv - r; q -= floor(q + 0.5);
        float l = uLen*(0.4 + 0.6*r2.y); float t = clamp(dot(q, dir), -l, l); float d = length(q - dir*t);
        float fade = 1.0 - abs(t)/l;
        v = max(v, smoothstep(uWidth, 0.0, d)*fade*(0.5 + 0.5*r.x));
      }
      gl_FragColor = vec4(vec3(v), 1.0);
    }`, { uCount: V(40), uLen: V(0.15), uWidth: V(0.002), uAngle: V(0.3), uSpread: V(0.6) }),
  // domes on a grid (rivets, studs); uRot turns every other one (diamond plate) and uStretch makes them long
  dots: op(`uniform float uCount, uRadius, uStretch, uRot, uStagger;
    void main(){
      vec2 p = vUv*uCount; float row = floor(p.y); p.x += mod(row, 2.0)*uStagger; vec2 c = floor(p); vec2 f = fract(p) - 0.5;
      float a = uRot*(mod(c.x + c.y, 2.0)*2.0 - 1.0); vec2 q = vec2(cos(a)*f.x + sin(a)*f.y, -sin(a)*f.x + cos(a)*f.y);
      q.x /= uStretch; float d = length(q)/uRadius; float h = sqrt(max(0.0, 1.0 - d*d));
      gl_FragColor = vec4(h, hash12(mod(c, vec2(uCount))), 0.0, 1.0);
    }`, { uCount: V(8), uRadius: V(0.3), uStretch: V(1), uRot: V(0), uStagger: V(0) }),
  // linear stripes along y repeating uCount times (wood rings once warped)
  stripes: op(`uniform float uCount; uniform sampler2D uA; uniform float uHasA, uAmt;
    void main(){ float w = uHasA > 0.5 ? (texture2D(uA, vUv).r - 0.5)*uAmt : 0.0; float v = 0.5 + 0.5*sin((vUv.y + w)*uCount*6.2831853); gl_FragColor = vec4(vec3(v), 1.0); }`, { uCount: V(8), uA: T(), uHasA: V(0), uAmt: V(0) }),
  checker: op(`uniform float uCount; void main(){ vec2 c = floor(vUv*uCount); float v = mod(c.x + c.y, 2.0); gl_FragColor = vec4(vec3(v), 1.0); }`, { uCount: V(8) }),
  constant: op(`uniform vec4 uC; void main(){ gl_FragColor = uC; }`, { uC: { value: new THREE.Vector4() } }),
  warp: op(`uniform sampler2D uA, uB; uniform float uAmt;
    void main(){ vec2 o = vec2(texture2D(uB, vUv).r - 0.5, texture2D(uB, vUv + vec2(0.371, 0.137)).r - 0.5)*uAmt; gl_FragColor = texture2D(uA, vUv + o); }`, { uA: T(), uB: T(), uAmt: V(0.05) }),
  // one direction of a gaussian blur (radius in tile units)
  blur: op(`uniform sampler2D uA; uniform vec2 uDir; uniform float uR;
    void main(){ vec4 s = vec4(0.0); float n = 0.0; for(int i = -12; i <= 12; i++){ float x = float(i)/12.0; float w = exp(-x*x*3.0); s += texture2D(uA, vUv + uDir*x*uR)*w; n += w; } gl_FragColor = s/n; }`, { uA: T(), uDir: V2(), uR: V(0.01) }),
  // some channels turned over (uM: 1 per channel to invert): a DirectX normal's green, glossiness to roughness
  chinv: op(`uniform sampler2D uA; uniform vec3 uM; void main(){ vec4 t = texture2D(uA, vUv); gl_FragColor = vec4(mix(t.rgb, 1.0 - t.rgb, uM), t.a); }`, { uA: { value: null }, uM: { value: new THREE.Vector3() } }),
  levels: op(`uniform sampler2D uA; uniform float uLo, uHi, uGamma, uInv, uCh;
    void main(){ vec4 t = texture2D(uA, vUv); float v = uCh < 0.5 ? t.r : uCh < 1.5 ? t.g : uCh < 2.5 ? t.b : uCh < 3.5 ? t.a : lum(t.rgb);
      v = clamp((v - uLo)/max(uHi - uLo, 1e-5), 0.0, 1.0); v = pow(v, uGamma); if(uInv > 0.5) v = 1.0 - v; gl_FragColor = vec4(vec3(v), 1.0); }`, { uA: T(), uLo: V(0), uHi: V(1), uGamma: V(1), uInv: V(0), uCh: V(0) }),
  blend: op(`uniform sampler2D uA, uB, uM; uniform float uHasM, uAmt, uMode;
    void main(){ vec4 a = texture2D(uA, vUv), b = texture2D(uB, vUv); float k = uAmt*(uHasM > 0.5 ? texture2D(uM, vUv).r : 1.0);
      vec4 r = vec4(blendMode(a.rgb, b.rgb, uMode), 1.0);
      gl_FragColor = vec4(clamp(mix(a, r, k).rgb, 0.0, 1.0), 1.0); }`, { uA: T(), uB: T(), uM: T(), uHasM: V(0), uAmt: V(1), uMode: V(0) }),
  // gray → color through up to 6 stops (sRGB colors, positions 0–1)
  gradmap: op(`uniform sampler2D uA; uniform vec4 uS[16]; uniform float uN, uSm;
    void main(){ float v = texture2D(uA, vUv).r; vec3 c = uS[0].rgb;
      for(int i = 1; i < 16; i++){ if(float(i) >= uN) break; float t = clamp((v - uS[i-1].a)/max(uS[i].a - uS[i-1].a, 1e-5), 0.0, 1.0); t = mix(t, t*t*(3.0-2.0*t), uSm); if(v >= uS[i-1].a) c = mix(uS[i-1].rgb, uS[i].rgb, t); }
      gl_FragColor = vec4(c, 1.0); }`, { uA: T(), uS: { value: Array.from({ length: 16 }, () => new THREE.Vector4()) }, uN: V(2), uSm: V(0) }),
  // color variation: hue / saturation / value shifted by a gray map (0.5: none)
  hsv: op(`uniform sampler2D uA, uB; uniform vec3 uAmt;
    vec3 rgb2hsv(vec3 c){ vec4 K=vec4(0.,-1./3.,2./3.,-1.); vec4 p=mix(vec4(c.bg,K.wz),vec4(c.gb,K.xy),step(c.b,c.g)); vec4 q=mix(vec4(p.xyw,c.r),vec4(c.r,p.yzx),step(p.x,c.r)); float d=q.x-min(q.w,q.y); return vec3(abs(q.z+(q.w-q.y)/(6.*d+1e-10)),d/(q.x+1e-10),q.x); }
    vec3 hsv2rgb(vec3 c){ vec3 p=abs(fract(c.xxx+vec3(1.,2./3.,1./3.))*6.-3.); return c.z*mix(vec3(1.),clamp(p-1.,0.,1.),c.y); }
    void main(){ vec3 c = texture2D(uA, vUv).rgb; float v = texture2D(uB, vUv).r - 0.5; vec3 h = rgb2hsv(c);
      h.x = fract(h.x + v*uAmt.x); h.y = clamp(h.y*(1.0 + v*uAmt.y*2.0), 0.0, 1.0); h.z = clamp(h.z*(1.0 + v*uAmt.z*2.0), 0.0, 1.0); gl_FragColor = vec4(hsv2rgb(h), 1.0); }`, { uA: T(), uB: T(), uAmt: { value: new THREE.Vector3() } }),
  // blur along the slope of another map (runs, drips, eroded edges)
  slope: op(`uniform sampler2D uA, uB; uniform float uAmt, uTx;
    void main(){ vec2 p = vUv; vec4 s = vec4(0.0);
      for(int i = 0; i < 12; i++){ float hx = texture2D(uB, p + vec2(uTx, 0.0)).r - texture2D(uB, p - vec2(uTx, 0.0)).r; float hy = texture2D(uB, p + vec2(0.0, uTx)).r - texture2D(uB, p - vec2(0.0, uTx)).r;
        vec2 g = vec2(hx, hy); float l = length(g); if(l > 1e-6) p -= g/l*uAmt/12.0; s += texture2D(uA, p); }
      gl_FragColor = s/12.0; }`, { uA: T(), uB: T(), uAmt: V(0.02), uTx: V(0.002) }),
  // tangent-space normal (OpenGL) from height; the slope is measured per tile, so it does not change with the size
  normal: op(`uniform sampler2D uA; uniform float uStr, uTx;
    void main(){ float hx = texture2D(uA, vUv + vec2(uTx, 0.0)).r - texture2D(uA, vUv - vec2(uTx, 0.0)).r; float hy = texture2D(uA, vUv + vec2(0.0, uTx)).r - texture2D(uA, vUv - vec2(0.0, uTx)).r;
      vec2 g = vec2(hx, hy)/(2.0*uTx)*uStr*0.02; vec3 n = normalize(vec3(-g, 1.0)); gl_FragColor = vec4(n*0.5 + 0.5, 1.0); }`, { uA: T(), uStr: V(1), uTx: V(0.001) }),
  // height from a normal map: the slope read from the normal is summed along 8 lines out to a reach, and the heights
  // along each line are averaged (a good guess for the shapes, not for the very large areas: those stay flat)
  n2h: op(`uniform sampler2D uA; uniform float uStr, uR;
    void main(){ float acc = 0.0;
      for(int k = 0; k < 8; k++){ float a = float(k)*0.785398; vec2 d = vec2(cos(a), sin(a));
        for(int j = 0; j < 24; j++){ float t = (float(j) + 0.5)/24.0*uR; vec3 n = texture2D(uA, vUv + d*t).rgb*2.0 - 1.0; vec2 g = -n.xy/max(n.z, 0.2);
          acc -= dot(g, d)*(uR/24.0)*(1.0 - (float(j) + 0.5)/24.0); } }
      gl_FragColor = vec4(vec3(clamp(0.5 + acc/8.0*50.0/uStr, 0.0, 1.0)), 1.0); }`, { uA: T(), uStr: V(1), uR: V(0.25) }),
  // occlusion from height: how much higher the surroundings are
  ao: op(`uniform sampler2D uA; uniform float uR, uStr;
    void main(){ float h = texture2D(uA, vUv).r; float o = 0.0;
      for(int i = 0; i < 16; i++){ float a = float(i)*2.3999632; float r = uR*sqrt((float(i) + 0.5)/16.0); o += max(0.0, texture2D(uA, vUv + vec2(cos(a), sin(a))*r).r - h); }
      gl_FragColor = vec4(vec3(clamp(1.0 - o/16.0*uStr*8.0, 0.0, 1.0)), 1.0); }`, { uA: T(), uR: V(0.01), uStr: V(1) }),
  // curvature from height: above 0.5 on ridges and edges, below in creases
  curv: op(`uniform sampler2D uA; uniform float uR, uStr;
    void main(){ float h = texture2D(uA, vUv).r; float s = 0.0;
      for(int i = 0; i < 8; i++){ float a = float(i)*0.785398; s += texture2D(uA, vUv + vec2(cos(a), sin(a))*uR).r; }
      gl_FragColor = vec4(vec3(clamp(0.5 + (h - s/8.0)*uStr*20.0, 0.0, 1.0)), 1.0); }`, { uA: T(), uR: V(0.003), uStr: V(1) }),

  // ---- Designer-style adjustments, one pass for all (uMode); colors are changed channel by channel
  // 0 histogram scan (p.x position, p.y contrast) · 1 histogram range (p.x range, p.y position) · 2 histogram shift (p.x)
  // 3 threshold (p.x) · 4 clamp (p.x min, p.y max) · 5 quantize (p.x steps) · 6 pow (p.x) · 7 contrast / luminosity (p.x, p.y)
  // 8 color to mask (uC color, p.x range, p.y softness) · 9 levels (p: in black, in white, mid, invert; q: out black, out white)
  adj: op(`uniform sampler2D uA; uniform float uMode; uniform vec4 uP, uQ; uniform vec3 uC;
    float f(float v){
      if(uMode < 0.5){ float c = 1.0 - uP.x; float w = max(0.5*(1.0 - uP.y), 1e-3); return clamp((v - c + w)/(2.0*w), 0.0, 1.0); }
      if(uMode < 1.5) return clamp((v - 0.5)*uP.x + uP.y, 0.0, 1.0);
      if(uMode < 2.5) return fract(v + uP.x);
      if(uMode < 3.5) return step(uP.x, v);
      if(uMode < 4.5) return clamp(v, uP.x, uP.y);
      if(uMode < 5.5){ float n = max(2.0, uP.x); return min(floor(v*n), n - 1.0)/(n - 1.0); }
      if(uMode < 6.5) return pow(max(v, 0.0), uP.x);
      if(uMode < 7.5) return clamp((v - 0.5)*tan((clamp(uP.x, -0.99, 0.99) + 1.0)*0.785398) + 0.5 + uP.y, 0.0, 1.0);
      float t = clamp((v - uP.x)/max(uP.y - uP.x, 1e-5), 0.0, 1.0); t = pow(t, log(0.5)/log(clamp(uP.z, 0.01, 0.99)));
      if(uP.w > 0.5) t = 1.0 - t; return mix(uQ.x, uQ.y, t);
    }
    void main(){ vec4 t = texture2D(uA, vUv);
      if(uMode > 7.5 && uMode < 8.5){ float d = distance(t.rgb, uC); float m = 1.0 - smoothstep(uP.x, uP.x + uP.y + 1e-4, d); gl_FragColor = vec4(vec3(m), 1.0); return; }
      gl_FragColor = vec4(f(t.r), f(t.g), f(t.b), 1.0); }`, { uA: T(), uMode: V(0), uP: { value: new THREE.Vector4() }, uQ: { value: new THREE.Vector4(0, 1, 0, 0) }, uC: { value: new THREE.Vector3() } }),
  // curve: each channel through a 1024-step table (R, G, B: its curve after the master one), looked up and blended
  curve: op(`uniform sampler2D uA, uL;
    float lut(float v, int ch){ float k = clamp(v, 0.0, 1.0)*1023.0; float i0 = floor(k); float f = k - i0;
      vec4 a = texture2D(uL, vec2((i0 + 0.5)/1024.0, 0.5)), b = texture2D(uL, vec2((min(i0 + 1.0, 1023.0) + 0.5)/1024.0, 0.5)); vec4 m = mix(a, b, f);
      return ch == 0 ? m.r : ch == 1 ? m.g : m.b; }
    void main(){ vec3 c = texture2D(uA, vUv).rgb; gl_FragColor = vec4(lut(c.r, 0), lut(c.g, 1), lut(c.b, 2), 1.0); }`, { uA: T(), uL: T() }),
  // blur along one direction (uDir: the whole length, in tile units)
  dblur: op(`uniform sampler2D uA; uniform vec2 uDir;
    void main(){ vec4 s = vec4(0.0); for(int i = 0; i < 32; i++){ s += texture2D(uA, vUv + uDir*(float(i)/31.0 - 0.5)); } gl_FragColor = s/32.0; }`, { uA: T(), uDir: V2() }),
  // move along one direction by a gray map
  dwarp: op(`uniform sampler2D uA, uB; uniform vec2 uDir;
    void main(){ gl_FragColor = texture2D(uA, vUv + uDir*texture2D(uB, vUv).r); }`, { uA: T(), uB: T(), uDir: V2() }),
  // emboss: light a height from one side over a picture (or gray)
  emboss: op(`uniform sampler2D uA, uB; uniform float uHasA, uInt, uTx; uniform vec2 uL; uniform vec3 uHi, uLo;
    void main(){ float hx = texture2D(uB, vUv + vec2(uTx, 0.0)).r - texture2D(uB, vUv - vec2(uTx, 0.0)).r; float hy = texture2D(uB, vUv + vec2(0.0, uTx)).r - texture2D(uB, vUv - vec2(0.0, uTx)).r;
      float s = dot(-vec2(hx, hy)/(2.0*uTx)*0.02*uInt, uL); vec3 a = uHasA > 0.5 ? texture2D(uA, vUv).rgb : vec3(0.5);
      vec3 c = s > 0.0 ? mix(a, uHi, clamp(s, 0.0, 1.0)) : mix(a, uLo, clamp(-s, 0.0, 1.0)); gl_FragColor = vec4(c, 1.0); }`, { uA: T(), uB: T(), uHasA: V(0), uInt: V(1), uTx: V(0.001), uL: V2(), uHi: { value: new THREE.Vector3(1, 1, 1) }, uLo: { value: new THREE.Vector3(0, 0, 0) } }),
  // edges: how steep the map is (uW: width of the look, in tile units)
  edges: op(`uniform sampler2D uA; uniform float uW, uK;
    void main(){ float g = 0.0; for(int i = 0; i < 8; i++){ float a = float(i)*0.785398; vec2 d = vec2(cos(a), sin(a))*uW; g = max(g, abs(lum(texture2D(uA, vUv + d).rgb) - lum(texture2D(uA, vUv - d).rgb))); }
      gl_FragColor = vec4(vec3(clamp(g*uK, 0.0, 1.0)), 1.0); }`, { uA: T(), uW: V(0.003), uK: V(4) }),
  // swirl round the middle of the tile
  swirl: op(`uniform sampler2D uA; uniform float uAmt, uR; uniform vec2 uC;
    void main(){ vec2 d = vUv - uC; float r = length(d); float k = 1.0 - clamp(r/max(uR, 1e-4), 0.0, 1.0); float a = uAmt*k*k;
      vec2 q = uC + vec2(cos(a)*d.x - sin(a)*d.y, sin(a)*d.x + cos(a)*d.y); gl_FragColor = texture2D(uA, q); }`, { uA: T(), uAmt: V(3), uR: V(0.5), uC: { value: new THREE.Vector2(0.5, 0.5) } }),
  // sharpen: the picture plus its difference from a blurred copy (uB)
  sharpen: op(`uniform sampler2D uA, uB; uniform float uK;
    void main(){ vec4 a = texture2D(uA, vUv); gl_FragColor = vec4(clamp(a.rgb + (a.rgb - texture2D(uB, vUv).rgb)*uK, 0.0, 1.0), 1.0); }`, { uA: T(), uB: T(), uK: V(1) }),
  // gradients (Designer's linear 1 / 2 / 3, axial, radial, circular), turned by uRot, repeated uRep times
  gradient: op(`uniform float uMode, uRot, uRep;
    void main(){ vec2 p = vUv - 0.5; float c = cos(uRot), s = sin(uRot); p = vec2(c*p.x + s*p.y, -s*p.x + c*p.y); float v;
      if(uMode < 0.5) v = fract((p.x + 0.5)*uRep);
      else if(uMode < 1.5) v = 1.0 - abs(fract((p.x + 0.5)*uRep)*2.0 - 1.0);
      else if(uMode < 2.5) v = abs(fract((p.x + 0.5)*uRep)*2.0 - 1.0);
      else if(uMode < 3.5) v = clamp(1.0 - abs(p.x)*2.0, 0.0, 1.0);
      else if(uMode < 4.5) v = clamp(1.0 - length(p)*2.0, 0.0, 1.0);
      else if(uMode < 5.5) v = fract(atan(p.y, p.x)/6.2831853 + 0.5);
      else if(uMode < 6.5) v = clamp(1.0 - max(abs(p.x), abs(p.y))*2.0, 0.0, 1.0);                       // square
      else if(uMode < 7.5) v = clamp(1.0 - (abs(p.x) + abs(p.y))*2.0, 0.0, 1.0);                         // diamond
      else if(uMode < 8.5) v = fract(atan(p.y, p.x)/6.2831853 + length(p)*uRep*2.0);                     // spiral
      else if(uMode < 9.5) v = 1.0 - abs(fract(atan(p.y, p.x)/6.2831853*uRep + 0.5)*2.0 - 1.0);           // conical, mirrored
      else if(uMode < 10.5){ float t = fract((p.x + 0.5)*uRep); v = t*t*(3.0 - 2.0*t); }                  // smooth (S curve)
      else if(uMode < 11.5) v = 0.5 + 0.5*sin((p.x + 0.5)*uRep*6.2831853);                                // sine waves
      else { float t = fract((p.x + 0.5)*uRep); v = floor(t*8.0)/7.0; }                                    // steps
      gl_FragColor = vec4(vec3(v), 1.0); }`, { uMode: V(0), uRot: V(0), uRep: V(1) }),
  // Designer's Shape: one shape per cell, uTile across, uSize big, turned by uRot
  shape: op(`uniform float uMode, uTile, uSize, uRot, uVar, uThk; uniform vec2 uStr;
    void main(){ vec2 p = (fract(vUv*uTile) - 0.5)*2.0/max(uSize, 1e-3); float c = cos(uRot), s = sin(uRot); p = vec2(c*p.x + s*p.y, -s*p.x + c*p.y); p /= max(uStr, vec2(1e-3));
      float r = length(p), m = max(abs(p.x), abs(p.y)), v = 0.0;
      if(uMode < 0.5) v = step(m, 1.0);                                           // square
      else if(uMode < 1.5) v = smoothstep(1.0, 0.98, r);                          // disc
      else if(uMode < 2.5) v = max(0.0, 1.0 - r*r);                               // paraboloid
      else if(uMode < 3.5) v = r < 1.0 ? 0.5 + 0.5*cos(r*3.14159265) : 0.0;        // bell
      else if(uMode < 4.5) v = exp(-r*r*4.0)*step(r, 1.0);                        // gaussian
      else if(uMode < 5.5) v = max(0.0, 1.0 - r);                                 // cone
      else if(uMode < 6.5) v = max(0.0, 1.0 - m);                                 // pyramid
      else if(uMode < 7.5) v = pow(max(0.0, 1.0 - r), 3.0);                       // thorn
      else if(uMode < 8.5) v = abs(p.x) < 1.0 && abs(p.y) < 1.0 ? (p.y + 1.0)*0.5 : 0.0;   // gradation
      else if(uMode < 9.5) v = abs(p.x) < 1.0 && abs(p.y) < 1.0 ? 0.5 + 0.5*cos(p.x*3.14159265*max(1.0, uVar)) : 0.0;   // waves
      else if(uMode < 10.5){ vec2 q = vec2(max(abs(p.x) - 0.5, 0.0), p.y); v = smoothstep(0.5, 0.48, length(q)); }   // capsule
      else if(uMode < 11.5){ float a = smoothstep(1.0, 0.98, r); float b = smoothstep(1.0, 0.98, length(p - vec2(0.45, 0.0))*1.05); v = a*(1.0 - b); }   // crescent
      else if(uMode < 12.5) v = smoothstep(uThk*0.5 + 0.02, uThk*0.5, abs(r - (1.0 - uThk*0.5)));                     // ring
      else if(uMode < 13.5){ float n = max(2.0, uVar); float a = atan(p.y, p.x); float k = 6.2831853/n; float t = abs(mod(a + 1.5707963, k)/k - 0.5)*2.0; v = smoothstep(1.0, 0.98, r/mix(0.4, 1.0, pow(t, 1.5))); }   // star
      else if(uMode < 14.5) v = step(min(abs(p.x), abs(p.y)), uThk*0.5)*step(m, 1.0);                                // cross
      else if(uMode < 15.5) v = smoothstep(1.0, 0.98, abs(p.x) + abs(p.y));                                           // diamond
      else if(uMode < 16.5){ float n = max(3.0, uVar); float a = atan(p.y, p.x) + 1.5707963; float k = 6.2831853/n; v = smoothstep(1.0, 0.98, r*cos(mod(a + k*0.5, k) - k*0.5)/cos(k*0.5)); }   // polygon
      else if(uMode < 17.5){ vec2 q = vec2(abs(p.x), p.y + 0.25)*1.1; float a = q.y - sqrt(q.x)*0.55; v = smoothstep(1.0, 0.97, length(vec2(q.x, a))*1.4); }   // heart
      else if(uMode < 18.5) v = sqrt(max(0.0, 1.0 - r*r));                                                            // hemisphere
      else if(uMode < 19.5){ float k = clamp(uThk, 0.0, 1.0); vec2 q = max(abs(p) - (1.0 - k), 0.0); v = smoothstep(k + 0.02, k, length(q)); }   // rounded square
      else if(uMode < 20.5){ float d = max(abs(p.x)*0.866 + p.y*0.5, -p.y); v = smoothstep(0.5, 0.48, d); }          // triangle
      else if(uMode < 21.5) v = sqrt(max(0.0, 1.0 - pow((r - (1.0 - uThk*0.5))/(uThk*0.5 + 1e-3), 2.0)));            // torus (round ring)
      else v = r < 1.0 ? pow(1.0 - m, 0.5) * step(m, 1.0) : 0.0;                                                     // dome-square
      gl_FragColor = vec4(vec3(v), 1.0); }`, { uMode: V(0), uTile: V(1), uSize: V(1), uRot: V(0), uVar: V(4), uThk: V(0.3), uStr: { value: new THREE.Vector2(1, 1) } }),
  // height blend: the top height (uA, raised by uOff) over the bottom (uB); uOut 0 the height, 1 the mask of where the top wins
  hblend: op(`uniform sampler2D uA, uB; uniform float uOff, uCon, uOut;
    void main(){ float a = texture2D(uA, vUv).r + uOff - 0.5, b = texture2D(uB, vUv).r; float w = max((1.0 - uCon)*0.5, 1e-3);
      float m = smoothstep(-w, w, a - b); gl_FragColor = vec4(vec3(uOut < 0.5 ? mix(b, a, m) : m), 1.0); }`, { uA: T(), uB: T(), uOff: V(0.5), uCon: V(0.9), uOut: V(0) }),
  // three grays into one color
  merge: op(`uniform sampler2D uA, uB, uC2;
    void main(){ gl_FragColor = vec4(texture2D(uA, vUv).r, texture2D(uB, vUv).r, texture2D(uC2, vUv).r, 1.0); }`, { uA: T(), uB: T(), uC2: T() }),
  // tile generator (like Substance's): shapes on a grid, each with its own random size, turn, position and brightness.
  // R height (shape profile × brightness), G a random value per shape, B coverage, A distance to the shape's edge
  tile: op(`uniform vec2 uCount, uSize, uSizeRnd; uniform float uShape, uScale, uScaleRnd, uRot, uRotRnd, uPosRnd, uOffMode, uOff, uLumRnd, uBevel, uRound, uSides, uPatRot;
    float sdShape(vec2 q, vec2 hs){
      float r = min(hs.x, hs.y)*uRound;
      if(uShape < 0.5){ vec2 d = abs(q) - hs + r; return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r; }                 // box
      if(uShape < 1.5){ vec2 e = q/hs; return (length(e) - 1.0)*min(hs.x, hs.y); }                                              // disc / ellipse
      float n = uShape < 2.5 ? 6.0 : uShape < 3.5 ? 3.0 : uSides;                                                              // hexagon, triangle, polygon
      vec2 e = q/hs; float a = atan(e.x, e.y) + 3.14159265; float k = 6.2831853/n;
      return (cos(floor(0.5 + a/k)*k - a)*length(e) - cos(k*0.5))*min(hs.x, hs.y);
    }
    void main(){
      vec2 uv = vUv; if(uPatRot > 0.5) uv = uPatRot < 1.5 ? vec2(uv.y, 1.0 - uv.x) : uPatRot < 2.5 ? 1.0 - uv : vec2(1.0 - uv.y, uv.x);
      vec2 p = uv*uCount; float best = -1e9, bd = 0.0, rid = 0.0, cov = 0.0, hgt = 0.0;
      for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){
        vec2 c = floor(p) + vec2(float(x), float(y));
        vec2 off = vec2(0.0);
        if(uOffMode > 0.5 && uOffMode < 1.5) off.x = mod(c.y, 2.0)*uOff;                         // every other row moves along
        if(uOffMode > 1.5) off.y = mod(c.x, 2.0)*uOff;                                             // every other column moves up
        vec2 cc = c; if(uOffMode > 0.5 && uOffMode < 1.5) cc.x = floor(p.x - off.x) + float(x); if(uOffMode > 1.5) cc.y = floor(p.y - off.y) + float(y);
        vec2 key = mod(cc, uCount); vec2 r1 = hash22(key + 1.3), r2 = hash22(key + 7.9); float r3 = hash12(key + 3.7);
        vec2 ctr = cc + 0.5 + off + (r1 - 0.5)*uPosRnd;
        float sc = uScale*(1.0 - uScaleRnd*r2.x);
        vec2 hs = 0.5*uSize*sc*(1.0 - uSizeRnd*vec2(r2.y, r3));
        float a = radians(uRot) + (r3 - 0.5)*6.2831853*uRotRnd; vec2 q = p - ctr; q = vec2(cos(a)*q.x + sin(a)*q.y, -sin(a)*q.x + cos(a)*q.y);
        float d = sdShape(q, max(hs, vec2(1e-4)));
        if(d < 0.0){
          float m = min(hs.x, hs.y); float prof = uBevel > 0.0 ? clamp(-d/(m*uBevel + 1e-5), 0.0, 1.0) : 1.0;
          float lumv = 1.0 - uLumRnd*hash12(key + 11.1);
          float h = prof*lumv;
          if(h > best){ best = h; hgt = h; rid = hash12(key + 5.5); bd = -d; cov = 1.0; }
        }
      }
      gl_FragColor = vec4(max(hgt, 0.0), rid, cov, bd);
    }`, { uCount: { value: new THREE.Vector2(8, 8) }, uSize: { value: new THREE.Vector2(0.9, 0.9) }, uSizeRnd: { value: new THREE.Vector2() }, uShape: V(0), uScale: V(1), uScaleRnd: V(0), uRot: V(0), uRotRnd: V(0), uPosRnd: V(0), uOffMode: V(0), uOff: V(0.5), uLumRnd: V(0), uBevel: V(0), uRound: V(0), uSides: V(5), uPatRot: V(0) }),
  // Tile Generator / Tile Sampler (like Substance Designer's): a grid of tiles, each a built-in shape or one of up to
  // six pattern inputs (any node: a Shape, a Picture…), with per-tile size, scale, offset, rotation, mirroring, masking
  // and luminance, blended (add, max or add/sub) over a background. The sampler's maps are read at each tile's center.
  tilegen: op(`uniform vec2 uCount, uSize, uSizeRnd, uInter, uMiddle, uPosRnd, uGOff;
    uniform float uPattern, uSpec, uNIn, uDist, uSizeMode, uScale, uScaleRnd, uScaleSeed, uOff, uOffRnd, uOffSeed, uVert,
      uRot90, uRot90Rnd, uQuinc, uRot, uRotRnd, uSymRnd, uSymMode, uMaskRnd, uMaskInv, uLum, uLumRnd, uLumNum, uLumScale, uBlend,
      uHasBg, uHasScale, uHasRot, uHasDisp, uHasVec, uHasMask, uHasCol, uHasDistM, uScaleK, uScaleVecK, uScaleAff, uRotK, uDispK, uVecK, uMaskThr, uMaskMapInv, uColMode, uColK, uColor;
    uniform sampler2D uP0, uP1, uP2, uP3, uP4, uP5, uBg, uMScale, uMRot, uMDisp, uMVec, uMMask, uMCol, uMDist;
    float lum(vec4 c){ return dot(c.rgb, vec3(0.299, 0.587, 0.114)); }
    vec4 pin(float i, vec2 t){
      if(i < 0.5) return texture2D(uP0, t); if(i < 1.5) return texture2D(uP1, t); if(i < 2.5) return texture2D(uP2, t);
      if(i < 3.5) return texture2D(uP3, t); if(i < 4.5) return texture2D(uP4, t); return texture2D(uP5, t);
    }
    // the built-in patterns, over the tile's box (-1..1); s is "Pattern specific"
${SHAPE_GLSL}    vec2 rot(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(c*v.x + s*v.y, -s*v.x + c*v.y); }
    void main(){
      vec2 cnt = uCount; vec2 p = (vUv - uGOff)*cnt;
      if(uVert > 0.5){ p = p.yx; cnt = cnt.yx; }   // vertical offset: columns move instead of rows
      vec3 acc = uHasBg > 0.5 ? (uColor > 0.5 ? texture2D(uBg, vUv).rgb : vec3(lum(texture2D(uBg, vUv)))) : vec3(0.0); float total = cnt.x*cnt.y;
      for(int y = -2; y <= 2; y++){
        float row = floor(p.y) + float(y); float rk = mod(row, cnt.y);
        float shift = fract(rk*uOff) + (hash12(vec2(rk, 17.3 + uOffSeed)) - 0.5)*uOffRnd;
        for(int x = -2; x <= 2; x++){
          float col = floor(p.x - shift) + float(x); vec2 key = vec2(mod(col, cnt.x), rk);
          vec2 r1 = hash22(key + 1.3), r2 = hash22(key + 7.9 + uScaleSeed), r3 = hash22(key + 13.1); float r4 = hash12(key + 21.7), r5 = hash12(key + 31.3);
          vec2 ctr = vec2(col + 0.5 + shift, row + 0.5) + (r1 - 0.5)*uPosRnd;
          // the maps (Tile Sampler), read at the tile's center
          vec2 c01 = fract(ctr/cnt); if(uVert > 0.5) c01 = c01.yx; c01 = fract(c01 + uGOff);
          if(uHasDisp > 0.5) ctr += (texture2D(uMDisp, c01).r - 0.5)*uDispK*vec2(1.0, 0.0);
          if(uHasVec > 0.5){ vec4 v = texture2D(uMVec, c01); ctr += (v.rg - 0.5)*2.0*uVecK; }
          if(uHasMask > 0.5){ float mv = texture2D(uMMask, c01).r; if(uMaskMapInv > 0.5) mv = 1.0 - mv; if(mv < uMaskThr) continue; }
          if((r4 < uMaskRnd) != (uMaskInv > 0.5)) continue;
          float sc = uScale*(1.0 - uScaleRnd*r2.x);
          vec2 sk = vec2(1.0);
          if(uHasScale > 0.5){ float sm = mix(1.0, texture2D(uMScale, c01).r, uScaleK); sk = uScaleAff < 0.5 ? vec2(sm) : uScaleAff < 1.5 ? vec2(sm, 1.0) : vec2(1.0, sm); }
          if(uHasVec > 0.5 && uScaleVecK > 0.0){ vec4 v = texture2D(uMVec, c01); sk *= mix(vec2(1.0), v.rg*2.0, uScaleVecK); }
          vec2 size = uSizeMode < 0.5 ? 1.0 - uInter : uSize;
          size *= 1.0 - uSizeRnd*r3;
          if(mod(col, 2.0) > 0.5) size.x *= uMiddle.x*2.0; if(mod(row, 2.0) > 0.5) size.y *= uMiddle.y*2.0;
          vec2 hs = 0.5*size*sc*sk; if(uVert > 0.5) hs = hs.yx;
          vec2 q = p - ctr;
          float a = (uRot + (r5 - 0.5)*uRotRnd)*6.2831853;
          if(uHasRot > 0.5) a += texture2D(uMRot, c01).r*uRotK*6.2831853;
          q = rot(q, a); if(uVert > 0.5) q = q.yx;
          vec2 l = q/max(hs, vec2(1e-4));
          if(max(abs(l.x), abs(l.y)) > 1.6) continue;
          // quarter turns, quincunx flip, mirroring
          float k90 = uRot90 + (hash12(key + 41.9) < uRot90Rnd ? floor(hash12(key + 47.3)*4.0) : 0.0) + (uQuinc > 0.5 && mod(col + row, 2.0) > 0.5 ? 1.0 : 0.0);
          k90 = mod(k90, 4.0); if(k90 > 0.5) l = k90 < 1.5 ? vec2(l.y, -l.x) : k90 < 2.5 ? -l : vec2(-l.y, l.x);
          if(hash12(key + 53.1) < uSymRnd){ float mm = uSymMode < 0.5 ? floor(hash12(key + 59.7)*3.0) : uSymMode - 1.0; if(mm < 0.5 || mm > 1.5) l.x = -l.x; if(mm > 0.5) l.y = -l.y; }
          // which pattern
          float t; vec3 tc;
          if(uPattern < 0.5 && uNIn > 0.5){
            float idx = uDist < 0.5 ? floor(hash12(key + 61.3)*uNIn) : uDist < 1.5 ? mod(key.x + key.y*cnt.x, uNIn) : (uHasDistM > 0.5 ? floor(texture2D(uMDist, c01).r*uNIn*0.9999) : 0.0);
            if(max(abs(l.x), abs(l.y)) > 1.0) continue;
            vec4 pc = pin(clamp(idx, 0.0, uNIn - 1.0), l*0.5 + 0.5); t = lum(pc); tc = uColor > 0.5 ? pc.rgb : vec3(t);
          } else { t = shape(uPattern < 0.5 ? 1.0 : uPattern, l, uSpec); tc = vec3(t); }
          if(t <= 0.0) continue;
          // luminance: random, by number, by scale; the sampler's color mode
          float lv = uLum*(1.0 - uLumRnd*hash12(key + 71.1));
          if(uLumNum > 0.5) lv *= (key.x + key.y*cnt.x + 1.0)/total;
          if(uLumScale > 0.5) lv *= clamp(sc/max(uScale, 1e-4), 0.0, 1.0);
          if(uColMode > 0.5){
            float cv = uColMode < 1.5 ? (uHasCol > 0.5 ? lum(texture2D(uMCol, c01)) : 1.0) : uColMode < 2.5 ? clamp(sc/max(uScale, 1e-4), 0.0, 1.0)
              : uColMode < 3.5 ? (key.y + 0.5)/cnt.y : uColMode < 4.5 ? (key.x + 0.5)/cnt.x : (uNIn > 0.5 ? (floor(hash12(key + 61.3)*uNIn) + 1.0)/uNIn : 1.0);
            lv = mix(lv, lv*cv, uColK);
          }
          // in color: the Color map tints each tile with its own color (not only its brightness)
          vec3 lvc = vec3(lv);
          if(uColor > 0.5 && uColMode > 0.5 && uColMode < 1.5 && uHasCol > 0.5){ vec3 cc = texture2D(uMCol, c01).rgb; float cl = max(lum(vec4(cc, 1.0)), 1e-3); lvc = lv*mix(vec3(1.0), cc/cl, uColK); }
          vec3 v = tc*lvc;
          acc = uBlend < 0.5 ? acc + v : uBlend < 1.5 ? max(acc, v) : uBlend < 2.5 ? acc + t*(lvc*2.0 - 1.0) : mix(acc, blendMode(acc, uColor > 0.5 ? v/max(t, 1e-3) : lvc, uBlend - 3.0), clamp(t, 0.0, 1.0));
        }
      }
      gl_FragColor = vec4(clamp(acc, 0.0, 1.0), 1.0);
    }`, Object.fromEntries([
      ...['uCount', 'uSize', 'uSizeRnd', 'uInter', 'uMiddle', 'uPosRnd', 'uGOff'].map((k) => [k, V2()]),
      ...['uPattern', 'uSpec', 'uNIn', 'uDist', 'uSizeMode', 'uScale', 'uScaleRnd', 'uScaleSeed', 'uOff', 'uOffRnd', 'uOffSeed', 'uVert', 'uRot90', 'uRot90Rnd', 'uQuinc', 'uRot', 'uRotRnd', 'uSymRnd', 'uSymMode', 'uMaskRnd', 'uMaskInv', 'uLum', 'uLumRnd', 'uLumNum', 'uLumScale', 'uBlend',
        'uHasBg', 'uHasScale', 'uHasRot', 'uHasDisp', 'uHasVec', 'uHasMask', 'uHasCol', 'uHasDistM', 'uScaleK', 'uScaleVecK', 'uScaleAff', 'uRotK', 'uDispK', 'uVecK', 'uMaskThr', 'uMaskMapInv', 'uColMode', 'uColK', 'uColor'].map((k) => [k, V(0)]),
      ...['uP0', 'uP1', 'uP2', 'uP3', 'uP4', 'uP5', 'uBg', 'uMScale', 'uMRot', 'uMDisp', 'uMVec', 'uMMask', 'uMCol', 'uMDist'].map((k) => [k, { value: null }]),
    ])),
  // other patterns: 0 white noise, 1 herringbone, 2 basket weave, 3 fingerprint, 4 hexagon cells, 5 twill (carbon-fibre-like)
  // R height, G random per piece, B gap
  pattern: op(`uniform float uType, uCount, uGap, uBevel, uRatio;
    void main(){
      vec2 uv = vUv; float h = 0.0, rnd = 0.0, gap = 0.0;
      if(uType < 0.5){ vec2 c = floor(uv*uCount); h = hash12(mod(c, vec2(uCount))); rnd = h; }
      else if(uType < 1.5){
        // herringbone: planks L long and 1 wide; the lattice (1,1) and (L,−L) holds one lying plank [0,L)×[0,1) and one
        // standing plank [L,L+1)×[1−L,1); it repeats every 2L across and up, so uCount repeats keep the tile seamless
        float L = uRatio; float P = 2.0*L; vec2 p = uv*uCount*P;
        float a0 = floor((p.x + p.y)*0.5), b0 = floor((p.x - p.y)/P); float best = -1.0; vec2 cen = vec2(0.0);
        for(int j = -2; j <= 2; j++) for(int i = -3; i <= 3; i++){
          float a = a0 + float(i), b = b0 + float(j); vec2 o = vec2(a + b*L, a - b*L);
          vec2 q = p - o;
          if(q.x >= 0.0 && q.x < L && q.y >= 0.0 && q.y < 1.0){ float d = min(min(q.x, L - q.x), min(q.y, 1.0 - q.y)); if(d > best){ best = d; cen = o + vec2(L*0.5, 0.5); } }
          vec2 r = q - vec2(L, 1.0 - L);
          if(r.x >= 0.0 && r.x < 1.0 && r.y >= 0.0 && r.y < L){ float d = min(min(r.x, 1.0 - r.x), min(r.y, L - r.y)); if(d > best){ best = d; cen = o + vec2(L + 0.5, 1.0 - L*0.5); } }
        }
        float d = max(best, 0.0); gap = 1.0 - step(uGap, d); h = clamp((d - uGap)/max(uBevel, 1e-4), 0.0, 1.0); rnd = hash12(floor(mod(cen*2.0, vec2(uCount*P*2.0))));
      } else if(uType < 2.5){
        // basket weave: square blocks of parallel strips, turning a quarter in every other block
        vec2 p = uv*uCount; vec2 c = floor(p); vec2 f = fract(p); float k = mod(c.x + c.y, 2.0);
        float s = k < 0.5 ? f.y : f.x; float along = k < 0.5 ? f.x : f.y; float strip = floor(s*uRatio); float fs = fract(s*uRatio);
        float d = min(min(fs, 1.0 - fs)/uRatio, min(along, 1.0 - along)); gap = 1.0 - step(uGap, d); h = clamp((d - uGap)/max(uBevel, 1e-4), 0.0, 1.0); rnd = hash12(mod(c, vec2(uCount)) + strip*0.37 + k);
      } else if(uType < 3.5){
        // fingerprint: warped rings
        vec2 q = uv - 0.5; float w = fbm(uv, vec2(3.0), 3, 0.5); float r = length(q)*uCount + w*3.0; h = 0.5 + 0.5*sin(r*6.2831853); rnd = w;
      } else if(uType < 4.5){
        // hexagon cells
        vec2 r = vec2(1.0, 1.7320508); vec2 p = uv*vec2(uCount, uCount/1.7320508*2.0)*vec2(1.0, 0.5*1.7320508);
        vec2 a = mod(p, r) - r*0.5, b = mod(p - r*0.5, r) - r*0.5; vec2 g = dot(a, a) < dot(b, b) ? a : b; vec2 id = p - g;
        vec2 ag = abs(g); float d = 0.5 - max(dot(ag, normalize(vec2(1.0, 1.7320508))), ag.x);
        gap = 1.0 - step(uGap, d); h = clamp((d - uGap)/max(uBevel, 1e-4), 0.0, 1.0); rnd = hash12(floor(id*10.0 + 0.5));
      } else {
        // twill: strips that go over two and under two, each row one step along (the carbon fiber look)
        vec2 p = uv*uCount; vec2 c = floor(p); vec2 f = fract(p); float k = mod(c.x + c.y, 4.0) < 2.0 ? 0.0 : 1.0;
        float across = k < 0.5 ? f.y : f.x; float prof = clamp((min(across, 1.0 - across) - uGap)/max(uBevel, 1e-4), 0.0, 1.0);
        h = prof; rnd = k; gap = 1.0 - step(uGap, min(across, 1.0 - across));
      }
      gl_FragColor = vec4(h, rnd, gap, 1.0);
    }`, { uType: V(0), uCount: V(8), uGap: V(0.02), uBevel: V(0.05), uRatio: V(3) }),
  // move / turn / scale / skew a tile (repeating, so it stays seamless with whole-number scales and quarter turns)
  xform: op(`uniform sampler2D uA; uniform vec2 uOff; uniform mat2 uM; uniform float uTileH, uTileV, uNear, uTx; uniform vec4 uMatte;
    void main(){ vec2 q = uM*(vUv - 0.5) + 0.5 - uOff;
      bool out_ = (uTileH < 0.5 && (q.x < 0.0 || q.x > 1.0)) || (uTileV < 0.5 && (q.y < 0.0 || q.y > 1.0));
      q = fract(q); if(uNear > 0.5) q = (floor(q/uTx) + 0.5)*uTx;
      gl_FragColor = out_ ? uMatte : texture2D(uA, q); }`, { uA: T(), uOff: V2(), uM: { value: new THREE.Matrix2() }, uTileH: V(1), uTileV: V(1), uNear: V(0), uTx: V(0.001), uMatte: { value: new THREE.Vector4(0, 0, 0, 1) } }),
  // an image (a Library material's map), repeated uRep times; uMode 1 makes it gray, 2 flips green (DirectX normals)
  image: op(`uniform sampler2D uTex; uniform vec2 uRep; uniform float uMode, uSel;
    void main(){ vec4 t = texture2D(uTex, fract(vUv*uRep)); if(uMode > 1.5) t.g = 1.0 - t.g;
      if(uMode > 0.5 && uMode < 1.5){ float v = uSel < 0.5 ? t.r : uSel < 1.5 ? t.g : uSel < 2.5 ? t.b : t.a; t = vec4(vec3(v), 1.0); }
      gl_FragColor = vec4(t.rgb, 1.0); }`, { uTex: T(), uRep: { value: new THREE.Vector2(1, 1) }, uMode: V(0), uSel: V(0) }),
  // two normal maps together (detail on top of a base), whiteout blend
  nblend: op(`uniform sampler2D uA, uB; void main(){ vec3 a = texture2D(uA, vUv).rgb*2.0 - 1.0, b = texture2D(uB, vUv).rgb*2.0 - 1.0;
    gl_FragColor = vec4(normalize(vec3(a.xy + b.xy, a.z*b.z))*0.5 + 0.5, 1.0); }`, { uA: T(), uB: T() }),
  // make a picture tile: towards the edges it fades into a copy moved by half a tile (whose edges meet), along an
  // uneven line so the join does not read as a cross
  seam: op(`uniform sampler2D uA; uniform float uW, uIrr;
    void main(){ vec2 e = min(vUv, 1.0 - vUv); float d = min(e.x, e.y);
      float n = (fbm(vUv, vec2(6.0), 4, 0.55) - 0.5)*uIrr*uW*2.0;
      float w = 1.0 - smoothstep(uW*0.35, uW, d + n);
      vec4 a = texture2D(uA, vUv), b = texture2D(uA, fract(vUv + 0.5)); gl_FragColor = mix(a, b, w); }`, { uA: T(), uW: V(0.15), uIrr: V(0.6) }),
  // take the lighting out of a photo: divide by its blurred brightness (uB), towards the picture's average gray
  delight: op(`uniform sampler2D uA, uB; uniform float uAmt;
    void main(){ vec3 c = texture2D(uA, vUv).rgb; vec3 lin = pow(c, vec3(2.2)); float l = max(pow(texture2D(uB, vUv).r, 2.2), 0.02);
      vec3 d = lin*(0.22/l); vec3 o = pow(clamp(mix(lin, d, uAmt), 0.0, 1.0), vec3(1.0/2.2)); gl_FragColor = vec4(o, 1.0); }`, { uA: T(), uB: T(), uAmt: V(0.8) }),
  // fine detail of a gray map: 0.5 + (a − blurred a) × strength
  hipass: op(`uniform sampler2D uA, uB; uniform float uK;
    void main(){ float v = 0.5 + (texture2D(uA, vUv).r - texture2D(uB, vUv).r)*uK; gl_FragColor = vec4(vec3(clamp(v, 0.0, 1.0)), 1.0); }`, { uA: T(), uB: T(), uK: V(4) }),
  // scatter: pictures or shapes thrown over the tile, uCount cells across with uPer in each, each with its own size,
  // turn, place and brightness; uLow keeps them to the low spots of uBelow. uOut 0: R coverage, G height, B random;
  // uOut 1: the picture's color
  scatter: op(`uniform sampler2D uSrc, uBelow; uniform float uHasSrc, uHasBelow, uCount, uPer, uSize, uSizeRnd, uRotRnd, uPosRnd, uLow, uShape, uLumRnd, uHRnd, uOut;
    float shape(vec2 q, float r){ // q in −1…1
      if(uShape < 0.5) return smoothstep(1.0, 0.85, length(q));                                                           // disc
      if(uShape < 1.5){ float w = 0.42*(1.0 - q.y*q.y); float m = smoothstep(w, w - 0.08, abs(q.x)); return m*(1.0 - 0.25*smoothstep(0.03, 0.0, abs(q.x))); }   // leaf with a midrib
      float a = atan(q.y, q.x); float rr = 0.82 + 0.1*sin(a*3.0 + r*6.0) + 0.06*sin(a*5.0 + r*11.0); return smoothstep(rr, rr - 0.12, length(q));   // pebble
    }
    void main(){
      vec2 p = vUv*uCount; vec2 base = floor(p); float best = -1.0; vec4 o0 = vec4(0.0), o1 = vec4(0.0);
      for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++) for(int k = 0; k < 4; k++){
        if(float(k) >= uPer) break;
        vec2 c = base + vec2(float(x), float(y)); vec2 key = mod(c, vec2(uCount)) + float(k)*17.31;
        vec2 r1 = hash22(key + 0.37), r2 = hash22(key + 9.1); float r3 = hash12(key + 4.4), ord = hash12(key + 2.2);
        vec2 ctr = c + 0.5 + (r1 - 0.5)*uPosRnd;
        if(uHasBelow > 0.5 && uLow > 0.0){ float hb = texture2D(uBelow, fract(ctr/uCount)).r; if(hb > 1.0 - uLow*0.75 + (r3 - 0.5)*0.15) continue; }
        float sz = 0.5*uSize*(1.0 - uSizeRnd*r2.x); float a = (r2.y - 0.5)*6.2831853*uRotRnd;
        vec2 q = (p - ctr)/max(sz, 1e-4); q = vec2(cos(a)*q.x + sin(a)*q.y, -sin(a)*q.x + cos(a)*q.y);
        if(abs(q.x) > 1.0 || abs(q.y) > 1.0) continue;
        vec4 t = vec4(1.0); float al;
        if(uHasSrc > 0.5){ t = texture2D(uSrc, q*0.5 + 0.5); al = t.a; } else al = shape(q, r3);
        if(al < 0.5 || ord <= best) continue;
        best = ord; float lum = 1.0 - uLumRnd*r3; float hgt = (1.0 - uHRnd*r2.x)*(uHasSrc > 0.5 ? 1.0 : sqrt(max(0.0, 1.0 - dot(q, q))*0.9 + 0.1));
        o0 = vec4(al, hgt, ord, 1.0); o1 = vec4(t.rgb*lum, 1.0);
      }
      gl_FragColor = uOut < 0.5 ? o0 : o1;
    }`, { uSrc: T(), uBelow: T(), uHasSrc: V(0), uHasBelow: V(0), uCount: V(8), uPer: V(1), uSize: V(0.8), uSizeRnd: V(0.3), uRotRnd: V(1), uPosRnd: V(1), uLow: V(0), uShape: V(0), uLumRnd: V(0.2), uHRnd: V(0.3), uOut: V(0) }),
  // Weave generator (Designer's): strips across (weft) and up (warp) crossing over and under. R: by uOut
  weavegen: op(`uniform vec2 uCount, uWidth; uniform float uKind, uN, uRound, uBend, uLow, uHRnd, uOut, uTx;
    float hTop(vec2 c){                                   // 1: the strip across is on top in cell c
      c = mod(c, uCount);
      if(uKind < 0.5) return mod(c.x + c.y, 2.0);                                     // plain: over one, under one
      if(uKind < 1.5) return step(uN, mod(c.x + c.y, 2.0*uN));                        // twill: over n, under n, one step each row
      if(uKind < 2.5) return mod(floor(c.x/uN) + floor(c.y/uN), 2.0);                 // basket: n strips together
      if(uKind < 3.5) return mod(c.x*2.0 + c.y, 5.0) < 0.5 ? 0.0 : 1.0;                // satin (5): long floats
      if(uKind < 4.5){ float s = mod(floor(c.x/(2.0*uN)), 2.0) < 0.5 ? c.x + c.y : c.x - c.y; return step(uN, mod(s, 2.0*uN)); }   // herringbone twill
      if(uKind < 5.5){ float P = 4.0*uN; float s = abs(mod(c.x, P) - 2.0*uN) + abs(mod(c.y, P) - 2.0*uN); return step(uN, mod(s, 2.0*uN)); }   // diamond twill
      if(uKind < 6.5) return mod(c.x + floor(c.y/uN), 2.0);                           // rib: each pass doubled
      if(uKind < 7.5) return mod(floor(c.x/uN) + c.y, 2.0);                           // oxford: n strips up together
      if(uKind < 8.5) return step(uN, mod(c.x + 2.0*c.y, 2.0*uN));                    // steep twill
      return step(0.5, hash12(c + 3.7));                                              // random over and under
    }
    float prof(float d, float w, float aa){ if(d >= w) return 0.0; float e = clamp((w - d)/aa, 0.0, 1.0); return e*mix(1.0, sqrt(max(0.0, 1.0 - (d/w)*(d/w))), uRound); }
    void main(){
      vec2 p = vUv*uCount; vec2 c = floor(p); vec2 f = fract(p); float aa = max(uTx*max(uCount.x, uCount.y)*1.5, 1e-4);
      float t0 = hTop(c);
      float nx = f.x < 0.5 ? -1.0 : 1.0, ny = f.y < 0.5 ? -1.0 : 1.0;
      float sH = mix(t0, 0.5*(t0 + hTop(c + vec2(nx, 0.0))), smoothstep(1.0 - uBend, 1.0, abs(f.x - 0.5)*2.0));
      float v0 = 1.0 - t0; float sV = mix(v0, 0.5*(v0 + 1.0 - hTop(c + vec2(0.0, ny))), smoothstep(1.0 - uBend, 1.0, abs(f.y - 0.5)*2.0));
      float rh = hash12(vec2(mod(c.y, uCount.y), 5.1)), rv = hash12(vec2(mod(c.x, uCount.x), 8.3));
      float pH = prof(abs(f.y - 0.5), uWidth.y*0.5, aa), pV = prof(abs(f.x - 0.5), uWidth.x*0.5, aa);
      float hH = pH*mix(uLow, 1.0, sH)*(1.0 - uHRnd*rh), hV = pV*mix(uLow, 1.0, sV)*(1.0 - uHRnd*rv);
      bool topH = hH >= hV; float o;
      if(uOut < 0.5) o = max(hH, hV);
      else if(uOut < 1.5) o = topH && pH > 0.0 ? 1.0 : 0.0;
      else if(uOut < 2.5) o = !topH && pV > 0.0 ? 1.0 : 0.0;
      else if(uOut < 3.5) o = pH + pV > 0.0 ? (topH ? rh : rv) : 0.0;
      else o = clamp(max(pH, pV)*8.0, 0.0, 1.0);
      gl_FragColor = vec4(vec3(o), 1.0);
    }`, { uCount: V2(), uWidth: V2(), uKind: V(0), uN: V(2), uRound: V(0), uBend: V(0.3), uLow: V(0.5), uHRnd: V(0), uOut: V(0), uTx: V(0.001) }),
  // Shape splatter (Designer's): one shape per grid cell, thrown about, sized, turned and layered
  splatter: op(`uniform float uAmt, uSize, uSizeRnd, uRot, uRotRnd, uPosRnd, uHRnd, uMaskRnd, uShape, uSpec, uNIn, uBlend, uOut, uHasBg, uHasMask, uMaskThr, uHasScale, uFlip; uniform vec2 uStr;
    uniform sampler2D uP0, uP1, uP2, uP3, uBg, uMMask, uMScale;
    ${SHAPE_GLSL}
    float pin(float i, vec2 t){ vec4 c; if(i < 0.5) c = texture2D(uP0, t); else if(i < 1.5) c = texture2D(uP1, t); else if(i < 2.5) c = texture2D(uP2, t); else c = texture2D(uP3, t); return dot(c.rgb, vec3(0.299, 0.587, 0.114)); }
    void main(){
      vec2 p = vUv*uAmt; vec2 c0 = floor(p);
      float best = 0.0, bestOrd = -1.0, bestId = 0.0, sum = 0.0, gen = 0.0;
      for(int y = -2; y <= 2; y++) for(int x = -2; x <= 2; x++){
        vec2 c = c0 + vec2(float(x), float(y)); vec2 cw = mod(c, uAmt);
        vec2 r = hash22(cw + 0.31), r2 = hash22(cw + 17.7), r3 = hash22(cw + 41.3);
        if(r3.x < uMaskRnd) continue;
        vec2 ctr = c + 0.5 + (r - 0.5)*2.0*uPosRnd;
        if(uHasMask > 0.5 && texture2D(uMMask, fract((ctr)/uAmt)).r < uMaskThr) continue;
        float sc = uSize*(1.0 - uSizeRnd*r2.x); if(uHasScale > 0.5) sc *= texture2D(uMScale, fract(ctr/uAmt)).r;
        if(sc <= 0.001) continue;
        float a = (uRot + (r2.y - 0.5)*uRotRnd)*6.2831853;
        vec2 d = p - ctr; vec2 q = vec2(cos(a)*d.x + sin(a)*d.y, -sin(a)*d.x + cos(a)*d.y)/sc/max(uStr, vec2(0.05));
        if(uFlip > 0.5 && r3.y < 0.5) q.x = -q.x;
        if(max(abs(q.x), abs(q.y)) > 1.0) continue;
        float v = uShape < 0.5 ? pin(floor(r3.y*uNIn), q*0.5 + 0.5) : shape(uShape, q, uSpec);
        if(v <= 0.0) continue;
        float h = v*(1.0 - uHRnd*hash12(cw + 3.3));
        sum += h;
        float ord = hash12(cw + 9.1);
        if(uBlend > 2.5){ gen = mix(gen, blendMode(vec3(gen), vec3(h), uBlend - 3.0).x, smoothstep(0.0, 0.05, v)); if(ord > bestOrd){ bestOrd = ord; bestId = ord; } }
        else if(uBlend < 0.5){ if(h > best){ best = h; bestId = ord; } }        // max
        else if(ord > bestOrd){ bestOrd = ord; best = h; bestId = ord; }  // layered: each shape fully over the ones under it
      }
      float hgt = uBlend > 2.5 ? clamp(gen, 0.0, 1.0) : uBlend > 1.5 ? min(sum, 1.0) : best;
      float bg = uHasBg > 0.5 ? texture2D(uBg, vUv).r : 0.0;
      float o = uOut < 0.5 ? max(hgt, bg) : uOut < 1.5 ? (hgt > 0.0 ? bestId : 0.0) : (hgt > 0.0 ? 1.0 : 0.0);
      gl_FragColor = vec4(vec3(o), 1.0);
    }`, { uAmt: V(8), uSize: V(0.6), uSizeRnd: V(0), uRot: V(0), uRotRnd: V(0), uPosRnd: V(0.5), uHRnd: V(0), uMaskRnd: V(0), uShape: V(2), uSpec: V(0.2), uNIn: V(1), uBlend: V(0), uOut: V(0),
      uHasBg: V(0), uHasMask: V(0), uMaskThr: V(0.5), uHasScale: V(0), uFlip: V(0), uStr: { value: new THREE.Vector2(1, 1) }, uP0: T(), uP1: T(), uP2: T(), uP3: T(), uBg: T(), uMMask: T(), uMScale: T() }),
  // Creases: folded, ridged noise (sharp crease lines), warped
  creases: op(`uniform vec2 uPer; uniform float uOct, uSharp, uWarp, uInv;
    void main(){
      vec2 w = vec2(gnoise(vUv*uPer*0.5 + 3.1, uPer*0.5), gnoise(vUv*uPer*0.5 + 7.9, uPer*0.5));
      vec2 uv = vUv + w*uWarp; vec2 per = uPer; float s = 0.0, a = 1.0, n = 0.0;
      for(int i = 0; i < 8; i++){ if(float(i) >= uOct) break; float k = 1.0 - abs(gnoise(uv*per, per))*2.2; s += a*pow(clamp(k, 0.0, 1.0), uSharp); n += a; a *= 0.5; per *= 2.0; }
      float v = s/n; v = uInv > 0.5 ? 1.0 - v : v; gl_FragColor = vec4(vec3(v), 1.0);
    }`, { uPer: V2(), uOct: V(4), uSharp: V(4), uWarp: V(0.1), uInv: V(0) }),
  // Normal combine: whiteout, detail-oriented (reoriented normal mapping) or linear
  ncomb: op(`uniform sampler2D uA, uB; uniform float uMode, uAmt;
    void main(){
      vec3 a = texture2D(uA, vUv).rgb*2.0 - 1.0, b = texture2D(uB, vUv).rgb*2.0 - 1.0; b.xy *= uAmt; b = normalize(b); a = normalize(a);
      vec3 r;
      if(uMode < 0.5) r = normalize(vec3(a.xy + b.xy, a.z*b.z));
      else if(uMode < 1.5){ vec3 t = a + vec3(0.0, 0.0, 1.0); vec3 u = b*vec3(-1.0, -1.0, 1.0); r = normalize(t*dot(t, u)/t.z - u); }
      else r = normalize(a + vec3(b.xy, 0.0));
      gl_FragColor = vec4(r*0.5 + 0.5, 1.0);
    }`, { uA: T(), uB: T(), uMode: V(0), uAmt: V(1) }),
  // more patterns, one pass: 0 scales, 1 polygons, 2 stars, 3 triangle grid, 4 chain-link mesh, 5 starburst, 6 chevron
  patx: op(`uniform float uMode, uCount, uSize, uSoft, uRot, uSides, uInner, uSpec, uOut, uTx; uniform vec2 uStr;
    vec2 rotv(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(c*v.x - s*v.y, s*v.x + c*v.y); }
    float poly(vec2 q, float n){ float a = atan(q.y, q.x); float k = 6.2831853/n; return length(q)*cos(mod(a + k*0.5, k) - k*0.5)/cos(k*0.5); }
    float star(vec2 q, float n, float inner){ float a = atan(q.y, q.x); float k = 6.2831853/n; float t = abs(mod(a, k)/k - 0.5)*2.0; float rr = mix(inner, 1.0, pow(t, 1.5)); return length(q)/rr; }
    float edge(float d, float aa){ return clamp((uSize - d)/max(uSoft, aa), 0.0, 1.0); }
    void main(){
      float aa = max(uTx*uCount*2.0, 1e-4); vec2 p = vUv*uCount; vec2 c = floor(p), f = fract(p); float v = 0.0, id = hash12(mod(c, uCount) + 1.3), m = 0.0;
      if(uMode < 0.5){                      // scales (arc pavement): rows of round scales, each over the row above it
        float bo = -1e9;
        for(int g = 0; g < 2; g++) for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++){
          vec2 ctr = c + vec2(float(x), float(y)) + (g == 0 ? vec2(0.5, 0.0) : vec2(0.0, 0.5)); float r = length((p - ctr)/uStr)/max(0.05, uSize*0.75);
          if(r < 1.0 && -ctr.y > bo){ bo = -ctr.y; v = pow(1.0 - r, 0.4 + uSpec*2.0); m = 1.0; id = hash12(mod(ctr*2.0, uCount*2.0) + 4.0); }
        }
      } else if(uMode < 1.5){ float d = poly(rotv(f - 0.5, uRot)*2.0/uStr, uSides); v = edge(d, aa); m = step(0.001, v); }
      else if(uMode < 2.5){ float d = star(rotv(f - 0.5, uRot)*2.0/uStr, uSides, uInner); v = edge(d, aa); m = step(0.001, v); }
      else if(uMode < 3.5){                 // triangles pointing up and down in rows (base 1, height 1), bevelled
        vec2 q = vec2(p.x, floor(uCount*0.5 + 0.5)*2.0*vUv.y); float s1 = q.x + 0.5*q.y, s2 = q.x - 0.5*q.y; float fy = fract(q.y);
        float d = min(min(fy, 1.0 - fy), min(min(fract(s1), 1.0 - fract(s1)), min(fract(s2), 1.0 - fract(s2)))*0.8944);
        float g = (1.0 - uSize)*0.15; v = clamp((d - g)/max(uSoft*0.3 + 0.002, aa), 0.0, 1.0); m = step(0.001, v);
        id = hash12(mod(vec2(floor(s1) + floor(s2)*31.0, floor(q.y)), vec2(uCount*64.0, uCount*2.0)) + 2.0);
      } else if(uMode < 4.5){               // chain-link mesh: diagonal wires going over and under
        float u1 = p.x + p.y, u2 = p.x - p.y; float d1 = abs(fract(u1) - 0.5), d2 = abs(fract(u2) - 0.5); float w = uSize*0.5; aa = max(uTx*uCount*1.5, 1e-4);
        float s1 = clamp((w - d1)/aa, 0.0, 1.0), s2 = clamp((w - d2)/aa, 0.0, 1.0);
        float over = mod(floor(u1) + floor(u2), 2.0);
        float b1 = 0.6 + 0.4*(over > 0.5 ? 1.0 : 0.0), b2 = 0.6 + 0.4*(over > 0.5 ? 0.0 : 1.0);
        float h1 = s1*sqrt(max(0.0, 1.0 - (d1/w)*(d1/w)))*b1, h2 = s2*sqrt(max(0.0, 1.0 - (d2/w)*(d2/w)))*b2;
        v = max(h1, h2); m = max(s1, s2);
      } else if(uMode < 5.5){               // starburst: rays from the middle of each cell
        vec2 q = rotv(f - 0.5, uRot)/uStr; float a = atan(q.y, q.x); float r = length(q)*2.0;
        v = pow(0.5 + 0.5*cos(a*uSides), 1.0 + uSpec*20.0)*clamp(1.2 - r*(1.0 - uSize*0.5), 0.0, 1.0); m = step(0.05, v);
      } else {                              // chevron (zigzag stripes)
        float z = fract(p.y + abs(fract(p.x) - 0.5)*(0.5 + uSpec*3.0)); float d = abs(z - 0.5)*2.0;
        v = clamp((uSize - d)/max(uSoft, aa), 0.0, 1.0); m = step(0.001, v); id = hash12(vec2(floor(p.y + abs(fract(p.x) - 0.5)*(0.5 + uSpec*3.0)), 2.0));
      }
      float o = uOut < 0.5 ? v : uOut < 1.5 ? m : m*id;
      gl_FragColor = vec4(vec3(o), 1.0);
    }`, { uMode: V(0), uCount: V(8), uSize: V(0.8), uSoft: V(0.05), uRot: V(0), uSides: V(6), uInner: V(0.45), uSpec: V(0.3), uOut: V(0), uTx: V(0.001), uStr: { value: new THREE.Vector2(1, 1) } }),
  // More generators (Designer-style): uMode 0 soft fibers, 1 weave 2 (cords), 2 cube 3D, 3 waveform, 4 spiral, 5 crosshatch,
  // 6 bubbles, 7 rings, 8 mosaic (random squares split in four), 9 knit
  gen3: op(`uniform float uMode, uCount, uSize, uLen, uAngle, uRnd, uSoft, uSpec, uOut, uN, uTx; uniform vec2 uStr;
    float seg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float t = clamp(dot(pa, ba)/max(dot(ba, ba), 1e-8), 0.0, 1.0); return length(pa - ba*t); }
    vec2 rotv(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(c*v.x - s*v.y, s*v.x + c*v.y); }
    void main(){
      float aa = max(uTx*uCount*1.5, 1e-4); float v = 0.0, m = 0.0, id = 0.0;
      if(uMode < 0.5){                      // fibers: strands with a soft (gaussian) profile, waving across; layered
        vec2 p = vUv*uCount; vec2 c = floor(p);
        for(int y = -2; y <= 2; y++) for(int x = -2; x <= 2; x++) for(int k = 0; k < 3; k++){
          if(float(k) >= uN) break;
          vec2 cc = c + vec2(float(x), float(y)); vec2 cw = mod(cc, uCount) + float(k)*23.0;
          vec2 r = hash22(cw), r2 = hash22(cw + 7.7);
          float a = uAngle + (r2.x - 0.5)*uRnd*3.14159; vec2 dir = vec2(cos(a), sin(a)), nrm = vec2(-dir.y, dir.x);
          float L = uLen*(0.6 + 0.4*r2.y); vec2 a0 = cc + r - dir*L*0.5;
          vec2 q = p - a0; float t = dot(q, dir); if(t < -1.0 || t > L + 1.0) continue;
          float off = dot(q, nrm) - sin(t/max(L, 1e-3)*6.2831853*(0.5 + r.x) + r.y*6.28)*uSpec*0.5;
          float tt = clamp(t/L, 0.0, 1.0); float ends = smoothstep(0.0, 0.15, tt)*smoothstep(1.0, 0.85, tt);
          float w = uSize*0.25; float prof = uSoft > 0.01 ? exp(-off*off/(w*w*(0.3 + uSoft*3.0))) : clamp((w - abs(off))/aa, 0.0, 1.0);
          float b = (0.35 + 0.65*hash12(cw + 2.0))*ends*prof;
          v = uOut < 0.5 ? max(v, b) : v + b*0.5;
        }
        v = clamp(v, 0.0, 1.0); m = step(0.05, v);
      } else if(uMode < 1.5){               // weave 2: cords going up, each a row of slanted strands (rope)
        vec2 p = vec2(vUv.x*uCount, vUv.y*uCount*uLen); float col = floor(p.x); float fx = fract(p.x);
        float dirc = uSpec > 0.5 ? (mod(col, 2.0) < 0.5 ? 1.0 : -1.0) : 1.0;
        float w = clamp(uSize, 0.05, 1.0); float dx = (fx - 0.5)*2.0/w; float across = sqrt(max(0.0, 1.0 - dx*dx));
        float sl = p.y + dirc*(fx - 0.5)*uRnd*2.0; float u = fract(sl); float along = sqrt(max(0.0, 1.0 - pow((u - 0.5)*2.0, 2.0)));
        v = across*mix(1.0, along, 0.85)*step(abs(dx), 1.0); m = step(abs(dx), 1.0); id = hash12(vec2(mod(col, uCount), floor(sl) + 3.0));
      } else if(uMode < 2.5){               // cube 3D: an isometric stack of cubes (hexagons split in three faces)
        float R = max(1.0, floor(uCount/1.7320508 + 0.5)); vec2 p = vec2(vUv.x*uCount, vUv.y*R*1.7320508);
        vec2 A = vec2(1.0, 1.7320508), H = A*0.5; vec2 ga = mod(p, A) - H, gb = mod(p - H, A) - H; vec2 q = dot(ga, ga) < dot(gb, gb) ? ga : gb; vec2 cid = p - q;
        float an = atan(q.y, q.x); float face = an > 0.5236 && an < 2.618 ? 0.0 : (an >= 2.618 || an < -1.5708 ? 1.0 : 2.0);
        // distance to the hexagon's rim and to the three inner edges (for gaps)
        vec2 aq = abs(q); float hexd = 0.5 - max(aq.x, dot(aq, vec2(0.5, 0.8660254)));
        float e1 = abs(dot(q, vec2(-0.5, 0.8660254))), e2 = abs(dot(q, vec2(0.5, 0.8660254))), e3 = abs(q.x);
        float inner = face < 0.5 ? min(e1, e2) : face < 1.5 ? min(e2, e3) : min(e1, e3);
        float gap = uSoft*0.1; float edge = clamp((min(hexd, inner) - gap)/max(aa*0.5, 1e-4), 0.0, 1.0);
        float shade = face < 0.5 ? 1.0 : face < 1.5 ? mix(1.0, 0.55, uSpec) : mix(1.0, 0.25, uSpec);
        v = shade*edge; m = edge; id = hash12(mod(cid*2.0, vec2(uCount*2.0, R*4.0)) + face);
      } else if(uMode < 3.5){               // waveform: wavy lines, each its own phase
        float y = vUv.y*uCount; float ln = floor(y + 0.5); float ph = hash12(vec2(mod(ln, uCount), 1.7))*uRnd*6.2831853;
        float wv = sin(vUv.x*6.2831853*max(1.0, floor(uLen + 0.5)) + ph)*uSpec*0.5; float d = abs(y - ln - wv);
        float w = uSize*0.5; v = uSoft > 0.01 ? exp(-d*d/(w*w*(0.2 + uSoft*2.0))) : clamp((w - d)/aa, 0.0, 1.0); m = step(0.05, v); id = hash12(vec2(mod(ln, uCount), 9.0));
      } else if(uMode < 4.5){               // spiral arms round the middle of each cell
        vec2 q = (fract(vUv*uCount) - 0.5)/uStr; float r = length(q)*2.0, a = atan(q.y, q.x);
        float s = fract((a/6.2831853)*max(1.0, uN) - r*uLen); float d = abs(s - 0.5)*2.0;
        v = clamp((uSize - d)/max(uSoft, aa*4.0), 0.0, 1.0)*smoothstep(1.0, 0.95, r); m = step(0.05, v);
      } else if(uMode < 5.5){               // crosshatch: two (or more) sets of lines, each line its own thickness
        vec2 p = vUv*uCount; float acc = 0.0;
        for(int k = 0; k < 4; k++){ if(float(k) >= uN) break;
          vec2 dir = k == 0 ? vec2(1.0, 1.0) : k == 1 ? vec2(1.0, -1.0) : k == 2 ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
          float u = dot(p, dir); float ln = floor(u + 0.5); float jw = 1.0 - uRnd*hash12(vec2(ln, float(k)*5.0 + 1.0));
          float jo = (hash12(vec2(ln, float(k)*5.0 + 3.0)) - 0.5)*uRnd*0.4; float d = abs(u - ln - jo)/length(dir);
          float w = uSize*0.25*jw; acc = max(acc, clamp((w - d)/max(uSoft*0.2, aa), 0.0, 1.0)); }
        v = acc; m = step(0.05, v);
      } else if(uMode < 6.5){               // bubbles: rings of random size, a few per cell
        vec2 p = vUv*uCount; vec2 c = floor(p);
        for(int y = -1; y <= 1; y++) for(int x = -1; x <= 1; x++) for(int k = 0; k < 3; k++){
          vec2 cc = c + vec2(float(x), float(y)); vec2 cw = mod(cc, uCount) + float(k)*31.0; vec2 r = hash22(cw);
          float rad = uLen*0.5*(1.0 - uRnd*hash12(cw + 4.0)); float d = length((p - cc - r)/uStr);
          float ring = uSpec > 0.5 ? clamp(1.0 - abs(d - rad*(1.0 - uSize*0.5))/(rad*uSize*0.5 + aa), 0.0, 1.0) : sqrt(max(0.0, 1.0 - (d*d)/(rad*rad)));
          v = max(v, ring);
        }
        m = step(0.05, v);
      } else if(uMode < 7.5){               // rings: concentric rings in each cell
        vec2 q = (fract(vUv*uCount) - 0.5)*2.0/uStr; float r = length(q); float t = r*uN; float ri = floor(t);
        float d = abs(fract(t) - 0.5)*2.0; float j = 1.0 - uRnd*hash12(vec2(ri, 2.0));
        v = (uSoft > 0.01 ? smoothstep(uSize + uSoft, uSize - uSoft*0.5, d) : step(d, uSize))*j*step(r, 1.0); m = step(0.05, v); id = hash12(vec2(ri, 8.0));
      } else if(uMode < 8.5){               // mosaic: squares split in four at random, down to uN levels, with gaps and bevel
        vec2 p = fract(vUv); float sz = 1.0/uCount; vec2 cell = floor(p/sz);
        for(int l = 0; l < 5; l++){ if(float(l) >= uN) break; if(hash12(cell + float(l)*13.7 + sz) > uRnd) break; sz *= 0.5; cell = floor(p/sz); }
        vec2 f = fract(p/sz); float d = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y))*sz; float g = uSize*0.01;
        v = clamp((d - g)/max(uSoft*0.02 + aa*0.3/uCount, 1e-5), 0.0, 1.0); m = step(0.001, v); id = hash12(cell + sz*7.0);
      } else {                              // knit: columns of V stitches
        vec2 p = vec2(vUv.x*uCount, vUv.y*uCount*uLen); vec2 c = floor(p); vec2 f = fract(p);
        float side = f.x < 0.5 ? -1.0 : 1.0; vec2 q = vec2((f.x - 0.5)*2.0, f.y);
        vec2 lp = vec2(abs(q.x) - 0.5, q.y - 0.5 - abs(q.x)*uSpec*0.6); lp = rotv(lp, 0.6);
        float e = length(lp/vec2(0.42*uSize + 0.05, 0.75)); v = sqrt(max(0.0, 1.0 - e*e)); m = step(0.001, v); id = hash12(mod(c, vec2(uCount, uCount*uLen)) + side);
      }
      float o = uOut < 0.5 || uMode < 0.5 ? v : uOut < 1.5 ? m : m*id;
      if(uMode < 0.5 && uOut > 1.5) o = m;
      gl_FragColor = vec4(vec3(o), 1.0);
    }`, { uMode: V(0), uCount: V(8), uSize: V(0.5), uLen: V(1), uAngle: V(0), uRnd: V(0), uSoft: V(0), uSpec: V(0), uOut: V(0), uN: V(1), uTx: V(0.001), uStr: { value: new THREE.Vector2(1, 1) } }),
  // More filters (Designer-style): 0 multi-directional warp, 1 non-uniform / anisotropic blur, 2 radial (zoom) blur,
  // 3 spin blur, 4 cartesian → polar, 5 polar → cartesian, 6 distance, 7 histogram select, 8 replace color, 9 normal
  // invert, 10 normal normalize, 11 normal intensity, 12 gradient dynamic, 13 non-uniform directional warp, 14 dissolve,
  // 15 pinch / bulge, 16 ripple, 17 tile random offset
  fx3: op(`uniform sampler2D uA, uB; uniform float uMode, uAmt, uAngle, uN, uSpec, uSize, uSoft, uOut, uHasB, uTx; uniform vec2 uC; uniform vec3 uC1, uC2;
    vec2 rotv(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(c*v.x - s*v.y, s*v.x + c*v.y); }
    float bv(vec2 q){ return uHasB > 0.5 ? texture2D(uB, q).r : 1.0; }
    void main(){
      vec4 o = texture2D(uA, vUv);
      if(uMode < 0.5){                      // multi-directional warp: pushed along N directions by the intensity input
        int N = int(uN + 0.5); float steps = 1.0 + floor(uSize*7.0 + 0.5);
        if(uOut > 2.5){ vec2 q = vUv; for(int i = 0; i < 16; i++){ if(i >= N) break; float a = uAngle + 6.2831853*float(i)/float(N); q += vec2(cos(a), sin(a))*uAmt*bv(q)/float(N); } o = texture2D(uA, q); }
        else { vec4 acc = uOut < 0.5 ? vec4(0.0) : uOut < 1.5 ? vec4(-1e9) : vec4(1e9); float k = uAmt*bv(vUv);
          for(int i = 0; i < 16; i++){ if(i >= N) break; float a = uAngle + 6.2831853*float(i)/float(N); vec2 d = vec2(cos(a), sin(a))*k;
            vec4 s = vec4(0.0); for(int j = 1; j <= 8; j++){ if(float(j) > steps) break; s += texture2D(uA, vUv + d*float(j)/steps); } s /= steps;
            acc = uOut < 0.5 ? acc + s : uOut < 1.5 ? max(acc, s) : min(acc, s); }
          o = uOut < 0.5 ? acc/float(N) : acc; }
      } else if(uMode < 1.5){               // blur over a disc (an ellipse when anisotropic), its size from the second input
        float r = uAmt*bv(vUv); vec4 s = vec4(0.0); float n = 0.0;
        for(int i = 0; i < 48; i++){ float t = (float(i) + 0.5)/48.0; float a = float(i)*2.3999632; vec2 d = vec2(cos(a), sin(a))*sqrt(t)*r;
          d.y *= 1.0 - uSpec; d = rotv(d, uAngle); float w = exp(-t*2.0); s += texture2D(uA, vUv + d)*w; n += w; }
        o = s/n;
      } else if(uMode < 2.5){               // zoom blur towards / away from a point
        vec4 s = vec4(0.0); for(int i = 0; i < 32; i++){ float t = float(i)/31.0; s += texture2D(uA, uC + (vUv - uC)*(1.0 - uAmt*t)); } o = s/32.0;
      } else if(uMode < 3.5){               // spin blur round a point
        vec4 s = vec4(0.0); for(int i = 0; i < 32; i++){ float t = (float(i)/31.0 - 0.5)*uAmt; s += texture2D(uA, uC + rotv(vUv - uC, t)); } o = s/32.0;
      } else if(uMode < 4.5){               // cartesian to polar: the tile wrapped round the middle
        vec2 q = vUv - 0.5; float a = atan(q.y, q.x)/6.2831853 + 0.5; float r = length(q)*2.0; o = texture2D(uA, vec2(fract(a + uAngle/6.2831853), clamp(1.0 - r, 0.0, 1.0)));
      } else if(uMode < 5.5){               // polar to cartesian: unwrap a round picture into strips
        float a = (vUv.x - uAngle/6.2831853)*6.2831853; float r = (1.0 - vUv.y)*0.5; o = texture2D(uA, vec2(0.5) + vec2(cos(a), sin(a))*r);
      } else if(uMode < 6.5){               // distance from the light shapes (searched round each pixel, out to the max distance)
        float best = texture2D(uA, vUv).r > 0.5 ? 0.0 : 1.0;
        if(best > 0.0) for(int i = 0; i < 24; i++){ float a = float(i)*0.2617994; vec2 d = vec2(cos(a), sin(a));
          for(int j = 1; j <= 24; j++){ float t = float(j)/24.0; if(t >= best) break; if(texture2D(uA, vUv + d*t*uAmt).r > 0.5){ best = t; break; } } }
        float v = 1.0 - best; o = vec4(vec3(uOut > 0.5 ? best : v), 1.0);
      } else if(uMode < 7.5){               // histogram select: a band of grays becomes white
        float v = dot(o.rgb, vec3(0.299, 0.587, 0.114)); float d = abs(v - uSpec); float h = uSize*0.5;
        o = vec4(vec3(1.0 - smoothstep(h, h + max(uSoft, 1e-3), d)), 1.0);
      } else if(uMode < 8.5){               // replace color: shift the colors near one toward another, keeping the shading
        float d = length(o.rgb - uC1); float k = 1.0 - smoothstep(uSize, uSize + max(uSoft, 1e-3), d);
        o = vec4(clamp(o.rgb + (uC2 - uC1)*k, 0.0, 1.0), 1.0);
      } else if(uMode < 9.5){ vec3 n = o.rgb; if(uOut < 0.5 || uOut > 1.5) n.g = 1.0 - n.g; if(uOut > 0.5) n.r = 1.0 - n.r; o = vec4(n, 1.0); }   // normal invert
      else if(uMode < 10.5){ vec3 n = normalize(o.rgb*2.0 - 1.0); o = vec4(n*0.5 + 0.5, 1.0); }                                                   // normal normalize
      else if(uMode < 11.5){ vec3 n = o.rgb*2.0 - 1.0; n.xy *= uAmt; o = vec4(normalize(vec3(n.xy, max(n.z, 1e-3)))*0.5 + 0.5, 1.0); }           // normal intensity
      else if(uMode < 12.5){ float v = dot(o.rgb, vec3(0.299, 0.587, 0.114)); o = vec4(texture2D(uB, vec2(clamp(v, 0.002, 0.998), uSpec)).rgb, 1.0); }   // gradient dynamic
      else if(uMode < 13.5){ float a = (uHasB > 0.5 ? texture2D(uB, vUv).r : 0.0)*6.2831853 + uAngle; o = texture2D(uA, vUv + vec2(cos(a), sin(a))*uAmt); }   // directional warp, angle from a map
      else if(uMode < 14.5){ float th = uAmt*(uHasB > 0.5 ? 1.0 : 1.0); vec2 cell = floor(vUv/max(uTx*max(1.0, uSize*32.0), 1e-5));    // dissolve: foreground in random specks
        o = hash12(cell + 1.3) < th ? (uHasB > 0.5 ? texture2D(uB, vUv) : vec4(0.0, 0.0, 0.0, 1.0)) : o; }
      else if(uMode < 15.5){ vec2 q = vUv - uC; float r = length(q)/max(uSize, 1e-3); float k = r < 1.0 ? pow(r, uAmt < 0.0 ? 1.0 - uAmt : 1.0/(1.0 + uAmt)) : r; o = texture2D(uA, uC + (r > 0.0 ? q/r*k*uSize : q)); }   // pinch / bulge
      else if(uMode < 16.5){ vec2 d = rotv(vec2(0.0, 1.0), uAngle); float w = sin(dot(vUv, rotv(vec2(1.0, 0.0), uAngle))*6.2831853*max(1.0, floor(uN + 0.5))); o = texture2D(uA, vUv + d*w*uAmt); }   // ripple
      else { vec2 cell = floor(vUv*uN); vec2 r = (hash22(mod(cell, uN)) - 0.5)*uAmt; o = texture2D(uA, fract(vUv + (uOut > 0.5 ? floor(r*uN)/uN : r))); }   // tile random offset
      gl_FragColor = vec4(o.rgb, 1.0);
    }`, { uA: T(), uB: T(), uMode: V(0), uAmt: V(0.1), uAngle: V(0), uN: V(4), uSpec: V(0), uSize: V(0.5), uSoft: V(0.1), uOut: V(0), uHasB: V(0), uTx: V(0.001), uC: { value: new THREE.Vector2(0.5, 0.5) }, uC1: { value: new THREE.Vector3() }, uC2: { value: new THREE.Vector3() } }),
  // Flood fill outputs: uF holds per pixel its shape's box (rg center, ba size, in the tile); uA the shapes
  ffout: op(`uniform sampler2D uF, uA, uP; uniform float uMode, uAng, uAngRnd, uRotRnd, uScaleRnd, uKeep, uHasP, uLumRnd;
    vec3 hsv2rgb(vec3 c){ vec3 p = abs(fract(c.xxx + vec3(0.0, 2.0/3.0, 1.0/3.0))*6.0 - 3.0); return c.z*mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }
    void main(){
      vec4 f = texture2D(uF, vUv); float m = texture2D(uA, vUv).r;
      if(f.b <= 0.0){ gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
      vec2 id = floor(f.rg*4096.0 + 0.5); float r1 = hash12(id + 1.7), r2 = hash12(id + 9.3), r3 = hash12(id + 23.1);
      vec2 d = vUv - f.rg; d -= floor(d + 0.5);                       // from the shape's center (across the tile's edge too)
      vec3 o;
      if(uMode < 0.5) o = vec3(1.0 - uLumRnd + uLumRnd*r1);                                    // random gray
      else if(uMode < 1.5) o = hsv2rgb(vec3(r1, 0.5 + 0.4*r2, 0.55 + 0.4*r3));                    // random color
      else if(uMode < 2.5){ float a = uAng + (r1 - 0.5)*uAngRnd*6.2831853; vec2 dir = vec2(cos(a), sin(a));   // gradient across each shape
        float ext = 0.5*(abs(dir.x)*f.b + abs(dir.y)*f.a); o = vec3(clamp(0.5 + dot(d, dir)/max(ext*2.0, 1e-5), 0.0, 1.0)); }
      else if(uMode < 3.5) o = vec3(clamp(max(f.b, f.a), 0.0, 1.0));                           // box size
      else if(uMode < 4.5) o = vec3(fract(f.rg), 0.0);                                         // box center as red / green
      else {                                                                                  // a pattern fitted into each shape's box
        float a = (r1 - 0.5)*uRotRnd*6.2831853; float sc = 1.0 - uScaleRnd*r2;
        vec2 q = d/max(vec2(f.b, f.a), vec2(1e-5)); if(uKeep > 0.5) q = d/max(f.b, f.a);
        q = vec2(cos(a)*q.x + sin(a)*q.y, -sin(a)*q.x + cos(a)*q.y)/sc + 0.5;
        float inside = step(0.0, q.x)*step(q.x, 1.0)*step(0.0, q.y)*step(q.y, 1.0);
        o = uHasP > 0.5 ? texture2D(uP, clamp(q, 0.0, 1.0)).rgb*inside : vec3(inside);
        o *= 1.0 - uLumRnd*r3;
      }
      gl_FragColor = vec4(o*step(0.5, m), 1.0);
    }`, { uF: T(), uA: T(), uP: T(), uMode: V(0), uAng: V(0), uAngRnd: V(0), uRotRnd: V(0), uScaleRnd: V(0), uKeep: V(1), uHasP: V(0), uLumRnd: V(1) }),
  // more generators, one pass: 0 fibers, 1 fur, 2 dirt, 3 fluid, 4 truchet, 5 uneven / skewed bricks, 6 studs, 7 inlets,
  // 8 square wire mesh, 9 circular splatter, 10 lava (uOut picks height, heat, color, emission or roughness)
  genx: op(`uniform float uMode, uCount, uSize, uLen, uAngle, uSpread, uSpec, uRnd, uOut, uTx, uRings, uRad, uWarp, uCool; uniform vec3 uC1, uC2, uC3; uniform vec2 uStr;
    float seg(vec2 p, vec2 a, vec2 b){ vec2 pa = p - a, ba = b - a; float t = clamp(dot(pa, ba)/max(dot(ba, ba), 1e-8), 0.0, 1.0); return length(pa - ba*t); }
    float aa(){ return max(uTx*uCount*1.5, 1e-4); }
    void main(){
      vec2 p = vUv*uCount; vec2 c = floor(p), f = fract(p); vec3 o = vec3(0.0);
      if(uMode < 1.5){                          // fibers (long, curving, many angles) and fur (short strands, one way)
        float fur = step(0.5, uMode); float v = 0.0;
        for(int y = -2; y <= 2; y++) for(int x = -2; x <= 2; x++) for(int k = 0; k < 3; k++){
          vec2 cc = c + vec2(float(x), float(y)); vec2 cw = mod(cc, uCount) + float(k)*17.0;
          vec2 r = hash22(cw), r2 = hash22(cw + 5.3);
          float a = uAngle + (r2.x - 0.5)*(fur > 0.5 ? uSpread : 6.2831853*(0.25 + uSpread));
          vec2 dir = vec2(cos(a), sin(a)); float L = uLen*(0.5 + 0.5*r2.y);
          vec2 a0 = cc + r; vec2 bend = vec2(-dir.y, dir.x)*(r.x - 0.5)*uSpec*L;
          vec2 m = a0 + dir*L*0.5 + bend; vec2 b0 = a0 + dir*L;
          float d = min(seg(p, a0, m), seg(p, m, b0));
          float w = uSize*0.14*(fur > 0.5 ? (1.0 - clamp(dot(p - a0, dir)/L, 0.0, 1.0)) : 1.0);
          float t = clamp(dot(p - a0, dir)/L, 0.0, 1.0);
          v = max(v, clamp((w - d)/aa(), 0.0, 1.0)*(0.4 + 0.6*hash12(cw + 2.0))*(fur > 0.5 ? 0.5 + 0.5*t : 1.0));
        }
        o = vec3(v);
      } else if(uMode < 2.5){                   // dirt: blotches and specks
        vec2 per = vec2(uCount); float b = fbm(vUv, per*0.5, 6, 0.6); float sp = fbm(vUv, per*4.0, 3, 0.5);
        float blot = smoothstep(0.55 - uSpec*0.3, 0.75, b); float specks = step(0.9 - uSize*0.25, hash12(floor(vUv*per*16.0)))*smoothstep(0.4, 0.7, sp);
        o = vec3(clamp(blot*0.8 + specks + (b - 0.5)*0.3, 0.0, 1.0));
      } else if(uMode < 3.5){                   // fluid: noise folded through itself twice (marbled, liquid swirls)
        vec2 per = vec2(uCount); vec2 q = vec2(fbm(vUv, per, 4, 0.5), fbm(vUv + 0.37, per, 4, 0.5));
        vec2 r = vec2(fbm(vUv + uWarp*q + 0.13, per, 4, 0.5), fbm(vUv + uWarp*q + 0.71, per, 4, 0.5));
        float v = fbm(vUv + uWarp*r, per, 5, 0.55); o = vec3(mix(v, 1.0 - abs(v*2.0 - 1.0), uSpec));
      } else if(uMode < 4.5){                   // truchet: a quarter arc at two corners of each cell, turned at random
        vec2 q = f; if(hash12(mod(c, uCount)) < 0.5) q.x = 1.0 - q.x;
        float d = min(abs(length(q) - 0.5), abs(length(q - 1.0) - 0.5)); float w = uSize*0.25;
        o = vec3(clamp((w - d)/aa(), 0.0, 1.0)*mix(1.0, sqrt(max(0.0, 1.0 - (d/w)*(d/w))), uSpec));
      } else if(uMode < 5.5){                   // uneven bricks: rows of bricks of random lengths, skewed
        float rows = uCount; float row = floor(vUv.y*rows); float x = vUv.x*uCount*2.0 + (vUv.y*rows - row)*uAngle*2.0 + hash12(vec2(row, 1.0))*7.0;
        float cell = floor(x); float L = cell, R = cell + 1.0; float cols = uCount*2.0;
        for(int i = 0; i < 6; i++){ if(hash12(vec2(mod(L, cols), row + 3.0)) < uRnd) L -= 1.0; else break; }
        for(int i = 0; i < 6; i++){ if(hash12(vec2(mod(R, cols), row + 3.0)) < uRnd) R += 1.0; else break; }
        float dx = min(x - L, R - x)/(uCount*2.0); float fy = vUv.y*rows - row; float dy = min(fy, 1.0 - fy)/rows; float dd = min(dx, dy);
        float g = (1.0 - uSize)*0.02; float v = clamp((dd - g)/max(uSpec*0.02 + uTx, 1e-5), 0.0, 1.0);
        float id = hash12(vec2(mod(L, cols), row));
        o = uOut < 0.5 ? vec3(v) : uOut < 1.5 ? vec3(step(0.001, v)) : vec3(step(0.001, v)*id);
      } else if(uMode < 7.5){                   // studs (raised) and inlets (round recesses with a tube), Roblox-style
        float r = length((f - 0.5)/uStr)*2.0; float R = uSize; float bev = max(uSpec*0.25*R, aa()*2.0);
        if(uMode < 6.5){ float top = clamp((R - r)/bev, 0.0, 1.0); float dome = 1.0 - 0.15*(r/R)*(r/R); o = vec3(top*mix(0.5, 1.0, top)*dome); }
        else { float hole = clamp((r - R)/bev, 0.0, 1.0); float tube = clamp((abs(r - R*0.55) - R*0.12)/bev, 0.0, 1.0); o = vec3(mix(min(1.0, 0.25 + 0.75*hole), max(hole, 0.25 + 0.6*(1.0 - tube)), step(r, R))); }
      } else if(uMode < 8.5){                   // square wire mesh: wires across and up, over and under
        float w = uSize*0.5; float dx = abs(f.x - 0.5), dy = abs(f.y - 0.5);
        float over = mod(c.x + c.y, 2.0); float sx = clamp((w - dy)/aa(), 0.0, 1.0), sy = clamp((w - dx)/aa(), 0.0, 1.0);
        float hx = sx*sqrt(max(0.0, 1.0 - (dy/w)*(dy/w)))*(0.65 + 0.35*(over > 0.5 ? cos(3.14159*(f.x - 0.5)) : 1.0 - cos(3.14159*(f.x - 0.5))));
        float hy = sy*sqrt(max(0.0, 1.0 - (dx/w)*(dx/w)))*(0.65 + 0.35*(over > 0.5 ? 1.0 - cos(3.14159*(f.y - 0.5)) : cos(3.14159*(f.y - 0.5))));
        o = uOut < 0.5 ? vec3(max(hx, hy)) : vec3(max(sx, sy));
      } else if(uMode < 9.5){                   // circular splatter: discs on rings round the middle
        vec2 q = vUv - 0.5; float v = 0.0;
        for(int ri = 0; ri < 8; ri++){ if(float(ri) >= uRings) break;
          float rr = uRad*(float(ri) + 1.0)/uRings; float n = max(1.0, floor(uCount*(float(ri) + 1.0)/uRings + 0.5));
          for(int i = 0; i < 64; i++){ if(float(i) >= n) break;
            float a = (float(i) + uSpec*float(ri))/n*6.2831853 + uAngle; vec2 ctr = vec2(cos(a), sin(a))*rr;
            float sz = uSize*0.08*(1.0 - uRnd*hash12(vec2(float(i), float(ri)))); float d = length((q - ctr)/uStr)/sz;
            v = max(v, d < 1.0 ? sqrt(1.0 - d*d) : 0.0);
          }
        }
        o = vec3(v);
      } else {                                  // lava: cooled crust plates floating on molten rock
        vec2 per = vec2(uCount); vec2 w = vec2(fbm(vUv, per, 4, 0.5), fbm(vUv + 0.5, per, 4, 0.5)) - 0.5;
        vec3 cl = cells(vUv + w*uWarp, per, 1.0);
        float crack = 1.0 - smoothstep(0.0, uSize*0.25 + 0.02, cl.y);                // between the plates
        float n = fbm(vUv + w*uWarp*0.5, per*2.0, 5, 0.55);
        float heat = clamp(crack*(1.2 - uCool) + (n - 0.5)*0.6*(1.0 - uCool) + (1.0 - uCool)*0.35 - uCool*0.35, 0.0, 1.0);
        heat = smoothstep(0.15, 0.85, heat);
        float hgt = clamp((1.0 - heat)*(0.6 + 0.4*n) + (1.0 - crack)*0.15, 0.0, 1.0);
        vec3 crust = mix(uC1*0.6, uC1, n); vec3 glow = mix(uC2, uC3, smoothstep(0.6, 1.0, heat));
        if(uOut < 0.5) o = vec3(hgt);
        else if(uOut < 1.5) o = vec3(heat);
        else if(uOut < 2.5) o = mix(crust, glow, smoothstep(0.3, 0.7, heat));
        else if(uOut < 3.5) o = glow*heat*heat;
        else o = vec3(mix(0.85, 0.35, heat));
      }
      gl_FragColor = vec4(o, 1.0);
    }`, { uMode: V(0), uStr: { value: new THREE.Vector2(1, 1) }, uCount: V(8), uSize: V(0.5), uLen: V(1.5), uAngle: V(0), uSpread: V(0.3), uSpec: V(0.3), uRnd: V(0.4), uOut: V(0), uTx: V(0.001), uRings: V(3), uRad: V(0.4), uWarp: V(0.3), uCool: V(0.5),
      uC1: { value: new THREE.Vector3(0.12, 0.1, 0.09) }, uC2: { value: new THREE.Vector3(0.9, 0.15, 0.0) }, uC3: { value: new THREE.Vector3(1.0, 0.75, 0.2) } }),
  // filters, one pass: 0 vector warp, 1 vector morph, 2 pixelate, 3 fold creases (uA height), 4 settle (dust / moss: uA height, uB occlusion),
  // 5 edge wear (uA edges, uB height)
  fx2: op(`uniform sampler2D uA, uB; uniform float uMode, uAmt, uCount, uAngle, uSpec, uSize, uOut, uTx, uHasB;
    void main(){
      vec4 o;
      if(uMode < 0.5){ vec2 v = texture2D(uB, vUv).rg - 0.5; o = texture2D(uA, vUv + v*uAmt); }
      else if(uMode < 1.5){ vec2 p = vUv; for(int i = 0; i < 16; i++){ p -= (texture2D(uB, p).rg - 0.5)*uAmt/16.0; } o = texture2D(uA, p); }
      else if(uMode < 2.5){ vec2 q = (floor(vUv*uCount) + 0.5)/uCount; o = texture2D(uA, q); }
      else if(uMode < 3.5){                     // folds: straight crease lines across the tile, ridges and valleys
        float h = texture2D(uA, vUv).r; float add = 0.0;
        for(int i = 0; i < 12; i++){ if(float(i) >= uCount) break;
          vec2 r = hash22(vec2(float(i), 3.7)); float a = uAngle + (r.x - 0.5)*6.2831853*uSpec;
          vec2 n = vec2(-sin(a), cos(a)); float d = dot(vUv - hash22(vec2(float(i), 9.1)), n); d -= floor(d + 0.5);
          float k = exp(-abs(d)/max(uSize*0.05, 1e-4)); add += (r.y < 0.5 ? -1.0 : 1.0)*k*(0.5 + 0.5*hash12(vec2(float(i), 1.1)));
        }
        o = vec4(vec3(clamp(h + add*uAmt*0.6, 0.0, 1.0)), 1.0);
      } else if(uMode < 4.5){                   // settle: dust or moss on surfaces facing a way, and in hollows
        float hl = texture2D(uA, vUv - vec2(uTx, 0.0)).r, hr = texture2D(uA, vUv + vec2(uTx, 0.0)).r, hd = texture2D(uA, vUv - vec2(0.0, uTx)).r, hu = texture2D(uA, vUv + vec2(0.0, uTx)).r;
        vec2 g = vec2(hr - hl, hu - hd)/(2.0*uTx)*0.02; vec2 dir = vec2(cos(uAngle), sin(uAngle));
        float facing = clamp(0.5 - dot(g, dir)*4.0, 0.0, 1.0);                   // slopes facing the way it comes from
        float flat_ = 1.0 - clamp(length(g)*3.0, 0.0, 1.0);
        float cav = uHasB > 0.5 ? 1.0 - texture2D(uB, vUv).r : 0.0;
        float n = fbm(vUv, vec2(uCount), 6, 0.6);
        float v = mix(flat_*0.6 + facing*0.4, 1.0, uSpec*cav*1.5) + (n - 0.5)*uSize;
        o = vec4(vec3(smoothstep(1.0 - uAmt - 0.15, 1.0 - uAmt + 0.15, v)), 1.0);
      } else {                                  // edge wear: chips along the edges, broken up
        float e = texture2D(uA, vUv).r; float n = fbm(vUv, vec2(uCount), 6, 0.6); float n2 = fbm(vUv, vec2(uCount*4.0), 4, 0.5);
        float v = e*(0.6 + 0.8*n) + (n2 - 0.5)*0.3; float m = smoothstep(1.0 - uAmt - uSize*0.1, 1.0 - uAmt + uSize*0.1, v);
        float h = uHasB > 0.5 ? texture2D(uB, vUv).r : 0.5;
        o = vec4(vec3(uOut < 0.5 ? m : clamp(h - m*uSpec, 0.0, 1.0)), 1.0);
      }
      gl_FragColor = vec4(o.rgb, 1.0);
    }`, { uA: T(), uB: T(), uMode: V(0), uAmt: V(0.1), uCount: V(8), uAngle: V(0), uSpec: V(0.5), uSize: V(0.5), uOut: V(0), uTx: V(0.001), uHasB: V(0) }),
};

/** Add a pass from another file (its GLSL gets the shared functions, `vUv` and, when it declares it, `uTx` = one pixel). */
export function defineOp(name: string, body: string, uni: Record<string, any> = {}) { OPS[name] = op(body, uni); }
export const hasOp = (name: string) => !!OPS[name];
export const dropOp = (name: string) => { OPS[name]?.dispose(); delete OPS[name]; };
export const GLSL_LIB = LIB;

// ---------------------------------------------------------------- graph
export interface PNode { op: string; ins: Record<string, number>; u: Record<string, any>; hf: boolean; /** drawn by code instead of a shader pass (given its inputs' textures) */ fn?: (rt: RT, n: number, ins: Record<string, THREE.Texture>) => void; /** for a node drawn by code: what it draws depends only on this and its inputs (so its result can be kept) */ key?: string }
export class Graph {
  nodes: PNode[] = [];
  seed = 0;
  private add(op: string, ins: Record<string, number>, u: Record<string, any>, hf = true) { this.nodes.push({ op, ins, u, hf }); return this.nodes.length - 1; }
  private per(scale: number | [number, number]) { const s = Array.isArray(scale) ? scale : [scale, scale]; return new THREE.Vector2(Math.max(1, Math.round(s[0])), Math.max(1, Math.round(s[1]))); }
  /** Smooth noise: `scale` cells across the tile (a pair stretches it), `oct` layers of detail, `gain` how strong each finer one is. */
  noise(scale: number | [number, number], oct = 5, gain = 0.5, seed = 0) { return this.add('noise', {}, { uPer: this.per(scale), uOct: oct, uGain: gain, uSeed: this.seed + seed }); }
  /** Cells: R distance to the nearest point, G edges (second − nearest), B a random value per cell. */
  cells(scale: number | [number, number], jitter = 1, seed = 0) { return this.add('cells', {}, { uPer: this.per(scale), uJit: jitter, uSeed: this.seed + seed }); }
  bricks(o: { rows: number; cols: number; offset?: number; mortar?: number; bevel?: number; jitterOffset?: number; seed?: number }) {
    return this.add('bricks', {}, { uRows: Math.max(1, Math.round(o.rows)), uCols: Math.max(1, Math.round(o.cols)), uOff: o.offset ?? 0.5, uMortar: o.mortar ?? 0.01, uBevel: o.bevel ?? 0.01, uJitOff: o.jitterOffset ?? 0, uSeed: this.seed + (o.seed ?? 0) });
  }
  weave(count: number, width = 0.9) { return this.add('weave', {}, { uCount: Math.max(1, Math.round(count)), uWidth: width }); }
  scratches(o: { count: number; length?: number; width?: number; angle?: number; spread?: number; seed?: number }) {
    return this.add('scratches', {}, { uCount: Math.min(96, Math.round(o.count)), uLen: o.length ?? 0.15, uWidth: o.width ?? 0.002, uAngle: o.angle ?? 0.3, uSpread: o.spread ?? 0.6, uSeed: this.seed + (o.seed ?? 0) });
  }
  dots(o: { count: number; radius?: number; stretch?: number; rot?: number; stagger?: number }) { return this.add('dots', {}, { uCount: Math.max(1, Math.round(o.count)), uRadius: o.radius ?? 0.3, uStretch: o.stretch ?? 1, uRot: o.rot ?? 0, uStagger: o.stagger ?? 0, uSeed: this.seed }); }
  stripes(count: number, warpBy?: number, amount = 0) { return this.add('stripes', warpBy != null ? { uA: warpBy } : {}, { uCount: Math.max(1, Math.round(count)), uHasA: warpBy != null ? 1 : 0, uAmt: amount }); }
  checker(count: number) { return this.add('checker', {}, { uCount: Math.max(1, Math.round(count)) }); }
  /** Shapes on a grid with random variation (Substance's tile generator). See the 'tile' op for what each channel holds. */
  tile(o: { cx: number; cy: number; shape?: number; sx?: number; sy?: number; sxr?: number; syr?: number; scale?: number; scaleRnd?: number; rot?: number; rotRnd?: number; posRnd?: number; offMode?: number; off?: number; lumRnd?: number; bevel?: number; round?: number; sides?: number; patRot?: number; seed?: number }) {
    return this.add('tile', {}, { uCount: new THREE.Vector2(Math.max(1, Math.round(o.cx)), Math.max(1, Math.round(o.cy))), uShape: o.shape ?? 0, uSize: new THREE.Vector2(o.sx ?? 0.9, o.sy ?? 0.9), uSizeRnd: new THREE.Vector2(o.sxr ?? 0, o.syr ?? 0),
      uScale: o.scale ?? 1, uScaleRnd: o.scaleRnd ?? 0, uRot: o.rot ?? 0, uRotRnd: o.rotRnd ?? 0, uPosRnd: o.posRnd ?? 0, uOffMode: o.offMode ?? 0, uOff: o.off ?? 0.5, uLumRnd: o.lumRnd ?? 0, uBevel: o.bevel ?? 0, uRound: o.round ?? 0, uSides: o.sides ?? 5, uPatRot: o.patRot ?? 0, uSeed: this.seed + (o.seed ?? 0) });
  }
  /** Tile Generator / Tile Sampler: `pats` are up to six pattern inputs (used when `o.pattern` is 0, Image input);
   *  `maps` the sampler's map inputs (bg, scale, rot, disp, vec, mask, col, dist). See the tilegen op for the settings. */
  tileGen(o: Record<string, any>, pats: number[], maps: Partial<Record<'bg' | 'scale' | 'rot' | 'disp' | 'vec' | 'mask' | 'col' | 'dist', number>> = {}) {
    const ins: Record<string, number> = {}; pats.slice(0, 6).forEach((x, i) => (ins['uP' + i] = x));
    const MK: Record<string, string> = { bg: 'uBg', scale: 'uMScale', rot: 'uMRot', disp: 'uMDisp', vec: 'uMVec', mask: 'uMMask', col: 'uMCol', dist: 'uMDist' };
    const HAS: Record<string, string> = { bg: 'uHasBg', scale: 'uHasScale', rot: 'uHasRot', disp: 'uHasDisp', vec: 'uHasVec', mask: 'uHasMask', col: 'uHasCol', dist: 'uHasDistM' };
    const u: Record<string, any> = {}; for (const [k, v] of Object.entries(maps)) if (v != null) { ins[MK[k]] = v; u[HAS[k]] = 1; }
    for (const k of Object.values(HAS)) if (!(k in u)) u[k] = 0;
    const v2 = (x: any, d: [number, number]) => new THREE.Vector2(...((Array.isArray(x) ? x : [x ?? d[0], x ?? d[1]]) as [number, number]));
    Object.assign(u, {
      uCount: new THREE.Vector2(Math.max(1, Math.round(o.cx ?? 8)), Math.max(1, Math.round(o.cy ?? 8))), uPattern: o.pattern ?? 1, uSpec: o.spec ?? 0, uNIn: Math.min(pats.length, Math.max(1, o.nIn ?? 6)) * (pats.length ? 1 : 0), uDist: o.dist ?? 0,
      uSizeMode: o.sizeMode ?? 0, uInter: v2([o.interX ?? 0.1, o.interY ?? 0.1], [0.1, 0.1]), uSize: v2([o.sizeX ?? 0.9, o.sizeY ?? 0.9], [0.9, 0.9]), uSizeRnd: v2([o.sizeRndX ?? 0, o.sizeRndY ?? 0], [0, 0]), uMiddle: v2([o.midX ?? 0.5, o.midY ?? 0.5], [0.5, 0.5]),
      uScale: o.scale ?? 1, uScaleRnd: o.scaleRnd ?? 0, uScaleSeed: (o.scaleSeed ?? 0) * 1.37,
      uOff: o.offset ?? 0, uOffRnd: o.offsetRnd ?? 0, uOffSeed: (o.offsetSeed ?? 0) * 1.91, uVert: o.vertical ? 1 : 0, uPosRnd: v2([o.posRndX ?? 0, o.posRndY ?? 0], [0, 0]), uGOff: v2([o.gOffX ?? 0, o.gOffY ?? 0], [0, 0]),
      uRot90: (o.rot90 ?? 0) / 90, uRot90Rnd: o.rot90Rnd ?? 0, uQuinc: o.quincunx ? 1 : 0, uRot: o.rot ?? 0, uRotRnd: o.rotRnd ?? 0,
      uSymRnd: o.symRnd ?? 0, uSymMode: o.symMode ?? 0, uMaskRnd: o.maskRnd ?? 0, uMaskInv: o.maskInv ? 1 : 0,
      uLum: o.lum ?? 1, uLumRnd: o.lumRnd ?? 0, uLumNum: o.lumNum ? 1 : 0, uLumScale: o.lumScale ? 1 : 0, uBlend: o.blend ?? 0,
      uScaleK: o.scaleMapK ?? 1, uScaleVecK: o.scaleVecK ?? 0, uScaleAff: o.scaleAff ?? 0, uRotK: o.rotMapK ?? 1, uDispK: o.dispK ?? 0.5, uVecK: o.vecK ?? 0.5,
      uMaskThr: o.maskThr ?? 0.5, uMaskMapInv: o.maskMapInv ? 1 : 0, uColMode: o.colMode ?? 0, uColK: o.colK ?? 1, uColor: o.color ? 1 : 0, uSeed: this.seed + (o.seed ?? 0),
    });
    return this.add('tilegen', ins, u);
  }
  /** 0 white noise, 1 herringbone, 2 basket weave, 3 fingerprint, 4 hexagons, 5 twill. */
  pattern(type: number, o: { count: number; gap?: number; bevel?: number; ratio?: number; seed?: number }) {
    return this.add('pattern', {}, { uType: type, uCount: Math.max(1, Math.round(o.count)), uGap: o.gap ?? 0.02, uBevel: o.bevel ?? 0.05, uRatio: Math.max(1, Math.round(o.ratio ?? 3)), uSeed: this.seed + (o.seed ?? 0) });
  }
  /** Move (tile units), turn (degrees), scale and skew a map; it repeats, so whole-number scales and quarter turns stay seamless. */
  xform(a: number, o: { ox?: number; oy?: number; rot?: number; sx?: number; sy?: number; kx?: number; ky?: number; tiling?: number; near?: boolean; matte?: string | number }) {
    const r = ((o.rot ?? 0) * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
    const sx = o.sx || 1, sy = o.sy || 1;
    // texture coordinate = M · (uv − ½): undo the scale, skew and turn
    const m = new THREE.Matrix3().set(c, s, 0, -s, c, 0, 0, 0, 1);
    const k = new THREE.Matrix3().set(1, o.kx ?? 0, 0, o.ky ?? 0, 1, 0, 0, 0, 1);
    const sc = new THREE.Matrix3().set(sx, 0, 0, 0, sy, 0, 0, 0, 1);
    const M = sc.multiply(k).multiply(m); const e = M.elements;   // column-major
    const t = o.tiling ?? 3; const mt = typeof o.matte === 'string' ? hexSrgb(o.matte) : [o.matte ?? 0, o.matte ?? 0, o.matte ?? 0];
    return this.add('xform', { uA: a }, { uOff: new THREE.Vector2(o.ox ?? 0, o.oy ?? 0), uM: new THREE.Matrix2().set(e[0], e[3], e[1], e[4]) as any, uTileH: t & 1 ? 1 : 0, uTileV: t & 2 ? 1 : 0, uNear: o.near ? 1 : 0, uMatte: new THREE.Vector4(mt[0], mt[1], mt[2], 1) });
  }
  /** A texture repeated `rep` times; mode 1: one channel as gray (sel 0–3), 2: a DirectX normal map made OpenGL. */
  image(tex: THREE.Texture | null, rep: [number, number] = [1, 1], mode = 0, sel = 0) {
    if (!tex) return this.constant(mode === 2 ? '#8080ff' : 0.5);
    return this.add('image', {}, { uTex: tex, uRep: new THREE.Vector2(rep[0], rep[1]), uMode: mode, uSel: sel }, false);
  }
  /** Normal detail `b` on top of normal `a`. */
  nblend(a: number, b: number) { return this.add('nblend', { uA: a, uB: b }, {}, false); }
  /** A map drawn by `fn` into a cleared target (painted strokes). */
  custom(fn: (rt: RT, n: number) => void) { this.nodes.push({ op: 'custom', ins: {}, u: {}, hf: false, fn }); return this.nodes.length - 1; }
  /** One of the shared filters (gl/tilefx) over map `a`, wrapping round the tile. `shapes` / `slope`: another map the
   * shapes or the slope come from. Distances in `p` are fractions of the tile. */
  tilefx(kind: TileFx, a: number, p: Record<string, any>, o: { shapes?: number; slope?: number; color?: boolean } = {}) {
    const ins: Record<string, number> = { a }; if (o.shapes != null) ins.s = o.shapes; if (o.slope != null) ins.l = o.slope;
    const frac = ['dist', 'amount', 'width', 'soft'];
    this.nodes.push({ op: 'custom', ins, u: {}, hf: true, key: 'tilefx|' + kind + '|' + JSON.stringify(p) + '|' + (o.color ? 1 : 0) + Object.keys(ins).join(''), fn: (rt, n, t) => {
      const q: Record<string, any> = { ...p }; for (const k of frac) if (typeof q[k] === 'number') q[k] = q[k] * n;
      runTileFx(kind, q, t.a, rt, n, { wrap: true, ref: n, color: o.color, shapes: t.s || null, slope: t.l || null });
    } });
    return this.nodes.length - 1;
  }
  /** Make a picture tile (see the 'seam' op): `width` how far in from the edges, `irregular` how uneven the join is. */
  seam(a: number, width = 0.15, irregular = 0.6) { return this.add('seam', { uA: a }, { uW: width, uIrr: irregular }, false); }
  /** Even out a photo's lighting with its blurred brightness `low`. */
  delight(a: number, low: number, amount = 0.8) { return this.add('delight', { uA: a, uB: low }, { uAmt: amount }, false); }
  hipass(a: number, blurred: number, k = 4) { return this.add('hipass', { uA: a, uB: blurred }, { uK: k }); }
  /** Pictures or shapes thrown over the tile (see the 'scatter' op); `out` 0 coverage/height/random, 1 color. */
  scatter(o: { tex?: THREE.Texture | null; below?: number; count: number; per?: number; size?: number; sizeRnd?: number; rotRnd?: number; posRnd?: number; low?: number; shape?: number; lumRnd?: number; hRnd?: number; seed?: number }, out: 0 | 1) {
    return this.add('scatter', o.below != null ? { uBelow: o.below } : {}, { uSrc: o.tex || null, uHasSrc: o.tex ? 1 : 0, uHasBelow: o.below != null ? 1 : 0, uCount: Math.max(1, Math.round(o.count)), uPer: Math.max(1, Math.min(4, Math.round(o.per ?? 1))),
      uSize: o.size ?? 0.8, uSizeRnd: o.sizeRnd ?? 0.3, uRotRnd: o.rotRnd ?? 1, uPosRnd: o.posRnd ?? 1, uLow: o.low ?? 0, uShape: o.shape ?? 0, uLumRnd: o.lumRnd ?? 0.2, uHRnd: o.hRnd ?? 0.3, uOut: out, uSeed: this.seed + (o.seed ?? 0) }, out === 0);
  }
  /** A plain color (hex) or gray. */
  constant(c: string | number) { const v = typeof c === 'number' ? new THREE.Vector4(c, c, c, 1) : (() => { const x = new THREE.Color(c); return new THREE.Vector4(x.r, x.g, x.b, 1); })(); return this.add('constant', {}, { uC: v }, false); }
  warp(a: number, by: number, amount: number) { return this.add('warp', { uA: a, uB: by }, { uAmt: amount }); }
  blur(a: number, radius: number) { const x = this.add('blur', { uA: a }, { uDir: new THREE.Vector2(1, 0), uR: radius }); return this.add('blur', { uA: x }, { uDir: new THREE.Vector2(0, 1), uR: radius }); }
  /** Levels on one channel (0 R, 1 G, 2 B, 3 A, 4 brightness) into a gray map. */
  levels(a: number, lo = 0, hi = 1, o: { gamma?: number; invert?: boolean; ch?: number } = {}) { return this.add('levels', { uA: a }, { uLo: lo, uHi: hi, uGamma: o.gamma ?? 1, uInv: o.invert ? 1 : 0, uCh: o.ch ?? 0 }); }
  invert(a: number) { return this.levels(a, 0, 1, { invert: true }); }
  /** Turns over the channels marked 1 in `m` ([0, 1, 0]: a normal's green, OpenGL ⇄ DirectX). */
  chInvert(a: number, m: [number, number, number]) { return this.add('chinv', { uA: a }, { uM: new THREE.Vector3(...m) }); }
  channel(a: number, ch: number) { return this.levels(a, 0, 1, { ch }); }
  /** Blend b over a: mode 0 normal, 1 multiply, 2 add, 3 subtract, 4 lighten, 5 darken, 6 overlay, 7 screen; with a mask. */
  blend(a: number, b: number, mode = 0, amount = 1, mask?: number) { return this.add('blend', mask != null ? { uA: a, uB: b, uM: mask } : { uA: a, uB: b }, { uHasM: mask != null ? 1 : 0, uAmt: amount, uMode: mode }); }
  mix(a: number, b: number, mask: number, amount = 1) { return this.blend(a, b, 0, amount, mask); }
  /** Gray to color through stops: [[0, '#hex'], [1, '#hex']] (up to 6). */
  /** A gray map through a gradient; `smooth` eases into and out of each key (0: straight lines between them). */
  gradmap(a: number, stops: [number, string][], smooth = 0) {
    const s = stops.slice(0, 16).map(([t, hex]) => { const c = hexSrgb(hex); return new THREE.Vector4(c[0], c[1], c[2], t); });
    while (s.length < 16) s.push(s[s.length - 1].clone());
    return this.add('gradmap', { uA: a }, { uS: s, uN: Math.min(16, stops.length), uSm: Math.max(0, Math.min(1, +smooth || 0)) }, false);
  }
  /** Color variation from a gray map: hue (turns), saturation and value amounts. */
  vary(color: number, by: number, hue = 0, sat = 0, val = 0) { return this.add('hsv', { uA: color, uB: by }, { uAmt: new THREE.Vector3(hue, sat, val) }, false); }
  slopeBlur(a: number, by: number, amount: number) { return this.add('slope', { uA: a, uB: by }, { uAmt: amount }); }
  normal(h: number, strength: number) { return this.add('normal', { uA: h }, { uStr: strength }, false); }
  n2h(n: number, strength: number, reach: number) { return this.add('n2h', { uA: n }, { uStr: Math.max(0.05, strength), uR: reach }, false); }
  ao(h: number, radius = 0.01, strength = 1) { return this.add('ao', { uA: h }, { uR: radius, uStr: strength }, false); }
  /** One of Designer's adjustments (see the `adj` pass): `p`, `q` its numbers. */
  adj(a: number, mode: number, p: number[] = [], q: number[] = [0, 1], c?: string) { const v = c ? hexSrgb(c) : [0, 0, 0]; return this.add('adj', { uA: a }, { uMode: mode, uP: new THREE.Vector4(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0, p[3] ?? 0), uQ: new THREE.Vector4(q[0] ?? 0, q[1] ?? 1, 0, 0), uC: new THREE.Vector3(...v) }); }
  /** Levels channel by channel: in black / mid (0–1 between them) / white, out black / white. */
  levels2(a: number, o: { lo?: number; mid?: number; hi?: number; outLo?: number; outHi?: number; inv?: boolean }) { return this.adj(a, 9, [o.lo ?? 0, o.hi ?? 1, o.mid ?? 0.5, o.inv ? 1 : 0], [o.outLo ?? 0, o.outHi ?? 1]); }
  /** Levels that stretch the darkest and lightest values found (a little clipped) to black and white. */
  autoLevels(a: number, clip = 0.002) {
    this.nodes.push({ op: 'custom', ins: { a }, u: {}, hf: true, key: 'auto|' + clip, fn: (rt, _n, t) => {
      const S = 64; const small = makeRT(S, S); autoCopy.uniforms.uA.value = t.a; pass(autoCopy, small); autoCopy.uniforms.uA.value = null; const px = readRT(small, S, S); small.dispose();
      const vals: number[] = []; for (let i = 0; i < px.length; i += 4) vals.push(px[i] / 255, px[i + 1] / 255, px[i + 2] / 255); vals.sort((x, y) => x - y);
      const lo = vals[Math.floor(clip * (vals.length - 1))], hi = vals[Math.ceil((1 - clip) * (vals.length - 1))];
      const m = OPS.adj; const u = m.uniforms as any; u.uA.value = t.a; u.uMode.value = 9; u.uP.value.set(lo, Math.max(hi, lo + 1e-3), 0.5, 0); u.uQ.value.set(0, 1, 0, 0); pass(m, rt); u.uA.value = null;
    } });
    return this.nodes.length - 1;
  }
  /** A curve (`curve`: the master curve and R, G, B ones, each a list of [x, y] points): see `curveLut`. */
  curve(a: number, curve: CurveSet | undefined, color: boolean) { return this.add('curve', { uA: a }, { uL: curveTex(curve, color) }, false); }
  dirBlur(a: number, angle: number, dist: number) { const r = angle * Math.PI / 180; return this.add('dblur', { uA: a }, { uDir: new THREE.Vector2(Math.cos(r) * dist, Math.sin(r) * dist) }); }
  dirWarp(a: number, by: number, angle: number, amount: number) { const r = angle * Math.PI / 180; return this.add('dwarp', { uA: a, uB: by }, { uDir: new THREE.Vector2(Math.cos(r) * amount, Math.sin(r) * amount) }); }
  emboss(a: number | undefined, height: number, o: { angle?: number; intensity?: number; hi?: string; lo?: string }) {
    const r = (o.angle ?? 135) * Math.PI / 180; const ins: Record<string, number> = { uB: height }; if (a != null) ins.uA = a;
    return this.add('emboss', ins, { uHasA: a != null ? 1 : 0, uInt: o.intensity ?? 1, uL: new THREE.Vector2(Math.cos(r), Math.sin(r)), uHi: new THREE.Vector3(...hexSrgb(o.hi || '#ffffff')), uLo: new THREE.Vector3(...hexSrgb(o.lo || '#000000')) }, false);
  }
  edges(a: number, width = 0.003, k = 4) { return this.add('edges', { uA: a }, { uW: width, uK: k }); }
  swirl(a: number, amount: number, radius: number, cx = 0.5, cy = 0.5) { return this.add('swirl', { uA: a }, { uAmt: amount, uR: radius, uC: new THREE.Vector2(cx, cy) }); }
  sharpen(a: number, radius: number, k: number) { return this.add('sharpen', { uA: a, uB: this.blur(a, radius) }, { uK: k }, false); }
  gradient(mode: number, rot = 0, rep = 1) { return this.add('gradient', {}, { uMode: mode, uRot: rot * Math.PI / 180, uRep: Math.max(1, rep) }); }
  shape(mode: number, o: { tile?: number; size?: number; rot?: number; v?: number; thk?: number; sx?: number; sy?: number }) { return this.add('shape', {}, { uMode: mode, uTile: Math.max(1, Math.round(o.tile ?? 1)), uSize: o.size ?? 1, uRot: (o.rot ?? 0) * Math.PI / 180, uVar: o.v ?? 4, uThk: o.thk ?? 0.3, uStr: new THREE.Vector2(o.sx ?? 1, o.sy ?? o.sx ?? 1) }); }
  heightBlend(top: number, bottom: number, off = 0.5, contrast = 0.9, mask = false) { return this.add('hblend', { uA: top, uB: bottom }, { uOff: off, uCon: contrast, uOut: mask ? 1 : 0 }); }
  merge(r: number, g: number, b: number) { return this.add('merge', { uA: r, uB: g, uC2: b }, {}, false); }
  curvature(h: number, radius = 0.003, strength = 1) { return this.add('curv', { uA: h }, { uR: radius, uStr: strength }); }
  /** Flood fill: each separate light shape found (the tile wraps), then turned into `mode` 0 random gray, 1 random color,
   *  2 a gradient across it, 3 its box size, 4 its box center, 5 a pattern fitted into it. Labels on the CPU at the size built. */
  floodFill(a: number, mode: number, o: { ang?: number; angRnd?: number; rotRnd?: number; scaleRnd?: number; keep?: boolean; lumRnd?: number; seed?: number } = {}, pattern?: number) {
    this.nodes.push({ op: 'custom', ins: { a }, u: {}, hf: true, key: 'flood', fn: (rt, n, t) => floodData(t.a, rt, n) });
    const data = this.nodes.length - 1;
    const ins: Record<string, number> = { uF: data, uA: a }; if (pattern != null) ins.uP = pattern;
    return this.add('ffout', ins, { uMode: mode, uAng: (o.ang ?? 0) * Math.PI / 180, uAngRnd: o.angRnd ?? 0, uRotRnd: o.rotRnd ?? 0, uScaleRnd: o.scaleRnd ?? 0, uKeep: o.keep === false ? 0 : 1, uHasP: pattern != null ? 1 : 0, uLumRnd: o.lumRnd ?? 1, uSeed: this.seed + (o.seed ?? 0) }, mode === 1 || mode === 4 || mode === 5 ? false : true);
  }
  /** More generators (see the genx pass for the modes); `colors` are sRGB hex for lava. */
  genx(mode: number, o: Record<string, any>, colors: string[] = []) {
    const c = (i: number, d: string) => { const v = hexSrgb(colors[i] || d); return new THREE.Vector3(v[0], v[1], v[2]); };
    return this.add('genx', {}, { uMode: mode, uCount: Math.max(1, Math.round(o.count ?? 8)), uSize: o.size ?? 0.5, uLen: o.len ?? 1.5, uAngle: (o.angle ?? 0) * Math.PI / 180, uSpread: o.spread ?? 0.3, uSpec: o.spec ?? 0.3,
      uRnd: o.rnd ?? 0.4, uOut: o.out ?? 0, uStr: new THREE.Vector2(o.sx ?? 1, o.sy ?? o.sx ?? 1), uRings: Math.max(1, Math.round(o.rings ?? 3)), uRad: o.rad ?? 0.4, uWarp: o.warp ?? 0.3, uCool: o.cool ?? 0.5, uC1: c(0, '#1e1a17'), uC2: c(1, '#e02a00'), uC3: c(2, '#ffc040'), uSeed: this.seed + (o.seed ?? 0) }, mode !== 10 || (o.out ?? 0) < 2);
  }
  /** More generators (see the gen3 pass for the modes). */
  gen3(mode: number, o: Record<string, any>) {
    return this.add('gen3', {}, { uMode: mode, uCount: Math.max(1, Math.round(o.count ?? 8)), uSize: o.size ?? 0.5, uLen: o.len ?? 1, uAngle: (o.angle ?? 0) * Math.PI / 180, uRnd: o.rnd ?? 0, uSoft: o.soft ?? 0, uSpec: o.spec ?? 0,
      uOut: o.out ?? 0, uN: Math.max(1, Math.round(o.n ?? 1)), uStr: new THREE.Vector2(o.sx ?? 1, o.sy ?? o.sx ?? 1), uSeed: this.seed + (o.seed ?? 0) });
  }
  /** More filters (see the fx3 pass for the modes); `b` the optional second input. */
  fx3(mode: number, a: number, b: number | undefined, o: Record<string, any>) {
    const ins: Record<string, number> = { uA: a }; if (b != null) ins.uB = b; const c3 = (x: string | undefined, d: string) => { const v = hexSrgb(x || d); return new THREE.Vector3(v[0], v[1], v[2]); };
    return this.add('fx3', ins, { uMode: mode, uAmt: o.amt ?? 0.1, uAngle: (o.angle ?? 0) * Math.PI / 180, uN: Math.max(1, Math.round(o.n ?? 4)), uSpec: o.spec ?? 0, uSize: o.size ?? 0.5, uSoft: o.soft ?? 0.1, uOut: o.out ?? 0,
      uHasB: b != null ? 1 : 0, uC: new THREE.Vector2(o.cx ?? 0.5, o.cy ?? 0.5), uC1: c3(o.c1, '#808080'), uC2: c3(o.c2, '#ff0000'), uSeed: this.seed + (o.seed ?? 0) });
  }
  /** Filters (see the fx2 pass for the modes): `b` the second input (vector map, occlusion, height). */
  fx2(mode: number, a: number, b: number | undefined, o: Record<string, any>) {
    const ins: Record<string, number> = { uA: a }; if (b != null) ins.uB = b;
    return this.add('fx2', ins, { uMode: mode, uAmt: o.amt ?? 0.1, uCount: Math.max(1, Math.round(o.count ?? 8)), uAngle: (o.angle ?? 0) * Math.PI / 180, uSpec: o.spec ?? 0.5, uSize: o.size ?? 0.5, uOut: o.out ?? 0, uHasB: b != null ? 1 : 0, uSeed: this.seed + (o.seed ?? 0) });
  }
  /** Designer's Weave generator: `kind` 0 plain, 1 twill (n), 2 basket (n), 3 satin; `out` 0 height, 1 strips across, 2 strips up, 3 random per strip, 4 mask. */
  weaveGen(o: { cx: number; cy: number; wx: number; wy: number; kind?: number; n?: number; round?: number; bend?: number; low?: number; hRnd?: number; out?: number; seed?: number }) {
    return this.add('weavegen', {}, { uCount: new THREE.Vector2(Math.max(1, Math.round(o.cx)), Math.max(1, Math.round(o.cy))), uWidth: new THREE.Vector2(o.wx, o.wy), uKind: o.kind ?? 0, uN: Math.max(1, Math.round(o.n ?? 2)),
      uRound: o.round ?? 0, uBend: o.bend ?? 0.3, uLow: o.low ?? 0.5, uHRnd: o.hRnd ?? 0, uOut: o.out ?? 0, uSeed: this.seed + (o.seed ?? 0) });
  }
  /** Designer's Shape splatter: one shape (built in, or the linked patterns when `shape` is 0) per grid cell. */
  splatter(o: Record<string, any>, pats: number[], maps: { bg?: number; mask?: number; scale?: number } = {}) {
    const ins: Record<string, number> = {}; pats.slice(0, 4).forEach((x, k) => (ins['uP' + k] = x)); for (let k = pats.length; k < 4; k++) if (pats.length) ins['uP' + k] = pats[0];
    if (maps.bg != null) ins.uBg = maps.bg; if (maps.mask != null) ins.uMMask = maps.mask; if (maps.scale != null) ins.uMScale = maps.scale;
    return this.add('splatter', ins, { uAmt: Math.max(1, Math.round(o.amount ?? 8)), uSize: o.size ?? 0.6, uSizeRnd: o.sizeRnd ?? 0, uRot: o.rot ?? 0, uRotRnd: o.rotRnd ?? 0, uPosRnd: o.posRnd ?? 0.5, uHRnd: o.hRnd ?? 0,
      uMaskRnd: o.maskRnd ?? 0, uShape: pats.length && (o.shape ?? -1) < 0 ? 0 : Math.max(1, o.shape ?? 2), uSpec: o.spec ?? 0.2, uNIn: Math.max(1, Math.min(pats.length || 1, 4)), uBlend: o.blend ?? 0, uOut: o.out ?? 0,
      uHasBg: maps.bg != null ? 1 : 0, uHasMask: maps.mask != null ? 1 : 0, uMaskThr: o.maskThr ?? 0.5, uHasScale: maps.scale != null ? 1 : 0, uFlip: o.flip ? 1 : 0, uStr: new THREE.Vector2(o.sx ?? 1, o.sy ?? o.sx ?? 1), uSeed: this.seed + (o.seed ?? 0) });
  }
  /** A pass added with defineOp (nodes kept in their own files, such as simnodes.ts). */
  op(name: string, ins: Record<string, number | undefined>, u: Record<string, any>, hf = true) { return this.add(name, Object.fromEntries(Object.entries(ins).filter(([, v]) => v != null)) as Record<string, number>, u, hf); }
  /** A simulation: `make` works at its own fixed size `S`, given its inputs built at that size, so a small preview and a
   *  4K export get the very same result (smoothly enlarged). `key` says everything else it depends on. */
  sim(key: string, S: number, ins: Record<string, number | undefined>, make: (t: Record<string, THREE.Texture>, S: number) => RT) {
    const links = Object.fromEntries(Object.entries(ins).filter(([, v]) => v != null)) as Record<string, number>;
    this.nodes.push({ op: 'custom', ins: links, u: {}, hf: true, key: `sim|${S}|${key}`, fn: (rt, _n) => {
      simResult(this, `${S}|${key}`, S, links, (t) => make(t, S), (r) => { cubicMat.uniforms.uA.value = r.texture; cubicMat.uniforms.uS.value = S; pass(cubicMat, rt); cubicMat.uniforms.uA.value = null; }, (r) => r.dispose(), (r) => r._bytes);
    } });
    return this.nodes.length - 1;
  }
  creases(scale: number, oct = 4, sharp = 4, warp = 0.1, invert = false, seed = 0) { return this.add('creases', {}, { uPer: this.per(scale), uOct: oct, uSharp: sharp, uWarp: warp, uInv: invert ? 1 : 0, uSeed: this.seed + seed }); }
  /** Two normal maps into one (`mode` 0 whiteout, 1 detail oriented, 2 linear); `amount` scales the detail's slopes. */
  normalCombine(base: number, detail: number, mode = 0, amount = 1) { return this.add('ncomb', { uA: base, uB: detail }, { uMode: mode, uAmt: amount }, false); }
  /** More patterns (see the patx pass for the modes). */
  patx(mode: number, o: { count?: number; size?: number; soft?: number; rot?: number; sides?: number; inner?: number; spec?: number; out?: number; seed?: number }) {
    return this.add('patx', {}, { uMode: mode, uCount: Math.max(1, Math.round(o.count ?? 8)), uSize: o.size ?? 0.8, uSoft: o.soft ?? 0.05, uRot: (o.rot ?? 0) * Math.PI / 180, uSides: Math.max(3, Math.round(o.sides ?? 6)),
      uInner: o.inner ?? 0.45, uSpec: o.spec ?? 0.3, uOut: o.out ?? 0, uStr: new THREE.Vector2((o as any).sx ?? 1, (o as any).sy ?? (o as any).sx ?? 1), uSeed: this.seed + (o.seed ?? 0) });
  }
}
/** sRGB hex as 0–1 numbers (kept in sRGB: the tiles are stored like image files). */
// ---- curves: points → a smooth monotone line → a table the shader reads
export type CurvePt = [number, number];
export interface CurveSet { all?: CurvePt[]; r?: CurvePt[]; g?: CurvePt[]; b?: CurvePt[] }
export const CURVE_DEF = (): CurvePt[] => [[0, 0], [1, 1]];
/** Value of the smooth curve through `pts` (sorted by x) at x: monotone cubic (no overshoot between the points). */
export function curveAt(pts: CurvePt[], x: number): number {
  const n = pts.length; if (!n) return x; if (x <= pts[0][0]) return pts[0][1]; if (x >= pts[n - 1][0]) return pts[n - 1][1];
  let i = 0; while (i < n - 2 && x > pts[i + 1][0]) i++;
  const d: number[] = []; for (let k = 0; k < n - 1; k++) d.push((pts[k + 1][1] - pts[k][1]) / Math.max(1e-6, pts[k + 1][0] - pts[k][0]));
  const m: number[] = new Array(n); m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let k = 1; k < n - 1; k++) m[k] = d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2;
  for (let k = 0; k < n - 1; k++) { if (d[k] === 0) { m[k] = 0; m[k + 1] = 0; } else { const a = m[k] / d[k], b = m[k + 1] / d[k], s = a * a + b * b; if (s > 9) { const t = 3 / Math.sqrt(s); m[k] = t * a * d[k]; m[k + 1] = t * b * d[k]; } } }
  const h = pts[i + 1][0] - pts[i][0], t = (x - pts[i][0]) / h, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * pts[i + 1][1] + (t3 - t2) * h * m[i + 1];
}
const lutCache = new Map<string, THREE.DataTexture>();
/** The curves as a 1024 × 1 float texture (R, G, B = each channel's curve applied after the master one). Kept for the same curves. */
function curveTex(c: CurveSet | undefined, color: boolean): THREE.DataTexture {
  const all = c?.all?.length ? c.all : CURVE_DEF(); const ch = [c?.r, c?.g, c?.b].map((x) => (color && x?.length ? x : CURVE_DEF()));
  const key = JSON.stringify([all, ch]); let t = lutCache.get(key); if (t) return t;
  const N = 1024, data = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) { const m = Math.max(0, Math.min(1, curveAt(all, i / (N - 1)))); for (let k = 0; k < 3; k++) data[i * 4 + k] = Math.max(0, Math.min(1, curveAt(ch[k], m))); data[i * 4 + 3] = 1; }
  t = new THREE.DataTexture(data, N, 1, THREE.RGBAFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
  if (lutCache.size > 48) { const k0 = lutCache.keys().next().value!; lutCache.get(k0)!.dispose(); lutCache.delete(k0); }
  lutCache.set(key, t); return t;
}
export function hexSrgb(hex: string): [number, number, number] { const n = parseInt(hex.replace('#', '').padEnd(6, '0').slice(0, 6), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }

// ---------------------------------------------------------------- materials
export type ProcParam = { id: string; label: string; type: 'num' | 'int' | 'color' | 'bool' | 'select'; opts?: { v: any; l: string }[]; def: any; min?: number; max?: number; step?: number; title?: string; group?: string };
export type ProcOut = { color: number; rough: number; metal?: number; height: number; normal?: number; ao?: number; relief?: number; emissive?: number; opacity?: number };
// ---- Flood fill: the light shapes of a tile found one by one (4-connected, across the tile's edges), and each pixel
// given its shape's box (center and size, in the tile) as half floats for the ffout pass.
let ffRead: RT | null = null;
const ffCopy = passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(vec3(texture2D(uA, vUv).r), 1.0); }`, { uA: { value: null } });
const ffPut = passMat(`uniform sampler2D uD; varying vec2 vUv; void main(){ gl_FragColor = texture2D(uD, vUv); }`, { uD: { value: null } });
function floodData(src: THREE.Texture, rt: RT, n: number) {
  if (!ffRead || ffRead.width !== n) { ffRead?.dispose(); ffRead = makeRT(n, n); }
  ffCopy.uniforms.uA.value = src; pass(ffCopy, ffRead); ffCopy.uniforms.uA.value = null;
  const px = readRT(ffRead, n, n); const N = n * n;
  const lab = new Int32Array(N).fill(-1); const ux = new Int32Array(N), uy = new Int32Array(N); const q = new Int32Array(N);
  const out = new Float32Array(N * 4); const boxes: number[] = [];
  for (let s0 = 0; s0 < N; s0++) {
    if (lab[s0] >= 0 || px[s0 * 4] < 128) continue;
    const id = boxes.length / 4; let h = 0, t = 0; q[t++] = s0; lab[s0] = id; ux[s0] = s0 % n; uy[s0] = (s0 / n) | 0;
    let x0 = ux[s0], x1 = x0, y0 = uy[s0], y1 = y0;
    while (h < t) {
      const i = q[h++]; const x = i % n, y = (i / n) | 0; const X = ux[i], Y = uy[i];
      for (let k = 0; k < 4; k++) {
        const dx = k === 0 ? 1 : k === 1 ? -1 : 0, dy = k === 2 ? 1 : k === 3 ? -1 : 0;
        const nx = (x + dx + n) % n, ny = (y + dy + n) % n; const j = ny * n + nx;
        if (lab[j] >= 0 || px[j * 4] < 128) continue;
        lab[j] = id; ux[j] = X + dx; uy[j] = Y + dy; q[t++] = j;
        if (ux[j] < x0) x0 = ux[j]; if (ux[j] > x1) x1 = ux[j]; if (uy[j] < y0) y0 = uy[j]; if (uy[j] > y1) y1 = uy[j];
      }
    }
    boxes.push((x0 + x1 + 1) / 2 / n, (y0 + y1 + 1) / 2 / n, (x1 - x0 + 1) / n, (y1 - y0 + 1) / n);
  }
  for (let i = 0; i < N; i++) { const id = lab[i]; if (id < 0) continue; const b = id * 4; out[i * 4] = ((boxes[b] % 1) + 1) % 1; out[i * 4 + 1] = ((boxes[b + 1] % 1) + 1) % 1; out[i * 4 + 2] = boxes[b + 2]; out[i * 4 + 3] = boxes[b + 3]; }
  const tex = new THREE.DataTexture(out, n, n, THREE.RGBAFormat, THREE.FloatType); tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.needsUpdate = true;
  ffPut.uniforms.uD.value = tex; pass(ffPut, rt); ffPut.uniforms.uD.value = null; tex.dispose();
}

export interface ProcDef { id: string; name: string; group: string; desc: string; params: ProcParam[]; build: (p: Record<string, any>, g: Graph) => ProcOut }
export const PROC_DEFS: ProcDef[] = [];
/** Materials made in Material Lab (by id "stack:<fingerprint>"), kept apart from the built-in list. */
export const EXTRA_DEFS = new Map<string, ProcDef & { stack?: any }>();
export const procDef = (id: string) => PROC_DEFS.find((d) => d.id === id) || EXTRA_DEFS.get(id) || null;
export const procDefaults = (d: ProcDef) => Object.fromEntries(d.params.map((p) => [p.id, p.def]));

// ---------------------------------------------------------------- evaluation
export type ProcMaps = { color: RT; rough: RT; metal: RT; height: RT; normal: RT; ao: RT; /** only when the material makes them */ emissive?: RT; opacity?: RT };
const pool: RT[] = [];
function take(n: number, hf: boolean): RT {
  const i = pool.findIndex((r) => r.width === n && (r.texture.type === HF) === hf);
  if (i >= 0) return pool.splice(i, 1)[0];
  return makeRT(n, n, { type: hf ? HF : THREE.UnsignedByteType, repeat: true });
}
function give(rt: RT) { if ((rt as any)._kept) return; pool.push(rt); while (pool.length > 10) pool.shift()!.dispose(); }
/** Free the spare working targets (all, or those bigger than `keepUpTo`): big ones are not kept between builds. */
export function trimPool(keepUpTo = 0) { for (let i = pool.length - 1; i >= 0; i--) if (pool[i].width > keepUpTo) { pool[i].dispose(); pool.splice(i, 1); } if (!keepUpTo) clearNodeCache(); }

// ---- kept results: a node's tile is kept between builds under a key made of what it is (its pass, settings, size)
// and the keys of its inputs. Changing one setting then only draws that node and the ones after it; everything
// before it, and every branch it does not feed, is taken as it was. Nodes nobody needs are not drawn at all.
const KEEP_MB = 192, KEEP_MAX_N = 2048;
const kept = new Map<string, { rt: RT; used: number }>(); let keptBytes = 0, runNo = 0;
/** The outermost build running (0: none): a simulation builds its inputs at its own size in the middle of a build, and
 *  making room for them must not free what the outer one holds. */
let holdFrom = 0;
/** On only while Material Lab or Material Graph is open (they turn it on and free it when left): while painting, the
 *  video memory belongs to the texture sets. */
export const nodeCache = { on: false, hits: 0, drawn: 0 };
export function clearNodeCache() { clearSims(); for (const e of kept.values()) { (e.rt as any)._kept = false; e.rt.dispose(); } kept.clear(); keptBytes = 0; }
/** A setting as text for the key; null when it cannot be told apart from another (the node is then drawn every time). */
function keyOf(v: any): string | null {
  if (v == null) return '_'; const t = typeof v;
  if (t === 'number' || t === 'boolean' || t === 'string') return t[0] + v;
  if (v.isTexture) return v.isRenderTargetTexture ? null : 'T' + v.uuid + ':' + v.version + (v.image ? '' : '?');   // a render target's contents change without telling
  if (v.isVector2 || v.isVector3 || v.isVector4 || v.isColor) return 'V' + v.toArray().join(',');
  if (v.elements) return 'M' + Array.from(v.elements as number[]).join(',');
  if (Array.isArray(v)) { let o = '['; for (const x of v) { const k = keyOf(x); if (k == null) return null; o += k + ';'; } return o + ']'; }
  return null;
}
function hash(str: string) {   // cyrb53
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}
/** The key of every node of a graph at size n (null: not keepable, like everything after it). */
function nodeKeys(g: Graph, n: number): (string | null)[] {
  const keys: (string | null)[] = [];
  g.nodes.forEach((nd, i) => {
    let k: string | null = nd.fn ? (nd.key != null ? 'F' + nd.key : null) : 'O' + nd.op;
    if (k != null) for (const name of Object.keys(nd.u).sort()) { const x = keyOf(nd.u[name]); if (x == null) { k = null; break; } k += '|' + name + '=' + x; }
    if (k != null) for (const name of Object.keys(nd.ins).sort()) { const x = keys[nd.ins[name]]; if (x == null) { k = null; break; } k += '|' + name + '<' + x; }
    keys[i] = k == null ? null : hash(n + (nd.hf ? 'h' : 'b') + k);
  });
  return keys;
}
const autoCopy = passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(clamp(texture2D(uA, vUv).rgb, 0.0, 1.0), 1.0); }`, { uA: { value: null } });
const copyMat = passMat(`uniform sampler2D uA; uniform float uGrey; varying vec2 vUv; void main(){ vec4 t = texture2D(uA, vUv); gl_FragColor = uGrey > 0.5 ? vec4(vec3(clamp(t.r, 0.0, 1.0)), 1.0) : vec4(clamp(t.rgb, 0.0, 1.0), 1.0); }`, { uA: { value: null }, uGrey: { value: 0 } });

// ---- simulations: results kept apart from the nodes' tiles (one result serves every size, and every output of a node)
const sims = new Map<string, { v: any; drop: (v: any) => void; bytes: number }>(); const SIM_MB = 96;
export function clearSims() { for (const e of sims.values()) e.drop(e.v); sims.clear(); }
/** A simulation's result, made once per `key` and inputs: `make` gets the inputs' tiles built at S × S; `use` draws with it. */
export function simResult<V>(g: Graph, key: string, S: number, ins: Record<string, number>, make: (t: Record<string, THREE.Texture>) => V, use: (v: V) => void, drop: (v: V) => void = () => {}, bytes: (v: V) => number = () => 65536) {
  let k: string | null = key; const names = Object.keys(ins);
  if (names.length) { const ks = nodeKeys(g, S); for (const x of names) { if (ks[ins[x]] == null) { k = null; break; } k += '|' + x + '<' + ks[ins[x]]; } }
  const got = k != null ? sims.get(k) : undefined;
  if (got) { sims.delete(k!); sims.set(k!, got); use(got.v); return; }
  let v: V;
  if (names.length) {
    const keep = new Set(Object.values(ins)); const rts = run(g, S, keep);
    try { v = make(Object.fromEntries(names.map((x) => [x, rts[ins[x]]!.texture]))); } finally { for (const r of rts) if (r) give(r); }
  } else v = make({});
  use(v);
  if (k == null) { drop(v); return; }   // the inputs cannot be told apart from others: made each time
  sims.set(k, { v, drop, bytes: bytes(v) });
  let sum = 0; for (const e of sims.values()) sum += e.bytes;
  for (const [ok, e] of sims) { if (sum <= SIM_MB * 1048576 || ok === k) break; sims.delete(ok); sum -= e.bytes; e.drop(e.v); }
}
/** GLSL: a tile of uS pixels sampled smoothly (B-spline), for enlarging a simulation without its pixels showing. */
export const CUBIC_GLSL = /* glsl */`
vec4 cubicTile(sampler2D t, vec2 uv, float S){
  vec2 p = uv*S - 0.5; vec2 f = fract(p); p = floor(p); vec2 f2 = f*f, f3 = f2*f;
  vec2 w0 = (1.0 - 3.0*f + 3.0*f2 - f3)/6.0, w1 = (4.0 - 6.0*f2 + 3.0*f3)/6.0, w3 = f3/6.0, w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3; vec2 a = (p - 0.5 + w1/g0)/S, b = (p + 1.5 + w3/g1)/S;
  return (texture2D(t, a)*g0.x + texture2D(t, vec2(b.x, a.y))*g1.x)*g0.y + (texture2D(t, vec2(a.x, b.y))*g0.x + texture2D(t, b)*g1.x)*g1.y;
}`;
const cubicMat = passMat(`${CUBIC_GLSL}\nuniform sampler2D uA; uniform float uS; varying vec2 vUv; void main(){ gl_FragColor = cubicTile(uA, vUv, uS); }`, { uA: { value: null }, uS: { value: 256 } });
/** A tile's red channel as numbers, at its full precision (rows bottom-up). */
export function readFloats(t: THREE.Texture, S: number): Float32Array {
  const out = new Float32Array(S * S); const rt = makeRT(S, S, { type: FLOAT_OK ? THREE.FloatType : THREE.UnsignedByteType, nearest: true });
  ffCopy.uniforms.uA.value = t; pass(ffCopy, rt); ffCopy.uniforms.uA.value = null;
  if (FLOAT_OK) { const px = new Float32Array(S * S * 4); renderer.readRenderTargetPixels(rt, 0, 0, S, S, px); for (let i = 0; i < out.length; i++) out[i] = px[i * 4]; }
  else { const px = readRT(rt, S, S); for (let i = 0; i < out.length; i++) out[i] = px[i * 4] / 255; }
  rt.dispose(); return out;
}

/** Run every node of a graph at `n` × `n`. Targets no longer needed are given back as it goes, except `keep`. */
function run(g: Graph, n: number, keep: Set<number>, each?: (i: number, rt: RT) => void, times?: number[]): (RT | null)[] {
  const outer = holdFrom; if (!outer) holdFrom = runNo + 1;
  try { return runNow(g, n, keep, each, times); } finally { holdFrom = outer; }
}
function runNow(g: Graph, n: number, keep: Set<number>, each?: (i: number, rt: RT) => void, times?: number[]): (RT | null)[] {
  const N = g.nodes; const rts: (RT | null)[] = new Array(N.length).fill(null);
  // timing a graph draws every node afresh, waiting for the graphics card after each one
  const cache = nodeCache.on && !times && n <= KEEP_MAX_N; const keys = cache ? nodeKeys(g, n) : []; const me = ++runNo;
  // what is kept is settled before anything is drawn, and held for this build (so making room cannot take it away)
  const plan = N.map((_nd, i) => { const e = cache && keys[i] != null ? kept.get(keys[i]!) : undefined; if (e) e.used = me; return e || null; });
  const hit = (i: number) => plan[i];
  // what has to be there: the nodes asked for, and the inputs of every node that has to be drawn
  const need = new Uint8Array(N.length); for (const i of keep) if (i >= 0 && i < N.length) need[i] = 1;
  if (times) need.fill(1);
  for (let i = N.length - 1; i >= 0; i--) if (need[i] && !hit(i)) for (const src of Object.values(N[i].ins)) need[src] = 1;
  const uses = new Array(N.length).fill(0);
  for (let i = 0; i < N.length; i++) if (need[i] && !hit(i)) for (const src of Object.values(N[i].ins)) uses[src]++;
  const release = (nd: PNode) => { for (const src of Object.values(nd.ins)) { uses[src]--; if (uses[src] <= 0 && !keep.has(src) && rts[src]) { give(rts[src]!); rts[src] = null; } } };
  const budget = KEEP_MB * 1048576;
  const store = (i: number, rt: RT) => {
    const k = cache ? keys[i] : null; if (k == null || kept.has(k)) return;
    if (keptBytes + rt._bytes > budget) for (const [ok, e] of kept) { if (keptBytes + rt._bytes <= budget) break; if (e.used >= holdFrom) continue; kept.delete(ok); keptBytes -= e.rt._bytes; (e.rt as any)._kept = false; e.rt.dispose(); }
    if (keptBytes + rt._bytes > budget) return;   // a graph too big to keep whole: the rest is drawn each time, as before
    (rt as any)._kept = true; kept.set(k, { rt, used: me }); keptBytes += rt._bytes;
  };
  N.forEach((nd, i) => {
    if (!need[i]) return;
    // kept from an earlier build, or drawn a moment ago by a twin of this node (then its inputs were asked for: let them go)
    const twin = !plan[i] && cache && keys[i] != null ? kept.get(keys[i]!) : undefined;
    const e = plan[i] || twin;
    if (e) { e.used = me; kept.delete(keys[i]!); kept.set(keys[i]!, e); rts[i] = e.rt; nodeCache.hits++; each?.(i, e.rt); if (twin) release(nd); return; }
    nodeCache.drawn++;
    const t0 = times ? performance.now() : 0;
    const rt = take(n, nd.hf);
    if (nd.fn) {
      const ins: Record<string, THREE.Texture> = {}; for (const [k, src] of Object.entries(nd.ins)) ins[k] = rts[src]!.texture;
      nd.fn(rt, n, ins);
    } else {
      const m = OPS[nd.op]; const u = m.uniforms as any;
      for (const [k, v] of Object.entries(nd.u)) { if (!u[k]) continue; if (v instanceof THREE.Matrix2) u[k].value.fromArray(v.elements);   // three's Matrix2 has no copy()
        else if (v instanceof THREE.Vector2 || v instanceof THREE.Vector3 || v instanceof THREE.Vector4) u[k].value.copy(v); else if (Array.isArray(v)) v.forEach((x: any, j: number) => u[k].value[j].copy(x)); else u[k].value = v; }
      if (u.uTx) u.uTx.value = 1 / n;
      for (const [k, src] of Object.entries(nd.ins)) u[k].value = rts[src]!.texture;
      pass(m, rt);
      for (const k of Object.keys(nd.ins)) u[k].value = null;
    }
    if (times) { waitFor(rt); times[i] = performance.now() - t0; }
    rts[i] = rt; store(i, rt); each?.(i, rt); release(nd);
  });
  return rts;
}
/** Wait until the graphics card has finished drawing `rt`: one pixel of it is copied and read back (browsers do not
 *  wait on gl.finish). */
let tinyRT: RT | null = null;
function waitFor(rt: RT) {
  if (!tinyRT) tinyRT = makeRT(1, 1);
  copyMat.uniforms.uA.value = rt.texture; copyMat.uniforms.uGrey.value = 0; pass(copyMat, tinyRT); copyMat.uniforms.uA.value = null; readRT(tinyRT, 1, 1);
}
/** How long each node of a graph takes to draw at n × n, in ms (every node drawn afresh, one at a time). */
export function timeGraph(g: Graph, n: number): number[] {
  clearSims();
  const times: number[] = new Array(g.nodes.length).fill(0);
  if (!tinyRT) tinyRT = makeRT(1, 1); readRT(tinyRT, 1, 1);   // whatever was still being drawn is not counted
  run(g, n, new Set(), undefined, times).forEach((r) => r && give(r));
  return times;
}
/** Pictures of some of a graph's nodes (`gray`: show the red channel as gray): each node's tile at n × n, as bytes. */
export function snapshot(g: Graph, items: { i: number; grey: boolean }[], n: number): Map<number, Uint8Array> {
  const want = new Map(items.map((x) => [x.i, x.grey])); const out = new Map<number, Uint8Array>();
  const tmp = makeRT(n, n);
  run(g, n, new Set(want.keys()), (i, rt) => {
    if (!want.has(i) || out.has(i)) return;
    copyMat.uniforms.uA.value = rt.texture; copyMat.uniforms.uGrey.value = want.get(i) ? 1 : 0; pass(copyMat, tmp); copyMat.uniforms.uA.value = null;
    out.set(i, readRT(tmp, n, n));
  }).forEach((r) => r && give(r));
  tmp.dispose(); return out;
}
/** Run a material's graph at `n` × `n` and return its channel tiles (seamless, with mipmaps). */
export function evaluate(def: ProcDef, params: Record<string, any>, n: number): ProcMaps {
  const g = new Graph(); g.seed = (Number(params.seed) || 0) * 17.31;
  const out = def.build({ ...procDefaults(def), ...params }, g);
  if (out.normal == null) out.normal = g.normal(out.height, out.relief ?? 1);
  if (out.ao == null) out.ao = g.ao(out.height, 0.012, 1);
  if (out.metal == null) out.metal = g.constant(0);
  const keep = new Set([out.color, out.rough, out.metal, out.height, out.normal, out.ao, ...(out.emissive != null ? [out.emissive] : []), ...(out.opacity != null ? [out.opacity] : [])]);
  const rts = run(g, n, keep);
  // the channel tiles: their own targets with mipmaps, repeating (8-bit, height in half floats)
  const fin = (i: number, grey: boolean, hf = false) => {
    const rt = makeRT(n, n, { type: hf ? HF : THREE.UnsignedByteType, mip: true, repeat: true }); rt.texture.anisotropy = 4;
    copyMat.uniforms.uA.value = rts[i]!.texture; copyMat.uniforms.uGrey.value = grey ? 1 : 0; pass(copyMat, rt); copyMat.uniforms.uA.value = null; return rt;
  };
  const maps: ProcMaps = { color: fin(out.color, false), rough: fin(out.rough, true), metal: fin(out.metal, true), height: fin(out.height, true, true), normal: fin(out.normal, false), ao: fin(out.ao, true) };
  if (out.emissive != null) maps.emissive = fin(out.emissive, false);
  if (out.opacity != null) maps.opacity = fin(out.opacity, true);
  for (const r of rts) if (r) give(r);
  trimPool(512);   // 2K and 4K working targets are big: not kept
  if (!nodeCache.on) clearSims();   // only worth keeping while a material is being edited
  return maps;
}
/** Tiles keep sRGB bytes (like image files) in plain render targets, which three.js reads as linear: make a
 *  MeshStandardMaterial decode its base color map itself. */
export function decodeSrgbMap(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#ifdef USE_MAP
  vec4 sampledDiffuseColor = texture2D( map, vMapUv ); sampledDiffuseColor.rgb = pow( sampledDiffuseColor.rgb, vec3( 2.2 ) ); diffuseColor *= sampledDiffuseColor;
#endif`).replace('#include <emissivemap_fragment>', `#ifdef USE_EMISSIVEMAP
  totalEmissiveRadiance *= pow( texture2D( emissiveMap, vEmissiveMapUv ).rgb, vec3( 2.2 ) );
#endif`); };
  m.customProgramCacheKey = () => 'srgb-map';
}
export function disposeMaps(m: ProcMaps) { for (const r of Object.values(m)) r.dispose(); }
