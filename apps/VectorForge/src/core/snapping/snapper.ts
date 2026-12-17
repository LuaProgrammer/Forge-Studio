import { apply, type Rect, type Vec } from '@forge/drawing/math/matrix';
import type { Store } from '@forge/drawing/model/store';
import { nodeGeometry, worldBounds } from '@forge/drawing/geometry/compute';
import { flattenPath } from '@forge/drawing/geometry/path';
import { SpatialIndex } from './spatial-index';
import { gridAxis, gridSnap } from '@forge/drawing/grid';
import { shownGrid } from '../docgrid';
import { allArtboards } from '../artboards';
import { liveSpiral } from '@forge/drawing/geometry/spiral';
import { liveShape } from '@forge/drawing/geometry/shapes';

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
  /** The document grid, while it is shown. */
  grid: boolean;
  /** Points always land on the nearest crossing; false: only within the snap distance, on crossings and then lines. */
  gridAlways: boolean;
  /** Whole pixels when nothing else snaps. */
  pixel: boolean;
  /** Screen pixels. */
  threshold: number;
  // Inkscape's snap options. Each is both something that snaps (on the object you move) and something it snaps to.
  /** Smooth nodes (cusp nodes and corners are `point`). */
  smooth: boolean;
  /** Midpoints of straight segments. */
  midpoints: boolean;
  /** Anywhere along other objects' outlines. */
  paths: boolean;
  /** Where two outlines cross. */
  intersections: boolean;
  /** Bounding box corners. */
  bboxCorners: boolean;
  /** Bounding box edge midpoints. */
  bboxMidpoints: boolean;
  /** Object centers (bounding box centers). */
  centers: boolean;
  /** Shape centers and rotation centers: the true center of ellipses, stars, polygons, spirals and the Shapes tool's
   *  shapes (not their box's), and each object's rotation center (◎). */
  shapeCenters?: boolean;
  // VectorCraft's Smart Guides for dragged points (handles, gradient ends, measurement ends, drawn points).
  /** Construction guides: a dragged point lands on rays at fixed angles through the point it leaves from. */
  angles: boolean;
  /** The angle step of the construction guides, degrees. */
  angleStep: number;
  /** Perpendicular and tangent contact: a segment from its start lands square to a path, or grazing a curve. */
  perpendicular: boolean;
  /** Measurement lines (the Measure tool's kept measurements): their ends, midpoints and lines are targets. */
  measures: boolean;
  /** On-canvas handles (gradient ends and stops, mesh points, Bézier handles, corner widgets…) snap at all. */
  handles: boolean;
  /** Gradient stops snap to the other stops, the quarters of the line and the middle between two stops. */
  stops: boolean;
  /**
   * The rotation center (◎): it snaps to the selection box's corners, edge midpoints and center, the selected objects'
   * own nodes, and glides along their outlines and the box's edges.
   */
  pivot: boolean;
}
export const SNAP_DEFAULTS: SnapSettings = { enabled: true, smart: true, point: true, spacing: true, guides: true, artboard: true, grid: true, gridAlways: true, pixel: true, threshold: 6,
  smooth: true, midpoints: true, paths: true, intersections: true, bboxCorners: true, bboxMidpoints: false, centers: true, shapeCenters: true,
  angles: true, angleStep: 15, perpendicular: true, measures: true, handles: true, stops: true, pivot: true };

/** The angle steps the construction guides can use (Preferences and the snapping popover list these). */
export const ANGLE_STEPS = [5, 7.5, 15, 22.5, 30, 45, 90];

/** Grid crossings catch from this many times the snap distance: they are few and far apart. */
const GRID_PULL = 1.75;

/** What a snap point is: shown in the label (“Cusp node to path”). */
export type SnapKind = 'cusp' | 'smooth' | 'mid' | 'bbox' | 'bboxMid' | 'center' | 'page' | 'pageMid' | 'pageCenter' | 'intersection' | 'path'
  | 'measure' | 'measureMid' | 'guideX' | 'handle' | 'gradient' | 'stop' | 'point' | 'shapeCenter' | 'pivot';
const KIND_NAME: Record<SnapKind, string> = { cusp: 'Cusp node', smooth: 'Smooth node', mid: 'Line midpoint', bbox: 'Bounding box corner', bboxMid: 'Bounding box midpoint', center: 'Object center', page: 'Artboard corner', pageMid: 'Artboard edge midpoint', pageCenter: 'Artboard center', intersection: 'Path intersection', path: 'Path',
  measure: 'Measurement end', measureMid: 'Measurement midpoint', guideX: 'Measurement crossing', handle: 'Handle', gradient: 'Gradient end', stop: 'Gradient stop', point: 'Point', shapeCenter: 'Shape center', pivot: 'Rotation center' };
/** The name of a snap kind ("Gradient end"), for labels made outside the snapper. */
export const snapKindName = (k: SnapKind) => KIND_NAME[k];
interface SnapPt { p: Vec; kind: SnapKind }
/** The snap that won, for the label and marker on the canvas; `rays` are construction guides drawn with it. */
export interface SnapHint { p: Vec; text: string; rays?: [Vec, Vec][] }
/** What a dragged point snaps with ({@link Snapper.snapDrag}). */
export interface DragSnapOpts {
  /** Alt held: no snapping at all. */
  bypass?: boolean;
  /** What is being dragged, for the label ("Gradient end to path"). */
  what?: SnapKind;
  /** The point(s) the dragged point leaves from: construction guides run through them, and a perpendicular from them. */
  from?: Vec | Vec[] | null;
  /** More points to land on, nearest first (a gradient's own other handles, the object's center…). */
  extra?: { p: Vec; text: string }[];
  /** A handle (not a drawn point): Snap › Handles turns it off. */
  handle?: boolean;
}
export interface SnapLine { axis: 'x' | 'y'; pos: number; from: number; to: number }
/** A gap measurement; `equal`: one of the gaps an equal-spacing snap matched (drawn highlighted). */
export interface SnapDistance { x1: number; y1: number; x2: number; y2: number; value: number; equal?: boolean }
export interface SnapResult { dx: number; dy: number; lines: SnapLine[]; distances: SnapDistance[]; hint?: SnapHint | null }

interface Target { id: string; r: Rect }

/**
 * Snapping (Illustrator's system behind Inkscape's magnet): alignment guides to other objects' edges and centers,
 * anchor points, the grid, outlines, equal spacing, ruler guides, the artboard, then whole pixels. Alt bypasses all of it.
 */
export class Snapper {
  settings: SnapSettings = { ...SNAP_DEFAULTS };
  /** The shorter side of the canvas on screen (CSS px), kept by the canvas: the grid's cells depend on it far in. */
  viewPx = 800;
  /** The last snap that landed (drawn as a marker and label on the canvas until the pointer is let go). */
  hint: SnapHint | null = null;
  private index = new SpatialIndex<string>(256);
  private targets: Target[] = [];
  private points: SnapPt[] = [];
  /** Other objects' outlines as straight pieces (x1, y1, x2, y2), for snapping onto a path. */
  private segs: number[] = [];
  /** Points of the objects being moved (world, as they were at `prepare`) and their box then. */
  private sources: SnapPt[] = [];
  private srcBox: Rect | null = null;
  /** Buckets of target points and segments by cell, rebuilt when the cell size changes (it follows the zoom). */
  private ptGrid: { cell: number; map: Map<string, number[]> } | null = null;
  private segGrid: { cell: number; map: Map<string, number[]> } | null = null;

