// Path › Clean Up Path: take out the nodes a path doesn't need, the ones Shape Builder, booleans and imports leave
// behind. Each kind can be turned off:
//   • stray nodes: a subpath of one node, or one whose nodes all sit on the same spot (nothing to draw, nothing closed);
//   • stacked nodes: two or more nodes in a row on the same spot (a zero-length segment) become one, keeping the
//     first one's incoming handle and the last one's outgoing handle, so the curves on both sides stay as they were;
//   • spikes: the path runs straight out to a point and straight back along the same line (a hair with no area);
//     the tip goes, and a backtrack is folded until the path no longer doubles back on itself;
//   • nodes on straight lines: a node between two straight segments that carry on in the same direction;
//   • slivers: closed subpaths that enclose (almost) no area, below a threshold in px².
// Everything works on the path's own coordinates; nothing else about the path changes.
import type { Anchor, PathData, SubPath } from '@forge/drawing/model/types';
import type { Vec } from '@forge/drawing/math/matrix';
import { flattenPath, polygonArea } from '@forge/drawing/geometry/path';

export interface CleanupOptions {
  stray: boolean;
  duplicates: boolean;
  spikes: boolean;
  collinear: boolean;
  slivers: boolean;
  /** Subpaths enclosing less than this (px²) are slivers. */
  sliverArea: number;
  /** How close two nodes must be to count as one spot, and how far off a line a node may sit (px). */
  tolerance: number;
}
export const CLEANUP_DEFAULTS: CleanupOptions = { stray: true, duplicates: true, spikes: true, collinear: true, slivers: true, sliverArea: 2, tolerance: 0.05 };

export type CleanupKind = 'stray' | 'duplicates' | 'spikes' | 'collinear' | 'slivers';
export const CLEANUP_LABELS: Record<CleanupKind, string> = {
  stray: 'Stray nodes',
  duplicates: 'Stacked nodes',
  spikes: 'Spikes and backtracks',
  collinear: 'Nodes on straight lines',
  slivers: 'Slivers',
};
/** One node (or a whole sliver's nodes) taken out: where it was, in the path's own coordinates. */
export interface CleanupMark { kind: CleanupKind; at: Vec }
export interface CleanupResult { d: PathData; counts: Record<CleanupKind, number>; marks: CleanupMark[]; changed: boolean }

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const retracted = (a: Anchor, which: 'in' | 'out', tol: number) => (which === 'in' ? dist({ x: a.ix, y: a.iy }, a) : dist({ x: a.ox, y: a.oy }, a)) <= tol;
/** Distance of q from the line through a and b. */
function offLine(q: Vec, a: Vec, b: Vec): number {
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
  if (L < 1e-12) return dist(q, a);
  return Math.abs((q.x - a.x) * dy - (q.y - a.y) * dx) / L;
}
/** The segment a→b is straight: its handles are retracted or lie on the line between its ends. */
function straight(a: Anchor, b: Anchor, tol: number): boolean {
  const L = dist(a, b), t = Math.max(tol * 5, L * 0.03);
  const o = { x: a.ox, y: a.oy }, i = { x: b.ix, y: b.iy };
  const okO = retracted(a, 'out', tol) || offLine(o, a, b) <= t;
  const okI = retracted(b, 'in', tol) || offLine(i, a, b) <= t;
  return okO && okI;
}
const copy = (a: Anchor): Anchor => ({ ...a });
/** A segment that is straight drawn with retracted handles (so removing a node beside it can't bend anything). */
const flatOut = (a: Anchor): Anchor => ({ ...a, ox: a.x, oy: a.y });
const flatIn = (a: Anchor): Anchor => ({ ...a, ix: a.x, iy: a.y });

