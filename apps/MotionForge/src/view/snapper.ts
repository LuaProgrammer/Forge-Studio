// VectorForge's snapping engine (src/core/snapping/snapper.ts), reading MotionForge layers instead of its document:
// the targets are gathered in `prepare`; everything after that — the order things win in, construction guides,
// perpendicular / tangent contact, spacing, whole pixels, the labels — is VectorForge's code unchanged.
import { flatten } from '@forge/motion/core/geometry/path';
import { effAlive, effVisible } from '@forge/motion/core/groups';
import { evalLayer } from '@forge/motion/core/model/interp';
import { P } from '@forge/motion/core/model/project';
import { isAncestor, layerShape, layerWorld, shapeNodes, textLayout } from '@forge/motion/render/geometry';
import { S } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { gridSnap } from '@forge/drawing/grid';
import { shownGrid } from './grid';
import { SpatialIndex, type Rect } from './spatial-index';
import { worldBox } from './layer-box';

export type Vec = { x: number; y: number };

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
  /** Edges and center of the canvas. */
  artboard: boolean;
  /** The composition's grid, while it is shown. */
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
  angles: true, angleStep: 15, perpendicular: true, handles: true, stops: true, pivot: true };

/** The angle steps the construction guides can use (Preferences and the snapping popover list these). */
export const ANGLE_STEPS = [5, 7.5, 15, 22.5, 30, 45, 90];

/** Grid crossings catch from this many times the snap distance: they are few and far apart. */
const GRID_PULL = 1.75;

/** What a snap point is: shown in the label (“Cusp node to path”). */
export type SnapKind = 'cusp' | 'smooth' | 'mid' | 'bbox' | 'bboxMid' | 'center' | 'page' | 'pageMid' | 'pageCenter' | 'intersection' | 'path'
  | 'handle' | 'gradient' | 'stop' | 'point' | 'shapeCenter' | 'pivot' | 'baseline';
const KIND_NAME: Record<SnapKind, string> = { cusp: 'Cusp node', smooth: 'Smooth node', mid: 'Line midpoint', bbox: 'Bounding box corner', bboxMid: 'Bounding box midpoint', center: 'Object center', page: 'Canvas corner', pageMid: 'Canvas edge midpoint', pageCenter: 'Canvas center', intersection: 'Path intersection', path: 'Path',
  baseline: 'Text baseline', handle: 'Handle', gradient: 'Gradient end', stop: 'Gradient stop', point: 'Point', shapeCenter: 'Shape center', pivot: 'Rotation center' };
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
export interface SnapDistance { x1: number; y1: number; x2: number; y2: number; value: number }
export interface SnapResult { dx: number; dy: number; lines: SnapLine[]; distances: SnapDistance[]; hint?: SnapHint | null }

interface Target { id: string; r: Rect }

/**
 * Snapping (Illustrator's system behind Inkscape's magnet): alignment guides to other objects' edges and centers,
 * anchor points, the grid, outlines, equal spacing, ruler guides, the canvas, then whole pixels. Alt bypasses all of it.
 */
export class Snapper {
  settings: SnapSettings = { ...SNAP_DEFAULTS };
  /** Moving layers (and what is inside them), left out of the targets. */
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

  /** The box of what `prepare` left out (the moving selection), as it was then. */
  movingBox(): Rect | null { return this.srcBox ? { ...this.srcBox } : null; }
  /** Whole-pixel rounding is on (and snapping is on at all). */
  get pixelOn() { return this.settings.enabled && this.settings.pixel; }

