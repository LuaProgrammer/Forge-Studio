// Thumbnails for generator, filter and smart material presets, rendered by the app itself on the preview models
// chosen in Preferences (the sphere, or one of your own models: library/previewmodels.ts). Each one is
// a couple of small GPU passes (a few milliseconds), so they are made on demand and kept in memory; nothing ships.
import { appBusy } from '../core/state';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { renderer, makeRT, readRT, pixelsToCanvas, canvasBlob, renderUV, pass, HF, RT } from '../gl/gpu';
import { passMat, GLSL_SRGB, matMaskOp, matBlur, matCopy } from '../gl/shaders';
import { renderGeneratorOn, type GenTarget } from '../layers/masks';
import { applyCfx, filterTexture, type ContentFx } from '../layers/contentfx';
import { NEW_MASK_FILTERS } from '../layers/masks';
import { RES } from '../core/core';
import { library } from '../io/library';
import { api, type LibPreset } from '../io/api';
import { bus } from '../util';
import { generatorParams, contentFilter } from './fxassets';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { findLibMaterial, type SmartDoc, type SmartLayer } from '../layers/smart';
import { materialFromLibrary, mapFor, defaultFill, EFFECT_DEFAULTS } from '../layers/layers';
import { genDefaults, migrateGen } from '../layers/generators';
import { loadTex } from '../core/textures';
import { PREFS } from '../core/prefs';
import { previewGeometry, previewRotation, previewTiling, ensurePreviewModel, effectiveModel, modelKey, aimPreviewCamera, type PreviewModel } from './previewmodels';

const MAP = 256;      // UV-space resolution of the preview shape's maps
const OUT = 112;      // thumbnail size in pixels

// ---------------------------------------------------------------- the preview shapes
type Shape = GenTarget & { show: THREE.Mesh; kind: PreviewModel };
const shapes = new Map<PreviewModel, Shape>();
/** The built-in rounded box (kept for test helpers and the filter sample fallback). Thumbnails use the models picked in
 *  Preferences: smart materials, generators and filters each have their own. */
