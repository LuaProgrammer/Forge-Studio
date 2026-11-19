// Envelope Warp (Photoshop's Edit › Transform › Warp, Illustrator's Envelope Distort › Make with Warp): a 4 × 4 grid of
// control points (one bicubic Bézier patch) laid over the selection. Bend it and the artwork follows.
//
// The tool: select objects, then drag the grid's corners (their two handles come along; Alt moves a corner alone), its
// edge handles or inner points, or drag anywhere inside the grid to pull the surface there. The control bar has the
// classic warp styles (Arc, Bulge, Flag, Wave…) with a Bend amount and a direction. Enter applies, Esc cancels;
// switching tool or selecting other objects applies too.
//
// The artwork changes live but nothing is committed until the warp is applied, so Esc (or Ctrl+Z) simply reverts the
// document to how it was. Straight segments become curves and long segments are split first, so the outline follows
// the patch; handles are mapped through the patch's Jacobian at their anchor, so smooth points stay smooth.
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Anchor, PathData, SubPath, VNode } from '../model/types';
import { apply, invert, type Mat, type Rect, type Vec } from '../math/matrix';
import { bakeNode, normalizePathOrigin, topLevelSelection } from '../commands';
import { nodeGeometry, selectionBounds } from '../geometry/compute';
import { isLine, splitSegment } from '../geometry/path';
import { COLORS } from './draw';

export type WarpStyle = 'custom' | 'arc' | 'arcLower' | 'arcUpper' | 'bulge' | 'flag' | 'wave' | 'rise' | 'squeeze' | 'inflate';
export const WARP_STYLES: [WarpStyle, string][] = [
  ['custom', 'Custom'], ['arc', 'Arc'], ['arcLower', 'Arc Lower'], ['arcUpper', 'Arc Upper'], ['bulge', 'Bulge'],
  ['flag', 'Flag'], ['wave', 'Wave'], ['rise', 'Rise'], ['squeeze', 'Squeeze'], ['inflate', 'Inflate'],
];

/** 16 control points, row major: index j·4 + i, i across (u), j down (v). */
export type WarpGrid = Vec[];

// ───────────────────────── the patch ─────────────────────────

const B = (i: number, t: number) => { const s = 1 - t; return i === 0 ? s * s * s : i === 1 ? 3 * s * s * t : i === 2 ? 3 * s * t * t : t * t * t; };
/** Derivative of the cubic Bernstein basis. */
const dB = (i: number, t: number) => { const s = 1 - t; return i === 0 ? -3 * s * s : i === 1 ? 3 * s * s - 6 * s * t : i === 2 ? 6 * s * t - 3 * t * t : 3 * t * t; };

/** The patch at (u, v) in 0…1. */
export function patchPoint(g: WarpGrid, u: number, v: number): Vec {
  let x = 0, y = 0;
  for (let j = 0; j < 4; j++) { const bv = B(j, v); for (let i = 0; i < 4; i++) { const w = B(i, u) * bv, p = g[j * 4 + i]; x += w * p.x; y += w * p.y; } }
  return { x, y };
}
/** ∂P/∂u and ∂P/∂v at (u, v). */
export function patchJacobian(g: WarpGrid, u: number, v: number): { du: Vec; dv: Vec } {
  const du = { x: 0, y: 0 }, dv = { x: 0, y: 0 };
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const p = g[j * 4 + i], a = dB(i, u) * B(j, v), b = B(i, u) * dB(j, v);
    du.x += a * p.x; du.y += a * p.y; dv.x += b * p.x; dv.y += b * p.y;
  }
  return { du, dv };
}
/** (u, v) of a page point on the patch (Newton's method from the box guess); null when it's off the patch. */
export function patchInverse(g: WarpGrid, box: Rect, p: Vec): Vec | null {
  let u = (p.x - box.x) / (box.w || 1), v = (p.y - box.y) / (box.h || 1);
  for (let k = 0; k < 24; k++) {
    const q = patchPoint(g, u, v), { du, dv } = patchJacobian(g, u, v);
    const ex = q.x - p.x, ey = q.y - p.y, det = du.x * dv.y - du.y * dv.x;
    if (Math.abs(det) < 1e-12) return null;
    u -= (ex * dv.y - ey * dv.x) / det; v -= (du.x * ey - du.y * ex) / det;
    if (!Number.isFinite(u) || !Number.isFinite(v)) return null;
    if (Math.hypot(ex, ey) < 1e-6) break;
  }
  const e = 1e-4;
  return u >= -e && u <= 1 + e && v >= -e && v <= 1 + e && Math.hypot(patchPoint(g, u, v).x - p.x, patchPoint(g, u, v).y - p.y) < 0.5 ? { x: u, y: v } : null;
}

