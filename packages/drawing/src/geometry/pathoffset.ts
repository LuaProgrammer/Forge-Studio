// Structural path offset (Inset / Outset): every node of the path moves outward (or inward) along its normals,
// lines stay lines, corners stay sharp (mitred, bevelled past the miter limit) and curves keep their nodes, with
// handles rescaled by the curvature. The node count is kept, so a rectangle stays a rectangle with 4 nodes.
// It is exact for lines and close for curves at the distances Inset / Outset are used with; when a curve can't
// bend that far (it would loop) or the result disagrees with the true offset, it returns null and the caller
// falls back to the polygon offset.
import type { Anchor, PathData, SubPath } from '../model/types';
import type { Vec } from '../math/matrix';
import { anchor, flattenPath } from './path';

const MITER_LIMIT = 4;

interface Seg { p0: Vec; c1: Vec; c2: Vec; p3: Vec; line: boolean }

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
const len = (a: Vec) => Math.hypot(a.x, a.y);
const cross = (a: Vec, b: Vec) => a.x * b.y - a.y * b.x;
const near = (a: Vec, b: Vec) => Math.abs(a.x - b.x) < 1e-7 && Math.abs(a.y - b.y) < 1e-7;
const unit = (a: Vec): Vec => { const l = len(a); return l > 1e-12 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 }; };
/** Left normal of a direction (in the path's own, y-down, coordinates). */
const leftN = (t: Vec): Vec => ({ x: -t.y, y: t.x });

/** Shoelace sum (x_i·y_i+1 − x_i+1·y_i) / 2: positive turns clockwise on screen (y down). */
function shoelace(r: Vec[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}

function segments(sp: SubPath): Seg[] {
  const n = sp.nodes.length, out: Seg[] = [];
  const count = sp.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
    const p0 = { x: a.x, y: a.y }, c1 = { x: a.ox, y: a.oy }, c2 = { x: b.ix, y: b.iy }, p3 = { x: b.x, y: b.y };
    if (near(p0, p3) && near(c1, p0) && near(c2, p3)) continue; // zero length
    out.push({ p0, c1, c2, p3, line: near(c1, p0) && near(c2, p3) });
  }
  return out;
}

function startTangent(s: Seg): Vec {
  for (const q of [s.c1, s.c2, s.p3]) { const d = sub(q, s.p0); if (len(d) > 1e-7) return unit(d); }
  return { x: 1, y: 0 };
}
function endTangent(s: Seg): Vec {
  for (const q of [s.c2, s.c1, s.p0]) { const d = sub(s.p3, q); if (len(d) > 1e-7) return unit(d); }
  return { x: 1, y: 0 };
}

/** Signed curvature of a cubic at its end b0, with b1 / b2 the next control points (reversed for the far end). */
function curvatureAt(b0: Vec, b1: Vec, b2: Vec): number {
  const d1 = sub(b1, b0), l = len(d1);
  if (l < 1e-7) return 0;
  return ((2 / 3) * cross(d1, sub(b2, b1))) / (l * l * l);
}

/** One segment moved `d` to its left; null if it would turn inside out. */
function offsetSeg(s: Seg, d: number): Seg | null {
  const t0 = startTangent(s), t3 = endTangent(s);
  const p0 = add(s.p0, mul(leftN(t0), d)), p3 = add(s.p3, mul(leftN(t3), d));
  // Offset past its own length (inward on a short piece) a segment flips round: a swallowtail.
  const chord = sub(s.p3, s.p0), oc = sub(p3, p0);
  if (len(chord) > 1e-7 && chord.x * oc.x + chord.y * oc.y <= 0) return null;
  if (s.line) return { p0, c1: p0, c2: p3, p3, line: true };
  // The offset curve runs at the original's speed times (1 − d·κ): the handles scale by it.
  const k0 = curvatureAt(s.p0, s.c1, s.c2), k3 = -curvatureAt(s.p3, s.c2, s.c1);
  const f0 = 1 - d * k0, f3 = 1 - d * k3;
  if (f0 <= 0.05 || f3 <= 0.05) return null;
  const o = { p0, c1: add(p0, mul(sub(s.c1, s.p0), f0)), c2: add(p3, mul(sub(s.c2, s.p3), f3)), p3, line: false };
  // The control polygon must still go the same way round (no handle crossing over).
  const legs = (q: Seg) => [sub(q.c1, q.p0), sub(q.c2, q.c1), sub(q.p3, q.c2)];
  const a = legs(s), b = legs(o);
  for (let i = 0; i < 3; i++) if (len(a[i]) > 1e-6 && a[i].x * b[i].x + a[i].y * b[i].y < 0) return null;
  return o;
}

/** Where the line through a (direction u) meets the line through b (direction v). */
function meet(a: Vec, u: Vec, b: Vec, v: Vec): Vec | null {
  const den = cross(u, v);
  if (Math.abs(den) < 1e-9) return null;
  return add(a, mul(u, cross(sub(b, a), v) / den));
}

