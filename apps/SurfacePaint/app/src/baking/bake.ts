// Mesh map baking on the GPU: rays are cast from every texel of the low poly, in UV space,
// against a BVH of the high poly (or the low poly itself) using three-mesh-bvh's shader traversal.
import * as THREE from 'three';
import { MeshBVH, MeshBVHUniformStruct, FloatVertexAttributeTexture, BVHShaderGLSL } from 'three-mesh-bvh';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { S, MeshMap, MESH_MAP_LABEL, allLayers } from '../core/state';
import { meshMaps, uvMesh, markAll, bakeLive, requestRender } from '../core/core';
import { M, MeshData, soupGeometry } from '../core/model';
import { weld } from './unwrap';
import { makeRT, pass, renderUV, renderer, HF, RT } from '../gl/gpu';
import { passMat, matDilate, matMask } from '../gl/shaders';
import { invalidateMeshMapEffects } from '../layers/masks';
import { bus, nextFrame } from '../util';
import { busy } from '../ui/progress';

export const bakeLog: { t: number; msg: string; kind?: string }[] = [];
export function log(msg: string, kind = '') { bakeLog.push({ t: Date.now(), msg, kind }); bus.emit('bake-log'); }

// ---------------------------------------------------------------- high poly meshes
export const hpMeshes: { name: string; path?: string | null; md: MeshData }[] = [];
export function addHighPoly(md: MeshData, name: string, path?: string | null) {
  hpMeshes.push({ name, path, md });
  S.bake.hp = hpMeshes.map((h) => ({ name: h.name, path: h.path, tris: h.md.pos.length / 9 }));
  S.bake.useLP = false; bus.emit('bake-settings');
}
export function removeHighPoly(i: number) {
  hpMeshes.splice(i, 1); S.bake.hp = hpMeshes.map((h) => ({ name: h.name, path: h.path, tris: h.md.pos.length / 9 }));
  if (!hpMeshes.length) S.bake.useLP = true; bus.emit('bake-settings');
}

// ---------------------------------------------------------------- per-vertex attributes for the ray target
const partColor = (i: number) => { const c = new THREE.Color(); c.setHSL((i * 0.61803398875) % 1, 0.62, 0.55); return c; };