  /** More targets from outside the document: the symmetry center and mirror lines (set by symmetry.ts). */
  extra: (() => { points: Vec[]; lines: [Vec, Vec][]; name: string } | null) | null = null;

  constructor(private store: Store) {}

  /** The nearest extra target (a point first, then a line) within `thr`. */
  private nearestExtra(p: Vec, thr: number): { p: Vec; text: string } | null {
    const x = this.extra?.(); if (!x) return null;
    for (const q of x.points) if (Math.hypot(q.x - p.x, q.y - p.y) <= thr) return { p: q, text: `${x.name} center` };
    let best: { p: Vec; d: number } | null = null;
    for (const [a, b] of x.lines) {
      const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L));
      const q = { x: a.x + dx * t, y: a.y + dy * t }, d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= thr && (!best || d < best.d)) best = { p: q, d };
    }
    return best ? { p: best.p, text: `${x.name} line` } : null;
  }

  /** Whole-pixel rounding is on (and snapping is on at all). */
  get pixelOn() { return this.settings.enabled && this.settings.pixel; }

  private prepared: { ver: number; view: Rect; exclude: string } | null = null;
  /**
   * Prepare again only when the document changed, other things were left out, or the view moved past what was
   * gathered (hover snapping between drags, e.g. the Pen before its first click).
   */
  fresh(view: Rect, exclude: string[] = []) {
    const p = this.prepared, key = exclude.join(',');
    const inside = p && view.x >= p.view.x && view.y >= p.view.y && view.x + view.w <= p.view.x + p.view.w && view.y + view.h <= p.view.y + p.view.h && view.w > p.view.w / 6;
    if (p && p.ver === this.store.version && p.exclude === key && inside) return;
    this.prepare(exclude, view);
  }
  /** Collect snap targets in (or near) the visible region, excluding moving nodes. */
  prepare(exclude: string[], view: Rect) {
    const padV = Math.max(view.w, view.h) / 2;
    this.prepared = { ver: this.store.version, view: { x: view.x - padV, y: view.y - padV, w: view.w + padV * 2, h: view.h + padV * 2 }, exclude: exclude.join(',') };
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
    // Snap points of every shape in view: nodes, segment midpoints, box corners, midpoints and centers; their outlines
    // as segments; and where outlines cross.
    this.points = []; this.segs = []; this.sources = []; this.srcBox = null; this.ptGrid = this.segGrid = null;
    const st = this.settings, tol = Math.max(view.w, view.h) / 1500 || 0.2;
    const segOwner: number[] = [];
    this.targets.forEach((t, ti) => {
      const n = s.get(t.id);
      if (!n || n.type === 'layer' || this.points.length > 8000) return;
      if (n.type !== 'group') this.collect(t.id, this.points, true);
      if (n.type === 'group' || n.type === 'text' || n.type === 'image') return;
      if ((st.paths || st.intersections) && this.segs.length < 240000) {
        const geo = nodeGeometry(s, t.id);
        if (!geo) return;
        for (const ring of flattenPath(geo, tol, s.worldMatrix(t.id))) {
          const pts = ring.pts;
          for (let i = 0; i + 1 < pts.length; i++) { this.segs.push(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y); segOwner.push(ti); }
          if (ring.closed && pts.length > 2) { const a = pts[pts.length - 1], b = pts[0]; this.segs.push(a.x, a.y, b.x, b.y); segOwner.push(ti); }
        }
      }
    });
    if (st.intersections) this.findIntersections(segOwner);
    // What moves: its own nodes and box points snap (Inkscape's snap sources).
    if (exclude.length) {
      const top = exclude.filter((id) => !exclude.some((o) => o !== id && s.isAncestor(id, o)));
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const id of top) {
        const b = worldBounds(s, id); if (!b) continue;
        bx0 = Math.min(bx0, b.x); by0 = Math.min(by0, b.y); bx1 = Math.max(bx1, b.x + b.w); by1 = Math.max(by1, b.y + b.h);
      }
      if (Number.isFinite(bx0)) {
        this.srcBox = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };
        const leaves = top.flatMap((id) => (s.get(id)?.type === 'group' ? s.descendants(id).filter((d) => s.get(d)?.type !== 'group') : [id]));
        for (const id of leaves) { this.collect(id, this.sources, false); if (this.sources.length > 400) break; }
        // The box of the whole moving set counts too (corners, midpoints, center).
        this.boxPoints(this.srcBox, this.sources);
      }
    }
    if (this.settings.measures) this.measureTargets(exclude, view);
    if (this.settings.artboard) {
      // Every artboard: its edges and middle for alignment, its corners, edge midpoints and center as points (one
      // being moved by the Artboard tool is left out, as `__ab:<id>` in `exclude`).
      for (const a of allArtboards(this.store.doc)) {
        if (exclude.includes(`__ab:${a.id}`)) continue;
        this.targets.push({ id: `__artboard:${a.id}`, r: { x: a.x, y: a.y, w: a.w, h: a.h } });
        for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) this.points.push({ p: { x: a.x + a.w * u, y: a.y + a.h * v }, kind: 'page' });
        for (const [u, v] of [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]) this.points.push({ p: { x: a.x + a.w * u, y: a.y + a.h * v }, kind: 'pageMid' });
        this.points.push({ p: { x: a.x + a.w / 2, y: a.y + a.h / 2 }, kind: 'pageCenter' });
      }
    }
  }

  /**
   * Kept measurements as targets: their ends and middles, their lines (a measurement made a guide line runs across the
   * whole view), and where they cross each other, the ruler guides and the art's outlines, so a shape can be traced
   * over measured lines (a triangle from a measurement and its Δx / Δy legs). One being dragged (`__ms:<id>` in
   * `exclude`) is left out.
   */
  private measureTargets(exclude: string[], view: Rect) {
    const st = this.settings;
    const pad = Math.max(view.w, view.h);
    const vb = { x: view.x - pad, y: view.y - pad, w: view.w + pad * 2, h: view.h + pad * 2 };
    const lines: [Vec, Vec][] = [];
    for (const m of this.store.doc.measures ?? []) {
      if (m.hidden || exclude.includes(`__ms:${m.id}`)) continue;
      this.points.push({ p: { ...m.a }, kind: 'measure' }, { p: { ...m.b }, kind: 'measure' }, { p: { x: (m.a.x + m.b.x) / 2, y: (m.a.y + m.b.y) / 2 }, kind: 'measureMid' });
      const ln = m.guide ? clipLine(m.a, m.b, vb) : [m.a, m.b] as [Vec, Vec];
      if (ln) lines.push(ln);
    }
    if (!lines.length) return;
    const S = this.segs, nObj = S.length / 4;
    if (st.paths || st.perpendicular) for (const [a, b] of lines) S.push(a.x, a.y, b.x, b.y);
    if (!st.intersections) return;
    const L: number[] = lines.flatMap(([a, b]) => [a.x, a.y, b.x, b.y]);
    const add = (p: Vec | null) => { if (p) this.points.push({ p, kind: 'guideX' }); };
    // Measurement × measurement.
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) add(segX(L, i, j));
    // Measurement × ruler guide.
    if (st.guides) for (const g of this.store.doc.guides) {
      const G = g.axis === 'x' ? [g.pos, vb.y, g.pos, vb.y + vb.h] : [vb.x, g.pos, vb.x + vb.w, g.pos];
      for (let i = 0; i < lines.length; i++) add(segX([...L.slice(i * 4, i * 4 + 4), ...G], 0, 1));
    }
    // Measurement × the art's outlines (only while that stays cheap).
    if (lines.length * nObj < 3e6) for (let i = 0; i < lines.length; i++) {
      const ax = Math.min(L[i * 4], L[i * 4 + 2]), bx = Math.max(L[i * 4], L[i * 4 + 2]), ay = Math.min(L[i * 4 + 1], L[i * 4 + 3]), by = Math.max(L[i * 4 + 1], L[i * 4 + 3]);
      const one = L.slice(i * 4, i * 4 + 4);
      for (let j = 0; j < nObj; j++) {
        if (Math.max(S[j * 4], S[j * 4 + 2]) < ax || Math.min(S[j * 4], S[j * 4 + 2]) > bx || Math.max(S[j * 4 + 1], S[j * 4 + 3]) < ay || Math.min(S[j * 4 + 1], S[j * 4 + 3]) > by) continue;
        add(segX([...one, S[j * 4], S[j * 4 + 1], S[j * 4 + 2], S[j * 4 + 3]], 0, 1));
        if (this.points.length > 14000) return;
      }
    }
  }

  /** The snap points of one object (nodes, midpoints, and its box points), in world space. */
  private collect(id: string, out: SnapPt[], asTarget: boolean) {
    const s = this.store, st = this.settings, n = s.get(id);
    if (!n || n.type === 'layer') return;
    const m = s.worldMatrix(id);
    if (n.type === 'image' || n.type === 'text') { const b = worldBounds(s, id); if (b) this.boxPoints(b, out, true); return; }
    const geo = n.type === 'group' ? null : nodeGeometry(s, id);
    if (geo && (st.point || st.smooth || st.midpoints)) {
      let count = 0;
      for (const sp of geo) {
        const N = sp.nodes.length;
        for (let i = 0; i < N; i++) {
          const a = sp.nodes[i];
          const hi = a.ix !== a.x || a.iy !== a.y, ho = a.ox !== a.x || a.oy !== a.y;
          const smooth = !!a.smooth || (hi && ho && Math.abs((a.ix - a.x) * (a.oy - a.y) - (a.iy - a.y) * (a.ox - a.x)) < 1e-6 * (1 + Math.hypot(a.ix - a.x, a.iy - a.y) * Math.hypot(a.ox - a.x, a.oy - a.y)));
          if (smooth ? st.smooth : st.point) out.push({ p: apply(m, a), kind: smooth ? 'smooth' : 'cusp' });
          if (st.midpoints && (sp.closed || i < N - 1) && N > 1) {
            const b = sp.nodes[(i + 1) % N];
            const straight = a.ox === a.x && a.oy === a.y && b.ix === b.x && b.iy === b.y;
            if (straight) out.push({ p: apply(m, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }), kind: 'mid' });
          }
          if (++count > (asTarget ? 2000 : 300)) return;
        }
      }
    }
    const b = worldBounds(s, id);
    if (b) this.boxPoints(b, out);
    if (st.shapeCenters !== false && asTarget) this.centerPoints(id, out);
  }
  /** The shape's own center (an ellipse's, a star's, a spiral's, a live shape's) and its rotation center. */
  private centerPoints(id: string, out: SnapPt[]) {
    const s = this.store, n = s.get(id);
    if (!n) return;
    const m = s.worldMatrix(id);
    let c: Vec | null = null;
    if (n.type === 'star') c = { x: 0, y: 0 };
    else if (n.type === 'ellipse' || n.type === 'rect') c = { x: n.w / 2, y: n.h / 2 };
    else if (n.type === 'path') {
      const sp = liveSpiral(n), ls = liveShape(n);
      if (sp) c = { x: sp.cx, y: sp.cy };
      else if (ls) c = ls.kind === 'ring' || ls.kind === 'gear' ? { x: ls.w / 2, y: ls.h / 2 } : null;
    }
    if (c) out.push({ p: apply(m, c), kind: 'shapeCenter' });
    // The rotation center (◎) sits at x + pivot in the parent's space.
    const t = n.transform;
    out.push({ p: apply(s.parentWorld(id), { x: t.x + t.pivotX, y: t.y + t.pivotY }), kind: 'pivot' });
  }
  private boxPoints(b: Rect, out: SnapPt[], force = false) {
    const st = this.settings;
    if (st.bboxCorners || force) for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) out.push({ p: { x: b.x + b.w * u, y: b.y + b.h * v }, kind: 'bbox' });
    if (st.bboxMidpoints || force) for (const [u, v] of [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]) out.push({ p: { x: b.x + b.w * u, y: b.y + b.h * v }, kind: 'bboxMid' });
    if (st.centers || force) out.push({ p: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, kind: 'center' });
  }

  /** Crossings between outlines of different objects (a bucket grid keeps it near linear). */
  private findIntersections(owner: number[]) {
    const S = this.segs, n = S.length / 4;
    if (n < 2) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < S.length; i += 2) { x0 = Math.min(x0, S[i]); x1 = Math.max(x1, S[i]); y0 = Math.min(y0, S[i + 1]); y1 = Math.max(y1, S[i + 1]); }
    const cell = Math.max(x1 - x0, y1 - y0) / 64 || 1;
    const grid = new Map<string, number[]>();
    for (let i = 0; i < n; i++) {
      const ax = Math.floor(Math.min(S[i * 4], S[i * 4 + 2]) / cell), bx = Math.floor(Math.max(S[i * 4], S[i * 4 + 2]) / cell);
      const ay = Math.floor(Math.min(S[i * 4 + 1], S[i * 4 + 3]) / cell), by = Math.floor(Math.max(S[i * 4 + 1], S[i * 4 + 3]) / cell);
      if ((bx - ax + 1) * (by - ay + 1) > 256) continue;
      for (let gx = ax; gx <= bx; gx++) for (let gy = ay; gy <= by; gy++) { const k = `${gx},${gy}`; let l = grid.get(k); if (!l) grid.set(k, (l = [])); l.push(i); }
    }
    const seen = new Set<number>();
    for (const list of grid.values()) {
      if (list.length > 600) continue;
      for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
        const i = list[a], j = list[b];
        if (owner[i] === owner[j]) continue;
        const key = i < j ? i * n + j : j * n + i;
        if (seen.has(key)) continue;
        seen.add(key);
        const p = segX(S, i, j);
        if (p) { this.points.push({ p, kind: 'intersection' }); if (this.points.length > 12000) return; }
      }
    }
  }

  private bucket(kind: 'pt' | 'seg', cell: number) {
    const cur = kind === 'pt' ? this.ptGrid : this.segGrid;
    if (cur && cur.cell === cell) return cur.map;
    const map = new Map<string, number[]>();
    const add = (k: string, i: number) => { let l = map.get(k); if (!l) map.set(k, (l = [])); l.push(i); };
    if (kind === 'pt') this.points.forEach((q, i) => add(`${Math.floor(q.p.x / cell)},${Math.floor(q.p.y / cell)}`, i));
    else {
      const S = this.segs;
      for (let i = 0; i < S.length / 4; i++) {
        const ax = Math.floor(Math.min(S[i * 4], S[i * 4 + 2]) / cell), bx = Math.floor(Math.max(S[i * 4], S[i * 4 + 2]) / cell);
        const ay = Math.floor(Math.min(S[i * 4 + 1], S[i * 4 + 3]) / cell), by = Math.floor(Math.max(S[i * 4 + 1], S[i * 4 + 3]) / cell);
        if ((bx - ax + 1) * (by - ay + 1) > 1024) { add('*', i); continue; }
        for (let gx = ax; gx <= bx; gx++) for (let gy = ay; gy <= by; gy++) add(`${gx},${gy}`, i);
      }
    }
    if (kind === 'pt') this.ptGrid = { cell, map }; else this.segGrid = { cell, map };
    return map;
  }

  /** Add snap targets after `prepare` (the Node tool adds the edited path's own nodes that aren't moving). */
  addPoints(ps: Vec[], kind: SnapKind = 'cusp') { for (const p of ps) this.points.push({ p, kind }); this.ptGrid = null; }

  /** One coordinate (a guide being dragged at `at`) onto the nearest node / snap point on that axis, or onto the grid. */
  snapAxis(axis: 'x' | 'y', v: number, zoom: number, at?: Vec): number | null {
    if (!this.settings.enabled) return null;
    const thr = this.settings.threshold / zoom;
    let best: number | null = null, bd = thr;
    for (const q of this.points) { const c = axis === 'x' ? q.p.x : q.p.y, d = Math.abs(c - v); if (d <= bd) { bd = d; best = c; } }
    const g = this.gridAt(zoom);
    if (g) {
      const c = gridAxis(g, at ?? (axis === 'x' ? { x: v, y: 0 } : { x: 0, y: v }), axis), d = Math.abs(c - v);
      if (best === null ? this.settings.gridAlways || d <= thr * GRID_PULL : d < bd) best = c;
    }
    return best;
  }

  /** Line a point up with another node on the same x or y (Inkscape's alignment snapping for nodes). */
  private alignToNodes(p: Vec, thr: number): { p: Vec; lines: SnapLine[]; hint: SnapHint } | null {
    let bx: SnapPt | null = null, by: SnapPt | null = null, dx = thr, dy = thr;
    for (const q of this.points) {
      if (q.kind !== 'cusp' && q.kind !== 'smooth' && q.kind !== 'mid') continue;
      const ex = Math.abs(q.p.x - p.x), ey = Math.abs(q.p.y - p.y);
      if (ex <= dx && ey > 1e-6) { dx = ex; bx = q; }
      if (ey <= dy && ex > 1e-6) { dy = ey; by = q; }
    }
    if (!bx && !by) return null;
    const out = { x: bx ? bx.p.x : p.x, y: by ? by.p.y : p.y };
    const lines: SnapLine[] = [];
    if (bx) lines.push({ axis: 'x', pos: bx.p.x, from: Math.min(bx.p.y, out.y), to: Math.max(bx.p.y, out.y) });
    if (by) lines.push({ axis: 'y', pos: by.p.y, from: Math.min(by.p.x, out.x), to: Math.max(by.p.x, out.x) });
    return { p: out, lines, hint: { p: out, text: bx && by ? 'Aligned with two nodes' : bx ? 'Vertically aligned with a node' : 'Horizontally aligned with a node' } };
  }

  /** The closest target point to p within thr. */
  private nearestTarget(p: Vec, thr: number): { q: SnapPt; d: number } | null {
    if (!this.points.length) return null;
    const cell = Math.max(thr, 1e-6), map = this.bucket('pt', cell);
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    let best: { q: SnapPt; d: number } | null = null;
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (const i of map.get(`${gx},${gy}`) ?? []) {
      const q = this.points[i], d = Math.hypot(q.p.x - p.x, q.p.y - p.y);
      // Nodes and crossings win a near-tie over box points.
      const w = d + (q.kind === 'bbox' || q.kind === 'bboxMid' || q.kind === 'center' || q.kind === 'page' || q.kind === 'pageMid' || q.kind === 'pageCenter' ? thr * 0.15 : 0);
      if (d <= thr && (!best || w < best.d)) best = { q, d: w };
    }
    return best;
  }
  /** The closest spot on another object's outline within thr. */
  private nearestOnPaths(p: Vec, thr: number): { p: Vec; d: number } | null {
    if (!this.settings.paths || !this.segs.length) return null;
    const cell = Math.max(thr, 1e-6) * 2, map = this.bucket('seg', cell);
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell), S = this.segs;
    let best: { p: Vec; d: number } | null = null;
    const test = (i: number) => {
      const ax = S[i * 4], ay = S[i * 4 + 1], bx = S[i * 4 + 2], by = S[i * 4 + 3];
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / L2)) : 0;
      const q = { x: ax + dx * t, y: ay + dy * t }, d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= thr && (!best || d < best.d)) best = { p: q, d };
    };
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (const i of map.get(`${gx},${gy}`) ?? []) test(i);
    for (const i of map.get('*') ?? []) test(i);
    return best;
  }

  /** Inkscape-style: every snap source (shifted by dx, dy) against the targets; the closest pair wins. */
  private snapSources(src: SnapPt[], dx: number, dy: number, thr: number, onto: 'points' | 'paths'): { dx: number; dy: number; d: number; hint: SnapHint } | null {
    if (!src.length) return null;
    let best: { dx: number; dy: number; d: number; hint: SnapHint } | null = null;
    if (onto === 'points') for (const sp of src) {
      const p = { x: sp.p.x + dx, y: sp.p.y + dy };
      const t = this.nearestTarget(p, thr);
      if (t && (!best || t.d < best.d)) best = { dx: t.q.p.x - p.x, dy: t.q.p.y - p.y, d: t.d, hint: { p: t.q.p, text: `${KIND_NAME[sp.kind]} to ${KIND_NAME[t.q.kind].toLowerCase()}` } };
    }
    // Nothing to land on: a node may still land on another object's outline.
    else for (const sp of src) {
      if (sp.kind !== 'cusp' && sp.kind !== 'smooth' && sp.kind !== 'mid' && sp.kind !== 'bbox') continue;
      const p = { x: sp.p.x + dx, y: sp.p.y + dy };
      const t = this.nearestOnPaths(p, thr);
      if (t && (!best || t.d < best.d)) best = { dx: t.p.x - p.x, dy: t.p.y - p.y, d: t.d, hint: { p: t.p, text: `${KIND_NAME[sp.kind]} to path` } };
    }
    return best;
  }

  private axisValues(axis: 'x' | 'y'): { v: number; t: Target | null }[] {
    const out: { v: number; t: Target | null }[] = [];
    for (const t of this.targets) {
      if (!this.settings.smart && !t.id.startsWith('__artboard')) continue;
      const a = axis === 'x' ? t.r.x : t.r.y, len = axis === 'x' ? t.r.w : t.r.h;
      out.push({ v: a, t }, { v: a + len / 2, t }, { v: a + len, t });
    }
    if (this.settings.guides) for (const g of this.store.doc.guides) if (g.axis === axis) out.push({ v: g.pos, t: null });
    return out;
  }

  private best(values: number[], axis: 'x' | 'y', thr: number) {
    let best: { delta: number; v: number; t: Target | null } | null = null;
    for (const c of this.axisValues(axis)) for (const v of values) {
      const delta = c.v - v;
      if (Math.abs(delta) <= thr && (!best || Math.abs(delta) < Math.abs(best.delta) - 1e-9)) best = { delta, v: c.v, t: c.t };
    }
    return best;
  }
  /** A label for an alignment snap (shown with the marker): to an artboard, an object or a guide. */
  private alignHint(bx: { v: number; t: Target | null } | null, by: { v: number; t: Target | null } | null, at: Vec): SnapHint | null {
    const what = (b: { t: Target | null } | null) => (!b ? null : !b.t ? 'guide' : b.t.id.startsWith('__artboard') ? 'artboard' : 'object');
    const a = what(bx), b = what(by);
    if (!a && !b) return null;
    const names = [...new Set([a, b].filter(Boolean))];
    return { p: at, text: `Aligned with ${names.length > 1 ? `${names[0]} and ${names[1]}` : names[0] === 'artboard' ? 'the artboard' : `an ${names[0]}`.replace('an guide', 'a guide')}` };
  }


  /** The grid to snap to: the one on screen, while Snap to grid is on. */
  private gridAt(zoom: number) { return this.settings.grid ? shownGrid(this.store.doc, zoom, this.viewPx) : null; }

  /** Whole pixels (when nothing else snaps). */
  private fallback(v: number) {
    if (this.settings.pixel) return Math.round(v);
    return v;
  }

  /** Equal spacing: center the box between its nearest neighbors on one axis. */
  private between(r: Rect, axis: 'x' | 'y', thr: number): number | null {
    if (!this.settings.spacing) return null;
    let lo: Target | null = null, hi: Target | null = null;
    for (const t of this.targets) {
      if (t.id.startsWith('__artboard')) continue;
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

  /**
   * Inkscape's distribution snapping: the moving box lands so that its gap to the neighbor on one side equals a gap
   * already there between objects in the same row (or column), e.g. the gap between the last two objects when a third
   * is lined up after them. Also centering between two neighbors. Returns the move along `axis` and the gaps that
   * match (drawn with their measurements), or null.
   */
  equalSpacing(r: Rect, axis: 'x' | 'y', thr: number): { delta: number; dists: SnapDistance[] } | null {
    if (!this.settings.spacing) return null;
    const X = axis === 'x';
    const s0 = (b: Rect) => (X ? b.x : b.y), s1 = (b: Rect) => (X ? b.x + b.w : b.y + b.h);
    const o0 = (b: Rect) => (X ? b.y : b.x), o1 = (b: Rect) => (X ? b.y + b.h : b.x + b.w);
    // The row: objects that share some of the moving box's span on the other axis.
    const row = this.targets.filter((t) => !t.id.startsWith('__artboard') && o0(t.r) < o1(r) && o0(r) < o1(t.r)).map((t) => t.r);
    if (!row.length) return null;
    const rs = s0(r), re = s1(r), len = re - rs;
    // The nearest neighbor on each side (where the box could sit right after / before it).
    let lo: Rect | null = null, hi: Rect | null = null;
    for (const b of row) {
      if (s1(b) <= rs + thr && s0(b) < rs && (!lo || s1(b) > s1(lo))) lo = b;
      if (s0(b) >= re - thr && s1(b) > re && (!hi || s0(b) < s0(hi))) hi = b;
    }
    if (!lo && !hi) return null;
    // A chain outward from a neighbor: each next object across a clear gap; its gaps are the ones to match.
    const chain = (start: Rect, dir: 1 | -1, max = 12) => {
      const out: [Rect, Rect][] = [];
      let cur = start;
      for (let i = 0; i < max; i++) {
        let next: Rect | null = null;
        for (const b of row) {
          if (b === cur) continue;
          if (dir < 0 ? s1(b) <= s0(cur) + 1e-9 && (!next || s1(b) > s1(next)) : s0(b) >= s1(cur) - 1e-9 && (!next || s0(b) < s0(next))) next = b;
        }
        if (!next) break;
        out.push(dir < 0 ? [next, cur] : [cur, next]);
        cur = next;
      }
      return out;
    };
    const pairs: [Rect, Rect][] = [...(lo ? chain(lo, -1) : []), ...(hi ? chain(hi, 1) : [])];
    const gapOf = (p: [Rect, Rect]) => s0(p[1]) - s1(p[0]);
    const cands: { want: number; gap: number }[] = [];
    for (const p of pairs) {
      const g = gapOf(p);
      if (g <= 0.01) continue;
      if (lo) cands.push({ want: s1(lo) + g, gap: g });
      if (hi) cands.push({ want: s0(hi) - g - len, gap: g });
    }
    // Centered between the two neighbors: both gaps equal.
    if (lo && hi) { const want = (s1(lo) + s0(hi) - len) / 2; if (want > s1(lo)) cands.push({ want, gap: want - s1(lo) }); }
    let best: { want: number; gap: number } | null = null;
    for (const c of cands) if (Math.abs(c.want - rs) <= thr && (!best || Math.abs(c.want - rs) < Math.abs(best.want - rs) - 1e-9)) best = c;
    if (!best) return null;
    const placed = X ? { ...r, x: best.want } : { ...r, y: best.want };
    // Every gap of that size along the row (the moving box's own included), each with its measurement.
    const all: [Rect, Rect][] = [...pairs];
    if (lo) all.push([lo, placed]);
    if (hi) all.push([placed, hi]);
    const tol = Math.max(1e-3, best.gap * 1e-4);
    const dists: SnapDistance[] = [];
    for (const [a, b] of all) {
      const g = s0(b) - s1(a);
      if (Math.abs(g - best.gap) > tol) continue;
      const m = (Math.max(o0(a), o0(b)) + Math.min(o1(a), o1(b))) / 2;
      const mid = Number.isFinite(m) && Math.min(o1(a), o1(b)) > Math.max(o0(a), o0(b)) ? m : (o0(placed) + o1(placed)) / 2;
      dists.push(X ? { x1: s1(a), y1: mid, x2: s0(b), y2: mid, value: g, equal: true } : { x1: mid, y1: s1(a), x2: mid, y2: s0(b), value: g, equal: true });
    }
    return dists.length >= 2 ? { delta: best.want - rs, dists } : null;
  }

  /**
   * A moving box onto the grid: whichever of its corners, its middle or the objects' own sharp nodes is nearest to a
   * crossing (or, when nothing has to land, a line). `far`: it was out of reach and only lands because the grid always
   * catches, so a point within reach goes before it.
   */
  private snapBoxToGrid(r: Rect, src: SnapPt[], ox: number, oy: number, thr: number, zoom: number): { dx: number; dy: number; d: number; far: boolean; hint: SnapHint } | null {
    const g = this.gridAt(zoom);
    if (!g) return null;
    const reach = thr * GRID_PULL;
    const refs: { p: Vec; kind: SnapKind; cost: number }[] = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => ({ p: { x: r.x + r.w * u, y: r.y + r.h * v }, kind: 'bbox' as SnapKind, cost: 0 }));
    for (const q of src) if (q.kind === 'cusp' && refs.length < 80) refs.push({ p: { x: q.p.x + ox, y: q.p.y + oy }, kind: 'cusp', cost: 0 });
    // The middle only counts when it is clearly the nearest: corners are what lines up with cells.
    refs.push({ p: { x: r.x + r.w / 2, y: r.y + r.h / 2 }, kind: 'center', cost: thr * 0.5 });
    let best: { dx: number; dy: number; d: number; far: boolean; hint: SnapHint } | null = null, score = Infinity;
    for (const pass of this.settings.gridAlways ? ['near', 'always'] : ['near']) {
      for (const q of refs) {
        if (pass === 'always' && q.cost) continue;
        const s = gridSnap(g, q.p, reach, pass === 'always'); if (!s) continue;
        const d = Math.hypot(s.p.x - q.p.x, s.p.y - q.p.y), w = d + q.cost + (s.on === 'line' ? reach : 0);
        if (w < score) { score = w; best = { dx: s.p.x - q.p.x, dy: s.p.y - q.p.y, d, far: pass === 'always', hint: { p: s.p, text: `${KIND_NAME[q.kind]} to grid${s.on === 'line' ? ' line' : ''}` } }; }
      }
      if (best && !(pass === 'near' && this.settings.gridAlways && best.hint.text.endsWith('line'))) return best;
      if (pass === 'near' && this.settings.gridAlways) { best = null; score = Infinity; }
    }
    return best;
  }

  snapRect(r: Rect, zoom: number, bypass = false): SnapResult {
    const res = this.snapRectInner(r, zoom, bypass);
    this.hint = res.hint ?? null;
    return res;
  }
  private snapRectInner(r: Rect, zoom: number, bypass: boolean): SnapResult {
    const res: SnapResult = { dx: 0, dy: 0, lines: [], distances: [] };
    if (bypass || !this.settings.enabled) return res;
    const thr = this.settings.threshold / zoom;
    // The moving objects' own nodes and box points against everything else's (Inkscape). A box of another size than
    // the one prepared (not a plain move) snaps with its corners, midpoints and center.
    const sb = this.srcBox;
    const same = !!sb && Math.abs(sb.w - r.w) < 1e-6 && Math.abs(sb.h - r.h) < 1e-6;
    const src: SnapPt[] = same ? this.sources : [];
    if (!same) this.boxPoints(r, src, true);
    const ox = same ? r.x - sb!.x : 0, oy = same ? r.y - sb!.y : 0;
    const land = (sn: { dx: number; dy: number; hint: SnapHint }) => {
      res.dx = sn.dx; res.dy = sn.dy; res.hint = sn.hint;
      if (this.settings.spacing) res.distances = this.distances({ x: r.x + res.dx, y: r.y + res.dy, w: r.w, h: r.h });
      return res;
    };
    // Points first and the grid with them (whichever is nearer), then other objects' outlines.
    const pt = this.snapSources(src, ox, oy, thr, 'points'), grid = this.snapBoxToGrid(r, src, ox, oy, thr, zoom);
    if (pt && (!grid || grid.far || pt.d <= grid.d)) return land(pt);
    if (grid) return land(grid);
    const path = this.snapSources(src, ox, oy, thr, 'paths');
    if (path) return land(path);
    let bx = this.best([r.x, r.x + r.w / 2, r.x + r.w], 'x', thr);
    let by = this.best([r.y, r.y + r.h / 2, r.y + r.h], 'y', thr);
    // Equal spacing along each axis, in the row the box sits in once the other axis has snapped (an alignment wins
    // when it is the nearer of the two).
    const ry = by ? { ...r, y: r.y + by.delta } : r;
    let qx = this.equalSpacing(ry, 'x', thr);
    if (qx && bx && Math.abs(bx.delta) <= Math.abs(qx.delta)) qx = null;
    if (qx) bx = null;
    const rx = bx ? { ...r, x: r.x + bx.delta } : qx ? { ...r, x: r.x + qx.delta } : r;
    let qy = this.equalSpacing(rx, 'y', thr);
    if (qy && by && Math.abs(by.delta) <= Math.abs(qy.delta)) qy = null;
    if (qy) by = null;
    const ex = bx || qx ? null : this.between(r, 'x', thr), ey = by || qy ? null : this.between(r, 'y', thr);
    res.dx = bx ? bx.delta : qx ? qx.delta : ex ?? this.fallback(r.x) - r.x;
    res.dy = by ? by.delta : qy ? qy.delta : ey ?? this.fallback(r.y) - r.y;
    const fr = { x: r.x + res.dx, y: r.y + res.dy, w: r.w, h: r.h };
    if (bx) res.lines.push(...this.linesAt('x', bx.v, fr));
    if (by) res.lines.push(...this.linesAt('y', by.v, fr));
    if (bx || by) res.hint = this.alignHint(bx, by, { x: bx ? bx.v : fr.x, y: by ? by.v : fr.y });
    if (qx || qy) {
      const g = (qx ?? qy)!.dists[0].value, what = qx && qy ? 'Equal spacing across and down' : 'Equal spacing';
      res.hint = { p: { x: fr.x + fr.w / 2, y: fr.y + fr.h / 2 }, text: res.hint ? `${res.hint.text} · ${what.toLowerCase()} ${fmtGap(g)}` : `${what} ${fmtGap(g)}` };
    }
    if (this.settings.spacing) {
      const eq = [...(qx?.dists ?? []), ...(qy?.dists ?? [])];
      const same = (a: SnapDistance, b: SnapDistance) => (a.y1 === a.y2) === (b.y1 === b.y2) && (a.y1 === a.y2 ? Math.abs(a.x1 - b.x1) < 1e-6 && Math.abs(a.x2 - b.x2) < 1e-6 : Math.abs(a.y1 - b.y1) < 1e-6 && Math.abs(a.y2 - b.y2) < 1e-6);
      const near = this.distances(fr).filter((d) => !eq.some((e) => same(e, d)));
      res.distances = [...eq, ...near];
    }
    return res;
  }

  snapPoint(p: Vec, zoom: number, bypass = false, what: SnapKind = 'cusp'): { p: Vec; lines: SnapLine[]; hint?: SnapHint | null } {
    const r = this.snapPointInner(p, zoom, bypass, what);
    this.hint = r.hint ?? null;
    return r;
  }
  /** `soft`: handles and gradient ends, which the grid only catches nearby (they need fine placing). */
  private snapPointInner(p: Vec, zoom: number, bypass: boolean, what: SnapKind, soft = false): { p: Vec; lines: SnapLine[]; hint?: SnapHint | null } {
    if (bypass || !this.settings.enabled) return { p, lines: [] };
    const thr = this.settings.threshold / zoom;
    const t = this.nearestTarget(p, thr), g = this.gridAt(zoom), near = g && gridSnap(g, p, thr * GRID_PULL);
    const onGrid = (q: Vec, line = false) => ({ p: q, lines: [], hint: { p: q, text: `${KIND_NAME[what]} to grid${line ? ' line' : ''}` } });
    const crossing = near?.on === 'crossing' ? near.p : null;
    if (t && !(crossing && Math.hypot(crossing.x - p.x, crossing.y - p.y) < t.d)) return { p: t.q.p, lines: [], hint: { p: t.q.p, text: `${KIND_NAME[what]} to ${KIND_NAME[t.q.kind].toLowerCase()}` } };
    if (crossing) return onGrid(crossing);
    const op = this.nearestOnPaths(p, thr);
    if (op) return { p: op.p, lines: [], hint: { p: op.p, text: `${KIND_NAME[what]} to path` } };
    const xt = this.nearestExtra(p, thr);
    if (xt) return { p: xt.p, lines: [], hint: { p: xt.p, text: `${KIND_NAME[what]} to ${xt.text.toLowerCase()}` } };
    if (g) {
      // A ruler guide within reach holds its axis, the grid the other one.
      const axis = (a: 'x' | 'y') => (this.settings.guides ? this.store.doc.guides : []).filter((q) => q.axis === a && Math.abs(q.pos - p[a]) <= thr).sort((m, n) => Math.abs(m.pos - p[a]) - Math.abs(n.pos - p[a]))[0]?.pos;
      const gx = axis('x'), gy = axis('y'), to = this.settings.gridAlways && !soft ? gridSnap(g, p, 0, true)!.p : near?.p;
      if (gx !== undefined || gy !== undefined) {
        const q = { x: gx ?? to?.x ?? p.x, y: gy ?? to?.y ?? p.y }, pr = { x: q.x, y: q.y, w: 0, h: 0 };
        return { p: q, lines: [...(gx !== undefined ? this.linesAt('x', gx, pr) : []), ...(gy !== undefined ? this.linesAt('y', gy, pr) : [])], hint: { p: q, text: `${KIND_NAME[what]} to guide${to && (gx === undefined || gy === undefined) ? ' and grid' : ''}` } };
      }
      if (to) return onGrid(to, soft || !this.settings.gridAlways);
    }
    if (this.settings.point || this.settings.smooth) { const al = this.alignToNodes(p, thr); if (al) return al; }
    const bx = this.best([p.x], 'x', thr), by = this.best([p.y], 'y', thr);
    const q = { x: bx ? bx.v : this.fallback(p.x), y: by ? by.v : this.fallback(p.y) };
    const pr = { x: q.x, y: q.y, w: 0, h: 0 };
    const lines = [...(bx ? this.linesAt('x', bx.v, pr) : []), ...(by ? this.linesAt('y', by.v, pr) : [])];
    return { p: q, lines, hint: this.alignHint(bx, by, q) };
  }

  /**
   * Snap a dragged point (a handle, a gradient end, a measurement end, a mesh point…), VectorCraft's Smart Guides on
   * top of Inkscape's snapping: first the caller's own points (`extra`), then nodes, crossings and box points, then
   * the construction guides through the point it leaves from (sliding along a ray to where it meets an alignment
   * line), a perpendicular or tangent from there onto a path, then outlines, alignment, the grid and whole pixels.
   */
  snapDrag(p: Vec, zoom: number, o: DragSnapOpts = {}): { p: Vec; lines: SnapLine[]; hint?: SnapHint | null } {
    const r = this.snapDragInner(p, zoom, o);
    this.hint = r.hint ?? null;
    return r;
  }
  private snapDragInner(p: Vec, zoom: number, o: DragSnapOpts): { p: Vec; lines: SnapLine[]; hint?: SnapHint | null } {
    const st = this.settings;
    if (o.bypass || !st.enabled || (o.handle && !st.handles)) return { p, lines: [] };
    const thr = st.threshold / zoom, what = KIND_NAME[o.what ?? 'handle'];
    const froms = (o.from ? (Array.isArray(o.from) ? o.from : [o.from]) : []).filter((f) => Number.isFinite(f.x) && Number.isFinite(f.y));
    // 1. The caller's own points (a gradient's center, its other end…).
    let bx: { p: Vec; text: string; d: number } | null = null;
    for (const e of o.extra ?? []) { const d = Math.hypot(e.p.x - p.x, e.p.y - p.y); if (d <= thr && (!bx || d < bx.d)) bx = { ...e, d }; }
    if (bx) return { p: bx.p, lines: [], hint: { p: bx.p, text: `${what} to ${bx.text.toLowerCase()}` } };
    // 2. Nodes, crossings, box and artboard points, measurement ends.
    const t = this.nearestTarget(p, thr);
    if (t) return { p: t.q.p, lines: [], hint: { p: t.q.p, text: `${what} to ${KIND_NAME[t.q.kind].toLowerCase()}` } };
    // A grid crossing within reach goes before the construction guides.
    const g = this.gridAt(zoom), gs = g && gridSnap(g, p, thr * GRID_PULL);
    if (gs?.on === 'crossing') return { p: gs.p, lines: [], hint: { p: gs.p, text: `${what} to grid` } };
    // 3. Perpendicular / tangent contact from where the segment starts.
    if (st.perpendicular && froms.length) { const c = this.contact(p, froms[0], thr); if (c) return { p: c.p, lines: [], hint: { p: c.p, text: `${what} ${c.text}`, rays: [[froms[0], c.p]] } }; }
    // 4. Construction guides: rays through each `from` at every angle step.
    if (st.angles && froms.length && st.angleStep > 0) {
      const ray = this.onRay(p, froms, thr);
      if (ray) return ray;
    }
    // 5. Everything else: outlines, symmetry lines, node alignment, smart guides, the grid, whole pixels.
    const r = this.snapPointInner(p, zoom, false, 'point', !!o.handle);
    if (r.hint) r.hint = { ...r.hint, text: r.hint.text.replace(/^Point/, what) };
    return r;
  }

  /** The nearest construction ray within `thr`; slid along to an alignment line or another ray when one is near. */
  private onRay(p: Vec, froms: Vec[], thr: number): { p: Vec; lines: SnapLine[]; hint: SnapHint } | null {
    const step = (this.settings.angleStep * Math.PI) / 180;
    let best: { q: Vec; f: Vec; ang: number; d: number } | null = null;
    for (const f of froms) {
      const L = Math.hypot(p.x - f.x, p.y - f.y);
      if (L <= thr) continue; // every ray meets at its start
      const ang = Math.round(Math.atan2(p.y - f.y, p.x - f.x) / step) * step;
      const ux = Math.cos(ang), uy = Math.sin(ang), along = (p.x - f.x) * ux + (p.y - f.y) * uy;
      if (along <= 0) continue;
      const q = { x: f.x + ux * along, y: f.y + uy * along }, d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= thr && (!best || d < best.d)) best = { q, f, ang, d };
    }
    if (!best) return null;
    const { f, ang } = best;
    const ux = Math.cos(ang), uy = Math.sin(ang);
    let q = best.q, extra = '';
    const lines: SnapLine[] = [];
    const rays: [Vec, Vec][] = [[f, q]];
    // Two rays (from two starts) crossing near the pointer: their crossing.
    for (const g of froms) {
      if (g === f) continue;
      const a2 = Math.round(Math.atan2(p.y - g.y, p.x - g.x) / ((this.settings.angleStep * Math.PI) / 180)) * ((this.settings.angleStep * Math.PI) / 180);
      const vx = Math.cos(a2), vy = Math.sin(a2), den = ux * vy - uy * vx;
      if (Math.abs(den) < 1e-9) continue;
      const tt = ((g.x - f.x) * vy - (g.y - f.y) * vx) / den, c = { x: f.x + ux * tt, y: f.y + uy * tt };
      if (tt > 0 && Math.hypot(c.x - p.x, c.y - p.y) <= thr * 1.5) { q = c; rays.push([g, c]); extra = ' where two guides cross'; break; }
    }
    // Slide along the ray to an alignment line (an object's edge or center, a guide) near the pointer.
    if (!extra) {
      const ax = Math.abs(ux) > 1e-6 ? this.best([q.x], 'x', thr) : null, ay = Math.abs(uy) > 1e-6 ? this.best([q.y], 'y', thr) : null;
      const pick = ax && (!ay || Math.abs(ax.delta) <= Math.abs(ay.delta)) ? { axis: 'x' as const, b: ax } : ay ? { axis: 'y' as const, b: ay } : null;
      if (pick) {
        const tt = pick.axis === 'x' ? (pick.b.v - f.x) / ux : (pick.b.v - f.y) / uy;
        if (tt > 0) { q = { x: f.x + ux * tt, y: f.y + uy * tt }; lines.push(...this.linesAt(pick.axis, pick.b.v, { x: q.x, y: q.y, w: 0, h: 0 })); extra = ` and ${pick.b.t ? (pick.b.t.id.startsWith('__artboard') ? 'the artboard' : 'an object') : 'a guide'}`; }
      }
    }
    let deg = ((-ang * 180) / Math.PI) % 360; if (deg < 0) deg += 360;
    return { p: q, lines, hint: { p: q, text: `${Math.round(deg * 10) / 10}° guide${extra}`, rays } };
  }

  /** A segment from `f` meeting an outline near `p` square on (perpendicular), or just grazing a curve (tangent). */
  private contact(p: Vec, f: Vec, thr: number): { p: Vec; text: string } | null {
    if (!this.segs.length) return null;
    const cell = Math.max(thr, 1e-6) * 2, map = this.bucket('seg', cell), S = this.segs;
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    let best: { p: Vec; d: number; text: string } | null = null;
    const seen = new Set<number>();
    const test = (i: number) => {
      if (seen.has(i)) return; seen.add(i);
      const ax = S[i * 4], ay = S[i * 4 + 1], bx = S[i * 4 + 2], by = S[i * 4 + 3];
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      if (L2 < 1e-12) return;
      // Perpendicular foot of f on this piece's line, when it lies on the piece.
      const t = ((f.x - ax) * dx + (f.y - ay) * dy) / L2;
      if (t >= 0 && t <= 1) {
        const q = { x: ax + dx * t, y: ay + dy * t }, d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d <= thr && Math.hypot(q.x - f.x, q.y - f.y) > thr && (!best || d < best.d)) best = { p: q, d, text: 'perpendicular to a path' };
      }
      // Tangent: the line from f runs along the outline at a joint where the outline turns past it.
      const j = i + 1;
      if (j < S.length / 4 && S[j * 4] === bx && S[j * 4 + 1] === by) {
        const ex = S[j * 4 + 2] - bx, ey = S[j * 4 + 3] - by;
        const turn = Math.abs(dx * ey - dy * ex) / (Math.sqrt(L2) * Math.hypot(ex, ey) || 1);
        if (turn > 0.35) return; // a corner, not a curve
        const c1 = (bx - f.x) * dy - (by - f.y) * dx, c2 = (bx - f.x) * ey - (by - f.y) * ex;
        if (c1 * c2 < 0) {
          const q = { x: bx, y: by }, d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d <= thr && (!best || d < best.d)) best = { p: q, d, text: 'tangent to a curve' };
        }
      }
    };
    for (let gx = cx - 1; gx <= cx + 1; gx++) for (let gy = cy - 1; gy <= cy + 1; gy++) for (const i of map.get(`${gx},${gy}`) ?? []) test(i);
    const b = best as { p: Vec; d: number; text: string } | null;
    return b ? { p: b.p, text: b.text } : null;
  }

  /** Snap one value along a line (a gradient stop, a width point) to the nearest candidate within `thr` (same units). */
  static snapValue(v: number, cands: { v: number; text: string }[], thr: number): { v: number; text: string } | null {
    let best: { v: number; text: string; d: number } | null = null;
    for (const c of cands) { const d = Math.abs(c.v - v); if (d <= thr && (!best || d < best.d)) best = { ...c, d }; }
    return best ? { v: best.v, text: best.text } : null;
  }

  /** Candidate pivot snap points: corners, edge midpoints and center of a box, plus guide intersections. */
  /**
   * Snap the rotation center: to the box's nine points and the selected objects' nodes first, then along their
   * outlines, then along the box's edges, then to everything else (snapPoint). `box` is the selection box's corners
   * in order (world); `own` the selected objects.
   */
  snapPivot(p: Vec, box: Vec[], pts: Vec[], own: string[], zoom: number, bypass = false): { p: Vec; text: string | null } {
    if (bypass || !this.settings.enabled) return { p, text: null };
    if (!this.settings.pivot) return { p: this.snapPoint(p, zoom).p, text: null };
    const thr = (this.settings.threshold * 1.5) / zoom;
    const near = (cands: Vec[], text: string) => { let best: Vec | null = null, bd = thr; for (const q of cands) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bd) { bd = d; best = q; } } return best ? { p: best, text } : null; };
    const onSegs = (rings: Vec[][], closed: boolean, text: string) => {
      let best: Vec | null = null, bd = thr;
      for (const r of rings) for (let i = 0; i < r.length - (closed ? 0 : 1); i++) {
        const a = r[i], c = r[(i + 1) % r.length], dx = c.x - a.x, dy = c.y - a.y, L2 = dx * dx + dy * dy;
        const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
        const q = { x: a.x + dx * t, y: a.y + dy * t }, d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d <= bd) { bd = d; best = q; }
      }
      return best ? { p: best, text } : null;
    };
    const nodes: Vec[] = [], rings: Vec[][] = [];
    for (const id of own) {
      const d = nodeGeometry(this.store, id);
      if (!d) continue;
      const m = this.store.worldMatrix(id);
      for (const sp of d) for (const n of sp.nodes) nodes.push(apply(m, n));
      for (const r of flattenPath(d, 0.5 / zoom, m)) rings.push(r.closed ? r.pts : [...r.pts, ...[...r.pts].reverse()]);
    }
    return near(pts, 'Center to box point') ?? near(nodes, 'Center to node') ?? onSegs(rings, true, 'Center on path') ?? onSegs([box], true, 'Center on box edge') ?? { p: this.snapPoint(p, zoom).p, text: null };
  }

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
      if (t.id.startsWith('__artboard')) continue;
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

