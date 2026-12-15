// Envelope Warp (Photoshop's Edit › Transform › Warp, Illustrator's Envelope Distort › Make with Warp): a 4 × 4 grid of
// control points (one bicubic Bézier patch) laid over the selection. Bend it and the artwork follows.
//
// The warp is live and re-editable: each object gets an `envelope` path effect (Path Effects panel) holding the grid
// in its own coordinates, so the original stays untouched underneath. Select a warped object with this tool and its
// grid comes back; Release removes the warp, Expand bakes it into paths. Text is warped as its outlines and stays
// editable text.
//
// The tool: drag the grid's corners (their two handles come along; Alt moves a corner alone), its edge handles or
// inner points, or drag anywhere inside the grid to pull the surface there. The control bar has the classic warp
// styles (Arc, Bulge, Flag, Wave…) with a Bend amount and a direction. Every drag or style change is one undo step.
import { held } from '../bindings';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { VNode } from '@forge/drawing/model/types';
import { apply, invert, multiply, type Mat, type Rect, type Vec } from '@forge/drawing/math/matrix';
import { bakeNode, topLevelSelection } from '@forge/drawing/commands';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import type { PathEffect } from '@forge/drawing/geometry/effects';
import { COLORS } from './draw';
import { uid } from '@forge/drawing/model/factory';
import { B, boxToUnit, flatGrid, patchInverse, patchPoint, styleGrid, type WarpGrid, type WarpStyle } from '@forge/drawing/geometry/envelope';
export { flatGrid, patchInverse, patchJacobian, patchPoint, styleGrid, warpPathData, WARP_STYLES, type WarpGrid, type WarpStyle } from '@forge/drawing/geometry/envelope';

/** Objects a warp can sit on (as a path effect). */
const WARPABLE = new Set(['path', 'rect', 'ellipse', 'star', 'boolean', 'offset', 'text']);
const UNIT: Rect = { x: 0, y: 0, w: 1, h: 1 };

// ───────────────────────── the tool ─────────────────────────

/** Corner index → its two neighbouring edge handles. */
const CORNER_HANDLES: Record<number, [number, number]> = { 0: [1, 4], 3: [2, 7], 12: [8, 13], 15: [14, 11] };
const isCorner = (k: number) => k in CORNER_HANDLES;
const isInner = (k: number) => k === 5 || k === 6 || k === 9 || k === 10;

/**
 * What the two live warp tools (Envelope, Perspective) share: which objects they act on, the control points laid over
 * the selection, writing them into each object's path effect, and Reset / Release / Expand.
 */
export abstract class LiveWarpTool implements Tool {
  abstract id: 'envelope' | 'perspective';
  abstract hint: string;
  /** The path effect it writes and the name its undo steps carry. */
  protected abstract kind: 'envelope' | 'perspective';
  protected abstract label: string;
  /** Control points over `box` doing nothing. */
  protected abstract flat(box: Rect): Vec[];
  /** What an object's effect holds: `D` (its own points → the unit square) and the control points in its own space. */
  protected abstract read(e: PathEffect): { D: Mat; pts: Vec[] };
  protected abstract data(D: number[], pts: Vec[]): Partial<PathEffect>;

  cursor = 'crosshair';
  /** The selected objects, the warpable leaves under them, and the grid's frame (unit square → page). */
  protected ids: string[] = [];
  protected leaves: string[] = [];
  protected frame: Mat | null = null;
  /** The control points on the page (the envelope's 4 × 4 grid, or the perspective's four corners). */
  grid: Vec[] | null = null;
  protected drag: unknown = null;
  private writing = false;

  constructor(protected ed: Editor) {
    const reload = () => { if (ed.tool === this && !this.writing && !this.drag) this.load(); };
    ed.store.on('selection', reload);
    // Undo / redo or edits elsewhere (Path Effects panel) bring the grid back in line with the document.
    ed.store.on('history', reload);
  }

  private find(n: VNode | null | undefined) { return n?.effects?.find((e) => e.kind === this.kind); }
  /** Nothing is ever pending: each change is committed. Kept for the control bar and Undo routing. */
  pending() { return false; }
  busy() { return !!this.drag; }
  /** The selection has this live warp (Release / Expand). */
  warped() { return this.leaves.some((id) => !!this.find(this.ed.store.get(id))); }

  activate() { this.load(); }
  deactivate() { if (this.drag) { this.drag = null; this.ed.store.commit(this.label); } this.ids = []; this.leaves = []; this.frame = null; this.grid = null; }

