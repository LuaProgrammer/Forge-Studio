// Shared GPU resources: the working texture set, the display material and the model's meshes.
import * as THREE from 'three';
import { S } from './state';
import { HF, makeRT, RT } from '../gl/gpu';
import { CH, Ch, MeshMap } from './state';
import { matDepth, matMask, hideInMaterial , pixelInMaterial } from '../gl/shaders';

export let RES = 1024;
/** Texture sizes offered everywhere (4K when the GPU allows it; Roblox takes up to 4096 × 4096). */
/** "2048 × 2048 (2K)" */
export const sizeLabel = (r: number, short = false) => (short ? String(r) : `${r} × ${r}`) + (r >= 1024 ? ` (${r / 1024}K)` : '');
export const SIZES = (min = 256) => [256, 512, 1024, 2048, 4096].filter((s) => s >= min && s <= maxTexSize());
let _maxTex = 0;
export function maxTexSize() { if (!_maxTex) { try { const gl = document.createElement('canvas').getContext('webgl2'); _maxTex = gl ? gl.getParameter(gl.MAX_TEXTURE_SIZE) : 4096; } catch { _maxTex = 4096; } } return _maxTex; }
export interface Gpu {
  ppA: RT; ppB: RT; stroke: RT; mask: RT; overlap: RT; stackN: RT; mA: RT; mB: RT; chain: RT[];
  out: Record<Ch, RT>;
}
export let G: Gpu = null as any;

/** Camera + the screen rectangle of the 3D view (set by the viewport). */
export const view = {
  camera: null as unknown as THREE.PerspectiveCamera,
  canvas: null as unknown as HTMLCanvasElement,
  rect3D: () => new DOMRect(0, 0, 1, 1),
};

export const flags = { needsRender: true };
export const requestRender = () => { flags.needsRender = true; };

export const dirty = new Set<Ch>();
export function markDirty(chs: readonly Ch[]) { for (const c of chs) dirty.add(c); if (chs.includes('height')) dirty.add('normal'); flags.needsRender = true; }
export const markAll = () => markDirty(CH);

