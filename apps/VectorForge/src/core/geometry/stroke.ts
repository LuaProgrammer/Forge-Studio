// Stroke outlining, the way Inkscape's Stroke to Path works (src/helper/geom-pathstroke.cpp `Inkscape::outline` and
// src/path/path-outline.cpp), rebuilt here from how it behaves, not from its code:
//  • the dash pattern is applied first, so every dash becomes its own piece;
//  • each piece is outlined at half the stroke width on both sides, in the object's own coordinates (so a scaled
//    object's stroke scales the way it is drawn);
//  • corners get the stroke's join: miter (falling back to bevel past the miter limit, measured like SVG), round or
//    bevel; open ends get its cap: butt, round or square;
//  • the outline is cleaned up with a non-zero union, so overlaps and the inside of tight turns don't leave holes;
//  • Illustrator-style alignment: an inside / outside stroke on a closed shape is the doubled stroke cut to the inside
//    or the outside of the fill.
// Inkscape fits Bézier offsets; VectorForge's boolean engine works on flattened rings, so the result is flattened
// finely here and fitted back to curves by the caller (Pathfinder does the same).
import type { Vec } from '@forge/drawing/math/matrix';
import type { PathData, Style } from '@forge/drawing/model/types';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import { flattenPath } from '@forge/drawing/geometry/path';
import { applyLiveCorners } from '@forge/drawing/geometry/corners';

type Ring = Vec[];

/** Split an open or closed polyline into the dashes of `pattern` (lengths in the same units). */
export function dashPolyline(pts: Vec[], closed: boolean, pattern: number[], offset = 0): Vec[][] {
  const pat = pattern.filter((v) => v >= 0);
  const total = pat.reduce((a, b) => a + b, 0);
  if (!pat.length || total <= 1e-9) return [closed ? [...pts, pts[0]] : pts];
  const seq = pat.length % 2 ? [...pat, ...pat] : pat;
  const path = closed ? [...pts, pts[0]] : pts;
  const out: Vec[][] = [];
  // Where in the pattern the path starts.
  let k = 0, left = seq[0], on = true;
  let o = ((offset % total) + total) % total;
  while (o > 0) { if (o >= left) { o -= left; k = (k + 1) % seq.length; left = seq[k]; on = k % 2 === 0; } else { left -= o; o = 0; } }
  let cur: Vec[] = on ? [path[0]] : [];
  for (let i = 0; i + 1 < path.length; i++) {
    let a = path[i];
    const b = path[i + 1];
    let segLeft = Math.hypot(b.x - a.x, b.y - a.y);
    while (segLeft > 1e-12) {
      const step = Math.min(segLeft, left);
      const t = step / segLeft;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (on) cur.push(p);
      segLeft -= step; left -= step; a = p;
      if (left <= 1e-12) {
        if (on && cur.length > 1) out.push(cur);
        k = (k + 1) % seq.length; left = seq[k]; on = k % 2 === 0;
        cur = on ? [p] : [];
      }
    }
  }
  if (on && cur.length > 1) out.push(cur);
  return out;
}

const orient = (r: Ring): Ring => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y); return a < 0 ? [...r].reverse() : r; };

/** Arc points around c from angle a0 to a1 (the short way), radius r. */
function arc(c: Vec, r: number, a0: number, a1: number, maxStep: number): Vec[] {
  let d = a1 - a0;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const n = Math.max(1, Math.ceil(Math.abs(d) / maxStep));
  const out: Vec[] = [];
  for (let i = 0; i <= n; i++) { const a = a0 + (d * i) / n; out.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }); }
  return out;
}

/**
 * The outline of one polyline's stroke as overlapping pieces (one quad per segment, a join wedge on the outer side of
 * every turn, a cap at each open end), all wound the same way so a non-zero union merges them.
 */
