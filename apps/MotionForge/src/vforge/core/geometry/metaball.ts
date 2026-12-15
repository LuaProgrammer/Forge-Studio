// Copied from VectorForge (src/core/geometry/metaball.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Metaball: shapes that melt into each other where they come close, like drops of liquid. Made for a group (Path
// Effects › Metaball on a group): every shape in it is a "body", and the result is one outline.
//
// Not the usual two-offsets trick (outset by n, inset by n): that offsets the whole union twice, which gets slow and
// unstable exactly when shapes nearly touch, and it also rounds every inner corner of every shape. Here each body's
// signed distance is sampled on a grid round it and the bodies are joined with a smooth minimum (cubic smin):
//   f = min(a, b) − h³·k/6,  h = max(k − |a − b|, 0) / k
// so the result only differs from the plain union where two bodies are within reach of each other, and each body
// keeps its exact outline everywhere else (the union with the bodies themselves puts corners and curves back). The
// cost depends on the size of the grid, not on how close the shapes are.
import type { Vec } from '../math/matrix';
import { engine, type RingSet } from './boolean';

export type MetaballQuality = 'draft' | 'normal' | 'fine';
/** How bodies melt: `liquid` (cubic smooth minimum: organic necks that thin out as shapes part) or `round` (circular
 *  smooth minimum: fillets that are circular arcs, the look of the outset-then-inset trick, fuller necks). */
export type MetaballStyle = 'liquid' | 'round';
/** Grid points along the longer side of the art, per quality. */
const GRID: Record<MetaballQuality, number> = { draft: 140, normal: 260, fine: 480 };
/** Most grid points ever sampled (keeps a huge scene with a tiny blend from stalling). */
const MAX_CELLS = 1_600_000;

interface Body { edges: Float64Array; x0: number; y0: number; x1: number; y1: number }

function prepare(rings: RingSet, simplify: number): Body | null {
  const e = engine();
  const rs = rings.map((r) => (r.length > 8 && simplify > 0 ? e.simplify(r, simplify) : r)).filter((r) => r.length >= 3);
  let count = 0;
  for (const r of rs) count += r.length;
  if (!count) return null;
  const edges = new Float64Array(count * 4);
  let i = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rs) for (let j = 0; j < r.length; j++) {
    const a = r[j], b = r[(j + 1) % r.length];
    edges[i++] = a.x; edges[i++] = a.y; edges[i++] = b.x; edges[i++] = b.y;
    if (a.x < x0) x0 = a.x; if (a.x > x1) x1 = a.x; if (a.y < y0) y0 = a.y; if (a.y > y1) y1 = a.y;
  }
  return { edges, x0, y0, x1, y1 };
}

/** Signed distance from (px, py) to a body: negative inside (even-odd, as the normalized rings are). */
function signedDistance(b: Body, px: number, py: number): number {
  const E = b.edges;
  let best = Infinity, inside = false;
  for (let i = 0; i < E.length; i += 4) {
    const ax = E[i], ay = E[i + 1], bx = E[i + 2], by = E[i + 3];
    const dx = bx - ax, dy = by - ay, wx = px - ax, wy = py - ay;
    const L = dx * dx + dy * dy;
    let t = L > 0 ? (wx * dx + wy * dy) / L : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = wx - dx * t, ey = wy - dy * t, d = ex * ex + ey * ey;
    if (d < best) best = d;
    if ((ay > py) !== (by > py) && px < ax + ((py - ay) / (by - ay)) * dx) inside = !inside;
  }
  const d = Math.sqrt(best);
  return inside ? -d : d;
}

/**
 * The blended outline of `bodies` (each a normalized ring set, all in one space), as an even-odd ring set.
 * `blend`: the widest gap (in that space's units) across which two bodies still join; 0 is the plain union.
 */
