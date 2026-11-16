// UV editor, automatic seams (like RizomUV's Auto Seams methods). Each returns the seam edges (welded vertex keys)
// for the triangles start … start+count of the mesh:
//   box     — hard surface: each triangle goes to the side of a box its normal faces most (±X ±Y ±Z), smoothed
//   mosaic  — about N patches that are each close to flat (normal clustering, variational shape approximation)
//   pelt    — organic: as few seams as possible, one island per part, cut out to its extremities (limbs, ears)
// Sharp edges and part borders are in solve.ts. Pure functions over arrays.
import { welded, edgeKey } from './topo';
import { edgeGraph, dijkstra, pathKeys } from './solve';

function normals(pos: Float32Array, start: number, count: number) {
  const N = new Float32Array(count * 3), A = new Float32Array(count), C = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const p = (start + i) * 9;
    const ax = pos[p + 3] - pos[p], ay = pos[p + 4] - pos[p + 1], az = pos[p + 5] - pos[p + 2], bx = pos[p + 6] - pos[p], by = pos[p + 7] - pos[p + 1], bz = pos[p + 8] - pos[p + 2];
    const x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; const l = Math.hypot(x, y, z) || 1e-20;
    N[i * 3] = x / l; N[i * 3 + 1] = y / l; N[i * 3 + 2] = z / l; A[i] = l / 2;
    C[i * 3] = (pos[p] + pos[p + 3] + pos[p + 6]) / 3; C[i * 3 + 1] = (pos[p + 1] + pos[p + 4] + pos[p + 7]) / 3; C[i * 3 + 2] = (pos[p + 2] + pos[p + 5] + pos[p + 8]) / 3;
  }
  return { N, A, C };
}
/** Seams between triangles with different labels. */
function labelSeams(pos: Float32Array, start: number, count: number, label: Int32Array): string[] {
  const { nb, vid } = welded(pos); const out: string[] = [];
  for (let i = 0; i < count; i++) { const t = start + i; for (let e = 0; e < 3; e++) { const o = nb[t * 3 + e]; if (o <= t || o >= start + count) continue; if (label[o - start] !== label[i]) out.push(edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)])); } }
  return out;
}
const neighbors = (nb: Int32Array, start: number, count: number, i: number, out: number[]) => { out.length = 0; const t = start + i; for (let e = 0; e < 3; e++) { const o = nb[t * 3 + e]; if (o >= start && o < start + count && o !== t) out.push(o - start); } return out; };

// ---------------------------------------------------------------- box
export function boxSeams(pos: Float32Array, start: number, count: number): string[] {
  const { N } = normals(pos, start, count); const { nb } = welded(pos);
  const label = new Int32Array(count);
  for (let i = 0; i < count; i++) { let ax = 0, m = -1; for (let k = 0; k < 3; k++) { const a = Math.abs(N[i * 3 + k]); if (a > m) { m = a; ax = k; } } label[i] = ax * 2 + (N[i * 3 + ax] < 0 ? 1 : 0); }
  // smoothing: a triangle with two neighbors on another side that it also faces well joins them (no jagged borders)
  const nbs: number[] = [];
  for (let pass = 0; pass < 4; pass++) {
    let changed = 0;
    for (let i = 0; i < count; i++) {
      neighbors(nb, start, count, i, nbs); if (nbs.length < 2) continue;
      for (const j of nbs) {
        const L = label[j]; if (L === label[i]) continue;
        if (nbs.filter((q) => label[q] === L).length < 2) continue;
        const ax = L >> 1, sg = L & 1 ? -1 : 1; if (N[i * 3 + ax] * sg < 0.35) continue;
        label[i] = L; changed++; break;
      }
    }
    if (!changed) break;
  }
  return labelSeams(pos, start, count, label);
}

// ---------------------------------------------------------------- mosaic
/** About `k` patches, each as flat as it can be (Lloyd iterations of normal proxies grown over the surface). */
export function mosaicSeams(pos: Float32Array, start: number, count: number, k: number): string[] {
  const { N, A, C } = normals(pos, start, count); const { nb } = welded(pos);
  k = Math.max(1, Math.min(k, count));
  // seeds: farthest-point sampling of the triangle centers
  const seeds: number[] = [0]; const dmin = new Float32Array(count).fill(Infinity);
  while (seeds.length < k) {
    const s = seeds[seeds.length - 1]; let far = -1, fi = 0;
    for (let i = 0; i < count; i++) { const d = (C[i * 3] - C[s * 3]) ** 2 + (C[i * 3 + 1] - C[s * 3 + 1]) ** 2 + (C[i * 3 + 2] - C[s * 3 + 2]) ** 2; if (d < dmin[i]) dmin[i] = d; if (dmin[i] > far) { far = dmin[i]; fi = i; } }
    if (far <= 0) break; seeds.push(fi);
  }
  let prox = seeds.map((s) => [N[s * 3], N[s * 3 + 1], N[s * 3 + 2]]);
  const label = new Int32Array(count); const nbs: number[] = [];
  const err = (i: number, p: number[]) => A[i] * ((N[i * 3] - p[0]) ** 2 + (N[i * 3 + 1] - p[1]) ** 2 + (N[i * 3 + 2] - p[2]) ** 2);
  for (let it = 0; it < 8; it++) {
    // grow every patch from its seed, cheapest triangle first
    label.fill(-1); const heap = new Heap();
    seeds.forEach((s, l) => { label[s] = l; neighbors(nb, start, count, s, nbs); for (const j of nbs) heap.push(err(j, prox[l]), j, l); });
    for (;;) {
      const top = heap.pop(); if (!top) break; const [, i, l] = top; if (label[i] >= 0) continue; label[i] = l;
      neighbors(nb, start, count, i, nbs); for (const j of nbs) if (label[j] < 0) heap.push(err(j, prox[l]), j, l);
    }
    // parts no seed reached get their own patch
    for (let i = 0; i < count; i++) if (label[i] < 0) {
      const l = seeds.length; seeds.push(i); prox.push([N[i * 3], N[i * 3 + 1], N[i * 3 + 2]]); label[i] = l; const st = [i];
      while (st.length) { const q = st.pop()!; neighbors(nb, start, count, q, nbs); for (const j of nbs) if (label[j] < 0) { label[j] = l; st.push(j); } }
    }
    // new proxies: each patch's mean normal, and its best fitting triangle as the next seed
    const sum = seeds.map(() => [0, 0, 0]);
    for (let i = 0; i < count; i++) { const s = sum[label[i]]; s[0] += N[i * 3] * A[i]; s[1] += N[i * 3 + 1] * A[i]; s[2] += N[i * 3 + 2] * A[i]; }
    prox = sum.map((s, l) => { const n = Math.hypot(s[0], s[1], s[2]); return n > 1e-20 ? [s[0] / n, s[1] / n, s[2] / n] : prox[l]; });
    const best = seeds.map(() => Infinity);
    for (let i = 0; i < count; i++) { const l = label[i]; const e = err(i, prox[l]) / Math.max(1e-20, A[i]); if (e < best[l]) { best[l] = e; seeds[l] = i; } }
  }
  return labelSeams(pos, start, count, label);
}

