import { apply, type Rect, type Vec } from '../math/matrix';
import type { Store } from '../model/store';
import { nodeGeometry, worldBounds } from '../geometry/compute';
import { SpatialIndex } from './spatial-index';

export interface SnapSettings {
  /** The magnet: snapping on or off as a whole. */
  enabled: boolean;
  /** Alignment guides: edges and centers of other objects (Illustrator's smart guides). */
  smart: boolean;
  /** Snap to Point: anchor points of other objects. */
  point: boolean;
  /** Equal spacing between neighbors, and the gap labels while moving. */
  spacing: boolean;
  /** Ruler guides (also shows them). */
  guides: boolean;
  /** Edges and center of the artboard. */
  artboard: boolean;
  /** Document grid (gridSize px). */
  grid: boolean;
  gridSize: number;
  /** Whole pixels when nothing else snaps. */
  pixel: boolean;
  /** Screen pixels. */
  threshold: number;
}
export const SNAP_DEFAULTS: SnapSettings = { enabled: true, smart: true, point: true, spacing: true, guides: true, artboard: true, grid: false, gridSize: 10, pixel: true, threshold: 6 };
export interface SnapLine { axis: 'x' | 'y'; pos: number; from: number; to: number }
export interface SnapDistance { x1: number; y1: number; x2: number; y2: number; value: number }
export interface SnapResult { dx: number; dy: number; lines: SnapLine[]; distances: SnapDistance[] }

interface Target { id: string; r: Rect }

/**
 * Snapping (Illustrator's system behind Inkscape's magnet): alignment guides to other objects' edges and centers,
 * anchor points, equal spacing, ruler guides, the artboard, the grid, then whole pixels. Alt bypasses all of it.
 */
export class Snapper {
  settings: SnapSettings = { ...SNAP_DEFAULTS };
  private index = new SpatialIndex<string>(256);
  private targets: Target[] = [];
  private points: Vec[] = [];

  constructor(private store: Store) {}

  /** Whole-pixel rounding is on (and snapping is on at all). */
  get pixelOn() { return this.settings.enabled && this.settings.pixel; }