  /** The grid of the selection: an existing warp's, else a flat one over the selection's box. */
  protected load() {
    const s = this.ed.store;
    this.ids = topLevelSelection(s).filter((id) => !s.isLocked(id));
    const leaves: string[] = [];
    let skipped = 0;
    const walk = (id: string) => {
      const n = s.get(id); if (!n || s.isLocked(id)) return;
      if (n.type === 'group' || n.type === 'layer') { n.children.forEach(walk); return; }
      if (!WARPABLE.has(n.type)) { skipped++; return; }
      leaves.push(id);
    };
    this.ids.forEach(walk);
    this.leaves = leaves;
    this.grid = null; this.frame = null;
    const first = leaves.find((id) => this.find(s.get(id)));
    if (first) {
      // Reopen: the warp's points and frame, back in page coordinates.
      const e = this.read(this.find(s.get(first))!), W = s.worldMatrix(first);
      this.frame = multiply(W, invert(e.D));
      this.grid = e.pts.map((p) => apply(W, p));
    } else if (leaves.length) {
      const b = selectionBounds(s, this.ids);
      if (b) {
        // A flat line still gets a grid that can bend it. The box is measured without any live warp.
        const box = { x: b.x, y: b.y, w: Math.max(b.w, 1), h: Math.max(b.h, 1) };
        this.frame = invert(boxToUnit(box));
        this.grid = this.flat(box);
      }
    }
    this.loaded(!!first);
    if (skipped && this.ids.length) this.ed.status(`${skipped} image or clone object${skipped > 1 ? 's' : ''} can't be warped`);
    this.ed.hooks.toolOptionsChanged?.();
    this.ed.requestRender();
  }
  protected loaded(_reopened: boolean) {}

  /** A box around the frame (the guess for finding a point on the warped surface). */
  protected box(): Rect {
    const f = this.frame!, c = [apply(f, { x: 0, y: 0 }), apply(f, { x: 1, y: 0 }), apply(f, { x: 0, y: 1 }), apply(f, { x: 1, y: 1 })];
    const xs = c.map((p) => p.x), ys = c.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }

  /** Write the points into every leaf's warp effect (adding one where missing). `label` commits. */
  protected write(label?: string) {
    if (!this.grid || !this.frame) return;
    const s = this.ed.store, toUnit = invert(this.frame);
    this.writing = true;
    for (const id of this.leaves) {
      const n = s.get(id); if (!n) continue;
      const W = s.worldMatrix(id), Wi = invert(W);
      const data = this.data([...multiply(toUnit, W)], this.grid.map((p) => apply(Wi, p)));
      const list = n.effects ?? [], has = list.some((e) => e.kind === this.kind);
      const effects: PathEffect[] = has ? list.map((e) => (e.kind === this.kind ? { ...e, on: true, ...data } : e)) : [...list, { id: uid('fx'), kind: this.kind, on: true, ...data }];
      s.update(id, { effects } as Partial<VNode>, !label);
    }
    s.emit('change');
    if (label) s.commit(label);
    this.writing = false;
    this.ed.requestRender();
  }

  /** Back to a flat grid (the warp stays, doing nothing, until released). */
  reset() { if (this.frame) { this.grid = this.flat(UNIT).map((p) => apply(this.frame!, p)); this.loaded(false); this.write(`Reset ${this.label.toLowerCase()}`); this.ed.hooks.toolOptionsChanged?.(); } }

  /** Remove the warp from the selection (the artwork goes back to its own shape). */
  release() {
    const s = this.ed.store;
    this.writing = true;
    for (const id of this.leaves) { const n = s.get(id); if (this.find(n)) s.update(id, { effects: n!.effects!.filter((e) => e.kind !== this.kind) } as Partial<VNode>, true); }
    s.emit('change'); s.commit(`Release ${this.label.toLowerCase()}`);
    this.writing = false;
    this.load();
  }

  /** Bake the warp (and any other effects) into plain paths. Text becomes outlines. */
  expand() {
    const s = this.ed.store;
    this.writing = true;
    let n = 0;
    for (const id of this.leaves) if (this.find(s.get(id)) && bakeNode(s, id)) n++;
    if (n) s.commit(`Expand ${this.label.toLowerCase()}`);
    this.writing = false;
    this.load();
  }

  /** Kept for callers of the old pending model: commits are immediate now. */
  applyWarp() {}
  cancel() {}

