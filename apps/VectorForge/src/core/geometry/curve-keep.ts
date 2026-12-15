// Path operations that keep the original curves. Booleans run on flattened polygons; turning the polygon back into
// a path by fitting new Béziers to it changes the shape (corners round off, small shapes puff up). Instead every edge
// of the result is traced back to the source segment it lies on, and the result is rebuilt from those segments,
// cut only where the shapes cross (the crossing found on the real curves). Edges that come from no source segment
// stay straight lines.
import type { Vec } from '../math/matrix';
import type { Anchor, PathData, SubPath } from '../model/types';
import { fitRing } from './fit';
import type { Store } from '../model/store';
import { leafCurves } from './compute';

interface Seg { p0: Vec; c1: Vec; c2: Vec; p3: Vec; samples: Vec[] }
interface Hit { seg: number; t: number; d: number }

const bez = (s: Seg, t: number): Vec => {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return { x: a * s.p0.x + b * s.c1.x + c * s.c2.x + d * s.p3.x, y: a * s.p0.y + b * s.c1.y + c * s.c2.y + d * s.p3.y };
};
const deriv = (s: Seg, t: number): Vec => {
  const u = 1 - t;
  return {
    x: 3 * u * u * (s.c1.x - s.p0.x) + 6 * u * t * (s.c2.x - s.c1.x) + 3 * t * t * (s.p3.x - s.c2.x),
    y: 3 * u * u * (s.c1.y - s.p0.y) + 6 * u * t * (s.c2.y - s.c1.y) + 3 * t * t * (s.p3.y - s.c2.y),
  };
};
const lerp = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);

/** The part of a cubic between t0 and t1 (t0 > t1: reversed). */
export function subCubic(s: { p0: Vec; c1: Vec; c2: Vec; p3: Vec }, t0: number, t1: number): [Vec, Vec, Vec, Vec] {
  const rev = t0 > t1;
  if (rev) [t0, t1] = [t1, t0];
  // Split at t1, keep the left; split that at t0 / t1, keep the right.
  const split = (p0: Vec, c1: Vec, c2: Vec, p3: Vec, t: number) => {
    const a = lerp(p0, c1, t), b = lerp(c1, c2, t), c = lerp(c2, p3, t), d = lerp(a, b, t), e = lerp(b, c, t), f = lerp(d, e, t);
    return { left: [p0, a, d, f] as [Vec, Vec, Vec, Vec], right: [f, e, c, p3] as [Vec, Vec, Vec, Vec] };
  };
  let q: [Vec, Vec, Vec, Vec] = [s.p0, s.c1, s.c2, s.p3];
  if (t1 < 1) q = split(...q, t1).left;
  if (t0 > 0) q = split(...q, t1 > 0 ? t0 / t1 : 0).right;
  return rev ? [q[3], q[2], q[1], q[0]] : q;
}

