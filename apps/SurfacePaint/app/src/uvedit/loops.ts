// UV editor, edge loops: the ring of edges around each vertex (in order) and the loop through an edge, Blender-style:
// at each vertex the loop goes on along the edge opposite the one it came from, and stops at poles (an odd number of
// edges), at open borders, or when it closes. Meshes made of quads come in as triangles: each pair of triangles that
// share their longest edge is a quad, and that edge (its diagonal) is skipped. Pure functions over arrays.
import { welded, edgeKey } from './topo';

interface Fans { pos: Float32Array; start: Int32Array; at: Int32Array; diag: Set<string>; quads: boolean }
let cache: Fans | null = null;

/** Per welded vertex its corners (t*3+k), and the quads' diagonals. Cached per mesh. */
export function fans(pos: Float32Array): Fans {
  if (cache && cache.pos === pos) return cache;
  const { vid, nv, nb } = welded(pos); const nT = pos.length / 9;
  const start = new Int32Array(nv + 1); for (let c = 0; c < nT * 3; c++) start[vid[c] + 1]++;
  for (let i = 0; i < nv; i++) start[i + 1] += start[i];
  const fill = start.slice(0, nv); const at = new Int32Array(nT * 3); for (let c = 0; c < nT * 3; c++) at[fill[vid[c]]++] = c;
  // each triangle's longest edge; two triangles whose longest edge is the shared one make a quad
  const longest = new Int8Array(nT);
  for (let t = 0; t < nT; t++) {
    let best = -1, be = 0;
    for (let e = 0; e < 3; e++) { const a = t * 9 + e * 3, b = t * 9 + ((e + 1) % 3) * 3; const d = (pos[a] - pos[b]) ** 2 + (pos[a + 1] - pos[b + 1]) ** 2 + (pos[a + 2] - pos[b + 2]) ** 2; if (d > best) { best = d; be = e; } }
    longest[t] = be;
  }
  const diag = new Set<string>(); let paired = 0;
  for (let t = 0; t < nT; t++) {
    const e = longest[t]; const o = nb[t * 3 + e]; if (o < 0 || o <= t) continue;
    if (nb[o * 3 + longest[o]] !== t) continue;
    diag.add(edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)])); paired += 2;
  }
  // mostly quads: walk the quad wire; otherwise every edge counts
  const quads = paired >= nT * 0.6; if (!quads) diag.clear();
  cache = { pos, start, at, diag, quads };
  return cache;
}

/** The neighbors of a welded vertex in order around it (null at an open border or a non-manifold vertex). */
export function ring(pos: Float32Array, v: number): number[] | null {
  const F = fans(pos); const { vid } = welded(pos);
  const next = new Map<number, number>();
  for (let o = F.start[v]; o < F.start[v + 1]; o++) {
    const c = F.at[o]; const t = (c / 3) | 0, k = c % 3;
    const a = vid[t * 3 + ((k + 1) % 3)], b = vid[t * 3 + ((k + 2) % 3)];
    if (next.has(a)) return null; next.set(a, b);
  }
  if (!next.size) return null;
  const first = next.keys().next().value as number; const order: number[] = [first]; let cur = next.get(first)!;
  while (cur !== first) { if (!next.has(cur) || order.length > next.size) return null; order.push(cur); cur = next.get(cur)!; }
  if (order.length !== next.size) return null;
  return F.diag.size ? order.filter((w) => !F.diag.has(edgeKey(v, w))) : order;
}

/** The edge loop through edge (a, b) (welded vertices): its edges' keys, the clicked one first. */
export function edgeLoop(pos: Float32Array, a: number, b: number, limit = 100000): string[] {
  const out: string[] = [edgeKey(a, b)]; const seen = new Set(out);
  const walk = (prev: number, cur: number) => {
    for (let n = 0; n < limit; n++) {
      const r = ring(pos, cur); if (!r || r.length < 4 || r.length % 2) return;
      const i = r.indexOf(prev); if (i < 0) return;
      const nxt = r[(i + r.length / 2) % r.length]; const k = edgeKey(cur, nxt);
      if (seen.has(k)) return; seen.add(k); out.push(k); prev = cur; cur = nxt;
    }
  };
  walk(a, b); walk(b, a);
  return out;
}
/** The welded vertices of an edge key. */
export const keyVerts = (k: string): [number, number] => { const i = k.indexOf(','); return [+k.slice(0, i), +k.slice(i + 1)]; };