let shape: Shape | null = null;
/** The shape for a model preference (your model once it has loaded, else the sphere). */
async function shapeForPref(pref: PreviewModel): Promise<Shape> { await ensurePreviewModel(pref); return shapeFor(effectiveModel(pref)); }
function shapeFor(kind: PreviewModel): Shape {
  // keyed by what is really drawn, so a model that finished loading (or was replaced) gets its own maps
  const key = kind === 'shape' ? kind : modelKey(kind);
  let s = shapes.get(key); if (!s) { s = buildShape(kind === 'shape' ? kind : effectiveModel(kind)); shapes.set(key, s); s.show.visible = false; scene.add(s.show); } return s;
}
function buildShape(kind: PreviewModel): Shape {
  const geo = previewGeometry(kind);
  // per-vertex curvature (from how the normals bend) and occlusion (rays), baked into small UV-space maps
  const P = geo.attributes.position.array as Float32Array, N = geo.attributes.normal.array as Float32Array; const nv = P.length / 3;
  const key = (i: number) => `${P[i * 3].toFixed(4)},${P[i * 3 + 1].toFixed(4)},${P[i * 3 + 2].toFixed(4)}`;
  // neighbours by shared position (the mesh is a triangle soup after the atlas split)
  const groups = new Map<string, number[]>(); for (let i = 0; i < nv; i++) { const k = key(i); const a = groups.get(k); if (a) a.push(i); else groups.set(k, [i]); }
  const nb: Set<string>[] = Array.from({ length: nv }, () => new Set());
  for (let t = 0; t < nv; t += 3) for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) if (a !== b) nb[t + a].add(key(t + b));
  const curv = new Float32Array(nv), ao = new Float32Array(nv);
  const indexed = geo.clone(); indexed.setIndex(Array.from({ length: nv }, (_, i) => i));
  const bvh = new MeshBVH(indexed); const ray = new THREE.Ray(); const o = new THREE.Vector3(), d = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
  const RAYS = 14;
  for (const [k, ids] of groups) {
    const i = ids[0]; let c = 0, cn = 0;
    for (const j of nb[i]) { const q = groups.get(j)![0]; const dx = P[q * 3] - P[i * 3], dy = P[q * 3 + 1] - P[i * 3 + 1], dz = P[q * 3 + 2] - P[i * 3 + 2]; const l2 = dx * dx + dy * dy + dz * dz; if (l2 < 1e-10) continue;
      c += ((N[q * 3] - N[i * 3]) * dx + (N[q * 3 + 1] - N[i * 3 + 1]) * dy + (N[q * 3 + 2] - N[i * 3 + 2]) * dz) / l2; cn++; }
    const kv = cn ? c / cn : 0;
    o.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]); const nn = new THREE.Vector3(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
    t1.set(Math.abs(nn.y) < 0.9 ? 0 : 1, Math.abs(nn.y) < 0.9 ? 1 : 0, 0).cross(nn).normalize(); t2.crossVectors(nn, t1);
    let hits = 0;
    for (let r = 0; r < RAYS; r++) {
      const a = (r * 2.3999632) % (Math.PI * 2), s = Math.sqrt((r + 0.5) / RAYS); // cosine-weighted, golden angle
      d.copy(nn).multiplyScalar(Math.sqrt(1 - s * s)).addScaledVector(t1, Math.cos(a) * s).addScaledVector(t2, Math.sin(a) * s).normalize();
      ray.origin.copy(o).addScaledVector(nn, 0.004); ray.direction.copy(d);
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide); if (hit && hit.distance < 0.45) hits++;
    }
    const occ = hits / RAYS;
    for (const id of ids) { curv[id] = Math.min(1, Math.max(0, 0.5 + kv * 0.09 - occ * 0.55)); ao[id] = 1 - occ; }
  }
  indexed.dispose();
  geo.setAttribute('aCurv', new THREE.BufferAttribute(curv, 1)); geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  const bake = new THREE.ShaderMaterial({
    vertexShader: `attribute float aCurv; attribute float aAO; uniform int uWhich; varying float vV; void main(){ vV = uWhich == 0 ? aCurv : aAO; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`,
    fragmentShader: `varying float vV; void main(){ gl_FragColor = vec4(vec3(vV), 1.0); }`, uniforms: { uWhich: { value: 0 } }, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, bake); mesh.frustumCulled = false;
  const curvature = makeRT(MAP, MAP), aoRT = makeRT(MAP, MAP);
  bake.uniforms.uWhich.value = 0; renderUV(bake, curvature, mesh);
  bake.uniforms.uWhich.value = 1; renderUV(bake, aoRT, mesh);
  renderer.setRenderTarget(null); bake.dispose();
  const show = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0 }));
  show.rotation.set(...previewRotation(kind));
  return { mesh, bbox: geo.boundingBox!.clone(), maps: { curvature, ao: aoRT }, show, kind };
}

