// The mesh being painted: import, normalisation, UV health checks and sample models.
import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { computeBoundsTree, disposeBoundsTree, acceleratedRaycast } from 'three-mesh-bvh';
import { G, modelGroup, modelMesh, uvMesh, depthMesh, wireMesh } from './core';
import { renderUV, renderer } from '../gl/gpu';
import { matOverlap, matMask } from '../gl/shaders';
import { weld, quickUnwrap } from '../baking/unwrap';
import { bus } from '../util';

(THREE.BufferGeometry.prototype as any).computeBoundsTree = computeBoundsTree;
(THREE.BufferGeometry.prototype as any).disposeBoundsTree = disposeBoundsTree;
THREE.Mesh.prototype.raycast = acceleratedRaycast;

export interface UVHealth { tris: number; meshes: number; outside: number; degenerate: number; overlap: number; coverage: number; generated: boolean; level: 'ok' | 'warn' | 'bad' }
export interface MeshData {
  name: string;
  pos: Float32Array; nrm: Float32Array; uv: Float32Array;   // triangle soup, 3 corners per triangle
  meshes: number; missingUV: number;
  part?: Uint16Array;                                    // mesh/material part id per triangle (for ID baking)
  partNames?: string[];
  partMat?: string[];                                    // material name per part: one texture set per material
  setOf?: Uint16Array; setNames?: string[];             // texture set per triangle (filled by assignSets)
  tcol?: Uint8Array; hasVcol?: boolean;                  // vertex colour per triangle (sRGB bytes, 3 per triangle)
  split?: SplitMode;                                     // how the mesh is cut into texture sets
  srcFormat: string;
  uvGenerated?: boolean; uvMethod?: string;
  sourcePath?: string | null; sourceMtime?: number;
  material?: THREE.Material | null;                     // first material of the import (for its textures)
  // filled by setModel
  geometry?: THREE.BufferGeometry; bbox?: THREE.Box3; health?: UVHealth; adj?: ReturnType<typeof weld> | null;
}

export const M = { model: null as MeshData | null };
/** Texture sets: one per material, one per vertex colour, or the whole model as one. */
export type SplitMode = 'material' | 'vcolor' | 'whole';
export const SPLIT_LABEL: Record<SplitMode, string> = { material: 'One per material', vcolor: 'One per vertex colour', whole: 'Whole model as one' };