/** Offset one subpath by `d` to the left of its direction of travel. */
function offsetSubPath(sp: SubPath, d: number): SubPath | null {
  const segs = segments(sp);
  if (!segs.length) return null;
  const off: Seg[] = [];
  for (const s of segs) { const o = offsetSeg(s, d); if (!o) return null; off.push(o); }
  const m = off.length, nodes: Anchor[] = [];
  // Which node each segment starts and ends at, to check none of them got turned round by its neighbours' joins.
  const segStart: number[] = new Array(m).fill(-1), segEnd: number[] = new Array(m).fill(-1);
  if (!sp.closed) { nodes.push(anchor(off[0].p0.x, off[0].p0.y, off[0].p0.x, off[0].p0.y, off[0].c1.x, off[0].c1.y)); segStart[0] = 0; }
  // Node j sits between off[j-1] (coming in) and off[j] (going out).
  const from = sp.closed ? 0 : 1, to = sp.closed ? m : m;
  for (let j = from; j < to; j++) {
    const inc = off[(j - 1 + m) % m], out = off[j], orig = segs[j];
    const tin = endTangent(segs[(j - 1 + m) % m]), tout = startTangent(orig);
    const a = inc.p3, b = out.p0;
    const hIn = sub(inc.c2, inc.p3), hOut = sub(out.c1, out.p0);
    const smooth = Math.abs(cross(tin, tout)) < 1e-3 && tin.x * tout.x + tin.y * tout.y > 0;
    if (smooth || near(a, b)) {
      const p = mul(add(a, b), 0.5);
      nodes.push({ x: p.x, y: p.y, ix: p.x + hIn.x, iy: p.y + hIn.y, ox: p.x + hOut.x, oy: p.y + hOut.y, smooth: smooth && !(inc.line && out.line) });
      segEnd[(j - 1 + m) % m] = segStart[j] = nodes.length - 1;
      continue;
    }
    const corner = orig.p0, mpt = meet(a, tin, b, tout);
    if (mpt && len(sub(mpt, corner)) <= MITER_LIMIT * Math.abs(d) + 1e-9) {
      nodes.push({ x: mpt.x, y: mpt.y, ix: mpt.x + hIn.x, iy: mpt.y + hIn.y, ox: mpt.x + hOut.x, oy: mpt.y + hOut.y, smooth: false });
      segEnd[(j - 1 + m) % m] = segStart[j] = nodes.length - 1;
    } else {
      // Bevel: both offset ends, joined by a straight segment.
      nodes.push({ x: a.x, y: a.y, ix: a.x + hIn.x, iy: a.y + hIn.y, ox: a.x, oy: a.y, smooth: false });
      nodes.push({ x: b.x, y: b.y, ix: b.x, iy: b.y, ox: b.x + hOut.x, oy: b.y + hOut.y, smooth: false });
      segEnd[(j - 1 + m) % m] = nodes.length - 2; segStart[j] = nodes.length - 1;
    }
  }
  if (!sp.closed) { const last = off[m - 1]; nodes.push(anchor(last.p3.x, last.p3.y, last.c2.x, last.c2.y)); segEnd[m - 1] = nodes.length - 1; }
  for (let j = 0; j < m; j++) {
    const a = nodes[segStart[j]], b = nodes[segEnd[j]];
    if (!a || !b) return null;
    const was = sub(segs[j].p3, segs[j].p0), now = { x: b.x - a.x, y: b.y - a.y };
    if (len(was) > 1e-6 && was.x * now.x + was.y * now.y <= 0) return null;
  }
  return { closed: sp.closed, nodes };
}

function inside(p: Vec, ring: Vec[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

const areaOf = (p: PathData) => flattenPath(p, 0.1).reduce((s, r) => s + Math.abs(shoelace(r.pts)), 0);

/**
 * Offset a closed path by `distance` (positive grows the filled area), keeping its nodes. `polyArea` is the
 * area of the true (polygon) offset, to check against. Returns null when it can't: open subpaths, curves that
 * would loop, or a result whose area is off (it crossed itself).
 */
export function offsetPathStructural(d: PathData, distance: number, polyArea?: number): PathData | null {
  if (!d.length || d.some((sp) => !sp.closed || sp.nodes.length < 2)) return null;
  const rings = d.map((sp) => flattenPath([sp], 0.1)[0]?.pts ?? []);
  if (rings.some((r) => r.length < 3)) return null;
  const out: PathData = [];
  for (let i = 0; i < d.length; i++) {
    // Holes (inside an odd number of the other subpaths) grow the other way.
    let depth = 0;
    for (let j = 0; j < d.length; j++) if (j !== i && inside(rings[i][0], rings[j])) depth++;
    // Clockwise on screen: the left side is the inside, so growing means moving right.
    let left = shoelace(rings[i]) > 0 ? -distance : distance;
    if (depth % 2 === 1) left = -left;
    const o = offsetSubPath(d[i], left);
    if (!o) return null;
    out.push(o);
  }
  // The area must change about as much as the true offset's does. Mitred corners stick out past its round
  // ones by up to (miter limit)·d² each, which is allowed for.
  if (polyArea !== undefined) {
    const before = areaOf(d), got = areaOf(out);
    const corners = out.reduce((s, sp) => s + sp.nodes.filter((a) => !a.smooth).length, 0);
    const tol = 0.5 + polyArea * 0.002 + Math.abs(polyArea - before) * 0.1 + corners * distance * distance * MITER_LIMIT;
    if (!(Math.abs(got - polyArea) <= tol)) return null;
  }
  return out;
}