function strokePieces(pts: Vec[], closed: boolean, hw: number, join: CanvasLineJoin, cap: CanvasLineCap, miterLimit: number, tol: number, isNode: (p: Vec) => boolean): Ring[] {
  // Drop repeated points.
  const p: Vec[] = [];
  for (const q of pts) if (!p.length || Math.hypot(q.x - p[p.length - 1].x, q.y - p[p.length - 1].y) > 1e-9) p.push(q);
  if (closed && p.length > 2 && Math.hypot(p[0].x - p[p.length - 1].x, p[0].y - p[p.length - 1].y) < 1e-9) p.pop();
  const out: Ring[] = [];
  // Round caps and joins are followed as closely as the path itself.
  const arcStep = Math.max(0.01, Math.min(0.5, 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tol / Math.max(hw, 1e-6))))));
  if (p.length === 1) {
    // A single point draws only with round or square caps (SVG).
    if (cap === 'round') out.push(arc(p[0], hw, 0, Math.PI, arcStep).concat(arc(p[0], hw, Math.PI, 2 * Math.PI, arcStep).slice(1)));
    else if (cap === 'square') out.push([{ x: p[0].x - hw, y: p[0].y - hw }, { x: p[0].x + hw, y: p[0].y - hw }, { x: p[0].x + hw, y: p[0].y + hw }, { x: p[0].x - hw, y: p[0].y + hw }]);
    return out;
  }
  const n = p.length, segs = closed ? n : n - 1;
  const dir = (i: number) => { const a = p[i % n], b = p[(i + 1) % n]; const L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / L, y: (b.y - a.y) / L }; };
  // Each quad reaches a hair past its ends (not past an open end), so a join's edges lie inside it instead of on top of
  // its edge: the union engine trips on edges that coincide exactly.
  const eps = hw * 2e-3 + 1e-7;
  for (let i = 0; i < segs; i++) {
    const d = dir(i), nx = -d.y * hw, ny = d.x * hw;
    const ea = closed || i > 0 ? eps : 0, eb = closed || i < segs - 1 ? eps : 0;
    const a = { x: p[i].x - d.x * ea, y: p[i].y - d.y * ea }, b = { x: p[(i + 1) % n].x + d.x * eb, y: p[(i + 1) % n].y + d.y * eb };
    out.push([{ x: a.x + nx, y: a.y + ny }, { x: b.x + nx, y: b.y + ny }, { x: b.x - nx, y: b.y - ny }, { x: a.x - nx, y: a.y - ny }]);
  }
  // Joins at every vertex between two segments.
  const joinAt = (i: number, d0: Vec, d1: Vec) => {
    const c = p[i], cross = d0.x * d1.y - d0.y * d1.x, dot = d0.x * d1.x + d0.y * d1.y;
    if (Math.abs(cross) < 1e-12 && dot > 0) return;
    // The outer side is left of the path for a right turn and right of it for a left turn.
    const s = cross > 0 ? -1 : 1;
    const e0 = { x: c.x - d0.y * hw * s, y: c.y + d0.x * hw * s }, e1 = { x: c.x - d1.y * hw * s, y: c.y + d1.x * hw * s };
    // Only the path's own nodes take the stroke's join; the bends of a flattened curve turn round, as the curve does.
    if (join === 'round' || !isNode(c)) { out.push([c, ...arc(c, hw, Math.atan2(e0.y - c.y, e0.x - c.x), Math.atan2(e1.y - c.y, e1.x - c.x), arcStep)]); return; }
    if (join === 'miter') {
      // SVG: the miter's length over the stroke width is 1 / sin(θ/2), θ the angle between the two segments.
      const theta = Math.PI - Math.acos(Math.max(-1, Math.min(1, dot)));
      const ratio = 1 / Math.max(1e-9, Math.sin(theta / 2));
      if (ratio <= miterLimit) {
        const bis = { x: e0.x + e1.x - 2 * c.x, y: e0.y + e1.y - 2 * c.y }, bl = Math.hypot(bis.x, bis.y) || 1;
        const tip = { x: c.x + (bis.x / bl) * hw * ratio, y: c.y + (bis.y / bl) * hw * ratio };
        out.push([c, e0, tip, e1]);
        return;
      }
    }
    out.push([c, e0, e1]);
  };
  for (let i = 1; i < (closed ? n + 1 : n - 1); i++) joinAt(i % n, dir(i - 1), dir(i % n));
  if (!closed) {
    const capAt = (c0: Vec, d: Vec) => {
      // d points out of the path; the cap starts a hair inside the quad (see eps above).
      const c = { x: c0.x - d.x * eps, y: c0.y - d.y * eps }, ext = hw + eps;
      const nx = -d.y * hw, ny = d.x * hw;
      if (cap === 'square') out.push([{ x: c.x + nx, y: c.y + ny }, { x: c.x + nx + d.x * ext, y: c.y + ny + d.y * ext }, { x: c.x - nx + d.x * ext, y: c.y - ny + d.y * ext }, { x: c.x - nx, y: c.y - ny }]);
      else if (cap === 'round') {
        // Half a disc around the true end, plus the hair of quad back to where the cap starts.
        const a = Math.atan2(ny, nx);
        out.push([{ x: c.x + nx, y: c.y + ny }, ...arc(c0, hw, a, a - Math.PI / 2, arcStep), ...arc(c0, hw, a - Math.PI / 2, a - Math.PI, arcStep).slice(1), { x: c.x - nx, y: c.y - ny }]);
      }
    };
    const d0 = dir(0), dz = dir(n - 2);
    capAt(p[0], { x: -d0.x, y: -d0.y });
    capAt(p[n - 1], dz);
  }
  return out.filter((r) => r.length >= 3).map(orient);
}