/** Merge every mesh in an imported scene into one triangle soup in a shared space. */
export function meshDataFromObject(root: THREE.Object3D, srcFormat: string): MeshData {
  root.updateMatrixWorld(true);
  const parts: { pos: Float32Array; nrm: Float32Array; uv: Float32Array; hasN: boolean; n: number; tp: Uint16Array; tc: Uint8Array }[] = [];
  let anyVcol = false; const cc = new THREE.Color();
  const partNames: string[] = []; const partMat: string[] = [];
  let missingUV = 0, meshes = 0; let firstMat: THREE.Material | null = null;
  root.traverse((o: any) => {
    if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
    meshes++;
    let g: THREE.BufferGeometry = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    if (!g.attributes.normal) { const sm = toCreasedNormals(g, Math.PI / 3); if (sm !== g) { g.dispose(); g = sm.index ? sm.toNonIndexed() : sm; } } // smooth, keeping hard edges over 60°
    const n = g.attributes.position.count;
    const pos = new Float32Array(n * 3), nrm = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    const v = new THREE.Vector3(); const nm = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    const hadN = !!o.geometry.attributes.normal || !!N;
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(P as any, i).applyMatrix4(o.matrixWorld); pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
      if (N) { v.fromBufferAttribute(N as any, i).applyMatrix3(nm).normalize(); nrm[i * 3] = v.x; nrm[i * 3 + 1] = v.y; nrm[i * 3 + 2] = v.z; }
      if (U) { uv[i * 2] = U.getX(i); uv[i * 2 + 1] = srcFormat === 'gltf' ? 1 - U.getY(i) : U.getY(i); }
    }
    if (o.matrixWorld.determinant() < 0) { // mirrored transform flips winding
      for (let t = 0; t < n; t += 3) {
        for (const arr of [pos, nrm]) for (let k = 0; k < 3; k++) { const a = arr[(t + 1) * 3 + k]; arr[(t + 1) * 3 + k] = arr[(t + 2) * 3 + k]; arr[(t + 2) * 3 + k] = a; }
        for (let k = 0; k < 2; k++) { const a = uv[(t + 1) * 2 + k]; uv[(t + 1) * 2 + k] = uv[(t + 2) * 2 + k]; uv[(t + 2) * 2 + k] = a; }
      }
    }
    if (!U) missingUV++;
    // vertex colours (Blender colour attributes): one colour per triangle, the corners' majority
    const Cc = g.attributes.color; const tc = new Uint8Array((n / 3) * 3).fill(255);
    if (Cc) {
      anyVcol = true; const q = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (let t = 0; t < n / 3; t++) {
        for (let k = 0; k < 3; k++) {
          const i = t * 3 + k; let r = Cc.getX(i), gg = Cc.getY(i), b = Cc.getZ(i);
          if (!Number.isFinite(r)) r = 1; if (!Number.isFinite(gg)) gg = 1; if (!Number.isFinite(b)) b = 1;
          cc.setRGB(r, gg, b); // loaders give linear values; store sRGB bytes like Blender shows them
          const hx = cc.getHex(); q[k * 3] = (hx >> 16) & 255; q[k * 3 + 1] = (hx >> 8) & 255; q[k * 3 + 2] = hx & 255;
        }
        const same = (a: number, b: number) => q[a * 3] === q[b * 3] && q[a * 3 + 1] === q[b * 3 + 1] && q[a * 3 + 2] === q[b * 3 + 2];
        const pick = same(0, 1) || same(0, 2) ? 0 : same(1, 2) ? 1 : -1;
        for (let c = 0; c < 3; c++) tc[t * 3 + c] = pick >= 0 ? q[pick * 3 + c] : Math.round((q[c] + q[3 + c] + q[6 + c]) / 3);
      }
    }
    // one ID per mesh, and per material group inside a mesh
    const tp = new Uint16Array(n / 3);
    const groups = g.groups.length ? g.groups : [{ start: 0, count: n, materialIndex: 0 }];
    for (const gr of groups) {
      const id = partNames.length; const mm = Array.isArray(o.material) ? o.material[gr.materialIndex ?? 0] : o.material;
      partNames.push((o.name || 'Mesh') + (groups.length > 1 ? ' / ' + (mm?.name || gr.materialIndex) : ''));
      partMat.push((mm?.name || '').trim() || (o.name || 'Main'));
      for (let t = Math.floor(gr.start / 3); t < Math.min(n / 3, Math.floor((gr.start + gr.count) / 3)); t++) tp[t] = id;
    }
    parts.push({ pos, nrm, uv, hasN: hadN, n, tp, tc });
    const mat = Array.isArray(o.material) ? o.material[0] : o.material;
    if (mat && !firstMat) firstMat = mat;
    if (g !== o.geometry) g.dispose();
  });
  if (!parts.length) throw new Error('No meshes found in this file.');
  const total = parts.reduce((s, p) => s + p.n, 0);
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), uv = new Float32Array(total * 2);
  let off = 0, needNormals = false;
  const part = new Uint16Array(total / 3); const tcol = new Uint8Array(total);
  for (const p of parts) { pos.set(p.pos, off * 3); nrm.set(p.nrm, off * 3); uv.set(p.uv, off * 2); part.set(p.tp, off / 3); tcol.set(p.tc, off); if (!p.hasN) needNormals = true; off += p.n; }
  if (needNormals) faceNormalsInto(pos, nrm);
  return { name: 'mesh', pos, nrm, uv, meshes, missingUV, srcFormat, material: firstMat, part, partNames, partMat, tcol: anyVcol ? tcol : undefined, hasVcol: anyVcol };
}

function faceNormalsInto(pos: Float32Array, nrm: Float32Array) {
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < pos.length; t += 9) {
    a.fromArray(pos, t); b.fromArray(pos, t + 3).sub(a); c.fromArray(pos, t + 6).sub(a); b.cross(c).normalize();
    for (let k = 0; k < 3; k++) if (nrm[t + k * 3] === 0 && nrm[t + k * 3 + 1] === 0 && nrm[t + k * 3 + 2] === 0) b.toArray(nrm, t + k * 3);
  }
}

export function soupGeometry(md: { pos: Float32Array; nrm: Float32Array; uv: Float32Array }) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(md.pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(md.nrm, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(md.uv, 2));
  return g;
}

/** Normals for painting: fully smooth over the surface (every corner at the same spot, across hard edges and UV
 *  seams, averages the faces around it by their angle there). The brush decides how much a spot faces the camera,
 *  and how far its stamp wraps, from these instead of the flat triangle normals: a low-poly or hard-edged mesh then
 *  gets a clean, even stroke instead of one that changes strength triangle by triangle, and the two sides of a model
 *  that is split into triangles differently paint alike under symmetry (as Substance's projection does). */