/** The source curves, indexed for "which segment is this point on?". Build it in the same space as the rings. */
export class CurveSource {
  private segs: Seg[] = [];
  private grid = new Map<string, number[]>();
  private cell: number;
  constructor(paths: PathData[], readonly eps = 0.3) {
    this.cell = Math.max(1, eps * 4);
    for (const d of paths) for (const sp of d) {
      const n = sp.nodes.length, count = sp.closed ? n : n - 1;
      for (let i = 0; i < count; i++) {
        const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
        const seg: Seg = { p0: { x: a.x, y: a.y }, c1: { x: a.ox, y: a.oy }, c2: { x: b.ix, y: b.iy }, p3: { x: b.x, y: b.y }, samples: [] };
        const rough = dist(seg.p0, seg.c1) + dist(seg.c1, seg.c2) + dist(seg.c2, seg.p3);
        if (rough < 1e-9) continue;
        const k = Math.max(8, Math.min(4000, Math.ceil(rough / (this.cell * 0.5))));
        for (let j = 0; j <= k; j++) seg.samples.push(bez(seg, j / k));
        const id = this.segs.push(seg) - 1;
        for (let j = 0; j <= k; j++) {
          const key = this.key(seg.samples[j]), list = this.grid.get(key);
          if (!list) this.grid.set(key, [id]); else if (list[list.length - 1] !== id) list.push(id);
        }
      }
    }
  }
  get size() { return this.segs.length; }
  private key(p: Vec) { return `${Math.floor(p.x / this.cell)},${Math.floor(p.y / this.cell)}`; }
  /** The nearest point of segment i to p: its t and distance (from the samples, then refined on the curve). */
  nearest(i: number, p: Vec, near?: number): { t: number; d: number } {
    const s = this.segs[i], k = s.samples.length - 1;
    let best = 0, bd = Infinity;
    const lo = near === undefined ? 0 : Math.max(0, Math.floor(near * k) - 3), hi = near === undefined ? k : Math.min(k, Math.ceil(near * k) + 3);
    for (let j = lo; j <= hi; j++) { const dd = dist(s.samples[j], p); if (dd < bd) { bd = dd; best = j; } }
    let t = best / k;
    // Newton on (B(t) − p)·B'(t) = 0.
    for (let it = 0; it < 6; it++) {
      const q = bez(s, t), d1 = deriv(s, t), h = 1e-4, d2 = deriv(s, Math.min(1, t + h)), dd1 = { x: (d2.x - d1.x) / h, y: (d2.y - d1.y) / h };
      const f = (q.x - p.x) * d1.x + (q.y - p.y) * d1.y, fp = d1.x * d1.x + d1.y * d1.y + (q.x - p.x) * dd1.x + (q.y - p.y) * dd1.y;
      if (Math.abs(fp) < 1e-12) break;
      const nt = Math.max(0, Math.min(1, t - f / fp));
      if (Math.abs(nt - t) < 1e-10) { t = nt; break; }
      t = nt;
    }
    const d = dist(bez(s, t), p);
    return d <= bd + 1e-9 ? { t, d } : { t: best / k, d: bd };
  }
  /** Every segment p lies on (within eps). */
  hits(p: Vec): Hit[] {
    const cx = Math.floor(p.x / this.cell), cy = Math.floor(p.y / this.cell), seen = new Set<number>(), out: Hit[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const i of this.grid.get(`${cx + dx},${cy + dy}`) ?? []) {
      if (seen.has(i)) continue;
      seen.add(i);
      const r = this.nearest(i, p);
      if (r.d <= this.eps) out.push({ seg: i, t: r.t, d: r.d });
    }
    return out;
  }
  at(i: number, t: number) { return bez(this.segs[i], t); }
  seg(i: number) { return this.segs[i]; }
  /** Where segments a and b really cross, starting from (ta, tb) (Newton); null if it doesn't settle nearby. */
  cross(a: number, ta: number, b: number, tb: number): { ta: number; tb: number; p: Vec } | null {
    const A = this.segs[a], B = this.segs[b];
    for (let it = 0; it < 12; it++) {
      const pa = bez(A, ta), pb = bez(B, tb), da = deriv(A, ta), db = deriv(B, tb);
      const fx = pa.x - pb.x, fy = pa.y - pb.y;
      if (Math.hypot(fx, fy) < 1e-9) break;
      // [da −db] [Δta Δtb]ᵀ = −f
      const det = da.x * -db.y - -db.x * da.y;
      if (Math.abs(det) < 1e-12) return null;
      const s = (-fx * -db.y - -db.x * -fy) / det, u = (da.x * -fy - -fx * da.y) / det;
      ta += s; tb += u;
      if (ta < -0.01 || ta > 1.01 || tb < -0.01 || tb > 1.01) return null;
      ta = Math.max(0, Math.min(1, ta)); tb = Math.max(0, Math.min(1, tb));
    }
    const pa = bez(A, ta), pb = bez(B, tb);
    return dist(pa, pb) < 1e-4 ? { ta, tb, p: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 } } : null;
  }
}