// display material: decodes our sRGB-stored albedo; emissive follows Roblox: (mask*strength*tint)*albedo.
// Every texture set has its own copy (own maps and AO); the emissive-only switch for the glow pass is shared.
const white1 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white1.needsUpdate = true;
export const emisOnly = { value: 0 };
/** Export-size preview: the 3D view samples the maps this many mip levels down (0: full resolution). */
export const lodBias = { value: 0 };
/** Show the maps as they look at `size` (0: off): a working texture larger than that is sampled at the smaller size. */
export function setTexPreview(size: number) { lodBias.value = size > 0 ? Math.max(0, Math.log2(RES / size)) : 0; }
// the roughness, metalness and normal map lookups with that bias
const biased = (name: string) => (THREE.ShaderChunk as any)[name].replace(/texture2D\(\s*(\w+)\s*,\s*(\w+)\s*\)/g, 'texture2D( $1, $2, uLodBias )');
/** The map being baked right now, shown on the model while it bakes (like Substance). */
export const bakeLive = { tex: null as THREE.Texture | null, map: '' };
export interface DisplayMat { mat: THREE.MeshStandardMaterial; ao: { value: THREE.Texture }; aoAmt: { value: number }; opa: { value: THREE.Texture }; clip: { value: number }; clipOn: { value: number }; blendOn: { value: number } }
export function makeDisplayMat(): DisplayMat {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1 });
  const ao = { value: white1 as THREE.Texture }, aoAmt = { value: 0 };
  const opa = { value: white1 as THREE.Texture }, clip = { value: 0.5 }, clipOn = { value: 0 }, blendOn = { value: 0 };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uAOMap = ao; sh.uniforms.uAOAmt = aoAmt; sh.uniforms.uEmisOnly = emisOnly; sh.uniforms.uOpaMap = opa; sh.uniforms.uClip = clip; sh.uniforms.uClipOn = clipOn; sh.uniforms.uBlendOn = blendOn; sh.uniforms.uLodBias = lodBias;
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', `uniform sampler2D uAOMap; uniform float uAOAmt; uniform float uEmisOnly; uniform sampler2D uOpaMap; uniform float uClip, uClipOn, uBlendOn; uniform float uLodBias;\nvec3 sp_s2l(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(vec3(0.04045), c)); }\nvoid main() {`)
      .replace('#include <map_fragment>', `#ifdef USE_MAP
      // alpha clipping: texels whose opacity is below the threshold are not drawn at all (a hole in the mesh)
      // (blend: soft edges, only fully clear texels are dropped)
      float sp_oa = uClipOn > 0.5 ? texture2D(uOpaMap, vMapUv).r : 1.0;
      if (uClipOn > 0.5 && sp_oa < (uBlendOn > 0.5 ? 0.02 : uClip)) discard;
      vec4 sampledDiffuseColor = texture2D( map, vMapUv, uLodBias );
      sampledDiffuseColor.rgb *= mix(1.0, texture2D(uAOMap, vMapUv).r, uAOAmt);
      sampledDiffuseColor.rgb = sp_s2l(sampledDiffuseColor.rgb);
      diffuseColor *= sampledDiffuseColor;
      if (uBlendOn > 0.5) diffuseColor.a *= sp_oa;
      // the inside of the mesh, seen through a hole: a little darker so the opening reads
      if (uClipOn > 0.5 && !gl_FrontFacing) diffuseColor.rgb *= 0.45;
    #endif`)
      .replace('#include <emissivemap_fragment>', `#ifdef USE_EMISSIVEMAP
      totalEmissiveRadiance *= texture2D( emissiveMap, vEmissiveMapUv, uLodBias ).r * diffuseColor.rgb;
    #endif`)
      .replace('#include <roughnessmap_fragment>', biased('roughnessmap_fragment'))
      .replace('#include <metalnessmap_fragment>', biased('metalnessmap_fragment'))
      .replace('#include <normal_fragment_maps>', biased('normal_fragment_maps'))
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
    if(uEmisOnly > 0.5) gl_FragColor = vec4(totalEmissiveRadiance, 1.0);`);
  };
  hideInMaterial(mat); pixelInMaterial(mat);
  return { mat, ao, aoAmt, opa, clip, clipOn, blendOn };
}
export function bindDisplayMat(d: DisplayMat, g: Gpu) {
  const m = d.mat; m.map = g.out.color.texture; m.roughnessMap = g.out.rough.texture; m.metalnessMap = g.out.metal.texture;
  m.normalMap = g.out.normal.texture; m.emissiveMap = g.out.emis.texture;
  // Roblox AlphaMode Transparency: opacity cuts holes in the preview (alpha clip with discard; both sides drawn so you see inside)
  const see = S.disp.alphaMode === 'transparency';
  d.opa.value = g.out.opacity.texture; d.clipOn.value = see ? 1 : 0; d.clip.value = S.disp.alphaClip ?? 0.5;
  m.side = see ? THREE.DoubleSide : THREE.FrontSide;
  const blend = see && S.disp.alphaPreview === 'blend'; d.blendOn.value = blend ? 1 : 0; m.transparent = blend; m.depthWrite = true;
  // Roblox emissive settings: every texture set's material needs them, not just the first one
  m.emissive.set(S.disp.tint); m.emissiveIntensity = S.disp.strength; m.color.set(S.disp.colorTint);
  m.needsUpdate = true;
}
/** The active texture set's display material (swapped when the set changes). */
export let display: DisplayMat = makeDisplayMat();
export let pbr = display.mat;
export function setDisplay(d: DisplayMat) { display = d; pbr = d.mat; }

export function layerRT(key: string) {
  return makeRT(RES, RES, { type: key === 'height' || key === 'normal' ? HF : THREE.UnsignedByteType });
}

export function allocGpu(res: number): Gpu {
  const out = {} as Record<Ch, RT>;
  for (const k of CH) out[k] = makeRT(res, res, { type: HF, mip: true });
  return {
    ppA: makeRT(res, res, { type: HF, nearest: true }), ppB: makeRT(res, res, { type: HF, nearest: true }),
    stroke: makeRT(res, res, { type: HF }), mask: makeRT(res, res, { nearest: true }), overlap: makeRT(512, 512),
    stackN: makeRT(res, res, { type: HF }), out,
    mA: makeRT(res, res, { type: HF }), mB: makeRT(res, res, { type: HF }), chain: [],
  };
}
export function disposeGpu(g: Gpu) {
  for (const k of ['ppA', 'ppB', 'stroke', 'mask', 'overlap', 'stackN', 'mA', 'mB'] as const) g[k].dispose();
  for (const r of g.chain) r.dispose();
  for (const k in g.out) g.out[k as Ch].dispose();
}
/** Make `g` the working GPU set (one per texture set). */
export function setGpu(g: Gpu) { G = g; }
export function setRES(res: number) { RES = res; }
/** Resize the active working set (the texture set module resizes the others). */
export function allocResolution(res: number) {
  if (G) disposeGpu(G);
  RES = res; G = allocGpu(res);
  bindDisplayMat(display, G);
}

// ---- model meshes (shared geometry, different uses)
export const modelGroup = new THREE.Group();
export const modelMesh: THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]> = new THREE.Mesh(new THREE.BufferGeometry(), pbr);
modelGroup.add(modelMesh);
export const wireMat = new THREE.MeshBasicMaterial({ color: 0x0b0b0b, wireframe: true, transparent: true, opacity: 0.38, depthWrite: false });
hideInMaterial(wireMat);
export const wireMesh = new THREE.Mesh(modelMesh.geometry, wireMat);
wireMesh.visible = false; modelMesh.add(wireMesh);
export const uvMesh = new THREE.Mesh(modelMesh.geometry, matMask); uvMesh.frustumCulled = false;
export const subsetMesh = new THREE.Mesh(new THREE.BufferGeometry(), matMask); subsetMesh.frustumCulled = false;
export const depthMesh = new THREE.Mesh(modelMesh.geometry, matDepth);
depthMesh.matrixAutoUpdate = false; depthMesh.frustumCulled = false;
export const depthScene = new THREE.Scene(); depthScene.add(depthMesh);

/** Baked mesh maps (their own resolution); used by generators, the final normal and exports. */
export const meshMaps: Partial<Record<MeshMap, RT>> = {};
export function chainRT(depth: number) { while (G.chain.length <= depth) G.chain.push(makeRT(RES, RES)); return G.chain[depth]; }
export function updateAOPreview(amount: number) {
  display.ao.value = meshMaps.ao ? meshMaps.ao.texture : white1; display.aoAmt.value = meshMaps.ao ? amount : 0; flags.needsRender = true;
}
