import type { Rect, Vec } from '../math/matrix';
import type { Store } from '../model/store';
import { worldBounds } from '../geometry/compute';
import { SpatialIndex } from './spatial-index';

export interface SnapSettings { pixel: boolean; smart: boolean; guides: boolean; threshold: number }
export interface SnapLine { axis: 'x' | 'y'; pos: number; from: number; to: number }
export interface SnapDistance { x1: number; y1: number; x2: number; y2: number; value: number }
export interface SnapResult { dx: number; dy: number; lines: SnapLine[]; distances: SnapDistance[] }

interface Target { id: string; r: Rect }

/**
 * Smart snapping: aligns edges/centres to other objects, the artboard and guides
 * (Figma-style red guides with live distances), then falls back to the integer pixel grid.
 */
export class Snapper {
  settings: SnapSettings = { pixel: true, smart: true, guides: true, threshold: 6 };
  private index = new SpatialIndex<string>(256);
  private targets: Target[] = [];

  constructor(private store: Store) {}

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
    const d = this.store.doc;
    this.targets.push({ id: '__artboard', r: { x: 0, y: 0, w: d.width, h: d.height } });
  }

  private axisValues(axis: 'x' | 'y'): { v: number; t: Target | null }[] {
    const out: { v: number; t: Target | null }[] = [];
    if (this.settings.smart) for (const t of this.targets) {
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

  snapRect(r: Rect, zoom: number, bypass = false): SnapResult {
    const res: SnapResult = { dx: 0, dy: 0, lines: [], distances: [] };
    if (bypass) return res;
    const thr = this.settings.threshold / zoom;
    const bx = this.best([r.x, r.x + r.w / 2, r.x + r.w], 'x', thr);
    const by = this.best([r.y, r.y + r.h / 2, r.y + r.h], 'y', thr);
    if (bx) res.dx = bx.delta; else if (this.settings.pixel) res.dx = Math.round(r.x) - r.x;
    if (by) res.dy = by.delta; else if (this.settings.pixel) res.dy = Math.round(r.y) - r.y;
    const fr = { x: r.x + res.dx, y: r.y + res.dy, w: r.w, h: r.h };
    if (bx) res.lines.push(...this.linesAt('x', bx.v, fr));
    if (by) res.lines.push(...this.linesAt('y', by.v, fr));
    if (this.settings.smart) res.distances = this.distances(fr);
    return res;
  }

  snapPoint(p: Vec, zoom: number, bypass = false): { p: Vec; lines: SnapLine[] } {
    if (bypass) return { p, lines: [] };
    const thr = this.settings.threshold / zoom;
    const bx = this.best([p.x], 'x', thr), by = this.best([p.y], 'y', thr);
    const q = { x: bx ? bx.v : this.settings.pixel ? Math.round(p.x) : p.x, y: by ? by.v : this.settings.pixel ? Math.round(p.y) : p.y };
    const pr = { x: q.x, y: q.y, w: 0, h: 0 };
    const lines = [...(bx ? this.linesAt('x', bx.v, pr) : []), ...(by ? this.linesAt('y', by.v, pr) : [])];
    return { p: q, lines };
  }

  /** Candidate pivot snap points: corners, edge midpoints and centre of a box, plus guide intersections. */
  snapToPoints(p: Vec, pts: Vec[], zoom: number): Vec {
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

  /** Gap measurements to the nearest neighbours left/right/above/below (overlapping on the other axis). */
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