function smoothPaintNormals(g: THREE.BufferGeometry): THREE.BufferAttribute {
  const P = g.attributes.position as THREE.BufferAttribute; const idx = g.index!.array as ArrayLike<number>;
  g.computeBoundingBox(); const q = (g.boundingBox!.getSize(new THREE.Vector3()).length() || 1) * 1e-5;
  const key = (i: number) => Math.round(P.getX(i) / q) + ',' + Math.round(P.getY(i) / q) + ',' + Math.round(P.getZ(i) / q);
  const slot = new Int32Array(P.count); const ids = new Map<string, number>();
  for (let i = 0; i < P.count; i++) { const k = key(i); let s = ids.get(k); if (s === undefined) { s = ids.size; ids.set(k, s); } slot[i] = s; }
  const acc = new Float32Array(ids.size * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let t = 0; t < idx.length; t += 3) {
    const ia = idx[t], ib = idx[t + 1], ic = idx[t + 2];
    a.fromBufferAttribute(P, ia); b.fromBufferAttribute(P, ib); c.fromBufferAttribute(P, ic);
    n.subVectors(b, a).cross(e1.subVectors(c, a)); if (n.lengthSq() < 1e-30) continue; n.normalize();
    // weight by the corner angle, so how a face is split into triangles does not tip the average
    const corner = (p: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3) => e1.subVectors(u, p).normalize().angleTo(e2.subVectors(v, p).normalize());
    const w = [corner(a, b, c), corner(b, c, a), corner(c, a, b)];
    [ia, ib, ic].forEach((vi, k) => { const s = slot[vi] * 3; acc[s] += n.x * w[k]; acc[s + 1] += n.y * w[k]; acc[s + 2] += n.z * w[k]; });
  }
  const out = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) { const s = slot[i] * 3; n.set(acc[s], acc[s + 1], acc[s + 2]); if (n.lengthSq() > 0) n.normalize(); n.toArray(out, i * 3); }
  return new THREE.BufferAttribute(out, 3);
}

/** Indexed, tangent-carrying geometry for rendering, raycasting and texture-space passes. */
export function buildGeometry(md: MeshData) {
  const soup = soupGeometry(md);
  // mesh part id per corner (geometry mask: brush dabs skip the triangles of hidden parts); vertices of different parts never merge
  if (md.part) { const T = md.pos.length / 9; const a = new Float32Array(T * 3); for (let t = 0; t < T; t++) a[t * 3] = a[t * 3 + 1] = a[t * 3 + 2] = md.part[t] ?? 0; soup.setAttribute('aPart', new THREE.BufferAttribute(a, 1)); }
  const g = mergeVertices(soup, 1e-6);
  soup.dispose();
  g.setAttribute('snormal', smoothPaintNormals(g));
  try { g.computeTangents(); } catch { /* degenerate UVs: shader falls back to a guessed tangent */ }
  const T = g.getAttribute('tangent') as THREE.BufferAttribute | undefined;
  if (T) { const a = T.array as Float32Array; for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) a[i] = 0; }
  g.computeBoundingBox(); g.computeBoundingSphere();
  // indirect: the BVH keeps its own triangle order, so the index stays in mesh order (texture set ranges, picking, 2D view)
  (g as any).computeBoundsTree({ indirect: true });
  return g;
}

export function setModel(md: MeshData) {
  const old = modelMesh.geometry;
  const g = buildGeometry(md);
  modelMesh.geometry = g; uvMesh.geometry = g; depthMesh.geometry = g; wireMesh.geometry = g;
  if (old) { if ((old as any).boundsTree) (old as any).disposeBoundsTree(); old.dispose(); }
  md.geometry = g; md.adj = null; (md as any)._islands = undefined; (md as any)._polys = undefined;
  md.bbox = new THREE.Box3().setFromBufferAttribute(new THREE.BufferAttribute(md.pos, 3));
  M.model = md;
  const sph = g.boundingSphere!; const s = 1.6 / Math.max(sph.radius, 1e-6);
  modelGroup.scale.setScalar(s); modelGroup.position.copy(sph.center).multiplyScalar(-s);
  modelGroup.updateMatrixWorld(true);
  bus.emit('model', md);
}
export const modelScale = () => modelGroup.scale.x;

export function renderMask() { renderUV(matMask, G.mask, uvMesh); }