  /** Collect snap targets in (or near) the visible region, excluding moving nodes. */
  prepare(exclude: string[], view: Rect) {
    const ex = new Set(exclude);
    for (const id of exclude) for (const d of this.store.descendants(id)) ex.add(d);
    this.index.clear();
    const s = this.store;
    for (const id of s.orderedIds()) {
      const n = s.get(id)!;
      if (ex.has(id) || n.type === 'layer' || !s.isVisible(id)) continue;
      const parent = n.parent ? s.get(n.parent) : null;
      if (parent && (parent.type === 'boolean' || parent.type === 'radial')) continue;
      if (exclude.some((e) => s.isAncestor(id, e))) continue; // ancestors of moving nodes move with them
      const r = worldBounds(s, id);
      if (r) this.index.insert(id, r);
    }
    const pad = Math.max(view.w, view.h);
    this.targets = [...this.index.query({ x: view.x - pad, y: view.y - pad, w: view.w + pad * 2, h: view.h + pad * 2 })].map(([id, r]) => ({ id, r }));
    // Anchor points of leaf shapes in view (Snap to Point).
    this.points = [];
    if (this.settings.point) {
      for (const t of this.targets) {
        const n = s.get(t.id);
        if (!n || n.type === 'group' || n.type === 'layer' || n.type === 'text') continue;
        const m = s.worldMatrix(t.id);
        if (n.type === 'image') { const b = { x: 0, y: 0, w: n.w, h: n.h }; for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) this.points.push(apply(m, { x: b.w * u, y: b.h * v })); continue; }
        const geo = nodeGeometry(s, t.id);
        if (!geo) continue;
        for (const sp of geo) for (const a of sp.nodes) this.points.push(apply(m, a));
        if (this.points.length > 6000) break;
      }
    }
    if (this.settings.artboard) {
      const d = this.store.doc;
      this.targets.push({ id: '__artboard', r: { x: 0, y: 0, w: d.width, h: d.height } });
    }
  }

  private axisValues(axis: 'x' | 'y'): { v: number; t: Target | null }[] {
    const out: { v: number; t: Target | null }[] = [];
    for (const t of this.targets) {
      if (!this.settings.smart && t.id !== '__artboard') continue;
      const a = axis === 'x' ? t.r.x : t.r.y, len = axis === 'x' ? t.r.w : t.r.h;
      out.push({ v: a, t }, { v: a + len / 2, t }, { v: a + len, t });
    }
    if (this.settings.guides) for (const g of this.store.doc.guides) if (g.axis === axis) out.push({ v: g.pos, t: null });
    return out;
  }

  private best(values: number[], axis: 'x' | 'y', thr: number) {
    let best: { delta: number; v: number } | null = null;
    for (const c of this.axisValues(axis)) for (const v of values) {
      const delta = c.v - v;
      if (Math.abs(delta) <= thr && (!best || Math.abs(delta) < Math.abs(best.delta) - 1e-9)) best = { delta, v: c.v };
    }
    return best;
  }

  /** Nearest anchor to any of the given points (2D, within thr). */
  private nearestPoint(ps: Vec[], thr: number): { from: Vec; to: Vec } | null {
    if (!this.settings.point) return null;
    let best: { from: Vec; to: Vec } | null = null, bd = thr;
    for (const q of this.points) for (const p of ps) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bd) { bd = d; best = { from: p, to: q }; } }
    return best;
  }

  /** The document grid (rectangular or isometric). */
  private get grid() { return this.store.doc.grid ?? { type: 'rect' as const, spacing: this.settings.gridSize, show: false }; }

  /** Nearest grid point (both axes); for the isometric grid, the nearest lattice point. */
  gridPoint(p: Vec): Vec {
    const g = this.grid, s = g.spacing;
    if (g.type === 'rect') return { x: Math.round(p.x / s) * s, y: Math.round(p.y / s) * s };
    const cw = s * Math.cos(Math.PI / 6);
    // Lattice: a = (0, s), b = (cw, s/2).
    const j0 = Math.round(p.x / cw);
    let best = p, bd = Infinity;
    for (const j of [j0 - 1, j0, j0 + 1]) {
      const i = Math.round((p.y - (s / 2) * j) / s);
      for (const ii of [i - 1, i, i + 1]) { const q = { x: j * cw, y: ii * s + (s / 2) * j }, dd = Math.hypot(q.x - p.x, q.y - p.y); if (dd < bd) { bd = dd; best = q; } }
    }
    return best;
  }

  /** Whole pixels (the grid is handled as points, see gridPoint). */
  private fallback(v: number) {
    if (this.settings.pixel) return Math.round(v);
    return v;
  }

  /** Equal spacing: center the box between its nearest neighbors on one axis. */
  private between(r: Rect, axis: 'x' | 'y', thr: number): number | null {
    if (!this.settings.spacing) return null;
    let lo: Target | null = null, hi: Target | null = null;
    for (const t of this.targets) {
      if (t.id === '__artboard') continue;
      const overlap = axis === 'x' ? t.r.y < r.y + r.h && r.y < t.r.y + t.r.h : t.r.x < r.x + r.w && r.x < t.r.x + t.r.w;
      if (!overlap) continue;
      const tEnd = axis === 'x' ? t.r.x + t.r.w : t.r.y + t.r.h, tStart = axis === 'x' ? t.r.x : t.r.y;
      const rStart = axis === 'x' ? r.x : r.y, rEnd = axis === 'x' ? r.x + r.w : r.y + r.h;
      if (tEnd <= rStart + thr && (!lo || tEnd > (axis === 'x' ? lo.r.x + lo.r.w : lo.r.y + lo.r.h))) lo = t;
      if (tStart >= rEnd - thr && (!hi || tStart < (axis === 'x' ? hi.r.x : hi.r.y))) hi = t;
    }
    if (!lo || !hi) return null;
    const a = axis === 'x' ? lo.r.x + lo.r.w : lo.r.y + lo.r.h, b = axis === 'x' ? hi.r.x : hi.r.y, len = axis === 'x' ? r.w : r.h;
    const want = (a + b - len) / 2, cur = axis === 'x' ? r.x : r.y;
    return want - a > 0 && Math.abs(want - cur) <= thr ? want - cur : null;
  }

  snapRect(r: Rect, zoom: number, bypass = false): SnapResult {
    const res: SnapResult = { dx: 0, dy: 0, lines: [], distances: [] };
    if (bypass || !this.settings.enabled) return res;
    const thr = this.settings.threshold / zoom;
    const refs = [0, 0.5, 1].flatMap((u) => [0, 0.5, 1].map((v) => ({ x: r.x + r.w * u, y: r.y + r.h * v })));
    const pt = this.nearestPoint(refs, thr);
    if (pt) {
      res.dx = pt.to.x - pt.from.x; res.dy = pt.to.y - pt.from.y;
      const fr = { x: r.x + res.dx, y: r.y + res.dy, w: r.w, h: r.h };
      res.lines.push({ axis: 'x', pos: pt.to.x, from: Math.min(fr.y, pt.to.y), to: Math.max(fr.y + fr.h, pt.to.y) }, { axis: 'y', pos: pt.to.y, from: Math.min(fr.x, pt.to.x), to: Math.max(fr.x + fr.w, pt.to.x) });
      if (this.settings.spacing) res.distances = this.distances(fr);
      return res;
    }
    if (this.settings.grid && this.grid.spacing > 0) {
      // Snap the nearest corner/center of the box to the grid.
      let bestG: { dx: number; dy: number; d: number } | null = null;
      for (const q of refs) { const g = this.gridPoint(q), d = Math.hypot(g.x - q.x, g.y - q.y); if (d <= Math.max(thr, this.grid.spacing / 2) && (!bestG || d < bestG.d)) bestG = { dx: g.x - q.x, dy: g.y - q.y, d }; }
      if (bestG) { res.dx = bestG.dx; res.dy = bestG.dy; if (this.settings.spacing) res.distances = this.distances({ x: r.x + res.dx, y: r.y + res.dy, w: r.w, h: r.h }); return res; }
    }
    const bx = this.best([r.x, r.x + r.w / 2, r.x + r.w], 'x', thr);
    const by = this.best([r.y, r.y + r.h / 2, r.y + r.h], 'y', thr);
    const ex = bx ? null : this.between(r, 'x', thr), ey = by ? null : this.between(r, 'y', thr);
    res.dx = bx ? bx.delta : ex ?? this.fallback(r.x) - r.x;
    res.dy = by ? by.delta : ey ?? this.fallback(r.y) - r.y;
    const fr = { x: r.x + res.dx, y: r.y + res.dy, w: r.w, h: r.h };
    if (bx) res.lines.push(...this.linesAt('x', bx.v, fr));
    if (by) res.lines.push(...this.linesAt('y', by.v, fr));
    if (this.settings.spacing) res.distances = this.distances(fr);
    return res;
  }

  snapPoint(p: Vec, zoom: number, bypass = false): { p: Vec; lines: SnapLine[] } {
    if (bypass || !this.settings.enabled) return { p, lines: [] };
    const thr = this.settings.threshold / zoom;
    const pt = this.nearestPoint([p], thr);
    if (pt) return { p: pt.to, lines: [{ axis: 'x', pos: pt.to.x, from: pt.to.y - 8 / zoom, to: pt.to.y + 8 / zoom }, { axis: 'y', pos: pt.to.y, from: pt.to.x - 8 / zoom, to: pt.to.x + 8 / zoom }] };
    const bx = this.best([p.x], 'x', thr), by = this.best([p.y], 'y', thr);
    if (!bx && !by && this.settings.grid && this.grid.spacing > 0) return { p: this.gridPoint(p), lines: [] };
    const q = { x: bx ? bx.v : this.fallback(p.x), y: by ? by.v : this.fallback(p.y) };
    const pr = { x: q.x, y: q.y, w: 0, h: 0 };
    const lines = [...(bx ? this.linesAt('x', bx.v, pr) : []), ...(by ? this.linesAt('y', by.v, pr) : [])];
    return { p: q, lines };
  }

  /** Candidate pivot snap points: corners, edge midpoints and center of a box, plus guide intersections. */
  snapToPoints(p: Vec, pts: Vec[], zoom: number): Vec {
    if (!this.settings.enabled) return p;
    const thr = (this.settings.threshold * 1.5) / zoom;
    let best: Vec | null = null, bd = thr;
    for (const q of pts) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bd) { bd = d; best = q; } }
    if (best) return best;
    return this.snapPoint(p, zoom).p;
  }

  private linesAt(axis: 'x' | 'y', v: number, r: Rect): SnapLine[] {
    let from = axis === 'x' ? r.y : r.x, to = axis === 'x' ? r.y + r.h : r.x + r.w;
    let hit = false;
    for (const t of this.targets) {
      const vals = axis === 'x' ? [t.r.x, t.r.x + t.r.w / 2, t.r.x + t.r.w] : [t.r.y, t.r.y + t.r.h / 2, t.r.y + t.r.h];
      if (!vals.some((x) => Math.abs(x - v) < 1e-6)) continue;
      hit = true;
      from = Math.min(from, axis === 'x' ? t.r.y : t.r.x);
      to = Math.max(to, axis === 'x' ? t.r.y + t.r.h : t.r.x + t.r.w);
    }
    if (!hit) { from = -1e5; to = 1e5; } // guide: draw full length
    return [{ axis, pos: v, from, to }];
  }

  /** Gap measurements to the nearest neighbors left/right/above/below (overlapping on the other axis). */
  private distances(r: Rect): SnapDistance[] {
    const out: SnapDistance[] = [];
    let left: Target | null = null, right: Target | null = null, up: Target | null = null, down: Target | null = null;
    for (const t of this.targets) {
      if (t.id === '__artboard') continue;
      const oy = t.r.y < r.y + r.h && r.y < t.r.y + t.r.h;
      const ox = t.r.x < r.x + r.w && r.x < t.r.x + t.r.w;
      if (oy && t.r.x + t.r.w <= r.x && (!left || t.r.x + t.r.w > left.r.x + left.r.w)) left = t;
      if (oy && t.r.x >= r.x + r.w && (!right || t.r.x < right.r.x)) right = t;
      if (ox && t.r.y + t.r.h <= r.y && (!up || t.r.y + t.r.h > up.r.y + up.r.h)) up = t;
      if (ox && t.r.y >= r.y + r.h && (!down || t.r.y < down.r.y)) down = t;
    }
    const midY = (t: Target) => (Math.max(r.y, t.r.y) + Math.min(r.y + r.h, t.r.y + t.r.h)) / 2;
    const midX = (t: Target) => (Math.max(r.x, t.r.x) + Math.min(r.x + r.w, t.r.x + t.r.w)) / 2;
    if (left) out.push({ x1: left.r.x + left.r.w, y1: midY(left), x2: r.x, y2: midY(left), value: r.x - (left.r.x + left.r.w) });
    if (right) out.push({ x1: r.x + r.w, y1: midY(right), x2: right.r.x, y2: midY(right), value: right.r.x - (r.x + r.w) });
    if (up) out.push({ x1: midX(up), y1: up.r.y + up.r.h, x2: midX(up), y2: r.y, value: r.y - (up.r.y + up.r.h) });
    if (down) out.push({ x1: midX(down), y1: r.y + r.h, x2: midX(down), y2: down.r.y, value: down.r.y - (r.y + r.h) });
    return out.filter((d) => d.value > 0.01 && d.value < 2000);
  }
}
