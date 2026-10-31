// Ink lines from the mesh itself, the way line-art renderers find them: every edge is checked for how far its two
// faces fold (crease angle, convex or concave), whether it has only one face (open border), whether the faces belong
// to different parts / materials, or whether the UVs split there. Marked edges become segments in model space; each
// triangle gets up to 8 of the closest ones, and the shader draws the distance to them — so lines have one even width
// across UV islands and seams, and need no bake.
import * as THREE from 'three';
import { M, ensureAdjacency } from '../core/model';

export interface InkOpts { angle: number; convex: boolean; concave: boolean; borders: boolean; parts: boolean; seams: boolean; reach: number }
const K = 8;

// Two stages, cached separately so a slider drag does as little as possible:
//  A. the marked edges (crease angle and which kinds of edges): found once per setting, joined into chains, plus the
//     edge texture the shader reads and the triangle-order copy of the mesh;
//  B. for every triangle, the closest marked edges within reach. Reach is rounded UP to steps (a longer reach only
//     means more candidates to pick the closest 8 from), so dragging a width or a distance rarely needs new data.
// Several of each are kept, so ink lines and stitches (or two of either) do not throw away each other's data.
interface EdgeData { key: string; T: number; segs: Float32Array; S: number; segOf: Int32Array; cen: Float32Array; rad: Float32Array; vid: ArrayLike<number>; vcount: Int32Array; vtri: Int32Array; tex: THREE.DataTexture; w: number; h: number; attrs: Record<string, THREE.BufferAttribute> }
export interface InkData { key: string; geo: THREE.BufferGeometry; tex: THREE.DataTexture; w: number; h: number; segs: number }
const edgeCache = new Map<string, EdgeData>(); const nearCache = new Map<string, InkData>();
let cachedFor: THREE.BufferGeometry | null = null;
const MAX_EDGE = 4, MAX_NEAR = 6;
/** A Map used as a least-recently-used list: get moves the entry to the end; set drops the oldest past `max`. */
function lruGet<T>(m: Map<string, T>, k: string) { const v = m.get(k); if (v !== undefined) { m.delete(k); m.set(k, v); } return v; }
function lruSet<T>(m: Map<string, T>, k: string, v: T, max: number, drop: (v: T) => void) { m.set(k, v); while (m.size > max) { const [ok, ov] = m.entries().next().value as [string, T]; m.delete(ok); drop(ov); } }
const STEP = 1.35;
const reachBucket = (r: number) => Math.pow(STEP, Math.ceil(Math.log(Math.max(r, 1e-9)) / Math.log(STEP)));

/** For tests: how often each stage was rebuilt and how long that took. */
export const inkStats = { builds: 0, ms: 0, edgeBuilds: 0, nearBuilds: 0, edgeMs: 0, nearMs: 0, parts: {} as Record<string, number> };
const lap = (k: string, t: number) => { inkStats.parts[k] = (inkStats.parts[k] || 0) + performance.now() - t; return performance.now(); };