// ---------------------------------------------------------------- rendering
let scene: THREE.Scene, cam: THREE.PerspectiveCamera, msaa: THREE.WebGLRenderTarget, out: RT, mapA: RT, mapB: RT, mapC: RT, mapLin: RT;
/** Colour pictures (sRGB values) to linear, so the preview material shows them right. */
const toLin = passMat(`${GLSL_SRGB}
uniform sampler2D uSrc; varying vec2 vUv;
void main(){ vec4 c = texture2D(uSrc, vUv); gl_FragColor = vec4(srgbToLin(c.rgb), 1.0); }`, { uSrc: { value: null } });
const tone = passMat(`${GLSL_SRGB}
uniform sampler2D uSrc; varying vec2 vUv;
vec3 aces(vec3 x){ return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
void main(){ vec4 c = texture2D(uSrc, vUv); gl_FragColor = vec4(linToSrgb(aces(c.rgb*1.15)), c.a); }`, { uSrc: { value: null } });
function setup() {
  scene = new THREE.Scene();
  shape = shapeFor('shape');
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(2, 3, 2.5); scene.add(key);
  cam = new THREE.PerspectiveCamera(30, 1, 0.1, 20); cam.position.set(0, 0, 4.15); cam.lookAt(0, 0, 0);
  msaa = new THREE.WebGLRenderTarget(OUT, OUT, { type: HF, samples: 4 });
  out = makeRT(OUT, OUT); mapLin = makeRT(MAP, MAP, { type: HF }); mapA = makeRT(MAP, MAP); mapB = makeRT(MAP, MAP); mapC = makeRT(MAP, MAP);
}
/** Draw the preview shape wearing `tex` and return the picture. */
async function shoot(tex: THREE.Texture, srgb: boolean, sh: Shape): Promise<Blob> {
  const m = sh.show.material as THREE.MeshStandardMaterial;
  if (srgb) { toLin.uniforms.uSrc.value = tex; pass(toLin, mapLin); tex = mapLin.texture; }
  m.map = tex; m.needsUpdate = true;
  // only the shape being drawn is shown
  sh.show.visible = true;
  aimPreviewCamera(cam, sh.kind, 4.15);
  try { renderer.setRenderTarget(msaa); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam); }
  finally { sh.show.visible = false; }
  tone.uniforms.uSrc.value = msaa.texture; pass(tone, out); renderer.setRenderTarget(null);
  return canvasBlob(pixelsToCanvas(readRT(out, OUT, OUT), OUT, OUT));
}
/** A mask filter run once over `src` (the result lands in mapC). */
function maskFilter(src: RT, type: string, p: any): RT {
  const u = matMaskOp.uniforms; u.uOpacity.value = 1; u.uSOn.value = 0; u.uPrev.value = src.texture;
  if (type === 'levels') { u.uKind.value = 1; u.uLv.value.set(p.inMin ?? 0, p.inMax ?? 1, p.outMin ?? 0, p.outMax ?? 1); u.uGamma.value = p.gamma ?? 1; }
  else if (NEW_MASK_FILTERS.has(p.kind)) { const t = filterTexture(p.kind, p, src.texture, MAP); matCopy.uniforms.uSrc.value = t; matCopy.uniforms.uMode.value = 0; matCopy.uniforms.uFlipV.value = 0; matCopy.uniforms.uLin.value = 0; pass(matCopy, mapC); return mapC; }
  else if (p.kind === 'blur') {
    const b = matBlur.uniforms; const r = (p.radius ?? 4) * MAP / RES;
    b.uSrc.value = src.texture; b.uDir.value.set(1 / MAP, 0); b.uRadius.value = Math.max(0.5, r); pass(matBlur, mapB);
    b.uSrc.value = mapB.texture; b.uDir.value.set(0, 1 / MAP); pass(matBlur, mapC); return mapC;
  } else { u.uKind.value = p.kind === 'invert' ? 2 : p.kind === 'threshold' ? 3 : 4; if (p.kind === 'threshold') u.uLv.value.set(p.level ?? 0.5, p.soft ?? 0.1, 0, 0); else u.uLv.value.set(p.contrast ?? 2, p.offset ?? 0, 0, 0); }
  pass(matMaskOp, mapC); return mapC;
}
let sample: THREE.Texture | null = null;
/** A picture for the layer filters to work on: a colourful Library material, else a generated pattern. */
async function sampleTexture(): Promise<THREE.Texture> {
  if (sample) return sample;
  const mats = library.index?.materials || [];
  const m = mats.find((x) => /brick/i.test(x.name) && x.maps.color) || mats.find((x) => x.maps.color);
  if (m) {
    try {
      const r = await fetch(api.libUrl(m.maps.color)); const bmp = await createImageBitmap(await r.blob(), { resizeWidth: MAP, resizeHeight: MAP, colorSpaceConversion: 'none', imageOrientation: 'flipY' });
      sample = new THREE.Texture(bmp as any); sample.flipY = false; sample.wrapS = sample.wrapT = THREE.RepeatWrapping; sample.needsUpdate = true; return sample;
    } catch { /* fall back below */ }
  }
  renderGeneratorOn({ type: 17, tShape: 9, tLayout: 1, tX: 4, tSX: 0.92, tSY: 0.86, tLumR: 0.4 }, mapA, shape!);
  sample = mapA.texture; return sample;
}
// ---------------------------------------------------------------- smart materials
// The whole layer stack is rebuilt on the preview shape: every fill layer's channels (its material's maps, or its
// plain values), its mask (base value, generators and levels / filters with their blend and opacity), stacked bottom
// to top into colour, roughness, metal and normal maps, then lit like a material ball (with reflections for metal).
const matLayer = passMat(`${GLSL_SRGB}
uniform sampler2D uPrev, uMask, uTex; uniform float uUseTex, uSel, uInv, uOp, uSrgb, uScale, uMul, uAdd, uFlipG, uMulBlend; uniform vec4 uVal; uniform int uCh; varying vec2 vUv;
void main(){
  vec4 prev = texture2D(uPrev, vUv); float m = texture2D(uMask, vUv).r * uOp;
  vec4 v = uVal;
  if (uUseTex > 0.5) {
    vec4 t = texture2D(uTex, vUv * uScale);
    if (uCh == 0) v = vec4(uSrgb > 0.5 ? srgbToLin(t.rgb) : t.rgb, 1.0);
    else if (uCh == 2) { vec3 n = t.rgb; if (uFlipG > 0.5) n.g = 1.0 - n.g; v = vec4(n, 1.0); }
    else { float s = uSel < 0.5 ? t.r : uSel < 1.5 ? t.g : uSel < 2.5 ? t.b : dot(t.rgb, vec3(0.299, 0.587, 0.114)); if (uInv > 0.5) s = 1.0 - s; s = clamp(s * uMul + uAdd, 0.0, 1.0); v = vec4(s, s, s, 1.0); }
  } else if (uCh == 1) { float s = clamp(v.r * uMul + uAdd, 0.0, 1.0); v = vec4(s, s, s, 1.0); }
  vec3 b = uMulBlend > 0.5 ? prev.rgb * v.rgb : v.rgb;
  gl_FragColor = vec4(mix(prev.rgb, b, clamp(m, 0.0, 1.0)), 1.0);
}`, { uPrev: { value: null }, uMask: { value: null }, uTex: { value: null }, uUseTex: { value: 0 }, uSel: { value: 0 }, uInv: { value: 0 }, uOp: { value: 1 }, uSrgb: { value: 1 }, uScale: { value: 3 }, uMul: { value: 1 }, uAdd: { value: 0 }, uFlipG: { value: 0 }, uMulBlend: { value: 0 }, uVal: { value: new THREE.Vector4() }, uCh: { value: 0 } });
const matPackRM = passMat(`uniform sampler2D uR, uM; varying vec2 vUv; void main(){ gl_FragColor = vec4(1.0, texture2D(uR, vUv).r, texture2D(uM, vUv).r, 1.0); }`, { uR: { value: null }, uM: { value: null } });
const matFlat = passMat(`uniform vec4 uC; void main(){ gl_FragColor = uC; }`, { uC: { value: new THREE.Vector4() } });
let sm: { col: RT[]; rough: RT[]; metal: RT[]; nrm: RT[]; mask: RT[]; gen: RT; pack: RT; env: THREE.Texture | null } | null = null;
const flat = (rt: RT, c: number[]) => { matFlat.uniforms.uC.value.set(c[0], c[1], c[2], c[3]); pass(matFlat, rt); };
const lin = (hex: string) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; }; // THREE.Color parses sRGB hex into linear
async function renderSmart(doc: SmartDoc): Promise<Blob | null> {
  if (!sm) {
    const mk = () => [makeRT(MAP, MAP, { type: HF }), makeRT(MAP, MAP, { type: HF })];
    sm = { col: mk(), rough: mk(), metal: mk(), nrm: mk(), mask: mk(), gen: makeRT(MAP, MAP), pack: makeRT(MAP, MAP), env: null };
    const pm = new THREE.PMREMGenerator(renderer); sm.env = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
  }
  const S2 = sm; const want = (PREFS.smartModel || 'sphere') as PreviewModel; await ensurePreviewModel(want); const kind = effectiveModel(want); const sh = shapeFor(kind);
  flat(S2.col[0], [...lin('#7a7a7a'), 1]); flat(S2.rough[0], [0.6, 0.6, 0.6, 1]); flat(S2.metal[0], [0, 0, 0, 1]); flat(S2.nrm[0], [0.5, 0.5, 1, 1]);
  // flatten folders (their opacity carries down), bottom to top
  const leaves: { sl: SmartLayer; op: number }[] = [];
  const rec = (ls: SmartLayer[], op: number) => { for (const sl of ls) { if (sl.visible === false) continue; const o = op * (sl.opacity ?? 1); if (sl.type === 'folder') rec(sl.children || [], o); else leaves.push({ sl, op: o }); } };
  rec(doc.layers, 1);
  for (const { sl, op } of leaves) {
    const lib = sl.material ? findLibMaterial(sl.material) : null; const mat = lib ? materialFromLibrary(lib) : null;
    const f = { ...defaultFill(), ...(sl.fill || {}) } as any; const ch = { ...defaultFill().ch, ...(f.ch || {}) } as any; const adj = { ...defaultFill().adj, ...(f.adj || {}) };
    // the mask: base, then each effect blended in
    let mk = 0; flat(S2.mask[0], [sl.mask?.base ?? 1, 0, 0, 1]);
    if (sl.mask && sl.mask.enabled !== false) for (const e of sl.mask.effects || []) {
      if (e.visible === false) continue;
      const u = matMaskOp.uniforms; u.uSOn.value = 0; u.uPrev.value = S2.mask[mk].texture;
      if (e.type === 'generator') { renderGeneratorOn(genDefaults(migrateGen({ ...(EFFECT_DEFAULTS.generator() as any), ...(e.p || {}) })), S2.gen, sh); u.uKind.value = 0; u.uSrc.value = S2.gen.texture; u.uOp.value = e.blend ?? 0; u.uOpacity.value = e.opacity ?? 1; }
      else if (e.type === 'levels' || e.type === 'filter') {
        const p = e.p || {};
        if (e.type === 'filter' && p.kind === 'blur') continue;
        u.uOpacity.value = e.opacity ?? 1;
        if (e.type === 'levels') { u.uKind.value = 1; u.uLv.value.set(p.inMin ?? 0, p.inMax ?? 1, p.outMin ?? 0, p.outMax ?? 1); u.uGamma.value = p.gamma ?? 1; }
        else { u.uKind.value = p.kind === 'invert' ? 2 : p.kind === 'threshold' ? 3 : 4; if (p.kind === 'threshold') u.uLv.value.set(p.level ?? 0.5, p.soft ?? 0.1, 0, 0); else u.uLv.value.set(p.contrast ?? 2, p.offset ?? 0, 0, 0); }
      } else continue;
      pass(matMaskOp, S2.mask[1 - mk]); mk = 1 - mk;
    }
    const maskTex = S2.mask[mk].texture; const scale = previewTiling(kind)[0] * (f.scale || 1);
    const chan = async (c: 'color' | 'rough' | 'metal' | 'normal', bufs: RT[], uniform: number[]) => {
      if (!ch[c]?.on) return;
      const o = op * ((sl.cho as any)?.[c] ?? 1); if (o <= 0) return;
      const blend = (sl.chb as any)?.[c] ?? sl.blend ?? 0;
      const u = matLayer.uniforms; const mf = mat && ch[c].useMap !== false ? mapFor(mat, c) : null;
      const tex = mf ? await loadTex(mat!.maps[mf.key]!.url) : null;
      u.uUseTex.value = tex ? 1 : 0; u.uTex.value = tex; u.uSel.value = mf?.sel ?? 0; u.uInv.value = mf?.invert ? 1 : 0; u.uScale.value = scale;
      u.uCh.value = c === 'color' ? 0 : c === 'normal' ? 2 : 1; u.uFlipG.value = c === 'normal' && mat?.normalFormat === 'dx' ? 1 : 0;
      u.uMul.value = c === 'rough' ? adj.roughMul : c === 'metal' ? adj.metalMul : 1; u.uAdd.value = c === 'rough' ? adj.roughAdd : 0;
      if (c === 'rough' && adj.roughInvert) { u.uInv.value = u.uInv.value ? 0 : 1; }
      u.uVal.value.set(uniform[0], uniform[1], uniform[2], 1); u.uOp.value = o; u.uMulBlend.value = blend === 1 ? 1 : 0;
      u.uPrev.value = bufs[0].texture; u.uMask.value = maskTex; pass(matLayer, bufs[1]); bufs.reverse();
    };
    await chan('color', S2.col, [...lin(ch.color?.v || '#808080')]);
    await chan('rough', S2.rough, [ch.rough?.v ?? 0.5, 0, 0]);
    await chan('metal', S2.metal, [ch.metal?.v ?? 0, 0, 0]);
    await chan('normal', S2.nrm, [0.5, 0.5, 1]);
  }
  matPackRM.uniforms.uR.value = S2.rough[0].texture; matPackRM.uniforms.uM.value = S2.metal[0].texture; pass(matPackRM, S2.pack);
  // render lit, with reflections
  const m = sh.show.material as THREE.MeshStandardMaterial; sh.show.visible = true;
  const keep = { map: m.map, rm: m.roughnessMap, mm: m.metalnessMap, nm: m.normalMap, r: m.roughness, me: m.metalness, env: scene.environment };
  m.map = S2.col[0].texture; m.roughnessMap = S2.pack.texture; m.metalnessMap = S2.pack.texture; m.normalMap = S2.nrm[0].texture; m.roughness = 1; m.metalness = 1; scene.environment = S2.env; m.needsUpdate = true;
  try {
    aimPreviewCamera(cam, sh.kind, 4.15);
    renderer.setRenderTarget(msaa); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam);
    tone.uniforms.uSrc.value = msaa.texture; pass(tone, out); renderer.setRenderTarget(null);
    return await canvasBlob(pixelsToCanvas(readRT(out, OUT, OUT), OUT, OUT));
  } finally { Object.assign(m, { map: keep.map, roughnessMap: keep.rm, metalnessMap: keep.mm, normalMap: keep.nm, roughness: keep.r, metalness: keep.me }); scene.environment = keep.env; m.needsUpdate = true; sh.show.visible = false; }
}