/** Mean-curvature estimate per corner of a triangle soup (positive on convex edges). */
function soupCurvature(pos: Float32Array, smooth: number): Float32Array {
  const { T, vid, nv } = weld(pos);
  const vp = new Float32Array(nv * 3), vn = new Float32Array(nv * 3);
  for (let i = 0; i < T * 3; i++) { const v = vid[i]; vp[v * 3] = pos[i * 3]; vp[v * 3 + 1] = pos[i * 3 + 1]; vp[v * 3 + 2] = pos[i * 3 + 2]; }
  for (let t = 0; t < T; t++) { // area-weighted vertex normals, ignoring split normals
    const a = vid[t * 3], b = vid[t * 3 + 1], c = vid[t * 3 + 2];
    const ux = vp[b * 3] - vp[a * 3], uy = vp[b * 3 + 1] - vp[a * 3 + 1], uz = vp[b * 3 + 2] - vp[a * 3 + 2];
    const wx = vp[c * 3] - vp[a * 3], wy = vp[c * 3 + 1] - vp[a * 3 + 1], wz = vp[c * 3 + 2] - vp[a * 3 + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    for (const v of [a, b, c]) { vn[v * 3] += nx; vn[v * 3 + 1] += ny; vn[v * 3 + 2] += nz; }
  }
  for (let v = 0; v < nv; v++) { const l = Math.hypot(vn[v * 3], vn[v * 3 + 1], vn[v * 3 + 2]) || 1; vn[v * 3] /= l; vn[v * 3 + 1] /= l; vn[v * 3 + 2] /= l; }
  let k = new Float32Array(nv); const cnt = new Float32Array(nv); let elen = 0, ecnt = 0;
  for (let t = 0; t < T; t++) for (let e = 0; e < 3; e++) {
    const i = vid[t * 3 + e], j = vid[t * 3 + ((e + 1) % 3)]; if (i === j) continue;
    const dx = vp[j * 3] - vp[i * 3], dy = vp[j * 3 + 1] - vp[i * 3 + 1], dz = vp[j * 3 + 2] - vp[i * 3 + 2];
    const l2 = dx * dx + dy * dy + dz * dz; if (l2 < 1e-20) continue; const l = Math.sqrt(l2); elen += l; ecnt++;
    k[i] += -(vn[i * 3] * dx + vn[i * 3 + 1] * dy + vn[i * 3 + 2] * dz) / l; cnt[i]++;
    k[j] += (vn[j * 3] * dx + vn[j * 3 + 1] * dy + vn[j * 3 + 2] * dz) / l; cnt[j]++;
  }
  for (let v = 0; v < nv; v++) k[v] = cnt[v] ? k[v] / cnt[v] : 0;
  // a few Laplacian smoothing passes
  for (let it = 0; it < smooth; it++) {
    const acc = new Float32Array(nv), n = new Float32Array(nv);
    for (let t = 0; t < T; t++) for (let e = 0; e < 3; e++) { const i = vid[t * 3 + e], j = vid[t * 3 + ((e + 1) % 3)]; acc[i] += k[j]; n[i]++; acc[j] += k[i]; n[j]++; }
    const nk = new Float32Array(nv); for (let v = 0; v < nv; v++) nk[v] = n[v] ? 0.5 * k[v] + 0.5 * acc[v] / n[v] : k[v]; k = nk;
  }
  // normalize by a robust maximum so the result uses the 0-1 range
  const abs = Array.from(k, Math.abs).sort((a, b) => a - b); const ref = abs[Math.floor(abs.length * 0.97)] || 1;
  const out = new Float32Array(T * 3); for (let i = 0; i < T * 3; i++) out[i] = Math.max(-1, Math.min(1, k[vid[i]] / ref));
  void elen; void ecnt;
  return out;
}

/** UV islands of the low poly (corners connected through shared position + UV). */
function uvIslands(md: MeshData): Uint16Array {
  const T = md.pos.length / 9; const parent = new Int32Array(T * 3).map((_, i) => i);
  const find = (x: number): number => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  const key = (i: number) => `${md.pos[i * 3].toFixed(5)},${md.pos[i * 3 + 1].toFixed(5)},${md.pos[i * 3 + 2].toFixed(5)},${md.uv[i * 2].toFixed(5)},${md.uv[i * 2 + 1].toFixed(5)}`;
  const seen = new Map<string, number>();
  for (let i = 0; i < T * 3; i++) {
    if (i % 3) parent[find(i)] = find(i - (i % 3)); // corners of a triangle belong together
    const k = key(i); const o = seen.get(k); if (o === undefined) seen.set(k, i); else parent[find(i)] = find(o);
  }
  const ids = new Map<number, number>(); const out = new Uint16Array(T);
  for (let t = 0; t < T; t++) { const r = find(t * 3); if (!ids.has(r)) ids.set(r, ids.size); out[t] = ids.get(r)! % 65535; }
  return out;
}

interface Target { bvh: MeshBVHUniformStruct; tNormal: FloatVertexAttributeTexture; tCurv: FloatVertexAttributeTexture; tColor: FloatVertexAttributeTexture; tris: number; dispose(): void }
function buildTarget(useLP: boolean, only?: MeshData[]): Target {
  const lp = M.model!;
  const sources: MeshData[] = only || (useLP || !hpMeshes.length ? [lp] : hpMeshes.map((h) => h.md));
  const total = sources.reduce((s, m) => s + m.pos.length, 0);
  const pos = new Float32Array(total), nrm = new Float32Array(total), col = new Float32Array(total), curv = new Float32Array(total / 3);
  let off = 0; let partBase = 0;
  const islands = useLP && S.bake.id.source === 'island' ? uvIslands(lp) : null;
  for (const m of sources) {
    pos.set(m.pos, off); nrm.set(m.nrm, off);
    const n = m.pos.length / 9;
    for (let t = 0; t < n; t++) {
      let c: THREE.Color;
      if (S.bake.id.source === 'vcolor' && m.tcol) c = new THREE.Color().setRGB(m.tcol[t * 3] / 255, m.tcol[t * 3 + 1] / 255, m.tcol[t * 3 + 2] / 255, THREE.SRGBColorSpace);
      else c = partColor(islands ? islands[t] : partBase + (m.part ? m.part[t] : 0));
      for (let k = 0; k < 3; k++) { const o = off + t * 9 + k * 3; col[o] = c.r; col[o + 1] = c.g; col[o + 2] = c.b; }
    }
    const k = soupCurvature(m.pos, S.bake.curvature.smooth);
    curv.set(k, off / 3);
    partBase += (m.partNames?.length || 1);
    off += m.pos.length;
  }
  let g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('curv', new THREE.BufferAttribute(curv, 1));
  const merged = mergeVertices(g, 1e-6); g.dispose(); g = merged;
  const bvh = new MeshBVH(g, { maxLeafTris: 4 });
  const s = new MeshBVHUniformStruct(); s.updateFrom(bvh);
  const tn = new FloatVertexAttributeTexture(); tn.updateFrom(g.attributes.normal as THREE.BufferAttribute);
  const tc = new FloatVertexAttributeTexture(); tc.updateFrom(g.attributes.curv as THREE.BufferAttribute);
  const tk = new FloatVertexAttributeTexture(); tk.updateFrom(g.attributes.color as THREE.BufferAttribute);
  return { bvh: s, tNormal: tn, tCurv: tc, tColor: tk, tris: g.index!.count / 3, dispose: () => { s.dispose(); tn.dispose(); tc.dispose(); tk.dispose(); g.dispose(); } };
}

const matCurvN = passMat(`uniform sampler2D uCurv, uNrm; uniform vec2 uTexel; uniform float uAmt; varying vec2 vUv;
vec2 n(vec2 uv){ return texture2D(uNrm, uv).xy*2.0-1.0; }
void main(){
  vec4 c = texture2D(uCurv, vUv);
  float div = 0.0;
  for(int s=1;s<=2;s++){ vec2 d = uTexel*float(s); div += (n(vUv+vec2(d.x,0.0)).x - n(vUv-vec2(d.x,0.0)).x) + (n(vUv+vec2(0.0,d.y)).y - n(vUv-vec2(0.0,d.y)).y); }
  float v = clamp(c.r + div*uAmt*1.5, 0.0, 1.0);
  gl_FragColor = vec4(v, v, v, c.a);
}`, { uCurv: { value: null }, uNrm: { value: null }, uTexel: { value: new THREE.Vector2() }, uAmt: { value: 1 } });

// ---------------------------------------------------------------- matching by name (several high polys at once)
/** "Wheel_FL_low", "wheel_fl_high.001" -> "wheel_fl" */
export const matchKey = (n: string) => n.toLowerCase().replace(/\.\d+$/, '').replace(/[\s_.-]*(low|lo|lowpoly|lp|high|hi|highpoly|hp)$/i, '').replace(/[\s.-]+/g, '_');
/** The triangles of some objects of a mesh, as their own mesh data. */
function subMesh(md: MeshData, ids: Set<number>): MeshData {
  const T = md.pos.length / 9; const keep: number[] = []; for (let t = 0; t < T; t++) if (ids.has(md.part ? md.part[t] : 0)) keep.push(t);
  const pos = new Float32Array(keep.length * 9), nrm = new Float32Array(keep.length * 9); const part = new Uint16Array(keep.length); const tcol = md.tcol ? new Uint8Array(keep.length * 3) : undefined;
  keep.forEach((t, i) => { pos.set(md.pos.subarray(t * 9, t * 9 + 9), i * 9); nrm.set(md.nrm.subarray(t * 9, t * 9 + 9), i * 9); part[i] = md.part ? md.part[t] : 0; if (tcol) tcol.set(md.tcol!.subarray(t * 3, t * 3 + 3), i * 3); });
  return { ...md, pos, nrm, part, tcol } as MeshData;
}
interface Group { name: string; mesh: THREE.Mesh; target: Target; ownMesh: boolean }
/** One group per low poly part name in this texture set: its triangles, and a ray target of the matching high poly objects
 *  (all high polys when none matches). */
async function matchGroups(): Promise<Group[]> {
  const lp = M.model!; const g = uvMesh.geometry; const idx = g.index!.array;
  const { TS } = await import('../layers/sets'); const t = TS.sets[TS.cur]; const r = t && TS.sets.length > 1 ? t.range : { start: 0, count: idx.length / 3 };
  const lowNames = new Map<string, number[]>();
  for (let f = r.start; f < r.start + r.count; f++) { const nm = matchKey(lp.partNames?.[lp.part ? lp.part[f] : 0] ?? lp.name ?? 'mesh'); let a = lowNames.get(nm); if (!a) lowNames.set(nm, (a = [])); a.push(f); }
  const groups: Group[] = []; const all: MeshData[] = hpMeshes.map((h) => h.md);
  for (const [key, faces] of lowNames) {
    const srcs: MeshData[] = [];
    for (const h of hpMeshes) {
      const ids = new Set<number>(); (h.md.partNames || [h.name]).forEach((n, i) => { if (matchKey(n) === key || (!h.md.partNames && matchKey(h.name) === key)) ids.add(i); });
      if (ids.size) srcs.push(subMesh(h.md, ids));
    }
    log(srcs.length ? `${key}: matched ${srcs.length} high poly object${srcs.length > 1 ? 's' : ''}.` : `${key}: no high poly with that name, using all of them.`, srcs.length ? '' : 'warn');
    const ig = new THREE.BufferGeometry(); for (const k in g.attributes) ig.setAttribute(k, g.attributes[k]);
    const ia = new Uint32Array(faces.length * 3); faces.forEach((f, i) => { ia[i * 3] = idx[f * 3]; ia[i * 3 + 1] = idx[f * 3 + 1]; ia[i * 3 + 2] = idx[f * 3 + 2]; });
    ig.setIndex(new THREE.BufferAttribute(ia, 1));
    const mesh = new THREE.Mesh(ig); mesh.frustumCulled = false;
    groups.push({ name: key, mesh, target: buildTarget(false, srcs.length ? srcs : all), ownMesh: true });
    await nextFrame();
  }
  return groups;
}

// ---------------------------------------------------------------- the bake shader
// uMode: 0 tangent normal, 1 world normal, 2 id, 3 position, 4 height, 5 curvature, 6 AO+bent (accumulate), 7 thickness (accumulate), 8 coverage
const BAKE_VS = /* glsl */`attribute vec4 tangent; varying vec3 vPos; varying vec3 vNrm; varying vec4 vTan; varying vec2 vUv;
uniform vec2 uJitter;
void main(){ vPos = position; vNrm = normal; vTan = tangent; vUv = uv; gl_Position = vec4((uv + uJitter)*2.0-1.0, 0.0, 1.0); }`;
const BAKE_FS = /* glsl */`
precision highp isampler2D; precision highp usampler2D;
${BVHShaderGLSL.common_functions}
${BVHShaderGLSL.bvh_struct_definitions}
${BVHShaderGLSL.bvh_ray_functions}
uniform BVH bvh; uniform sampler2D tNormal, tCurv, tColor;
uniform int uMode, uSamples; uniform float uFront, uRear, uEps, uDist, uSpread, uSeed, uCurvStrength, uIgnoreBack;
uniform vec3 uMin, uSize;
varying vec3 vPos; varying vec3 vNrm; varying vec4 vTan; varying vec2 vUv;

uint rs;
float rnd(){ rs = rs*747796405u + 2891336453u; uint w = ((rs >> ((rs >> 28u) + 4u)) ^ rs) * 277803737u; return float((w >> 22u) ^ w) / 4294967295.0; }
vec3 coneDir(vec3 n, float spread){
  float cosMax = cos(spread*0.5);
  float u1 = rnd(), u2 = rnd();
  // cosine-weighted inside the cone
  float ct = sqrt(mix(1.0, cosMax*cosMax, u1)); float st = sqrt(max(0.0, 1.0-ct*ct)); float ph = 6.2831853*u2;
  vec3 t = normalize(abs(n.y)<0.99 ? cross(n, vec3(0,1,0)) : cross(n, vec3(1,0,0))); vec3 b = cross(n, t);
  return normalize(t*cos(ph)*st + b*sin(ph)*st + n*ct);
}
bool castRay(vec3 o, vec3 d, out uvec4 fi, out vec3 fn, out vec3 bc, out float side, out float dist){
  return bvhIntersectFirstHit(bvh, o, d, fi, fn, bc, side, dist);
}
void main(){
  rs = uint(gl_FragCoord.x)*1973u + uint(gl_FragCoord.y)*9277u + uint(uSeed)*26699u | 1u;
  vec3 N = normalize(vNrm);
  // project onto the target surface: start in front of the low poly and look back through it
  vec3 o = vPos + N*uFront; vec3 d = -N;
  uvec4 fi; vec3 fn; vec3 bc; float side; float dist;
  bool hit = castRay(o, d, fi, fn, bc, side, dist);
  if(hit && uIgnoreBack > 0.5 && side < 0.0){ vec3 o2 = o + d*(dist + uEps); float d2; hit = castRay(o2, d, fi, fn, bc, side, d2); dist += d2 + uEps; }
  hit = hit && dist <= uFront + uRear;
  vec3 P = hit ? o + d*dist : vPos;
  vec3 Hn = hit ? normalize(textureSampleBarycoord(tNormal, bc, fi.xyz).xyz) : N;
  if(dot(Hn, Hn) < 0.5) Hn = N;
  if(uMode==8){ gl_FragColor = vec4(hit ? 1.0 : 0.0); return; }
  if(uMode==0){
    vec3 T = vTan.xyz; float tl = length(T); T = tl>1e-6 ? T/tl : normalize(abs(N.y)<0.99 ? cross(vec3(0,1,0),N) : cross(vec3(1,0,0),N));
    T = normalize(T - N*dot(N,T)); vec3 B = cross(N, T) * (vTan.w < 0.0 ? -1.0 : 1.0);
    vec3 ts = normalize(vec3(dot(Hn,T), dot(Hn,B), dot(Hn,N)));
    gl_FragColor = vec4(ts*0.5+0.5, 1.0); return;
  }
  if(uMode==1){ gl_FragColor = vec4(Hn*0.5+0.5, 1.0); return; }
  if(uMode==2){ gl_FragColor = vec4(hit ? textureSampleBarycoord(tColor, bc, fi.xyz).rgb : vec3(0.0), 1.0); return; }
  if(uMode==3){ gl_FragColor = vec4((P-uMin)/max(max(uSize.x,uSize.y),uSize.z), 1.0); return; }
  if(uMode==4){ float h = dot(P - vPos, N); gl_FragColor = vec4(vec3(0.5 + h/(2.0*max(max(uFront,uRear),1e-6))), 1.0); return; }
  if(uMode==5){
    // probe the surface around P: rays dropped from a ring above it land further away past convex edges, closer in cavities
    vec3 t1 = normalize(abs(Hn.y)<0.99 ? cross(Hn, vec3(0,1,0)) : cross(Hn, vec3(1,0,0))); vec3 t2 = cross(Hn, t1);
    float k = 0.0; float r = uDist;
    for(int i=0;i<16;i++){
      float a = 6.2831853*(float(i)+0.5)/16.0; float rr = r*(i%2==0 ? 1.0 : 0.55);
      vec3 q = P + (t1*cos(a) + t2*sin(a))*rr + Hn*rr;
      uvec4 fa; vec3 fb; vec3 fc; float sd; float tt;
      bool h = castRay(q, -Hn, fa, fb, fc, sd, tt);
      float v = !h ? 1.0 : sd < 0.0 ? -1.0 : clamp((tt - rr)/rr, -1.0, 1.0);
      k += v;
    }
    k /= 16.0;
    float kv = hit ? textureSampleBarycoord(tCurv, bc, fi.xyz).r : 0.0;
    k = clamp(k*1.6 + kv*0.15, -1.0, 1.0);
    gl_FragColor = vec4(vec3(clamp(0.5 + 0.5*k*uCurvStrength, 0.0, 1.0)), 1.0); return; }
  if(uMode==6){
    vec3 bent = vec3(0.0); float vis = 0.0;
    for(int i=0;i<64;i++){ if(i>=uSamples) break;
      vec3 r = coneDir(Hn, uSpread);
      uvec4 a; vec3 b; vec3 c; float s; float t;
      bool occ = castRay(P + Hn*uEps, r, a, b, c, s, t) && t < uDist;
      if(!occ){ vis += 1.0; bent += r; }
    }
    gl_FragColor = vec4(bent, vis); return;
  }
  if(uMode==7){
    float acc = 0.0;
    for(int i=0;i<64;i++){ if(i>=uSamples) break;
      vec3 r = coneDir(-Hn, 3.14159265);
      uvec4 a; vec3 b; vec3 c; float s; float t;
      bool h2 = castRay(P - Hn*uEps, r, a, b, c, s, t);
      acc += h2 ? min(t, uDist)/uDist : 1.0;
    }
    gl_FragColor = vec4(0.0, 0.0, 0.0, acc); return;
  }
  gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0);
}`;

let bakeMat: THREE.ShaderMaterial | null = null;
function getBakeMat() {
  if (bakeMat) return bakeMat;
  bakeMat = new THREE.ShaderMaterial({
    vertexShader: BAKE_VS, fragmentShader: BAKE_FS, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
    uniforms: {
      bvh: { value: null }, tNormal: { value: null }, tCurv: { value: null }, tColor: { value: null },
      uMode: { value: 0 }, uSamples: { value: 8 }, uFront: { value: 0.01 }, uRear: { value: 0.01 }, uEps: { value: 1e-4 }, uDist: { value: 1 }, uSpread: { value: Math.PI },
      uSeed: { value: 0 }, uCurvStrength: { value: 1 }, uIgnoreBack: { value: 1 }, uMin: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector3(1, 1, 1) }, uJitter: { value: new THREE.Vector2() },
    },
  });
  return bakeMat;
}
const ACCUM_ADD: Partial<THREE.ShaderMaterialParameters> = { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor, transparent: true };