/**
 * The area a stroke paints, in the path's own coordinates, as rings (non-zero cleaned). `tol` is the flattening
 * tolerance in the same units.
 */
export function strokeOutline(d: PathData, style: Pick<Style, 'strokeWidth' | 'lineJoin' | 'lineCap' | 'miterLimit' | 'dash' | 'strokeAlign' | 'fillRule'>, tol: number): RingSet {
  const geo = applyLiveCorners(d);
  const allClosed = geo.length > 0 && geo.every((sp) => sp.closed);
  const align = allClosed ? style.strokeAlign ?? 'center' : 'center';
  const w = style.strokeWidth * (align === 'center' ? 1 : 2);
  if (w <= 0) return [];
  const runs: { pts: Vec[]; closed: boolean }[] = [];
  for (const ring of flattenPath(geo, tol)) {
    if (style.dash?.length && style.dash.some((v) => v > 0)) runs.push(...dashPolyline(ring.pts, ring.closed, style.dash).map((r) => ({ pts: r, closed: false })));
    else runs.push({ pts: ring.pts, closed: ring.closed });
  }
  if (!runs.length) return [];
  // Pieces that follow SVG's joins, miter limit and caps, merged. (i_overlay's stroker, used before, let miters run
  // past the limit and cut round corners into coarse facets, so outlines did not match what is drawn.)
  const pieces: Ring[] = [];
  const key = (p: Vec) => `${Math.round(p.x / (tol * 0.01))},${Math.round(p.y / (tol * 0.01))}`;
  const nodes = new Set(geo.flatMap((sp) => sp.nodes.map(key)));
  for (const r of runs) for (const piece of strokePieces(r.pts, r.closed, w / 2, style.lineJoin ?? 'miter', style.lineCap ?? 'butt', style.miterLimit || 4, tol, (p) => nodes.has(key(p)))) pieces.push(piece);
  if (!pieces.length) return [];
  let band: RingSet = engine().normalize(pieces, 0);
  if (align !== 'center') {
    const fill = flattenPath(geo, tol).map((r) => r.pts);
    band = engine().boolean(align === 'inside' ? 'intersect' : 'subtract', band, 0, fill, style.fillRule === 'evenodd' ? 1 : 0);
  }
  return band;
}