async function renderAsset(a: LibPreset): Promise<Blob | null> {
  if (!shape) setup();
  const d = a.doc || {};
  if (d.kind === 'smart-material' || a.id.startsWith('smart:')) return d.layers ? renderSmart(d as SmartDoc) : null;
  if (d.kind === 'generator') {
    if (+d.base === 16 || +d.base === 23) return null; // ink lines and stitches need the full model's edge data
    const sh = await shapeForPref(PREFS.genModel);
    renderGeneratorOn(generatorParams(a), mapA, sh); return shoot(mapA.texture, false, sh);
  }
  if (d.kind === 'filter') {
    const sh = await shapeForPref(PREFS.filterModel);
    if (d.content) {
      const src = await sampleTexture(); const { type, p } = contentFilter(a);
      const fx: ContentFx = { id: 1, type, on: true, p: { ...p, ch: 'all' } };
      const res = applyCfx({ cfx: [fx] } as any, 'color', src, MAP); return shoot(res, true, sh);
    }
    if (d.mask) {
      renderGeneratorOn({ type: 1, nKind: 3, scale: 9, contrast: 1.4, bias: 0.5 }, mapA, sh);
      return shoot(maskFilter(mapA, d.mask.type, d.mask.p || {}).texture, false, sh);
    }
  }
  return null;
}