function cleanSub(sp: SubPath, o: CleanupOptions, counts: Record<CleanupKind, number>, marks: CleanupMark[]): SubPath | null {
  const tol = Math.max(1e-6, o.tolerance);
  let nodes = sp.nodes.map(copy);
  const closed = sp.closed;
  // Stray: nothing to draw.
  if (o.stray && (nodes.length < 2 || nodes.every((a) => dist(a, nodes[0]) <= tol && retracted(a, 'in', tol) && retracted(a, 'out', tol)))) {
    counts.stray += nodes.length;
    for (const a of nodes) marks.push({ kind: 'stray', at: { x: a.x, y: a.y } });
    return null;
  }
  // Repeat the passes until nothing changes (removing a spike can leave stacked nodes, and the reverse).
  for (let pass = 0; pass < 64; pass++) {
    let changed = false;
    const n = () => nodes.length;
    const at = (i: number) => nodes[((i % n()) + n()) % n()];
    // Stacked nodes: merge each run on one spot into its first node (the last one's outgoing handle carried over).
    if (o.duplicates && n() > 1) {
      let i = 0;
      while (n() > 1 && i < (closed ? n() : n() - 1)) {
        const j = (i + 1) % n(), a = nodes[i], b = nodes[j];
        // Only a segment with no length (its handles too): a tiny loop with handles is a real curve.
        if (dist(a, b) <= tol && retracted(a, 'out', tol * 4) && retracted(b, 'in', tol * 4)) {
          const merged: Anchor = { ...a, ox: b.ox - b.x + a.x, oy: b.oy - b.y + a.y, smooth: a.smooth && b.smooth };
          if (b.r && !a.r) { merged.r = b.r; merged.cs = b.cs; }
          // An open path keeps its end where it is.
          if (!closed && j === n() - 1) { merged.x = b.x; merged.y = b.y; merged.ix = a.ix - a.x + b.x; merged.iy = a.iy - a.y + b.y; merged.ox = b.ox; merged.oy = b.oy; }
          marks.push({ kind: 'duplicates', at: { x: b.x, y: b.y } });
          counts.duplicates++;
          nodes[i] = merged;
          nodes.splice(j, 1);
          if (j < i) i--;
          changed = true;
          continue;
        }
        i++;
      }
    }
    // Spikes: straight out and straight back (the tip goes).
    if (o.spikes && n() > 2) {
      for (let i = closed ? 0 : 1; i < (closed ? n() : n() - 1) && n() > 2; i++) {
        const A = at(i - 1), B = at(i), C = at(i + 1);
        if (B.r) continue;
        if (!straight(A, B, tol) || !straight(B, C, tol)) continue;
        const u = { x: B.x - A.x, y: B.y - A.y }, v = { x: C.x - B.x, y: C.y - B.y };
        const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y);
        if (lu <= tol || lv <= tol) continue;
        const cos = (u.x * v.x + u.y * v.y) / (lu * lv);
        // Turned right round (within about 3°) and C is back on the line A→B.
        if (cos > -0.9985 || offLine(C, A, B) > Math.max(tol * 4, Math.min(lu, lv) * 0.06)) continue;
        marks.push({ kind: 'spikes', at: { x: B.x, y: B.y } });
        counts.spikes++;
        const ia = ((i - 1) % n() + n()) % n(), ic = (i + 1) % n();
        nodes[ia] = flatOut(nodes[ia]); nodes[ic] = flatIn(nodes[ic]);
        nodes.splice(((i % n()) + n()) % n(), 1);
        changed = true;
        i--;
      }
    }
    // Nodes on straight lines: between two straight segments heading the same way.
    if (o.collinear && n() > (closed ? 3 : 2)) {
      for (let i = closed ? 0 : 1; i < (closed ? n() : n() - 1) && n() > (closed ? 3 : 2); i++) {
        const A = at(i - 1), B = at(i), C = at(i + 1);
        if (B.r) continue;
        if (!straight(A, B, tol) || !straight(B, C, tol)) continue;
        const u = { x: B.x - A.x, y: B.y - A.y }, v = { x: C.x - B.x, y: C.y - B.y };
        if (u.x * v.x + u.y * v.y <= 0) continue;
        const AC = dist(A, C);
        if (AC <= tol || offLine(B, A, C) > Math.max(tol, AC * 1e-3)) continue;
        marks.push({ kind: 'collinear', at: { x: B.x, y: B.y } });
        counts.collinear++;
        const ia = ((i - 1) % n() + n()) % n(), ic = (i + 1) % n();
        nodes[ia] = flatOut(nodes[ia]); nodes[ic] = flatIn(nodes[ic]);
        nodes.splice(((i % n()) + n()) % n(), 1);
        changed = true;
        i--;
      }
    }
    if (!changed) break;
  }
  // What's left may itself be stray (a spike that was the whole subpath).
  if (o.stray && (nodes.length < 2 || (closed && nodes.length < 3 && nodes.every((a) => retracted(a, 'in', tol) && retracted(a, 'out', tol))))) {
    counts.stray += nodes.length;
    for (const a of nodes) marks.push({ kind: 'stray', at: { x: a.x, y: a.y } });
    return null;
  }
  return { closed, nodes };
}

/** Clean one path's data (see the top of this file). */
export function cleanPathData(d: PathData, opts: Partial<CleanupOptions> = {}): CleanupResult {
  const o = { ...CLEANUP_DEFAULTS, ...opts };
  const counts: Record<CleanupKind, number> = { stray: 0, duplicates: 0, spikes: 0, collinear: 0, slivers: 0 };
  const marks: CleanupMark[] = [];
  const out: SubPath[] = [];
  for (const sp of d) {
    const c = cleanSub(sp, o, counts, marks);
    if (!c) continue;
    if (o.slivers && c.closed) {
      const flat = flattenPath([c], 0.1)[0];
      const area = flat && flat.pts.length >= 3 ? Math.abs(polygonArea(flat.pts)) : 0;
      if (area < Math.max(0, o.sliverArea)) {
        counts.slivers++;
        for (const a of c.nodes) marks.push({ kind: 'slivers', at: { x: a.x, y: a.y } });
        continue;
      }
    }
    out.push(c);
  }
  const changed = marks.length > 0;
  return { d: changed ? out : d, counts, marks, changed };
}