// ---------------------------------------------------------------- pelt
/**
 * One island per connected part with as few seams as it takes: a closed part is opened along its longest path, then
 * up to `branches` cuts run out to the points farthest from the cuts so far (limbs, ears, horns), each only if it
 * reaches farther than a tenth of the part's size.
 */
export function peltSeams(pos: Float32Array, start: number, count: number, branches: number): string[] {
  const { nb } = welded(pos); const comp = new Int32Array(count).fill(-1); const parts: number[][] = []; const nbs: number[] = [];
  for (let i = 0; i < count; i++) if (comp[i] < 0) {
    const id = parts.length; const li: number[] = []; comp[i] = id; const st = [i];
    while (st.length) { const q = st.pop()!; li.push(start + q); neighbors(nb, start, count, q, nbs); for (const j of nbs) if (comp[j] < 0) { comp[j] = id; st.push(j); } }
    parts.push(li);
  }
  const out: string[] = [];
  for (const tris of parts) {
    if (tris.length < 4) continue;
    const { adj, vid } = edgeGraph(pos, tris); const inPart = new Set(tris);
    // the part's own open border, if it has one
    const border = new Set<number>();
    for (const t of tris) for (let e = 0; e < 3; e++) { const o = nb[t * 3 + e]; if (o < 0 || !inPart.has(o)) { border.add(vid[t * 3 + e]); border.add(vid[t * 3 + ((e + 1) % 3)]); } }
    const tree = new Set<number>(); let size = 0;
    const v0 = adj.keys().next().value as number;
    const far = (src: number | Iterable<number>) => { const r = dijkstra(adj, src); let best = -1, bv = -1; for (const [v, d] of r.dist) if (d > best) { best = d; bv = v; } return { v: bv, d: best, r }; };
    if (border.size) { for (const v of border) tree.add(v); size = far(far(v0).v).d; }
    else {
      const a = far(v0).v; const b = far(a); size = b.d;
      out.push(...pathKeys(b.r.prev, a, b.v)); let v = b.v; tree.add(v); while (b.r.prev.has(v)) { v = b.r.prev.get(v)!; tree.add(v); }
    }
    for (let n = 0; n < branches; n++) {
      const f = far(tree); if (f.v < 0 || f.d < size * 0.1) break;
      out.push(...pathKeys(f.r.prev, -1, f.v)); let v = f.v; tree.add(v); while (f.r.prev.has(v)) { v = f.r.prev.get(v)!; tree.add(v); }
    }
  }
  return out;
}

/** A small binary heap of (cost, triangle, label). */
class Heap {
  c: number[] = []; i: number[] = []; l: number[] = [];
  push(c: number, i: number, l: number) {
    let n = this.c.length; this.c.push(c); this.i.push(i); this.l.push(l);
    while (n > 0) { const p = (n - 1) >> 1; if (this.c[p] <= this.c[n]) break; this.sw(p, n); n = p; }
  }
  pop(): [number, number, number] | null {
    if (!this.c.length) return null; const top: [number, number, number] = [this.c[0], this.i[0], this.l[0]];
    const last = this.c.length - 1; this.sw(0, last); this.c.pop(); this.i.pop(); this.l.pop();
    let n = 0; const len = this.c.length;
    for (;;) { const a = n * 2 + 1, b = a + 1; let m = n; if (a < len && this.c[a] < this.c[m]) m = a; if (b < len && this.c[b] < this.c[m]) m = b; if (m === n) break; this.sw(m, n); n = m; }
    return top;
  }
  private sw(a: number, b: number) { [this.c[a], this.c[b]] = [this.c[b], this.c[a]]; [this.i[a], this.i[b]] = [this.i[b], this.i[a]]; [this.l[a], this.l[b]] = [this.l[b], this.l[a]]; }
}