/** The unwarped grid over `box`. */
export function flatGrid(box: Rect): WarpGrid {
  const g: WarpGrid = [];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) g.push({ x: box.x + (box.w * i) / 3, y: box.y + (box.h * j) / 3 });
  return g;
}

/**
 * A warp style as control-point offsets, in fractions of the box (horizontal direction). `k` is the bend, −1…1;
 * positive bends up (or out).
 */
function styleOffset(style: WarpStyle, k: number, i: number, j: number): [number, number] {
  const inner = i === 1 || i === 2, mid = j === 1 || j === 2;
  switch (style) {
    case 'arc': return [0, inner ? -k : 0];
    case 'arcLower': return [0, inner ? k * (j / 3) : 0];
    case 'arcUpper': return [0, inner ? -k * (1 - j / 3) : 0];
    case 'bulge': return [0, inner ? -k * (1 - (2 * j) / 3) : 0];
    case 'flag': return [0, i === 1 ? -k * 0.8 : i === 2 ? k * 0.8 : 0];
    case 'wave': return [0, (i === 1 ? -k * 0.8 : i === 2 ? k * 0.8 : 0) * (1 - (2 * j) / 3)];
    case 'rise': return [0, -k * 0.6 * [0, 0, 1 / 3, 1][i]];
    case 'squeeze': return [mid ? (i === 0 ? k * 0.4 : i === 3 ? -k * 0.4 : 0) : 0, inner ? (j === 0 ? -k * 0.4 : j === 3 ? k * 0.4 : 0) : 0];
    case 'inflate': return [mid ? (i === 0 ? -k * 0.5 : i === 3 ? k * 0.5 : 0) : 0, inner ? (j === 0 ? -k * 0.5 : j === 3 ? k * 0.5 : 0) : 0];
    default: return [0, 0];
  }
}
/** The grid for a warp style over `box`. `bend` in % (−100…100); vertical bends along the height instead. */
export function styleGrid(box: Rect, style: WarpStyle, bend: number, vertical = false): WarpGrid {
  const g = flatGrid(box), k = Math.max(-1, Math.min(1, bend / 100));
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    // Vertical: the same style on the transposed grid (offsets swap axes; "up" becomes "left").
    const [du, dv] = vertical ? (([a, b]) => [b, a])(styleOffset(style, k, j, i)) : styleOffset(style, k, i, j);
    const p = g[j * 4 + i]; p.x += du * box.w; p.y += dv * box.h;
  }
  return g;
}

// ───────────────────────── mapping paths ─────────────────────────