const fmtGap = (v: number) => `${Math.round(v * 100) / 100}`;

/** The part of the infinite line through a and b inside box r (null when it misses the box). */
function clipLine(a: Vec, b: Vec, r: Rect): [Vec, Vec] | null {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) return null;
  let t0 = -Infinity, t1 = Infinity;
  const clip = (p: number, q: number) => { if (Math.abs(p) < 1e-12) return q >= 0; const t = q / p; if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t); return true; };
  if (!clip(-dx, a.x - r.x) || !clip(dx, r.x + r.w - a.x) || !clip(-dy, a.y - r.y) || !clip(dy, r.y + r.h - a.y) || t0 > t1) return null;
  return [{ x: a.x + dx * t0, y: a.y + dy * t0 }, { x: a.x + dx * t1, y: a.y + dy * t1 }];
}
export const clipLineToRect = clipLine;

/** Where segments i and j of a flat list (x1, y1, x2, y2…) cross, if they do. */
function segX(S: number[], i: number, j: number): Vec | null {
  const ax = S[i * 4], ay = S[i * 4 + 1], bx = S[i * 4 + 2], by = S[i * 4 + 3];
  const cx = S[j * 4], cy = S[j * 4 + 1], dx = S[j * 4 + 2], dy = S[j * 4 + 3];
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((cx - ax) * sy - (cy - ay) * sx) / den, u = ((cx - ax) * ry - (cy - ay) * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: ax + rx * t, y: ay + ry * t };
}