export function metaballRings(bodies: RingSet[], blend: number, quality: MetaballQuality = 'normal', style: MetaballStyle = 'liquid'): RingSet {
  const e = engine();
  const live = bodies.filter((b) => b.length);
  if (!live.length) return [];
  let union = live[0];
  for (let i = 1; i < live.length; i++) union = e.boolean('union', union, 1, live[i], 1);
  if (live.length < 2 || !(blend > 0)) return union;

  // Both smooth minimums lower the field the most (by `drop`) where two distances are equal, so two bodies a gap g
  // apart join when g/2 < drop: drop = blend / 2 makes `blend` the widest gap that joins.
  //   liquid (cubic):     min − s³·k/6,                     drop = k/6
  //   round (circular):   min − k/2·(1 + s − √(1 − s(s−2))),  drop = k/2·(2 − √2)
  // with s = max(k − |a − b|, 0) / k.
  const round = style === 'round';
  const k = round ? blend / (2 - Math.SQRT2) : blend * 3, drop = blend / 2;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of live) for (const ring of r) for (const p of ring) {
    if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
  }
  const span = Math.max(x1 - x0, y1 - y0, 1e-6);
  // Cell size: from the quality, fine enough to show the bridges (a few cells across the blend), within the budget.
  let h = Math.min(span / GRID[quality], blend / 3);
  const padW = (x1 - x0) + 2 * (blend + 2 * h), padH = (y1 - y0) + 2 * (blend + 2 * h);
  if ((padW / h) * (padH / h) > MAX_CELLS) h = Math.sqrt((padW * padH) / MAX_CELLS);
  h = Math.max(h, span * 1e-5);
  const pad = blend + 2 * h;
  const ox = x0 - pad, oy = y0 - pad;
  const gw = Math.ceil((x1 - x0 + 2 * pad) / h) + 1, gh = Math.ceil((y1 - y0 + 2 * pad) / h) + 1;

  // Only points this close to a body can change the outcome: within `drop` of the nearest body for the sign to flip,
  // and within k of that for this body to take part in the blend.
  const reach = drop + k + h, reach2 = reach * reach;
  // The distance only has to be good to a fraction of a cell: fewer edges, same picture.
  const prepared = live.map((r) => prepare(r, h * 0.15)).filter((b): b is Body => !!b);
  if (e.metaballOutline) {
    // The Rust engine samples and outlines the same field.
    const buf = new Float64Array(prepared.reduce((n, b) => n + 1 + b.edges.length, 0));
    let i = 0;
    for (const b of prepared) { buf[i++] = b.edges.length / 4; buf.set(b.edges, i); i += b.edges.length; }
    const c = e.metaballOutline(buf, Float64Array.of(ox, oy, h, gw, gh, k, reach, round ? 1 : 0));
    return c.length ? e.boolean('union', c, 1, union, 1) : union;
  }
  const BIG = 1e30;
  const fieldAt = (px: number, py: number): number => {
    let f = BIG;
    for (const b of prepared) {
      const dx = px < b.x0 ? b.x0 - px : px > b.x1 ? px - b.x1 : 0, dy = py < b.y0 ? b.y0 - py : py > b.y1 ? py - b.y1 : 0;
      if (dx * dx + dy * dy > reach2) continue;
      const d = signedDistance(b, px, py);
      const diff = f > d ? f - d : d - f, m = f < d ? f : d;
      if (diff >= k) { f = m; continue; }
      const s = (k - diff) / k;
      f = round ? m - k * 0.5 * (1 + s - Math.sqrt(1 - s * (s - 2))) : m - s * s * s * (k / 6);
    }
    return f;
  };

  // Coarse to fine: the field changes no faster than the distance (|∇f| ≤ 1 for the cubic, a little more for the
  // circular one, hence its wider margin), so a coarse cell whose corners are all
  // further from zero than half its diagonal has one sign throughout and needs no fine samples. Only the band round
  // the outline is sampled finely.
  const C = 4, cw = Math.ceil((gw - 1) / C) + 1, ch = Math.ceil((gh - 1) / C) + 1;
  const Fc = new Float64Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) Fc[cy * cw + cx] = fieldAt(ox + cx * C * h, oy + cy * C * h);
  const F = new Float64Array(gw * gh).fill(NaN);
  const safe = C * h * 0.85 * (round ? 1.45 : 1);
  const uniform = new Int8Array((cw - 1) * (ch - 1));
  for (let cy = 0; cy < ch - 1; cy++) for (let cx = 0; cx < cw - 1; cx++) {
    const a = Fc[cy * cw + cx], b = Fc[cy * cw + cx + 1], c = Fc[(cy + 1) * cw + cx], d = Fc[(cy + 1) * cw + cx + 1];
    if (a > safe && b > safe && c > safe && d > safe) { uniform[cy * (cw - 1) + cx] = 1; continue; }
    if (a < -safe && b < -safe && c < -safe && d < -safe) { uniform[cy * (cw - 1) + cx] = -1; continue; }
    const gx1 = Math.min(gw - 1, (cx + 1) * C), gy1 = Math.min(gh - 1, (cy + 1) * C);
    for (let gy = cy * C; gy <= gy1; gy++) for (let gx = cx * C; gx <= gx1; gx++) {
      const i = gy * gw + gx;
      if (Number.isNaN(F[i])) F[i] = fieldAt(ox + gx * h, oy + gy * h);
    }
  }
  for (let cy = 0; cy < ch - 1; cy++) for (let cx = 0; cx < cw - 1; cx++) {
    const u = uniform[cy * (cw - 1) + cx];
    if (!u) continue;
    const gx1 = Math.min(gw - 1, (cx + 1) * C), gy1 = Math.min(gh - 1, (cy + 1) * C);
    for (let gy = cy * C; gy <= gy1; gy++) for (let gx = cx * C; gx <= gx1; gx++) {
      const i = gy * gw + gx;
      if (Number.isNaN(F[i])) F[i] = u * safe;
    }
  }
  // Grid points past the last coarse row / column (none when the sizes divide evenly) are outside the art.
  for (let i = 0; i < F.length; i++) if (Number.isNaN(F[i])) F[i] = safe;

  const contour = marchingSquares(F, gw, gh, ox, oy, h);
  if (!contour.length) return union;
  return e.boolean('union', contour, 1, union, 1);
}

