// UV editor, topology: the current texture set's triangles, their UV islands and the mesh's 3D edges (for seams).
// Pure functions over arrays: nothing here touches the GPU or the app's state.
import { weld } from '../baking/unwrap';

export interface Island { id: number; tris: number[]; area3: number; areaUV: number; cx: number; cy: number; minU: number; minV: number; maxU: number; maxV: number }
export interface Topo {
  start: number; count: number;          // the set's triangle range in the mesh
  islands: Island[]; islandOf: Int32Array; // per triangle of the set (index t - start)
  vid: Int32Array; nv: number; nb: Int32Array;   // welded 3D vertex per corner and neighbor across each edge (whole mesh)
}

let weldCache: { pos: Float32Array; w: ReturnType<typeof weld> } | null = null;
export function welded(pos: Float32Array) { if (!weldCache || weldCache.pos !== pos) weldCache = { pos, w: weld(pos) }; return weldCache.w; }

/** A 3D edge's key (welded vertex ids). */
export const edgeKey = (a: number, b: number) => (a < b ? a + ',' + b : b + ',' + a);
const Q = 1e5;
/** Do two triangles, neighbors across edge e of t, continue across it in UV too (same UVs at both shared corners)? */
export function uvJoined(uv: Float32Array, vid: Int32Array, t: number, e: number, o: number) {
  const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)];
  let ok = 0;
  for (let k = 0; k < 3; k++) {
    const v = vid[o * 3 + k]; if (v !== a && v !== b) continue;
    const mine = v === a ? e : (e + 1) % 3;
    if (Math.round(uv[(t * 3 + mine) * 2] * Q) === Math.round(uv[(o * 3 + k) * 2] * Q) && Math.round(uv[(t * 3 + mine) * 2 + 1] * Q) === Math.round(uv[(o * 3 + k) * 2 + 1] * Q)) ok++;
  }
  return ok === 2;
}

/** Islands of the set's triangles: triangles joined through edges they share in UV. */
export function buildTopo(pos: Float32Array, uv: Float32Array, start: number, count: number): Topo {
  const { nb, vid, nv } = welded(pos);
  const par = new Int32Array(count).map((_, i) => i);
  const find = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  for (let i = 0; i < count; i++) {
    const t = start + i;
    for (let e = 0; e < 3; e++) {
      const o = nb[t * 3 + e]; if (o < start || o >= start + count || o <= t) continue;
      if (uvJoined(uv, vid, t, e, o)) { const ra = find(i), rb = find(o - start); if (ra !== rb) par[ra] = rb; }
    }
  }
  const map = new Map<number, number>(); const islands: Island[] = []; const islandOf = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const r = find(i); let id = map.get(r);
    if (id === undefined) { id = islands.length; map.set(r, id); islands.push({ id, tris: [], area3: 0, areaUV: 0, cx: 0, cy: 0, minU: 1e9, minV: 1e9, maxU: -1e9, maxV: -1e9 }); }
    islandOf[i] = id; islands[id].tris.push(start + i);
  }
  for (const I of islands) measure(I, pos, uv);
  return { start, count, islands, islandOf, vid, nv, nb };
}
/** Areas, center and bounds of an island from the current UVs. */
export function measure(I: Island, pos: Float32Array, uv: Float32Array) {
  let a3 = 0, au = 0, cx = 0, cy = 0, mu = 1e9, mv = 1e9, xu = -1e9, xv = -1e9;
  for (const t of I.tris) {
    const p = t * 9, u = t * 6;
    const ax = pos[p + 3] - pos[p], ay = pos[p + 4] - pos[p + 1], az = pos[p + 5] - pos[p + 2], bx = pos[p + 6] - pos[p], by = pos[p + 7] - pos[p + 1], bz = pos[p + 8] - pos[p + 2];
    a3 += Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
    const A = Math.abs((uv[u + 2] - uv[u]) * (uv[u + 5] - uv[u + 1]) - (uv[u + 4] - uv[u]) * (uv[u + 3] - uv[u + 1])) / 2;
    au += A; cx += ((uv[u] + uv[u + 2] + uv[u + 4]) / 3) * A; cy += ((uv[u + 1] + uv[u + 3] + uv[u + 5]) / 3) * A;
    for (let k = 0; k < 3; k++) { const x = uv[u + k * 2], y = uv[u + k * 2 + 1]; if (x < mu) mu = x; if (x > xu) xu = x; if (y < mv) mv = y; if (y > xv) xv = y; }
  }
  I.area3 = a3; I.areaUV = au; I.cx = au > 1e-14 ? cx / au : (mu + xu) / 2; I.cy = au > 1e-14 ? cy / au : (mv + xv) / 2;
  I.minU = mu; I.minV = mv; I.maxU = xu; I.maxV = xv;
}
/** Texel density of an island against the set's average (1 = average). */
export function densities(T: Topo) {
  let a3 = 0, au = 0; for (const I of T.islands) { a3 += I.area3; au += I.areaUV; }
  const avg = a3 > 0 ? Math.sqrt(au / a3) : 0;
  return { avg, rel: T.islands.map((I) => (avg > 0 && I.area3 > 0 ? Math.sqrt(I.areaUV / I.area3) / avg : 1)) };
}