/** For tests: what the layer-filter thumbnails start from, and one filter's output. */
export async function debugFilter(id: string) {
  if (!shape) setup();
  const a = (library.index?.filters || []).find((x) => x.id === id)!; const src = await sampleTexture();
  const { type, p } = contentFilter(a); const fx: ContentFx = { id: 1, type, on: true, p: { ...p, ch: 'all' } };
  const res = applyCfx({ cfx: [fx] } as any, 'color', src, MAP);
  const probe = makeRT(64, 64); const c = matCopy.uniforms; c.uSrc.value = res; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, probe);
  const px = readRT(probe, 64, 64); let sum = 0; for (let i = 0; i < px.length; i += 4) sum += px[i] + px[i + 1] + px[i + 2];
  return { img: (src.image as any)?.width, srcIsRT: !(src.image instanceof ImageBitmap), mean: sum / (64 * 64 * 3), first: Array.from(px.slice(0, 8)) };
}
/** For tests: the preview shape's maps as pixels. */
export function debugMaps() { if (!shape) setup(); return { curv: readRT(shape!.maps.curvature!, MAP, MAP), ao: readRT(shape!.maps.ao!, MAP, MAP), size: MAP }; }

// ---------------------------------------------------------------- cache and queue
const urls = new Map<string, string | null>();   // asset id + mtime → object URL (null: no picture for this one)
const queue: LibPreset[] = []; let busy = false;
/** Which model preference a thumbnail is drawn on. */
const prefOf = (a: LibPreset) => (a.id.startsWith('smart:') ? PREFS.smartModel : a.id.startsWith('filt:') ? PREFS.filterModel : PREFS.genModel) || 'sphere';
const keyOf = (a: LibPreset) => a.id + '|' + (a.mtime ?? 0) + '|' + prefOf(a);
/** Draw the smart material, generator and filter thumbnails on this model again (its file was replaced). */
export function redrawFxThumbs(kind: PreviewModel) {
  // the old file's shape (its maps were baked from the old geometry)
  for (const [s, sh] of [...shapes]) if (s === kind || s.startsWith(kind + '@')) { scene?.remove(sh.show); sh.maps.curvature?.dispose(); sh.maps.ao?.dispose(); (sh.show.material as THREE.Material).dispose(); shapes.delete(s); }
  for (const k of [...urls.keys()]) if (k.endsWith('|' + kind)) { const u = urls.get(k); if (u) URL.revokeObjectURL(u); urls.delete(k); }
  bus.emit('library');
}
/** The rendered thumbnail of a preset if it is ready; otherwise it is queued and 'fx-thumb' fires when it is. */
export function renderedThumb(a: LibPreset): string | null {
  const k = keyOf(a);
  if (urls.has(k)) return urls.get(k)!;
  if (!queue.some((q) => keyOf(q) === k)) { queue.push(a); if (!busy) void drain(); }
  return null;
}
async function drain() {
  busy = true;
  try {
    let t0 = performance.now();
    while (queue.length) {
      // a project is opening: let it have the GPU first
      while (appBusy.opening) await new Promise((r) => setTimeout(r, 250));
      const a = queue.shift()!; const k = keyOf(a);
      try { const b = await renderAsset(a); urls.set(k, b ? URL.createObjectURL(b) : null); }
      catch (e) { console.warn('thumbnail', a.name, e); urls.set(k, null); }
      bus.emit('fx-thumb', a.id, urls.get(k));
      // as many as fit in ~10 ms, then let a frame through so the app stays responsive while a long list fills in
      if (queue.length && performance.now() - t0 > 10) { await new Promise((r) => requestAnimationFrame(() => r(null))); t0 = performance.now(); }
    }
  } finally { busy = false; }
}