export function checkHealth(): UVHealth {
  const md = M.model!; const uv = md.uv; const T = uv.length / 6;
  let outside = 0, degenerate = 0;
  for (let t = 0; t < T; t++) {
    const j = t * 6; let out = false;
    for (let k = 0; k < 6; k++) if (uv[j + k] < -0.001 || uv[j + k] > 1.001) out = true;
    if (out) outside++;
    const a = (uv[j + 2] - uv[j]) * (uv[j + 5] - uv[j + 1]) - (uv[j + 4] - uv[j]) * (uv[j + 3] - uv[j + 1]);
    if (Math.abs(a) < 1e-12) degenerate++;
  }
  renderUV(matOverlap, G.overlap, uvMesh);
  const px = new Uint8Array(512 * 512 * 4); renderer.readRenderTargetPixels(G.overlap, 0, 0, 512, 512, px);
  let covered = 0, overl = 0;
  for (let i = 0; i < px.length; i += 4) { if (px[i] > 8) covered++; if (px[i] > 48) overl++; }
  const hh: UVHealth = {
    tris: T, meshes: md.meshes || 1, outside: outside / T, degenerate: degenerate / T,
    overlap: covered ? overl / covered : 0, coverage: covered / (512 * 512), generated: !!md.uvGenerated, level: 'ok',
  };
  hh.level = hh.outside > 0.02 || hh.overlap > 0.03 || hh.degenerate > 0.05 ? (hh.overlap > 0.25 || hh.outside > 0.25 || hh.degenerate > 0.3 ? 'bad' : 'warn') : 'ok';
  md.health = hh;
  return hh;
}