/** Map path data (page coordinates) through the patch over `box`. */
export function warpPathData(d: PathData, box: Rect, g: WarpGrid): PathData {
  const bw = box.w || 1, bh = box.h || 1, U = (p: Vec) => ({ x: (p.x - box.x) / bw, y: (p.y - box.y) / bh });
  return d.map((sp): SubPath => {
    const c: SubPath = { closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a })) };
    const n = c.nodes.length, segs = c.closed ? n : n - 1;
    // Straight segments become curves (handles at thirds) so they can bend.
    for (let i = 0; i < segs; i++) {
      const a = c.nodes[i], b = c.nodes[(i + 1) % n];
      if (isLine(a, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, b)) {
        a.ox = a.x + (b.x - a.x) / 3; a.oy = a.y + (b.y - a.y) / 3; b.ix = b.x - (b.x - a.x) / 3; b.iy = b.y - (b.y - a.y) / 3;
      }
    }
    // Long segments (relative to the box) are split so the outline follows the patch.
    for (let i = segs - 1; i >= 0; i--) {
      const a = c.nodes[i], b = c.nodes[(i + 1) % c.nodes.length];
      const us = [a, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, b].map(U);
      const span = Math.max(Math.max(...us.map((q) => q.x)) - Math.min(...us.map((q) => q.x)), Math.max(...us.map((q) => q.y)) - Math.min(...us.map((q) => q.y)));
      const pieces = Math.max(1, Math.min(8, Math.ceil(span * 4)));
      for (let s = pieces; s >= 2; s--) splitSegment(c, i, (s - 1) / s);
    }
    return {
      closed: c.closed,
      nodes: c.nodes.map((a): Anchor => {
        const q = U(a), p = patchPoint(g, q.x, q.y), J = patchJacobian(g, q.x, q.y);
        const h = (hx: number, hy: number): Vec => { const ux = (hx - a.x) / bw, uy = (hy - a.y) / bh; return { x: p.x + J.du.x * ux + J.dv.x * uy, y: p.y + J.du.y * ux + J.dv.y * uy }; };
        const i = h(a.ix, a.iy), o = h(a.ox, a.oy);
        return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y };
      }),
    };
  });
}

