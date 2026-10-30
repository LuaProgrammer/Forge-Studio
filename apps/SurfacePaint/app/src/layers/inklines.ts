// Ink lines from the mesh itself, the way line-art renderers find them: every edge is checked for how far its two
// faces fold (crease angle, convex or concave), whether it has only one face (open border), whether the faces belong
// to different parts / materials, or whether the UVs split there. Marked edges become segments in model space; each
// triangle gets up to 8 of the closest ones, and the shader draws the distance to them — so lines have one even width
// across UV islands and seams, and need no bake.
import * as THREE from 'three';
import { M, ensureAdjacency } from '../core/model';

export interface InkOpts { angle: number; convex: boolean; concave: boolean; borders: boolean; parts: boolean; seams: boolean; reach: number }
const K = 8;
let cache: { key: string; geo: THREE.BufferGeometry; tex: THREE.DataTexture; w: number; h: number; segs: number } | null = null;
let cachedFor: THREE.BufferGeometry | null = null;

export function inkData(o: InkOpts) {
  const md = M.model; if (!md?.geometry) return null;
  const g = md.geometry;
  const key = [o.angle.toFixed(2), o.convex, o.concave, o.borders, o.parts, o.seams, o.reach.toPrecision(3)].join('|');
  if (cache && cachedFor === g && cache.key === key) return cache;
  const adj = ensureAdjacency(); const { T, nb, fn, vid } = adj;
  const idx = g.index!.array; const P = g.attributes.position.array as Float32Array; const UV = g.attributes.uv?.array as Float32Array | undefined;
  const part = md.part;
  const cen = new Float32Array(T * 3); const rad = new Float32Array(T);
  const vp = (t: number, k: number, c: number) => P[idx[t * 3 + k] * 3 + c];
  for (let t = 0; t < T; t++) {
    for (let c = 0; c < 3; c++) cen[t * 3 + c] = (vp(t, 0, c) + vp(t, 1, c) + vp(t, 2, c)) / 3;
    let r = 0; for (let k = 0; k < 3; k++) r = Math.max(r, Math.hypot(vp(t, k, 0) - cen[t * 3], vp(t, k, 1) - cen[t * 3 + 1], vp(t, k, 2) - cen[t * 3 + 2])); rad[t] = r;
  }
  // ---- mark edges
  const cosA = Math.cos((o.angle * Math.PI) / 180);
  const segOf = new Int32Array(T * 3).fill(-1); const segs: number[] = [];
  const uvAt = (t: number, k: number) => UV ? [UV[idx[t * 3 + k] * 2], UV[idx[t * 3 + k] * 2 + 1]] : [0, 0];
  for (let t = 0; t < T; t++) for (let e = 0; e < 3; e++) {
    const n = nb[t * 3 + e]; if (n >= 0 && n < t) continue; // each shared edge once
    let w = 0;
    if (n < 0) { if (o.borders) w = 1; }
    else {
      const d = fn[t * 3] * fn[n * 3] + fn[t * 3 + 1] * fn[n * 3 + 1] + fn[t * 3 + 2] * fn[n * 3 + 2];
      if (d < cosA) {
        // convex when the other face falls away behind this face's plane
        const side = (cen[n * 3] - cen[t * 3]) * fn[t * 3] + (cen[n * 3 + 1] - cen[t * 3 + 1]) * fn[t * 3 + 1] + (cen[n * 3 + 2] - cen[t * 3 + 2]) * fn[t * 3 + 2];
        if ((side < 0 && o.convex) || (side >= 0 && o.concave)) w = Math.min(1, Math.acos(Math.max(-1, Math.min(1, d))) / (Math.PI / 2));
      }
      if (!w && o.parts && part && part[t] !== part[n]) w = 1;
      if (!w && o.seams && UV) {
        const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)]; let split = false;
        for (let k = 0; k < 3; k++) { const v = vid[n * 3 + k]; if (v !== a && v !== b) continue; const kk = v === a ? e : (e + 1) % 3; const u0 = uvAt(t, kk), u1 = uvAt(n, k); if (Math.abs(u0[0] - u1[0]) + Math.abs(u0[1] - u1[1]) > 1e-5) split = true; }
        if (split) w = 1;
      }
    }
    if (!w) continue;
    const s = segs.length / 8; const e1 = (e + 1) % 3;
    segs.push(vp(t, e, 0), vp(t, e, 1), vp(t, e, 2), w, vp(t, e1, 0), vp(t, e1, 1), vp(t, e1, 2), 0);
    segOf[t * 3 + e] = s;
    if (n >= 0) for (let k = 0; k < 3; k++) if (nb[n * 3 + k] === t) segOf[n * 3 + k] = s;
  }
  const S = segs.length / 8;
  // ---- chains: edges joined end to end, turned to run the same way, with the length along the chain so far in the
  // second end's spare slot (stitches and dashes stay evenly spaced across the many small mesh edges)
  {
    const kp = (x: number, y: number, z: number) => `${x.toFixed(5)},${y.toFixed(5)},${z.toFixed(5)}`;
    const ends = new Map<string, number[]>();
    for (let s = 0; s < S; s++) for (const o4 of [0, 4]) { const k = kp(segs[s * 8 + o4], segs[s * 8 + o4 + 1], segs[s * 8 + o4 + 2]); const a = ends.get(k); if (a) a.push(s); else ends.set(k, [s]); }
    const done = new Uint8Array(S);
    const len = (s: number) => Math.hypot(segs[s * 8 + 4] - segs[s * 8], segs[s * 8 + 5] - segs[s * 8 + 1], segs[s * 8 + 6] - segs[s * 8 + 2]);
    const flip = (s: number) => { const o8 = s * 8; for (let c = 0; c < 3; c++) { const t = segs[o8 + c]; segs[o8 + c] = segs[o8 + 4 + c]; segs[o8 + 4 + c] = t; } };
    const endKey = (s: number, second: boolean) => { const o = s * 8 + (second ? 4 : 0); return kp(segs[o], segs[o + 1], segs[o + 2]); };
    for (let s0 = 0; s0 < S; s0++) {
      if (done[s0]) continue; done[s0] = 1;
      // walk backwards from the first end to find where this chain starts
      let first = s0; let guard = 0;
      for (;;) {
        const k = endKey(first, false); const nx = (ends.get(k) || []).find((x) => !done[x]); if (nx === undefined || guard++ > S) break;
        if (endKey(nx, false) === k) flip(nx); // make it end where `first` starts
        done[nx] = 1; first = nx;
      }
      // then forwards from the start, numbering the length
      let cum = 0; let cur = first; guard = 0;
      for (;;) {
        segs[cur * 8 + 7] = cum; cum += len(cur);
        const k = endKey(cur, true); const nx = (ends.get(k) || []).find((x) => x !== cur && (!done[x] || x === s0) && segs[x * 8 + 7] === 0 && x !== first);
        if (nx === undefined || guard++ > S) break;
        if (endKey(nx, true) === k) flip(nx);
        done[nx] = 1; cur = nx;
      }
    }
  }
  // ---- triangles around each welded vertex
  const nv = adj.nv; const vcount = new Int32Array(nv + 1);
  for (let i = 0; i < T * 3; i++) vcount[vid[i] + 1]++;
  for (let i = 0; i < nv; i++) vcount[i + 1] += vcount[i];
  const vtri = new Int32Array(T * 3); const fillp = vcount.slice(0, nv);
  for (let i = 0; i < T * 3; i++) vtri[fillp[vid[i]]++] = (i / 3) | 0;
  // ---- closest marked edges for each triangle (search grows over neighbours while they are within reach)
  const aS0 = new Float32Array(T * 3 * 4).fill(-1), aS1 = new Float32Array(T * 3 * 4).fill(-1);
  const seen = new Int32Array(T).fill(-1); const queue: number[] = []; const cand = new Map<number, number>();
  const segDist = (s: number, x: number, y: number, z: number) => {
    const o8 = s * 8; const ax = segs[o8], ay = segs[o8 + 1], az = segs[o8 + 2]; const bx = segs[o8 + 4] - ax, by = segs[o8 + 5] - ay, bz = segs[o8 + 6] - az;
    const l2 = bx * bx + by * by + bz * bz; let h = l2 > 0 ? ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / l2 : 0; h = Math.max(0, Math.min(1, h));
    return Math.hypot(x - ax - bx * h, y - ay - by * h, z - az - bz * h);
  };
  if (S) for (let t = 0; t < T; t++) {
    const cx = cen[t * 3], cy = cen[t * 3 + 1], cz = cen[t * 3 + 2]; const lim = o.reach + rad[t];
    queue.length = 0; cand.clear(); queue.push(t); seen[t] = t;
    for (let qi = 0; qi < queue.length && qi < 64; qi++) {
      const u = queue[qi];
      for (let e = 0; e < 3; e++) { const s = segOf[u * 3 + e]; if (s >= 0 && !cand.has(s)) cand.set(s, segDist(s, cx, cy, cz)); }
      for (let k = 0; k < 3; k++) {
        const v = vid[u * 3 + k];
        for (let j = vcount[v]; j < vcount[v + 1]; j++) {
          const w = vtri[j]; if (seen[w] === t) continue; seen[w] = t;
          const dx = cen[w * 3] - cx, dy = cen[w * 3 + 1] - cy, dz = cen[w * 3 + 2] - cz;
          if (u === t || Math.hypot(dx, dy, dz) - rad[w] < lim) queue.push(w);
        }
      }
    }
    if (!cand.size) continue;
    const best = [...cand].filter(([, d]) => d - rad[t] < lim).sort((a, b) => a[1] - b[1]).slice(0, K);
    for (let k = 0; k < 3; k++) for (let i = 0; i < best.length; i++) (i < 4 ? aS0 : aS1)[(t * 3 + k) * 4 + (i % 4)] = best[i][0];
  }
  // ---- geometry in triangle order (non-indexed copy of the render geometry) + edge texture
  const geo = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'uv'] as const) {
    const src = g.attributes[name] as THREE.BufferAttribute; if (!src) continue; const sz = src.itemSize;
    const a = new Float32Array(T * 3 * sz); for (let i = 0; i < T * 3; i++) for (let c = 0; c < sz; c++) a[i * sz + c] = (src.array as Float32Array)[idx[i] * sz + c];
    geo.setAttribute(name, new THREE.BufferAttribute(a, sz));
  }
  geo.setAttribute('aS0', new THREE.BufferAttribute(aS0, 4)); geo.setAttribute('aS1', new THREE.BufferAttribute(aS1, 4));
  const W = 2048; const H = Math.max(1, Math.ceil((Math.max(1, S) * 2) / W));
  const data = new Float32Array(W * H * 4); data.set(segs.slice(0, W * H * 4));
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType); tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.needsUpdate = true;
  if (cache) { cache.geo.dispose(); cache.tex.dispose(); }
  cache = { key, geo, tex, w: W, h: H, segs: S }; cachedFor = g;
  return cache;
}
export const inkMesh = new THREE.Mesh(new THREE.BufferGeometry()); inkMesh.frustumCulled = false;