// finish passes
const matFinish = passMat(`uniform sampler2D uSrc; uniform int uKind; uniform float uN; varying vec2 vUv;
uniform sampler2D uTanT, uTanN;
void main(){
  vec4 a = texture2D(uSrc, vUv);
  if(uKind==0){ float ao = a.a/max(uN,1.0); gl_FragColor = vec4(vec3(ao),1.0); }
  else if(uKind==1){ float t = a.a/max(uN,1.0); gl_FragColor = vec4(vec3(t),1.0); }
  else { gl_FragColor = vec4(a.rgb, 1.0); }
}`, { uSrc: { value: null }, uKind: { value: 0 }, uN: { value: 1 }, uTanT: { value: null }, uTanN: { value: null } });
// bent normals: world-space direction sum -> tangent space, done in UV space so the TBN is available
const matBentTS = new THREE.ShaderMaterial({
  vertexShader: `attribute vec4 tangent; varying vec3 vNrm; varying vec4 vTan; varying vec2 vUv; void main(){ vNrm = normal; vTan = tangent; vUv = uv; gl_Position = vec4(uv*2.0-1.0,0.0,1.0); }`,
  fragmentShader: `uniform sampler2D uSrc; varying vec3 vNrm; varying vec4 vTan; varying vec2 vUv;
  void main(){ vec3 N = normalize(vNrm); vec3 T = vTan.xyz; float tl = length(T); T = tl>1e-6 ? T/tl : normalize(abs(N.y)<0.99 ? cross(vec3(0,1,0),N) : cross(vec3(1,0,0),N));
    T = normalize(T - N*dot(N,T)); vec3 B = cross(N,T)*(vTan.w<0.0?-1.0:1.0);
    vec3 b = texture2D(uSrc, vUv).rgb; vec3 w = length(b)>1e-5 ? normalize(b) : N;
    gl_FragColor = vec4(normalize(vec3(dot(w,T),dot(w,B),dot(w,N)))*0.5+0.5, 1.0); }`,
  uniforms: { uSrc: { value: null } }, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
});
const matDown = passMat(`uniform sampler2D uSrc; uniform vec2 uTexel; uniform int uF; varying vec2 vUv;
void main(){ vec4 s = vec4(0.0); float n = 0.0; vec2 base = vUv - uTexel*(float(uF)-1.0)*0.5;
  for(int y=0;y<4;y++) for(int x=0;x<4;x++){ if(x>=uF||y>=uF) continue; s += texture2D(uSrc, base + vec2(float(x),float(y))*uTexel); n += 1.0; }
  gl_FragColor = s/n; }`, { uSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uF: { value: 1 } });