const anchorAt = (p: Vec): Anchor => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y });

/**
 * Rebuild a polygon ring (a boolean result) as a path whose pieces are the source curves. Returns null when too little
 * of the ring comes from the sources (the caller then fits curves as before).
 */
export function rebuildRing(ring: Vec[], src: CurveSource, o: { /** Nodes within the tolerance of a curve's end sit exactly on it. */ snapEnds?: boolean; /** How closely stretches from no source are fitted. */ fitError?: number } = {}): SubPath | null {
  const m = ring.length;
  if (m < 3 || !src.size) return null;
  const hits = ring.map((p) => src.hits(p));
  // Each edge: the segment both its ends (and its middle) lie on, with the t of each end.
  type Edge = { seg: number; ta: number; tb: number } | null;
  const edges: Edge[] = [];
  let matched = 0;
  for (let i = 0; i < m; i++) {
    const A = hits[i], B = hits[(i + 1) % m], u = ring[i], w = ring[(i + 1) % m];
    let best: Edge = null, bestErr = Infinity;
    for (const a of A) for (const b of B) {
      if (a.seg !== b.seg) continue;
      const mid = src.at(a.seg, (a.t + b.t) / 2), err = dist(mid, lerp(u, w, 0.5));
      // The chord of a flattened curve sits within the flattening tolerance of it.
      if (err <= src.eps * 2 + dist(u, w) * 0.02 && err < bestErr) { best = { seg: a.seg, ta: a.t, tb: b.t }; bestErr = err; }
    }
    if (best && o.snapEnds) {
      const snap = (t: number, p: Vec) => (t < 0.5 ? (dist(src.at(best!.seg, 0), p) <= src.eps ? 0 : t) : dist(src.at(best!.seg, 1), p) <= src.eps ? 1 : t);
      best = { seg: best.seg, ta: snap(best.ta, u), tb: snap(best.tb, w) };
    }
    if (best) matched++;
    edges.push(best);
  }
  if (matched < m * 0.3) return null;
  // Runs: consecutive edges on one segment going the same way.
  const same = (a: Edge, b: Edge) => !!a && !!b && a.seg === b.seg && Math.abs(a.tb - b.ta) < 1e-6 + 1e-3 && Math.sign(a.tb - a.ta) * Math.sign(b.tb - b.ta) >= 0;
  let start = -1;
  for (let i = 0; i < m; i++) { const pe = edges[(i - 1 + m) % m], e = edges[i]; if (!same(pe, e) && (pe || e)) { start = i; break; } }
  if (start < 0) return null; // one segment all the way round: leave it to the fitter
  type Run = { from: number; seg: number | null; ta: number; tb: number };
  const runs: Run[] = [];
  for (let k = 0; k < m; k++) {
    const i = (start + k) % m, e = edges[i], pe = edges[(i - 1 + m) % m];
    const last = runs[runs.length - 1];
    if (last && k > 0 && (same(pe, e) || (!pe && !e))) { if (e) last.tb = e.tb; continue; }
    runs.push(e ? { from: i, seg: e.seg, ta: e.ta, tb: e.tb } : { from: i, seg: null, ta: 0, tb: 0 });
  }
  // Each run boundary is a node: an original node, or where two curves cross (found on the real curves).
  const R = runs.length, pos: Vec[] = [];
  for (let r = 0; r < R; r++) {
    const prev = runs[(r - 1 + R) % R], cur = runs[r];
    let p = ring[cur.from];
    if (prev.seg !== null && cur.seg !== null && prev.seg !== cur.seg) {
      const ends = (t: number) => t < 1e-6 || t > 1 - 1e-6;
      if (!(ends(prev.tb) && ends(cur.ta))) {
        const x = src.cross(prev.seg, prev.tb, cur.seg, cur.ta);
        if (x && dist(x.p, p) < src.eps * 3) { p = x.p; prev.tb = x.ta; cur.ta = x.tb; }
      } else p = src.at(cur.seg, cur.ta);
    } else if (cur.seg !== null && prev.seg === null) p = src.at(cur.seg, cur.ta);
    else if (prev.seg !== null && cur.seg === null) p = src.at(prev.seg, prev.tb);
    else if (cur.seg !== null) p = src.at(cur.seg, cur.ta);
    pos.push(p);
  }
  const nodes: Anchor[] = [], first: number[] = [], inH: (Vec | null)[] = runs.map(() => null);
  for (let r = 0; r < R; r++) {
    const run = runs[r], a = anchorAt(pos[r]);
    first.push(nodes.length);
    nodes.push(a);
    if (run.seg !== null) {
      if (Math.abs(run.tb - run.ta) < 1e-9) continue;
      const q = subCubic(src.seg(run.seg), run.ta, run.tb), b = pos[(r + 1) % R];
      // Pin the piece to the nodes, carrying its handles along; the next node takes the incoming handle.
      a.ox = q[1].x + (a.x - q[0].x); a.oy = q[1].y + (a.y - q[0].y);
      inH[r] = { x: q[2].x + (b.x - q[3].x), y: q[2].y + (b.y - q[3].y) };
      continue;
    }
    // Edges from no source (a knife cut, a stroke's outline): one smooth fitted run instead of many tiny lines.
    const next = runs[(r + 1) % R], to = next.from > run.from ? next.from : next.from + m, pts: Vec[] = [pos[r]];
    for (let i = run.from + 1; i < to; i++) pts.push(ring[i % m]);
    pts.push(pos[(r + 1) % R]);
    if (pts.length <= 2) continue;
    const fit = fitRing(pts, false, o.fitError ?? Math.max(0.1, src.eps * 0.8)).nodes;
    if (fit.length < 2) continue;
    a.ox = fit[0].ox + (a.x - fit[0].x); a.oy = fit[0].oy + (a.y - fit[0].y);
    for (let j = 1; j < fit.length - 1; j++) nodes.push({ ...fit[j] });
    const lastF = fit[fit.length - 1], b = pos[(r + 1) % R];
    inH[r] = { x: lastF.ix + (b.x - lastF.x), y: lastF.iy + (b.y - lastF.y) };
  }
  // Incoming handles: each run's end handle goes on the node that starts the next run.
  for (let r = 0; r < R; r++) { const h = inH[r]; if (h) { const nb = nodes[first[(r + 1) % R]]; nb.ix = h.x; nb.iy = h.y; } }
  for (const n of nodes) {
    const ux = n.x - n.ix, uy = n.y - n.iy, vx = n.ox - n.x, vy = n.oy - n.y, lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
    n.smooth = lu > 1e-9 && lv > 1e-9 && (ux * vx + uy * vy) / (lu * lv) > 0.9999;
  }
  // Drop nodes left on a straight line between two straight pieces (a long edge split by the polygon).
  const out = nodes.filter((n, i) => {
    const p = nodes[(i - 1 + nodes.length) % nodes.length], q = nodes[(i + 1) % nodes.length];
    const straight = (a: Anchor) => a.ix === a.x && a.iy === a.y && a.ox === a.x && a.oy === a.y;
    if (!straight(n) || nodes.length <= 3) return true;
    if (!(p.ox === p.x && p.oy === p.y && q.ix === q.x && q.iy === q.y)) return true;
    const cr = (n.x - p.x) * (q.y - p.y) - (n.y - p.y) * (q.x - p.x);
    return Math.abs(cr) / (dist(p, q) || 1) > 1e-6;
  });
  return { closed: true, nodes: out };
}

/** The world-space curves of some objects, for rebuilding a path operation's result from them. */
export const worldCurves = (s: Store, ids: string[]) => new CurveSource(ids.flatMap((id) => leafCurves(s, id, s.parentWorld(id))));