  /**
   * Collect snap targets: every visible layer at the current time except `exclude` (and what is inside it). `skipPts`
   * leaves out single points: "layer:subpath:node" and "layer:anchor".
   */
  prepare(exclude: string[], view: Rect, skipPts?: Set<string>) {
    const ex = new Set(exclude);
    const moving = P.layers.filter((l) => ex.has(l.id));
    const out = (L) => ex.has(L.id) || moving.some((m) => isAncestor(m, L)) || moving.some((m) => isAncestor(L, m));
    this.index.clear();
    this.points = []; this.segs = []; this.sources = []; this.srcBox = null; this.ptGrid = this.segGrid = null;
    this.targets = [];
    const st = this.settings, segOwner: number[] = [];
    for (const L of P.layers) {
      if (out(L) || !effVisible(L) || !effAlive(L, S.t) || L.type === 'particles') continue;
      if (this.points.length > 8000) break;
      if (L.type !== 'null') {
        const b = worldBox(L);
        this.targets.push({ id: L.id, r: { x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 } });
      }
      this.collect(L, this.points, true, skipPts);
      if ((st.paths || st.intersections) && (L.type === 'path' || L.type === 'shape') && this.segs.length < 240000) {
        const ev = evalLayer(L, S.t), M = layerWorld(L, S.t, ev), owner = this.targets.length - 1;
        // Outlines with a node being dragged are left out: they move with the pointer.
        if (skipPts && [...skipPts].some((k) => k.startsWith(L.id + ':') && !k.endsWith(':anchor'))) continue;
        for (const f of flatten(layerShape(L, ev) || [])) {
          const pts = f.pts.map((q) => M.transformPoint(new DOMPoint(q[0], q[1])));
          for (let i = 0; i + 1 < pts.length; i++) { this.segs.push(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y); segOwner.push(owner); }
        }
      }
    }
    if (st.intersections) this.findIntersections(segOwner);
    // What moves: its own nodes and box points snap (Inkscape's snap sources).
    if (moving.length) {
      let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
      for (const L of moving) { const b = worldBox(L); bx0 = Math.min(bx0, b.x0); by0 = Math.min(by0, b.y0); bx1 = Math.max(bx1, b.x1); by1 = Math.max(by1, b.y1); }
      if (Number.isFinite(bx0)) {
        this.srcBox = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };
        const leaves = moving.flatMap((m) => (m.type === 'null' ? P.layers.filter((l) => isAncestor(m, l) && l.type !== 'null') : [m]));
        for (const L of leaves) { this.collect(L, this.sources, false); if (this.sources.length > 400) break; }
        this.boxPoints(this.srcBox, this.sources);
      }
    }
    if (this.settings.artboard) {
      // The canvas: its edges and middle for alignment, its corners, edge midpoints and center as points.
      const a = { x: 0, y: 0, w: P.w, h: P.h };
      this.targets.push({ id: '__artboard', r: a });
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) this.points.push({ p: { x: a.w * u, y: a.h * v }, kind: 'page' });
      for (const [u, v] of [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]) this.points.push({ p: { x: a.w * u, y: a.h * v }, kind: 'pageMid' });
      this.points.push({ p: { x: a.w / 2, y: a.h / 2 }, kind: 'pageCenter' });
    }
  }

  /** The snap points of one layer (nodes, midpoints, box points, text baselines, center and anchor), on the canvas. */
  private collect(L: any, out: SnapPt[], asTarget: boolean, skipPts?: Set<string>) {
    const st = this.settings;
    const ev = evalLayer(L, S.t), M = layerWorld(L, S.t, ev);
    const at = (x: number, y: number): Vec => { const q = M.transformPoint(new DOMPoint(x, y)); return { x: q.x, y: q.y }; };
    if ((L.type === 'path' || L.type === 'shape') && (st.point || st.smooth || st.midpoints)) {
      // Parametric shapes snap by their unrounded corners, like VectorForge's live shapes.
      const subs = (L.type === 'path' ? ev.path : shapeNodes(L, ev)) || [];
      let count = 0;
      for (let si = 0; si < subs.length; si++) {
        const sp = subs[si], N = sp.p.length;
        for (let i = 0; i < N; i++) {
          const v = sp.p[i];
          const smooth = Math.abs(v[2] || 0) + Math.abs(v[3] || 0) + Math.abs(v[4] || 0) + Math.abs(v[5] || 0) > 1e-6
            && Math.abs((v[2] || 0) * (v[5] || 0) - (v[3] || 0) * (v[4] || 0)) < 1e-6 * (1 + Math.hypot(v[2], v[3]) * Math.hypot(v[4], v[5]));
          const skipped = skipPts?.has(L.id + ':' + si + ':' + i);
          if (!skipped && (smooth ? st.smooth : st.point)) out.push({ p: at(v[0], v[1]), kind: smooth ? 'smooth' : 'cusp' });
          if (st.midpoints && (sp.c || i < N - 1) && N > 1 && !skipped && !skipPts?.has(L.id + ':' + si + ':' + ((i + 1) % N))) {
            const w = sp.p[(i + 1) % N];
            if (!v[4] && !v[5] && !w[2] && !w[3]) out.push({ p: at((v[0] + w[0]) / 2, (v[1] + w[1]) / 2), kind: 'mid' });
          }
          if (++count > (asTarget ? 2000 : 300)) return;
        }
      }
    }
    if (L.type === 'text' && st.point) { const tl = textLayout(L, ev); tl.lines.forEach((_s, i) => out.push({ p: at(tl.x, tl.y + tl.lh * (i + 0.85)), kind: 'baseline' })); }
    if (L.type !== 'null') {
      const b = worldBox(L);
      this.boxPoints({ x: b.x0, y: b.y0, w: b.x1 - b.x0, h: b.y1 - b.y0 }, out, L.type === 'image' || L.type === 'model' || L.type === 'text');
    }
    if (st.shapeCenters !== false && asTarget) {
      if (L.type === 'shape' && L.kind !== 'wave') out.push({ p: at(0, 0), kind: 'shapeCenter' });
      if (!skipPts?.has(L.id + ':anchor')) out.push({ p: at(ev.anchor[0], ev.anchor[1]), kind: 'pivot' });
    }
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

  /** One coordinate (a guide being dragged) onto the nearest node / snap point on that axis. */
  snapAxis(axis: 'x' | 'y', v: number, zoom: number): number | null {
    if (!this.settings.enabled) return null;
    const thr = this.settings.threshold / zoom;
    let best: number | null = null, bd = thr;
    for (const q of this.points) { const c = axis === 'x' ? q.p.x : q.p.y, d = Math.abs(c - v); if (d <= bd) { bd = d; best = c; } }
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
    if (this.settings.guides && Prefs.rulers !== false) for (const g of P.guides || []) if (g.a === axis) out.push({ v: g.v, t: null });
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
    const what = (b: { t: Target | null } | null) => (!b ? null : !b.t ? 'guide' : b.t.id.startsWith('__artboard') ? 'canvas' : 'object');
    const a = what(bx), b = what(by);
    if (!a && !b) return null;
    const names = [...new Set([a, b].filter(Boolean))];
    return { p: at, text: `Aligned with ${names.length > 1 ? `${names[0]} and ${names[1]}` : names[0] === 'canvas' ? 'the canvas' : `an ${names[0]}`.replace('an guide', 'a guide')}` };
  }


  /** The grid to snap to: the one on screen, while Snap to the grid is on. */
  private gridAt(zoom: number) { return this.settings.grid ? shownGrid(zoom) : null; }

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
    const bx = this.best([r.x, r.x + r.w / 2, r.x + r.w], 'x', thr);
    const by = this.best([r.y, r.y + r.h / 2, r.y + r.h], 'y', thr);
    const ex = bx ? null : this.between(r, 'x', thr), ey = by ? null : this.between(r, 'y', thr);
    res.dx = bx ? bx.delta : ex ?? this.fallback(r.x) - r.x;
    res.dy = by ? by.delta : ey ?? this.fallback(r.y) - r.y;
    const fr = { x: r.x + res.dx, y: r.y + res.dy, w: r.w, h: r.h };
    if (bx) res.lines.push(...this.linesAt('x', bx.v, fr));
    if (by) res.lines.push(...this.linesAt('y', by.v, fr));
    if (bx || by) res.hint = this.alignHint(bx, by, { x: bx ? bx.v : fr.x, y: by ? by.v : fr.y });
    if (this.settings.spacing) res.distances = this.distances(fr);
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
    if (g) {
      // A ruler guide within reach holds its axis, the grid the other one.
      const axis = (a: 'x' | 'y') => (this.settings.guides ? (P.guides || []).map((q: any) => ({ axis: q.a, pos: q.v })) : []).filter((q: any) => q.axis === a && Math.abs(q.pos - p[a]) <= thr).sort((m: any, n: any) => Math.abs(m.pos - p[a]) - Math.abs(n.pos - p[a]))[0]?.pos;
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
        if (tt > 0) { q = { x: f.x + ux * tt, y: f.y + uy * tt }; lines.push(...this.linesAt(pick.axis, pick.b.v, { x: q.x, y: q.y, w: 0, h: 0 })); extra = ` and ${pick.b.t ? (pick.b.t.id.startsWith('__artboard') ? 'the canvas' : 'an object') : 'a guide'}`; }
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