/**
 * Charts to unfold: the given triangles split along seams (and, with `keepCuts`, along the cuts they already have
 * in UV). Corners are shared only where triangles join, so a seam opens the surface even where it does not cut it in
 * two. Returns per chart its triangles, per corner (q*3+k) its vertex number inside the chart, and its open edges
 * (0 = a closed surface, which cannot be laid flat without a seam).
 */
export function charts(pos: Float32Array, uv: Float32Array, tris: number[], seams: Set<string>, keepCuts: boolean) {
  const { nb, vid } = welded(pos);
  const inSet = new Set(tris); const idx = new Map<number, number>(); tris.forEach((t, i) => idx.set(t, i));
  const n = tris.length;
  const tp = new Int32Array(n).map((_, i) => i); const tf = (i: number): number => { while (tp[i] !== i) { tp[i] = tp[tp[i]]; i = tp[i]; } return i; };
  const cp = new Int32Array(n * 3).map((_, i) => i); const cf = (i: number): number => { while (cp[i] !== i) { cp[i] = cp[cp[i]]; i = cp[i]; } return i; };
  const cu = (a: number, b: number) => { const ra = cf(a), rb = cf(b); if (ra !== rb) cp[ra] = rb; };
  const joined = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const t = tris[i];
    for (let e = 0; e < 3; e++) {
      const o = nb[t * 3 + e]; if (o < 0 || !inSet.has(o)) continue;
      const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)];
      if (seams.has(edgeKey(a, b))) continue;
      if (keepCuts && !uvJoined(uv, vid, t, e, o)) continue;
      const j = idx.get(o)!; const ra = tf(i), rb = tf(j); if (ra !== rb) tp[ra] = rb; joined[i]++;
      for (let k = 0; k < 3; k++) { const v = vid[o * 3 + k]; if (v === a) cu(i * 3 + e, j * 3 + k); else if (v === b) cu(i * 3 + ((e + 1) % 3), j * 3 + k); }
    }
  }
  const groups = new Map<number, number[]>(); for (let i = 0; i < n; i++) { const r = tf(i); const g = groups.get(r); if (g) g.push(i); else groups.set(r, [i]); }
  return [...groups.values()].map((li) => {
    const vmap = new Map<number, number>(); const corner = new Int32Array(li.length * 3);
    li.forEach((i, q) => { for (let k = 0; k < 3; k++) { const r = cf(i * 3 + k); let v = vmap.get(r); if (v === undefined) { v = vmap.size; vmap.set(r, v); } corner[q * 3 + k] = v; } });
    let open = 0; for (const i of li) open += 3 - joined[i];
    return { tris: li.map((i) => tris[i]), corner, nverts: vmap.size, open };
  });
}