function edgeData(o: InkOpts, g: THREE.BufferGeometry): EdgeData {
  const md = M.model!;
  const key = [o.angle.toFixed(2), o.convex, o.concave, o.borders, o.parts, o.seams].join('|');
  const hit = lruGet(edgeCache, key); if (hit) return hit;
  inkStats.edgeBuilds++; let tl = performance.now();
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
  tl = lap('edges', tl);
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
  tl = lap('chains', tl);
  // ---- triangles around each welded vertex
  const nv = adj.nv; const vcount = new Int32Array(nv + 1);
  for (let i = 0; i < T * 3; i++) vcount[vid[i] + 1]++;
  for (let i = 0; i < nv; i++) vcount[i + 1] += vcount[i];
  const vtri = new Int32Array(T * 3); const fillp = vcount.slice(0, nv);
  for (let i = 0; i < T * 3; i++) vtri[fillp[vid[i]]++] = (i / 3) | 0;
  tl = lap('fans', tl);
  // ---- edge texture (2 texels per edge) and the mesh in triangle order (shared by every reach)
  const W = 2048; const H = Math.max(1, Math.ceil((Math.max(1, S) * 2) / W));
  const data = new Float32Array(W * H * 4); data.set(segs.slice(0, W * H * 4));
  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.FloatType); tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.needsUpdate = true;
  const attrs: Record<string, THREE.BufferAttribute> = {};
  for (const name of ['position', 'normal', 'uv'] as const) {
    const src = g.attributes[name] as THREE.BufferAttribute; if (!src) continue; const sz = src.itemSize;
    const a = new Float32Array(T * 3 * sz); for (let i = 0; i < T * 3; i++) for (let c = 0; c < sz; c++) a[i * sz + c] = (src.array as Float32Array)[idx[i] * sz + c];
    attrs[name] = new THREE.BufferAttribute(a, sz);
  }
  const e: EdgeData = { key, T, segs: new Float32Array(segs), S, segOf, cen, rad, vid, vcount, vtri, tex, w: W, h: H, attrs };
  tl = lap('copy', tl);
  lruSet(edgeCache, key, e, MAX_EDGE, (v) => v.tex.dispose());
  void md; return e;
}

function nearData(E: EdgeData, reach: number): InkData {
  const key = E.key + '|' + reach.toPrecision(4);
  const hit = lruGet(nearCache, key); if (hit) return hit;
  inkStats.nearBuilds++; const tn = performance.now();
  const { T, segs, S, segOf, cen, rad, vid, vcount, vtri } = E;
  // ---- closest marked edges for each triangle. The search starts at the edges and spreads over neighbouring
  // triangles while they are within reach of that edge, so only triangles near an edge are visited at all (most of
  // a mesh is far from every edge). Each triangle keeps its K closest.
  const aS0 = new Float32Array(T * 3 * 4).fill(-1), aS1 = new Float32Array(T * 3 * 4).fill(-1);
  const bestS = new Int32Array(T * K).fill(-1), bestD = new Float32Array(T * K).fill(Infinity), nBest = new Uint8Array(T);
  const seen = new Int32Array(T).fill(-1); const queue = new Int32Array(T);
  const CAP = 4096; // triangles one edge may reach (very long reaches on dense meshes)
  // the (one or two) triangles each edge belongs to
  const own = new Int32Array(Math.max(1, S) * 2).fill(-1);
  for (let i = 0; i < T * 3; i++) { const s = segOf[i]; if (s < 0) continue; const t = (i / 3) | 0; if (own[s * 2] < 0) own[s * 2] = t; else if (own[s * 2] !== t && own[s * 2 + 1] < 0) own[s * 2 + 1] = t; }
  for (let s = 0; s < S; s++) {
    const o8 = s * 8; const ax = segs[o8], ay = segs[o8 + 1], az = segs[o8 + 2]; const bx = segs[o8 + 4] - ax, by = segs[o8 + 5] - ay, bz = segs[o8 + 6] - az;
    const l2 = bx * bx + by * by + bz * bz;
    const dist = (t: number) => { const x = cen[t * 3], y = cen[t * 3 + 1], z = cen[t * 3 + 2]; let h = l2 > 0 ? ((x - ax) * bx + (y - ay) * by + (z - az) * bz) / l2 : 0; h = h < 0 ? 0 : h > 1 ? 1 : h; const dx = x - ax - bx * h, dy = y - ay - by * h, dz = z - az - bz * h; return Math.sqrt(dx * dx + dy * dy + dz * dz); };
    let qn = 0;
    // start from the triangles that own this edge (they always spread, even when the edge is long)
    for (let k = 0; k < 2; k++) { const t0 = own[s * 2 + k]; if (t0 >= 0 && seen[t0] !== s) { seen[t0] = s; queue[qn++] = t0; } }
    const nOwn = qn;
    for (let qi = 0; qi < qn; qi++) {
      const t = queue[qi]; const d = dist(t);
      // within reach of this triangle (the same test as before: distance from its centre, less its size, under reach + size)
      if (d - rad[t] < reach + rad[t]) {
        const base = t * K; let n = nBest[t];
        if (n < K || d < bestD[base + K - 1]) {
          let j = n < K ? n++ : K - 1; while (j > 0 && bestD[base + j - 1] > d) { bestD[base + j] = bestD[base + j - 1]; bestS[base + j] = bestS[base + j - 1]; j--; }
          bestD[base + j] = d; bestS[base + j] = s; nBest[t] = n;
        }
      } else if (qi >= nOwn) continue; // out of reach: do not spread past it
      if (qn >= CAP) continue;
      for (let k = 0; k < 3; k++) {
        const v = vid[t * 3 + k];
        for (let j = vcount[v]; j < vcount[v + 1]; j++) { const w = vtri[j]; if (seen[w] === s) continue; seen[w] = s; if (qn < CAP) queue[qn++] = w; }
      }
    }
  }
  for (let t = 0; t < T; t++) { const n = nBest[t]; for (let k = 0; k < 3; k++) for (let i = 0; i < n; i++) (i < 4 ? aS0 : aS1)[(t * 3 + k) * 4 + (i % 4)] = bestS[t * K + i]; }
  lap('near', tn);
  const geo = new THREE.BufferGeometry();
  for (const [n, a] of Object.entries(E.attrs)) geo.setAttribute(n, a);
  geo.setAttribute('aS0', new THREE.BufferAttribute(aS0, 4)); geo.setAttribute('aS1', new THREE.BufferAttribute(aS1, 4));
  const d: InkData = { key, geo, tex: E.tex, w: E.w, h: E.h, segs: S };
  lruSet(nearCache, key, d, MAX_NEAR, (v) => v.geo.dispose());
  return d;
}