const mapPath = (m: Mat, d: PathData): PathData => d.map((sp) => ({
  closed: sp.closed,
  nodes: sp.nodes.map((a) => { const p = apply(m, a), i = apply(m, { x: a.ix, y: a.iy }), o = apply(m, { x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }),
}));

// ───────────────────────── the tool ─────────────────────────

/** Corner index → its two neighbouring edge handles. */
const CORNER_HANDLES: Record<number, [number, number]> = { 0: [1, 4], 3: [2, 7], 12: [8, 13], 15: [14, 11] };
const isCorner = (k: number) => k in CORNER_HANDLES;
const isInner = (k: number) => k === 5 || k === 6 || k === 9 || k === 10;

export class EnvelopeWarpTool implements Tool {
  id = 'envelope' as const;
  cursor = 'crosshair';
  hint = 'Drag the grid’s corners, handles or inner points, or drag inside the grid to bend the surface · Alt: move a corner alone · Enter: apply · Esc: cancel';
  style: WarpStyle = 'arc';
  bend = 50;
  vertical = false;
  /** The objects being warped, the box the grid started from and the grid. */
  private ids: string[] = [];
  private box: Rect | null = null;
  grid: WarpGrid | null = null;
  /** Leaves and their page geometry before warping (filled in on the first change). */
  private leaves: { id: string; world: PathData; inv: Mat }[] | null = null;
  private drag: { kind: 'point'; k: number; start: Vec; g0: WarpGrid; alone: boolean } | { kind: 'surface'; uv: Vec; start: Vec; g0: WarpGrid } | null = null;
  private hot: number | null = null;
  private applying = false;

  constructor(private ed: Editor) {
    ed.store.on('selection', () => {
      if (ed.tool !== this || this.applying || this.drag) return;
      const now = topLevelSelection(ed.store);
      if (now.join() === this.ids.join()) return;
      this.applyWarp();
      this.load();
    });
  }

  /** A warp is pending (the document shows it but it isn't committed). Blocks the editor's own Undo. */
  pending() { return !!this.leaves; }
  busy() { return !!this.drag || this.pending(); }

  activate() { this.load(); }
  deactivate() { this.applyWarp(); this.ids = []; this.box = null; this.grid = null; }

  /** Lay a fresh grid over the selection (the current style is not applied until the user picks or edits it). */
  private load() {
    const s = this.ed.store;
    this.ids = topLevelSelection(s).filter((id) => !s.isLocked(id));
    const b = this.ids.length ? selectionBounds(s, this.ids) : null;
    // A flat line still gets a grid that can bend it.
    this.box = b ? { x: b.x, y: b.y, w: Math.max(b.w, 1), h: Math.max(b.h, 1) } : null;
    this.grid = this.box ? flatGrid(this.box) : null;
    this.leaves = null;
    this.ed.hooks.toolOptionsChanged?.();
    this.ed.requestRender();
  }

  /** Bake the leaves into paths and remember their geometry (done once, when the first change is made). */
  private begin(): boolean {
    if (this.leaves) return true;
    const s = this.ed.store;
    if (!this.ids.length) return false;
    const out: { id: string; world: PathData; inv: Mat }[] = [];
    let skipped = 0;
    const walk = (id: string) => {
      const n = s.get(id); if (!n || s.isLocked(id)) return;
      if (n.type === 'group' || n.type === 'layer') { n.children.forEach(walk); return; }
      if (n.type === 'text' || n.type === 'image' || n.type === 'clone') { skipped++; return; }
      if (n.type !== 'path') bakeNode(s, id);
      const geo = nodeGeometry(s, id); if (!geo) return;
      const m = s.worldMatrix(id);
      out.push({ id, world: mapPath(m, geo), inv: invert(m) });
    };
    this.ids.forEach(walk);
    this.leaves = out;
    if (skipped) this.ed.status(`${skipped} text, image or clone object${skipped > 1 ? 's' : ''} can't be warped (convert to paths first)`);
    return true;
  }

  /** Put the warped artwork into the document (not committed). */
  private preview() {
    if (!this.begin() || !this.grid || !this.box) return;
    const s = this.ed.store;
    for (const L of this.leaves!) s.update(L.id, { d: mapPath(L.inv, warpPathData(L.world, this.box, this.grid)) } as Partial<VNode>, true);
    s.emit('change');
    this.ed.requestRender();
  }

  /** Pick a style (control bar): the grid becomes that style. */
  setStyle(style: WarpStyle, bend = this.bend, vertical = this.vertical) {
    this.style = style; this.bend = bend; this.vertical = vertical;
    if (!this.box) { this.ed.hooks.toolOptionsChanged?.(); return; }
    if (style !== 'custom') { this.grid = styleGrid(this.box, style, bend, vertical); this.preview(); }
    this.ed.hooks.toolOptionsChanged?.();
  }

  /** Commit the warp. */
  applyWarp() {
    if (!this.leaves) return;
    const s = this.ed.store;
    this.applying = true;
    for (const L of this.leaves) normalizePathOrigin(s, L.id);
    this.leaves = null;
    s.emit('change');
    s.commit('Envelope warp');
    this.applying = false;
    if (this.box) this.load();
  }
  /** Throw the warp away: the document goes back to the last committed state. */
  cancel() {
    if (this.leaves) { this.applying = true; this.ed.store.revert(); this.ed.store.emit('change'); this.applying = false; }
    this.leaves = null;
    if (this.box) this.grid = flatGrid(this.box);
    this.ed.hooks.toolOptionsChanged?.();
    this.ed.requestRender();
  }
  /** Back to a flat grid (keeps the warp pending so Apply/Cancel still work). */
  reset() { if (this.box) { this.grid = flatGrid(this.box); this.style = 'custom'; if (this.leaves) this.preview(); this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); } }

  private hitPoint(screen: Vec): number | null {
    if (!this.grid) return null;
    // Corners first, then edge handles, then inner points.
    const order = [0, 3, 12, 15, 1, 2, 4, 7, 8, 11, 13, 14, 5, 6, 9, 10];
    for (const k of order) { const q = this.ed.viewport.toScreen(this.grid[k]); if (Math.hypot(q.x - screen.x, q.y - screen.y) <= 7 * this.ed.cues.handleSize) return k; }
    return null;
  }

  key(e: KeyboardEvent) {
    if (e.key === 'Enter' && this.pending()) { this.applyWarp(); this.ed.status('Warp applied'); return true; }
    if (e.key === 'Escape' && this.pending()) { this.cancel(); this.ed.status('Warp cancelled'); return true; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && this.pending()) { this.cancel(); this.ed.status('Warp cancelled'); return true; }
    return false;
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const k = this.hitPoint(e.screen);
    if (k !== null && this.grid) { this.drag = { kind: 'point', k, start: e.world, g0: this.grid.map((p) => ({ ...p })), alone: e.alt }; return; }
    if (this.grid && this.box) {
      const uv = patchInverse(this.grid, this.box, e.world);
      if (uv) { this.drag = { kind: 'surface', uv, start: e.world, g0: this.grid.map((p) => ({ ...p })) }; return; }
    }
    // Off the grid: pick another object (the pending warp is applied by the selection change).
    const hit = this.ed.hit(e.world);
    this.ed.store.setSelection(hit ? [hit] : []);
  }

  move(e: PointerInfo, dragging: boolean) {
    const d = this.drag;
    if (!dragging || !d || !this.grid) {
      const k = this.hitPoint(e.screen);
      if (k !== this.hot) { this.hot = k; this.ed.requestRender(); }
      this.ed.setCursor(k !== null ? 'pointer' : this.grid && this.box && patchInverse(this.grid, this.box, e.world) ? 'move' : 'crosshair');
      return;
    }
    const dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
    const g = d.g0.map((p) => ({ ...p }));
    if (d.kind === 'point') {
      const moved = [d.k, ...(isCorner(d.k) && !d.alone ? CORNER_HANDLES[d.k] : [])];
      for (const k of moved) { g[k].x += dx; g[k].y += dy; }
    } else {
      // Move the surface point under the pointer exactly with it: each control point moves by its weight there,
      // scaled so the weights' squares add up to one (the smallest change that does it).
      const w = Array.from({ length: 16 }, (_, k) => B(k % 4, d.uv.x) * B(Math.floor(k / 4), d.uv.y)), ss = w.reduce((a, b) => a + b * b, 0) || 1;
      for (let k = 0; k < 16; k++) { g[k].x += (dx * w[k]) / ss; g[k].y += (dy * w[k]) / ss; }
    }
    this.grid = g;
    this.preview();
  }

  up() {
    if (!this.drag) return;
    this.drag = null;
    if (this.style !== 'custom') { this.style = 'custom'; }
    this.ed.hooks.toolOptionsChanged?.();
    this.ed.requestRender();
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const g = this.grid; if (!g) return;
    const ed = this.ed, k = ed.dpr, hs = ed.cues.handleSize, S = (p: Vec) => { const q = ed.viewport.toScreen(p); return [q.x * k, q.y * k] as const; };
    ctx.save();
    // The patch's lines at thirds.
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k; ctx.globalAlpha = 0.85;
    ctx.beginPath();
    for (let l = 0; l <= 3; l++) {
      const t = l / 3;
      for (let n = 0; n <= 24; n++) { const p = S(patchPoint(g, n / 24, t)); n ? ctx.lineTo(...p) : ctx.moveTo(...p); }
      for (let n = 0; n <= 24; n++) { const p = S(patchPoint(g, t, n / 24)); n ? ctx.lineTo(...p) : ctx.moveTo(...p); }
    }
    ctx.stroke();
    // Corner handles.
    ctx.globalAlpha = 0.6; ctx.setLineDash([3 * k, 3 * k]); ctx.beginPath();
    for (const c of [0, 3, 12, 15]) for (const hnd of CORNER_HANDLES[c]) { ctx.moveTo(...S(g[c])); ctx.lineTo(...S(g[hnd])); }
    ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1;
    for (let i = 0; i < 16; i++) {
      const [x, y] = S(g[i]), hot = i === this.hot || (this.drag?.kind === 'point' && this.drag.k === i);
      ctx.beginPath();
      if (isCorner(i)) { const r = 4 * k * hs; ctx.rect(x - r, y - r, r * 2, r * 2); } else ctx.arc(x, y, (isInner(i) ? 3 : 3.5) * k * hs, 0, Math.PI * 2);
      ctx.fillStyle = hot ? COLORS.accent : isInner(i) ? 'rgba(255,255,255,.7)' : '#ffffff';
      ctx.fill(); ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k; ctx.stroke();
    }
    ctx.restore();
  }
}