  key() { return false; }

  abstract down(e: PointerInfo): void;
  abstract move(e: PointerInfo, dragging: boolean): void;
  abstract up(): void;
  abstract overlay(ctx: CanvasRenderingContext2D): void;
}

export class EnvelopeWarpTool extends LiveWarpTool {
  id = 'envelope' as const;
  protected kind = 'envelope' as const;
  protected label = 'Envelope warp';
  hint = 'Drag the grid’s corners, handles or inner points, or drag inside the grid to bend the surface · Alt: move a corner alone · the warp stays live: Release removes it, Expand makes paths';
  style: WarpStyle = 'custom';
  bend = 50;
  vertical = false;
  declare protected drag: { kind: 'point'; k: number; start: Vec; g0: WarpGrid; alone: boolean } | { kind: 'surface'; uv: Vec; start: Vec; g0: WarpGrid } | null;
  private hot: number | null = null;

  protected flat(box: Rect) { return flatGrid(box); }
  protected read(e: PathEffect) { return { D: e.env!.D as Mat, pts: e.env!.grid }; }
  protected data(D: number[], grid: Vec[]) { return { env: { D, grid } }; }
  protected override loaded() { this.style = 'custom'; }

  /** Pick a style (control bar): the grid becomes that style. */
  setStyle(style: WarpStyle, bend = this.bend, vertical = this.vertical) {
    this.style = style; this.bend = bend; this.vertical = vertical;
    if (!this.frame) { this.ed.hooks.toolOptionsChanged?.(); return; }
    if (style !== 'custom') { this.grid = styleGrid(UNIT, style, bend, vertical).map((p) => apply(this.frame!, p)); this.write(this.label); }
    this.ed.hooks.toolOptionsChanged?.();
  }

  private hitPoint(screen: Vec): number | null {
    if (!this.grid) return null;
    // Corners first, then edge handles, then inner points.
    const order = [0, 3, 12, 15, 1, 2, 4, 7, 8, 11, 13, 14, 5, 6, 9, 10];
    for (const k of order) { const q = this.ed.viewport.toScreen(this.grid[k]); if (Math.hypot(q.x - screen.x, q.y - screen.y) <= 7 * this.ed.cues.handleSize) return k; }
    return null;
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const k = this.hitPoint(e.screen);
    if (k !== null && this.grid) { this.drag = { kind: 'point', k, start: e.world, g0: this.grid.map((p) => ({ ...p })), alone: held('node.break', e) }; this.ed.snapper.prepare(this.ed.store.selection, this.ed.viewport.visibleWorld()); return; }
    if (this.grid && this.frame) {
      const uv = patchInverse(this.grid, this.box(), e.world);
      if (uv) { this.drag = { kind: 'surface', uv, start: e.world, g0: this.grid.map((p) => ({ ...p })) }; return; }
    }
    // Off the grid: pick another object (its own envelope, if it has one, comes up).
    const hit = this.ed.hit(e.world);
    this.ed.store.setSelection(hit ? [hit] : []);
  }

  move(e: PointerInfo, dragging: boolean) {
    const d = this.drag;
    if (!dragging || !d || !this.grid) {
      const k = this.hitPoint(e.screen);
      if (k !== this.hot) { this.hot = k; this.ed.requestRender(); }
      this.ed.setCursor(k !== null ? 'pointer' : this.grid && this.frame && patchInverse(this.grid, this.box(), e.world) ? 'move' : 'crosshair');
      return;
    }
    let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
    if (d.kind === 'point') {
      // The grabbed point snaps (to the art around, guides, the envelope's other points); Ctrl: no snapping (Alt
      // already moves a corner without its handles).
      const p0 = d.g0[d.k];
      const others = d.g0.map((p) => ({ p, text: 'Envelope point' })).filter((_, j) => j !== d.k);
      const sp = this.ed.snapper.snapDrag({ x: p0.x + dx, y: p0.y + dy }, this.ed.viewport.zoom, { bypass: held('envelope.free', e), what: 'handle', handle: true, extra: others });
      dx = sp.p.x - p0.x; dy = sp.p.y - p0.y; this.ed.overlay.lines = sp.lines;
    }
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
    this.write();
  }

  up() {
    this.ed.overlay.lines = []; this.ed.snapper.hint = null;
    if (!this.drag) return;
    const moved = this.drag;
    this.drag = null;
    if (moved) this.write(this.label);
    this.style = 'custom';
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