/** UV wireframe in 0-1 space for the 2D view (only one texture set's triangles when `set` is given). */
export function uvLineGeometry(md: MeshData, set = -1) {
  const uv = md.uv; const T0 = uv.length / 6; const tris: number[] = [];
  for (let t = 0; t < T0; t++) if (set < 0 || !md.setOf || md.setOf[t] === set) tris.push(t);
  const T = tris.length; const arr = new Float32Array(T * 18);
  for (let i = 0; i < T; i++) for (let e = 0; e < 3; e++) {
    const t = tris[i]; const a = t * 6 + e * 2, b = t * 6 + ((e + 1) % 3) * 2, o = i * 18 + e * 6;
    arr[o] = uv[a]; arr[o + 1] = uv[a + 1]; arr[o + 3] = uv[b]; arr[o + 4] = uv[b + 1];
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Distinct vertex colours (merged when there are too many, e.g. gradients). Returns a set id per triangle and the colours. */
export function vcolorGroups(tcol: Uint8Array, maxSets = 24) {
  const T = tcol.length / 3;
  for (let sh = 0; sh <= 7; sh++) {
    const ids = new Map<number, number>(); const setOf = new Uint16Array(T); const sums: number[][] = [];
    let over = false;
    for (let t = 0; t < T; t++) {
      const key = ((tcol[t * 3] >> sh) << 16) | ((tcol[t * 3 + 1] >> sh) << 8) | (tcol[t * 3 + 2] >> sh);
      let i = ids.get(key);
      if (i === undefined) { i = ids.size; if (i >= maxSets) { over = true; break; } ids.set(key, i); sums.push([0, 0, 0, 0]); }
      setOf[t] = i; const sm = sums[i]; sm[0] += tcol[t * 3]; sm[1] += tcol[t * 3 + 1]; sm[2] += tcol[t * 3 + 2]; sm[3]++;
    }
    if (over) continue;
    const colors = sums.map((sm) => '#' + [0, 1, 2].map((c) => Math.round(sm[c] / sm[3]).toString(16).padStart(2, '0')).join(''));
    return { setOf, colors, counts: sums.map((x) => x[3]), merged: sh > 0 };
  }
  return { setOf: new Uint16Array(T), colors: ['#ffffff'], counts: [T], merged: true };
}
const COLOR_NAMES: [string, number[]][] = [['White', [255, 255, 255]], ['Black', [0, 0, 0]], ['Grey', [128, 128, 128]], ['Red', [220, 40, 40]], ['Orange', [240, 140, 30]], ['Yellow', [240, 220, 40]], ['Green', [50, 180, 60]], ['Cyan', [40, 200, 220]], ['Blue', [40, 80, 220]], ['Purple', [140, 60, 200]], ['Pink', [240, 120, 190]], ['Brown', [130, 80, 40]]];
/** A readable name for a vertex colour set: "Red #D42A2A". */
export function colorSetName(hex: string) {
  const n = parseInt(hex.slice(1), 16); const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  let best = COLOR_NAMES[0][0], bd = Infinity;
  for (const [nm, v] of COLOR_NAMES) { const d = (c[0] - v[0]) ** 2 + (c[1] - v[1]) ** 2 + (c[2] - v[2]) ** 2; if (d < bd) { bd = d; best = nm; } }
  return best + ' ' + hex.toUpperCase();
}

/**
 * Cut the mesh into texture sets, like Substance: one per material (default), one per vertex colour, or the
 * whole model as one. Triangles are reordered so each set is a contiguous range (the render groups need that);
 * everything that depends on triangle order is built afterwards. Returns the reorder (new index -> old index) or null.
 */
export function assignSets(md: MeshData, mode: SplitMode = md.split || 'material'): Int32Array | null {
  const T = md.pos.length / 9;
  if (mode === 'vcolor' && !md.tcol) mode = 'material';
  md.split = mode;
  let names: string[] = []; const setOf = new Uint16Array(T);
  if (mode === 'whole') names = ['Whole model'];
  else if (mode === 'vcolor') {
    const g = vcolorGroups(md.tcol!);
    // biggest colour first, the rest by size
    const rank = g.counts.map((c, i) => [c, i]).sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    const remap = new Uint16Array(rank.length); rank.forEach((old, i) => (remap[old] = i));
    for (let t = 0; t < T; t++) setOf[t] = remap[g.setOf[t]];
    names = rank.map((i) => colorSetName(g.colors[i]));
  } else {
    const setOfPart: number[] = [];
    for (const nm of md.partMat || []) { let i = names.indexOf(nm); if (i < 0) { i = names.length; names.push(nm); } setOfPart.push(i); }
    if (!names.length) names.push(md.name || 'Main');
    if (md.part && setOfPart.length) for (let t = 0; t < T; t++) setOf[t] = setOfPart[md.part[t]] ?? 0;
    names = names.map((n) => n.replace(/^\d+_/, '').replace(/_/g, ' ') || n);
  }
  // stable reorder by set
  const order = Int32Array.from({ length: T }, (_, i) => i).sort((a, b) => setOf[a] - setOf[b] || a - b);
  let sorted = true; for (let i = 0; i < T; i++) if (order[i] !== i) { sorted = false; break; }
  if (!sorted) {
    const re = (src: Float32Array, w: number) => { const out = new Float32Array(src.length); order.forEach((t, i) => out.set(src.subarray(t * w, t * w + w), i * w)); return out; };
    md.pos = re(md.pos, 9); md.nrm = re(md.nrm, 9); md.uv = re(md.uv, 6);
    if (md.part) { const p = new Uint16Array(T); order.forEach((t, i) => (p[i] = md.part![t])); md.part = p; }
    if (md.tcol) { const c = new Uint8Array(T * 3); order.forEach((t, i) => c.set(md.tcol!.subarray(t * 3, t * 3 + 3), i * 3)); md.tcol = c; }
    const so = new Uint16Array(T); order.forEach((t, i) => (so[i] = setOf[t])); md.setOf = so;
  } else md.setOf = setOf;
  // unique names (two materials may clean up to the same text)
  const seen = new Map<string, number>(); md.setNames = names.map((n) => { const k = (seen.get(n) || 0) + 1; seen.set(n, k); return k > 1 ? `${n} ${k}` : n; });
  (md as any)._islands = undefined; md.adj = null;
  return sorted ? null : order;
}
/** Triangle range [start, count) of each texture set (sets are contiguous after assignSets). */
export function setRanges(md: MeshData) {
  const n = md.setNames?.length || 1; const T = md.pos.length / 9; const r = Array.from({ length: n }, () => ({ start: T, count: 0 }));
  const so = md.setOf; if (!so) return [{ start: 0, count: T }];
  for (let t = 0; t < T; t++) { const s = so[t]; if (t < r[s].start) r[s].start = t; r[s].count++; }
  for (const x of r) if (!x.count) x.start = 0;
  return r;
}

export function ensureAdjacency() {
  const md = M.model!;
  if (md.adj) return md.adj;
  const g = md.geometry!; const idx = g.index!.array; const P = g.attributes.position.array as Float32Array;
  const T = idx.length / 3; const pos = new Float32Array(T * 9);
  for (let t = 0; t < T; t++) for (let k = 0; k < 3; k++) { const v = idx[t * 3 + k]; pos[t * 9 + k * 3] = P[v * 3]; pos[t * 9 + k * 3 + 1] = P[v * 3 + 1]; pos[t * 9 + k * 3 + 2] = P[v * 3 + 2]; }
  md.adj = weld(pos); return md.adj;
}

export function uvSignature(uv: Float32Array) {
  let h = 0; const step = Math.max(1, Math.floor(uv.length / 4096));
  for (let i = 0; i < uv.length; i += step) h = (h * 31 + Math.round(uv[i] * 4096)) | 0;
  return uv.length + ':' + h;
}

