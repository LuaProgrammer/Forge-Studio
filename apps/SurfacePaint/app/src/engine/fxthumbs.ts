// Thumbnails for generator and filter presets, rendered by the app itself on a small built-in preview shape (a
// rounded cube with a ring sunk into it: edges, creases and flat faces, with clean, non-overlapping UVs). Each one is
// a couple of small GPU passes (a few milliseconds), so they are made on demand and kept in memory; nothing ships.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBVH } from 'three-mesh-bvh';
import { renderer, makeRT, readRT, pixelsToCanvas, canvasBlob, renderUV, pass, HF, RT } from '../gl/gpu';
import { passMat, GLSL_SRGB, matMaskOp, matBlur, matCopy } from '../gl/shaders';
import { renderGeneratorOn, type GenTarget } from './masks';
import { applyCfx, type ContentFx } from './contentfx';
import { RES } from './core';
import { library } from '../io/library';
import { api, type LibPreset } from '../io/api';
import { bus } from '../util';
import { generatorParams, contentFilter } from './fxassets';

const MAP = 256;      // UV-space resolution of the preview shape's maps
const OUT = 112;      // thumbnail size in pixels

// ---------------------------------------------------------------- the preview shape
let shape: (GenTarget & { show: THREE.Mesh }) | null = null;

/** Lay each part's UVs into its own cell of a 3×3 atlas: six cube faces, the ring along the bottom row. */
function atlas(g: THREE.BufferGeometry, cell: (vertex: number) => [number, number, number, number]) {
  const uv = g.attributes.uv as THREE.BufferAttribute; const pad = 0.012;
  for (let i = 0; i < uv.count; i++) { const [x, y, w, hh] = cell(i); uv.setXY(i, x + pad + uv.getX(i) * (w - 2 * pad), y + pad + uv.getY(i) * (hh - 2 * pad)); }
}
function buildShape() {
  // a finely divided cube pushed into a rounded box (dense, so curvature and occlusion read well across the faces)
  const H = 0.5, R = 0.13, SEG = 30;
  const box = new THREE.BoxGeometry(1, 1, 1, SEG, SEG, SEG).toNonIndexed();
  const p = box.attributes.position as THREE.BufferAttribute, n = box.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3(), c = new THREE.Vector3(), w = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    c.set(Math.max(-H + R, Math.min(H - R, v.x)), Math.max(-H + R, Math.min(H - R, v.y)), Math.max(-H + R, Math.min(H - R, v.z)));
    w.subVectors(v, c); if (w.lengthSq() < 1e-12) w.fromBufferAttribute(n, i);
    w.normalize(); p.setXYZ(i, c.x + w.x * R, c.y + w.y * R, c.z + w.z * R); n.setXYZ(i, w.x, w.y, w.z);
  }
  // BoxGeometry keeps each face's triangles together (+x, −x, +y, −y, +z, −z) with 0–1 UVs: one atlas cell each
  const perFace = p.count / 6;
  atlas(box, (i) => { const f = Math.floor(i / perFace); return [(f % 3) / 3, 1 / 3 + Math.floor(f / 3) / 3, 1 / 3, 1 / 3]; });
  const ring = new THREE.TorusGeometry(0.555, 0.085, 14, 72).toNonIndexed(); ring.rotateX(Math.PI / 2);
  atlas(ring, () => [0, 0, 1, 1 / 3]);
  for (const g of [box, ring]) for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  const geo = mergeGeometries([box, ring])!; geo.computeBoundingBox();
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
  show.rotation.set(0.42, -0.62, 0);
  return { mesh, bbox: geo.boundingBox!.clone(), maps: { curvature, ao: aoRT }, show };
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
  shape = buildShape();
  scene = new THREE.Scene(); scene.add(shape.show);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1.1));
  const key = new THREE.DirectionalLight(0xffffff, 1.6); key.position.set(2, 3, 2.5); scene.add(key);
  cam = new THREE.PerspectiveCamera(30, 1, 0.1, 20); cam.position.set(0, 0, 3.6); cam.lookAt(0, 0, 0);
  msaa = new THREE.WebGLRenderTarget(OUT, OUT, { type: HF, samples: 4 });
  out = makeRT(OUT, OUT); mapLin = makeRT(MAP, MAP, { type: HF }); mapA = makeRT(MAP, MAP); mapB = makeRT(MAP, MAP); mapC = makeRT(MAP, MAP);
}
/** Draw the preview shape wearing `tex` and return the picture. */
async function shoot(tex: THREE.Texture, srgb: boolean): Promise<Blob> {
  const m = shape!.show.material as THREE.MeshStandardMaterial;
  if (srgb) { toLin.uniforms.uSrc.value = tex; pass(toLin, mapLin); tex = mapLin.texture; }
  m.map = tex; m.needsUpdate = true;
  renderer.setRenderTarget(msaa); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(scene, cam);
  tone.uniforms.uSrc.value = msaa.texture; pass(tone, out); renderer.setRenderTarget(null);
  return canvasBlob(pixelsToCanvas(readRT(out, OUT, OUT), OUT, OUT));
}
/** A mask filter run once over `src` (the result lands in mapC). */
function maskFilter(src: RT, type: string, p: any): RT {
  const u = matMaskOp.uniforms; u.uOpacity.value = 1; u.uSOn.value = 0; u.uPrev.value = src.texture;
  if (type === 'levels') { u.uKind.value = 1; u.uLv.value.set(p.inMin ?? 0, p.inMax ?? 1, p.outMin ?? 0, p.outMax ?? 1); u.uGamma.value = p.gamma ?? 1; }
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
async function renderAsset(a: LibPreset): Promise<Blob | null> {
  if (!shape) setup();
  const d = a.doc || {};
  if (d.kind === 'generator') {
    if (+d.base === 16) return null; // ink lines need the full model's edge data
    renderGeneratorOn(generatorParams(a), mapA, shape!); return shoot(mapA.texture, false);
  }
  if (d.kind === 'filter') {
    if (d.content) {
      const src = await sampleTexture(); const { type, p } = contentFilter(a);
      const fx: ContentFx = { id: 1, type, on: true, p: { ...p, ch: 'all' } };
      const res = applyCfx({ cfx: [fx] } as any, 'color', src, MAP); return shoot(res, true);
    }
    if (d.mask) {
      renderGeneratorOn({ type: 1, nKind: 3, scale: 9, contrast: 1.4, bias: 0.5 }, mapA, shape!);
      return shoot(maskFilter(mapA, d.mask.type, d.mask.p || {}).texture, false);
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
const keyOf = (a: LibPreset) => a.id + '|' + (a.mtime ?? 0);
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
      const a = queue.shift()!; const k = keyOf(a);
      try { const b = await renderAsset(a); urls.set(k, b ? URL.createObjectURL(b) : null); }
      catch (e) { console.warn('thumbnail', a.name, e); urls.set(k, null); }
      bus.emit('fx-thumb', a.id, urls.get(k));
      // as many as fit in ~10 ms, then let a frame through so the app stays responsive while a long list fills in
      if (queue.length && performance.now() - t0 > 10) { await new Promise((r) => requestAnimationFrame(() => r(null))); t0 = performance.now(); }
    }
  } finally { busy = false; }
}