function dilate(src: RT, cover: RT, size: number, width: number): RT {
  if (width <= 0) return src;
  let a = src, b = makeRT(size, size, { type: src.texture.type });
  const u = matDilate.uniforms; u.uMask.value = cover.texture; u.uTexel.value.set(1 / size, 1 / size);
  let step = 1; let first = true; let done = 0;
  while (done < width) {
    u.uTex.value = a.texture; u.uStep.value = step; u.uFirst.value = first ? 1 : 0; pass(matDilate, b); [a, b] = [b, a];
    done += step; step = Math.min(step * 2, Math.max(1, width - done)); first = false;
  }
  b.dispose();
  return a;
}

// ---------------------------------------------------------------- run
export const bakeState = { running: false, cancel: false, progress: 0, label: '' };
export async function bakeSelected(...a: Parameters<typeof bakeSelected_>): ReturnType<typeof bakeSelected_> { return busy('Baking mesh maps…', () => bakeSelected_(...a)) as any; }
async function bakeSelected_(only?: MeshMap[]) {
  const md = M.model; if (!md || bakeState.running) return;
  const B = S.bake;
  const maps = (only || (Object.keys(B.on) as MeshMap[]).filter((k) => B.on[k])).filter((k) => k !== 'opacity')
    .sort((a, b) => (a === 'normal' ? -1 : b === 'normal' ? 1 : 0)); // the normal map first: curvature can read it
  if (!maps.length) { log('Select at least one baker.', 'warn'); return; }
  bakeState.running = true; bakeState.cancel = false; bakeState.progress = 0; bus.emit('bake-progress', true);
  const t0 = performance.now();
  const useLP = B.useLP || !hpMeshes.length;
  log(`Baking ${maps.map((m) => MESH_MAP_LABEL[m]).join(', ')} at ${B.size}×${B.size}${B.aa > 1 ? ` (${B.aa}× supersampling)` : ''} from ${useLP ? 'the low poly' : hpMeshes.length + ' high poly mesh' + (hpMeshes.length > 1 ? 'es' : '')}.`);
  let groups: Group[] = [];
  try {
    await nextFrame();
    const tb = performance.now();
    if (!useLP && B.matchByName) groups = await matchGroups();
    else groups = [{ name: '', mesh: uvMesh, target: buildTarget(useLP), ownMesh: false }];
    const target = groups[0].target;
    log(`Prepared ${groups.reduce((s, x) => s + x.target.tris, 0).toLocaleString()} target triangles${groups.length > 1 ? ' in ' + groups.length + ' name groups' : ''} in ${Math.round(performance.now() - tb)} ms.`);
    const size = B.size; const big = size * B.aa;
    const bb = md.bbox!; const ext = new THREE.Vector3(); bb.getSize(ext); const diag = ext.length();
    const mat = getBakeMat(); const u = mat.uniforms;
    u.bvh.value = target.bvh; u.tNormal.value = target.tNormal; u.tCurv.value = target.tCurv; u.tColor.value = target.tColor;
    /** Draw every group into rt (each with its own ray target); clear first unless accumulating. */
    const drawGroups = (rt: RT, accumulate: boolean) => {
      if (!accumulate) { renderer.setRenderTarget(rt); renderer.setClearColor(0, 0); renderer.clear(); }
      for (const gr of groups) { u.bvh.value = gr.target.bvh; u.tNormal.value = gr.target.tNormal; u.tCurv.value = gr.target.tCurv; u.tColor.value = gr.target.tColor; renderUV(mat, rt, gr.mesh, true); }
    };
    const rel = B.relative ? diag : 1;
    u.uFront.value = useLP ? diag * 2e-4 : Math.max(B.front * rel, diag * 1e-5);
    u.uRear.value = useLP ? diag * 2e-4 : Math.max(B.rear * rel, diag * 1e-5);
    u.uEps.value = diag * 1e-4; u.uIgnoreBack.value = B.ignoreBackface ? 1 : 0;
    u.uMin.value.copy(bb.min); u.uSize.value.copy(ext); u.uCurvStrength.value = B.curvature.strength;
    u.uJitter.value.set(0, 0);
    // coverage for dilation
    const cover = makeRT(size, size, { nearest: true }); renderUV(matMask, cover, uvMesh);
    const total = maps.length; let doneMaps = 0;
    for (const name of maps) {
      if (bakeState.cancel) break;
      bakeState.label = MESH_MAP_LABEL[name]; bakeLive.map = name; bakeLive.tex = null; bus.emit('bake-progress');
      const tm = performance.now();
      const raw = makeRT(big, big, { type: HF });
      const setBlend = (acc: boolean) => { if (acc) Object.assign(mat, ACCUM_ADD); else { mat.blending = THREE.NoBlending; mat.transparent = false; } mat.needsUpdate = true; };
      let result: RT;
      if (name === 'ao' || name === 'bent' || name === 'thickness') {
        const samples = name === 'thickness' ? B.thickness.samples : B.ao.samples;
        const per = 8; const passes = Math.ceil(samples / per);
        u.uMode.value = name === 'thickness' ? 7 : 6; u.uSamples.value = per;
        u.uDist.value = (name === 'thickness' ? B.thickness.distance : B.ao.distance) * diag;
        u.uSpread.value = THREE.MathUtils.degToRad(Math.max(10, B.ao.spread));
        setBlend(true);
        renderer.setRenderTarget(raw); renderer.setClearColor(0, 0); renderer.clear();
        const preview = name === 'bent' ? null : makeRT(big, big, { type: HF });
        // tiles keep each GPU call short (Windows resets drivers that stall for ~2 s)
        const TILE = 512; const tiles: number[][] = [];
        for (let y = 0; y < big; y += TILE) for (let x = 0; x < big; x += TILE) tiles.push([x, y, Math.min(TILE, big - x), Math.min(TILE, big - y)]);
        for (let i = 0; i < passes && !bakeState.cancel; i++) {
          u.uSeed.value = i * 7919 + 13;
          for (const [x, y, w, h] of tiles) {
            raw.scissor.set(x, y, w, h); raw.scissorTest = true;
            drawGroups(raw, true);
            if (tiles.length > 1) await nextFrame();
          }
          raw.scissorTest = false;
          if (preview) { // what it looks like so far, on the model
            const f = matFinish.uniforms; f.uSrc.value = raw.texture; f.uKind.value = name === 'thickness' ? 1 : 0; f.uN.value = (i + 1) * per; pass(matFinish, preview);
            bakeLive.tex = preview.texture; requestRender();
          }
          bakeState.progress = (doneMaps + (i + 1) / passes) / total; bus.emit('bake-progress');
          await nextFrame();
        }
        setBlend(false); bakeLive.tex = null; preview?.dispose();
        const fin = makeRT(big, big, { type: HF });
        if (name === 'bent') { matBentTS.uniforms.uSrc.value = raw.texture; renderUV(matBentTS, fin, uvMesh); }
        else { matFinish.uniforms.uSrc.value = raw.texture; matFinish.uniforms.uKind.value = name === 'thickness' ? 1 : 0; matFinish.uniforms.uN.value = passes * per; pass(matFinish, fin); }
        raw.dispose(); result = fin;
      } else {
        const mode = { normal: 0, wsnormal: 1, id: 2, position: 3, height: 4, curvature: 5 }[name as 'normal'] ?? 0;
        if (name === 'curvature') u.uDist.value = Math.max(1e-5, (B.curvature.radius ?? 0.015) * diag);
        u.uMode.value = mode; setBlend(false);
        drawGroups(raw, false);
        result = raw;
        bakeState.progress = (doneMaps + 1) / total; bus.emit('bake-progress'); await nextFrame();
      }
      // curvature from the normal map: the bends in the baked normals add fine detail (bolts, panel lines) to the mesh curvature
      if (name === 'curvature' && (B.curvature.fromNormal ?? 0) > 0 && meshMaps.normal) {
        const nc = makeRT(big, big, { type: HF }); const c = matCurvN.uniforms;
        c.uCurv.value = result.texture; c.uNrm.value = meshMaps.normal.texture; c.uTexel.value.set(1 / meshMaps.normal.width, 1 / meshMaps.normal.height); c.uAmt.value = B.curvature.fromNormal;
        pass(matCurvN, nc); result.dispose(); result = nc;
        log('Curvature: added detail from the normal map.');
      }
      // supersampling: average down to the output size
      if (B.aa > 1) {
        const down = makeRT(size, size, { type: HF }); const d = matDown.uniforms;
        d.uSrc.value = result.texture; d.uTexel.value.set(1 / big, 1 / big); d.uF.value = B.aa; pass(matDown, down);
        result.dispose(); result = down;
      }
      const dil = dilate(result, cover, size, B.dilation);
      const final = makeRT(size, size, { type: name === 'height' || name === 'normal' || name === 'bent' ? HF : THREE.UnsignedByteType, repeat: false });
      matFinish.uniforms.uSrc.value = dil.texture; matFinish.uniforms.uKind.value = 2; pass(matFinish, final);
      if (dil !== result) dil.dispose(); result.dispose();
      meshMaps[name]?.dispose(); meshMaps[name] = final;
      bakeLive.tex = final.texture; requestRender();
      doneMaps++;
      log(`${MESH_MAP_LABEL[name]} baked in ${((performance.now() - tm) / 1000).toFixed(1)} s.`, 'ok');
      bus.emit('mesh-maps');
    }
    cover.dispose();
    if (bakeState.cancel) log('Baking canceled.', 'warn');
    else log(`Done in ${((performance.now() - t0) / 1000).toFixed(1)} s.`, 'ok');
    invalidateMeshMapEffects(allLayers()); markAll(); S.dirty = true;
  } catch (e: any) {
    console.error(e); log('Baking failed: ' + (e?.message || e), 'bad');
  } finally {
    for (const gr of groups) { gr.target.dispose(); if (gr.ownMesh) gr.mesh.geometry.setIndex(null); }
    bakeState.running = false; bakeState.progress = 1; bakeLive.tex = null; bus.emit('bake-progress', false); bus.emit('mesh-maps');
  }
}
/** Bake the selected maps for every texture set that is ticked (all by default). */
export async function bakeAllSets(...a: Parameters<typeof bakeAllSets_>): ReturnType<typeof bakeAllSets_> { return busy('Baking mesh maps…', () => bakeAllSets_(...a)) as any; }
async function bakeAllSets_(only?: MeshMap[]) {
  const { TS, forEachSet } = await import('../layers/sets');
  if (TS.sets.length <= 1) return bakeSelected(only);
  const skip = (S.bake as any).skipSets || {};
  await forEachSet(async (t) => {
    if (skip[t.name] || bakeState.cancel) return;
    if (only && only.every((m) => t.meshMaps[m] || meshMaps[m])) return; // already baked for this set
    log(`Texture set ${t.name}`); await bakeSelected(only);
  });
  bus.emit('mesh-maps');
}
export function clearMeshMap(name: MeshMap) { meshMaps[name]?.dispose(); delete meshMaps[name]; invalidateMeshMapEffects(allLayers()); markAll(); bus.emit('mesh-maps'); }
export { soupGeometry };