let lastBuildEnd = -1e9;
/** Is the data for these settings already made (no rebuild needed)? */
export function inkReady(o: InkOpts) {
  const g = M.model?.geometry; if (!g || cachedFor !== g) return false;
  const ek = [o.angle.toFixed(2), o.convex, o.concave, o.borders, o.parts, o.seams].join('|');
  return nearCache.has(ek + '|' + reachBucket(o.reach).toPrecision(4));
}
let lastAsk = -1e9;
/** Settings that need new data keep arriving quickly (a slider drag): show the last result, and rebuild about twice a
 *  second while the drag goes on, then once more when it pauses. */
export function inkBusy() {
  const now = performance.now(); const dragging = now - lastAsk < 300; lastAsk = now;
  return dragging && now - lastBuildEnd < 500;
}
/** No new settings asked for in the last moment: the drag has paused. */
export const inkQuiet = () => performance.now() - lastAsk >= 300;
/** Is this data still kept for the current model (not thrown away)? */
export const inkCurrent = (d: InkData) => cachedFor === M.model?.geometry && nearCache.get(d.key) === d;
export function inkData(o: InkOpts): InkData | null {
  const md = M.model; if (!md?.geometry) return null;
  const g = md.geometry;
  // another model: forget everything
  if (cachedFor !== g) { for (const v of nearCache.values()) v.geo.dispose(); for (const v of edgeCache.values()) v.tex.dispose(); nearCache.clear(); edgeCache.clear(); cachedFor = g; }
  const t0 = performance.now(); const b0 = inkStats.edgeBuilds + inkStats.nearBuilds;
  const d = nearData(edgeData(o, g), reachBucket(o.reach));
  if (inkStats.edgeBuilds + inkStats.nearBuilds > b0) { inkStats.builds++; inkStats.ms += performance.now() - t0; lastBuildEnd = performance.now(); }
  return d;
}
export const inkMesh = new THREE.Mesh(new THREE.BufferGeometry()); inkMesh.frustumCulled = false;