/**
 * Closed outlines of `F < 0` (marching squares, edges placed by linear interpolation). The border of the grid is
 * outside, so every outline closes. Saddles are settled by the cell's center value.
 */
export function marchingSquares(F: Float64Array, gw: number, gh: number, ox: number, oy: number, h: number): RingSet {
  // Edge ids: horizontal edge from (x, y) to (x + 1, y) is 2·(y·gw + x), vertical edge from (x, y) to (x, y + 1) is +1.
  const pos = new Map<number, Vec>();
  const adj = new Map<number, number[]>();
  const point = (id: number): void => {
    if (pos.has(id)) return;
    const c = id >> 1, x = c % gw, y = (c - x) / gw;
    const a = F[c], b = id & 1 ? F[c + gw] : F[c + 1];
    const t = a / (a - b);
    pos.set(id, id & 1 ? { x: ox + x * h, y: oy + (y + t) * h } : { x: ox + (x + t) * h, y: oy + y * h });
  };
  const link = (p: number, q: number) => {
    point(p); point(q);
    const lp = adj.get(p); if (lp) lp.push(q); else adj.set(p, [q]);
    const lq = adj.get(q); if (lq) lq.push(p); else adj.set(q, [p]);
  };
  for (let y = 0; y < gh - 1; y++) for (let x = 0; x < gw - 1; x++) {
    const i = y * gw + x;
    const va = F[i], vb = F[i + 1], vc = F[i + gw + 1], vd = F[i + gw];
    const c = (va < 0 ? 1 : 0) | (vb < 0 ? 2 : 0) | (vc < 0 ? 4 : 0) | (vd < 0 ? 8 : 0);
    if (c === 0 || c === 15) continue;
    const T = i * 2, B = (i + gw) * 2, L = i * 2 + 1, R = (i + 1) * 2 + 1;
    switch (c) {
      case 1: case 14: link(L, T); break;
      case 2: case 13: link(T, R); break;
      case 3: case 12: link(L, R); break;
      case 4: case 11: link(R, B); break;
      case 6: case 9: link(T, B); break;
      case 7: case 8: link(L, B); break;
      case 5: if ((va + vb + vc + vd) / 4 < 0) { link(T, R); link(B, L); } else { link(L, T); link(R, B); } break;
      case 10: if ((va + vb + vc + vd) / 4 < 0) { link(L, T); link(R, B); } else { link(T, R); link(B, L); } break;
    }
  }
  const rings: RingSet = [];
  const seen = new Set<number>();
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const ring: Vec[] = [];
    let prev = -1, cur = start;
    while (!seen.has(cur)) {
      seen.add(cur);
      ring.push(pos.get(cur)!);
      const nb = adj.get(cur)!;
      const next = nb[0] !== prev ? nb[0] : nb[1];
      if (next === undefined) break;
      prev = cur; cur = next;
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}
