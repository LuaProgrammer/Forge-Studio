import { toolKey, held } from '../bindings';
import { apply, invert, type Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import { createNode } from '@forge/drawing/model/factory';
import type { Anchor, PathNode, StarNode, SubPath } from '@forge/drawing/model/types';
import { anchor } from '@forge/drawing/geometry/path';
import { liveSpiral, pathSig, spiralNode, spiralPath, spiralPoint, type LiveSpiral, type SpiralParams } from '@forge/drawing/geometry/spiral';
import { fitRing } from '@forge/drawing/geometry/fit';
import { simplifyClosedJS } from '@forge/drawing/geometry/boolean';
import { normalizePathOrigin } from '@forge/drawing/commands';
import { COLORS, fmt, label } from './draw';
import { hoverSnap } from './hover-snap';

const toParent = (ed: Editor, parent: string | null, p: Vec) => apply(invert(ed.store.worldMatrix(parent)), p);
const snapAngle = (a: Vec, b: Vec, step = Math.PI / 4): Vec => {
  const ang = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / step) * step, L = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: a.x + Math.cos(ang) * L, y: a.y + Math.sin(ang) * L };
};

/** Insert a finished path given in world coordinates. */
function insertPath(ed: Editor, sub: SubPath[], open: boolean, name = 'Path'): string {
  const s = ed.store, parent = s.insertionParent();
  const inv = invert(s.worldMatrix(parent));
  const local = sub.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => {
    const p = apply(inv, a), i = apply(inv, { x: a.ix, y: a.iy }), o = apply(inv, { x: a.ox, y: a.oy });
    return { x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y, smooth: a.smooth };
  }) }));
  const node = createNode({ type: 'path', name, d: local, style: ed.newStyle(open) });
  s.insert(node, parent);
  normalizePathOrigin(s, node.id);
  s.setSelection([node.id]);
  return node.id;
}

/** Draws a live preview (world-space subpaths) in the overlay. */
function preview(ed: Editor, ctx: CanvasRenderingContext2D, sub: SubPath[]) {
  const k = ed.dpr, vp = ed.viewport;
  const S = (x: number, y: number) => { const q = vp.toScreen({ x, y }); return [q.x * k, q.y * k] as const; };
  ctx.beginPath();
  for (const sp of sub) {
    if (!sp.nodes.length) continue;
    ctx.moveTo(...S(sp.nodes[0].x, sp.nodes[0].y));
    const n = sp.nodes.length, cnt = sp.closed ? n : n - 1;
    for (let i = 0; i < cnt; i++) { const a = sp.nodes[i], b = sp.nodes[(i + 1) % n]; ctx.bezierCurveTo(...S(a.ox, a.oy), ...S(b.ix, b.iy), ...S(b.x, b.y)); }
    if (sp.closed) ctx.closePath();
  }
  ctx.strokeStyle = COLORS.accent; ctx.lineWidth = 1.5 * k; ctx.stroke();
}

// ───────────────────────── Pencil ─────────────────────────

/** Pencil (Inkscape P, Illustrator N): freehand, fitted to smooth Béziers. Ends near the start close the path. */
export class PencilTool implements Tool {
  id = 'pencil' as const;
  cursor = 'crosshair';
  hint = 'Drag to draw freehand · ends near the start close the shape · smoothness in the control bar';
  private pts: Vec[] = [];
  constructor(private ed: Editor) {}
  busy() { return this.pts.length > 0; }
  down(e: PointerInfo) { this.pts = [e.world]; }
  move(e: PointerInfo, dragging: boolean) {
    if (!dragging || !this.pts.length) return;
    const last = this.pts[this.pts.length - 1];
    if (Math.hypot(e.world.x - last.x, e.world.y - last.y) * this.ed.viewport.zoom >= 2) { this.pts.push(e.world); this.ed.requestRender(); }
  }
  up() {
    const pts = this.pts; this.pts = [];
    if (pts.length < 2) return;
    const z = this.ed.viewport.zoom;
    const first = pts[0], last = pts[pts.length - 1];
    const closed = pts.length > 8 && Math.hypot(first.x - last.x, first.y - last.y) * z < 12;
    if (closed) pts.pop();
    // Smoothness 0–100 → fitting error 0.5–8 screen px.
    const err = (0.5 + (this.ed.options.pencilSmooth / 100) * 7.5) / z;
    const simplified = closed ? simplifyClosedJS(pts, err / 3) : rdpOpen(pts, err / 3);
    const sp = fitRing(simplified, closed, err, 60);
    insertPath(this.ed, [sp], !closed, 'Pencil');
    this.ed.store.commit('Pencil');
  }
  overlay(ctx: CanvasRenderingContext2D) {
    if (this.pts.length < 2) return;
    const k = this.ed.dpr;
    ctx.beginPath();
    this.pts.forEach((p, i) => { const q = this.ed.viewport.toScreen(p); i ? ctx.lineTo(q.x * k, q.y * k) : ctx.moveTo(q.x * k, q.y * k); });
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = 1.5 * k; ctx.stroke();
    // Letting go here closes the shape: the start lights up (Inkscape).
    const a = this.ed.viewport.toScreen(this.pts[0]), b = this.ed.viewport.toScreen(this.pts[this.pts.length - 1]);
    const closes = this.pts.length > 8 && Math.hypot(a.x - b.x, a.y - b.y) < 12;
    ctx.beginPath(); ctx.arc(a.x * k, a.y * k, (closes ? 6 : 3.5) * k, 0, Math.PI * 2);
    ctx.fillStyle = closes ? '#ff4f5e' : COLORS.accent; ctx.fill();
    if (closes) { ctx.strokeStyle = '#fff'; ctx.lineWidth = k; ctx.stroke(); }
  }
}

function rdpOpen(pts: Vec[], tol: number): Vec[] {
  if (pts.length < 3) return pts;
  const a = pts[0], b = pts[pts.length - 1];
  let max = -1, idx = 0;
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i];
    const d = L < 1e-9 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / L;
    if (d > max) { max = d; idx = i; }
  }
  if (max <= tol) return [a, b];
  return [...rdpOpen(pts.slice(0, idx + 1), tol).slice(0, -1), ...rdpOpen(pts.slice(idx), tol)];
}

// ───────────────────────── Line / Arc / Spiral ─────────────────────────

abstract class DragShape implements Tool {
  abstract id: 'line' | 'arc' | 'spiral' | 'polygon' | 'star';
  cursor = 'crosshair';
  abstract hint: string;
  protected a: Vec | null = null;
  protected b: Vec | null = null;
  protected mods = { shift: false, ctrl: false, alt: false };
  constructor(protected ed: Editor) {}
  busy() { return !!this.a; }
  down(e: PointerInfo) { this.ed.snapper.prepare([], this.ed.viewport.visibleWorld()); this.a = this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, !!e.free).p; this.b = this.a; }
  move(e: PointerInfo, dragging: boolean) {
    if (!dragging && !this.a) { hoverSnap(this.ed, e); return; }
    if (!dragging || !this.a) return;
    this.mods = { shift: held('line.angle', e), ctrl: !!e.constrain, alt: e.alt };
    // The end snaps as a segment from the start: construction guides through it, square onto a path (VectorCraft).
    const sp = this.ed.snapper.snapDrag(e.world, this.ed.viewport.zoom, { bypass: !!e.free, what: 'point', from: this.a });
    this.b = sp.p; this.ed.overlay.lines = sp.lines;
    this.ed.requestRender();
  }
  up() {
    const a = this.a, b = this.b; this.a = this.b = null; this.ed.overlay.lines = [];
    if (!a || !b || Math.hypot(b.x - a.x, b.y - a.y) * this.ed.viewport.zoom < 3) return;
    this.commit(a, b);
  }
  abstract geometry(a: Vec, b: Vec): SubPath[];
  protected commit(a: Vec, b: Vec) { insertPath(this.ed, this.geometry(a, b), this.open(), this.id[0].toUpperCase() + this.id.slice(1)); this.ed.store.commit(this.id); }
  protected open() { return true; }
  overlay(ctx: CanvasRenderingContext2D) { if (this.a && this.b) preview(this.ed, ctx, this.geometry(this.a, this.b)); }
}

/** Line segment (Illustrator \): Ctrl/Shift snaps to 15°/45°. */
export class LineTool extends DragShape {
  id = 'line' as const;
  hint = 'Drag a straight line · Shift: 45° · Ctrl: 15°';
  geometry(a: Vec, b: Vec): SubPath[] {
    const e = this.mods.ctrl ? snapAngle(a, b, Math.PI / 12) : this.mods.shift ? snapAngle(a, b) : b;
    return [{ closed: false, nodes: [anchor(a.x, a.y), anchor(e.x, e.y)] }];
  }
  override overlay(ctx: CanvasRenderingContext2D) {
    super.overlay(ctx);
    if (this.a && this.b) {
      const g = this.geometry(this.a, this.b)[0].nodes, k = this.ed.dpr;
      const len = Math.hypot(g[1].x - g[0].x, g[1].y - g[0].y), ang = (-Math.atan2(g[1].y - g[0].y, g[1].x - g[0].x) * 180) / Math.PI;
      const q = this.ed.viewport.toScreen(g[1]);
      label(ctx, `${fmt(len)} px · ${fmt(ang)}°`, { x: q.x * k + 40 * k, y: q.y * k + 14 * k }, k, COLORS.accent);
    }
  }
}

/** Arc (Illustrator): a quarter-ellipse arc between the drag points. Concave/closed options in the control bar. */
export class ArcTool extends DragShape {
  id = 'arc' as const;
  hint = 'Drag an arc · Shift: equal sides · options (closed, concave) in the control bar';
  geometry(a: Vec, b: Vec): SubPath[] {
    let w = b.x - a.x, h = b.y - a.y;
    if (this.mods.shift) { const m = Math.max(Math.abs(w), Math.abs(h)); w = m * Math.sign(w || 1); h = m * Math.sign(h || 1); }
    const concave = this.ed.options.arcConcave;
    // Corner of the arc: convex arcs bulge away from the a→b diagonal.
    const c = concave ? { x: a.x, y: a.y + h } : { x: a.x + w, y: a.y };
    const k = 0.5522847498;
    const p0 = a, p1 = { x: a.x + w, y: a.y + h };
    const n0 = { x: p0.x, y: p0.y, ix: p0.x, iy: p0.y, ox: p0.x + (c.x - p0.x) * k, oy: p0.y + (c.y - p0.y) * k };
    const n1 = { x: p1.x, y: p1.y, ix: p1.x + (c.x - p1.x) * k, iy: p1.y + (c.y - p1.y) * k, ox: p1.x, oy: p1.y };
    const nodes: Anchor[] = [n0, n1];
    if (this.ed.options.arcClosed) nodes.push(anchor(c.x, c.y));
    return [{ closed: this.ed.options.arcClosed, nodes }];
  }
  protected override open() { return !this.ed.options.arcClosed; }
}

/**
 * Spiral (Inkscape I / F9), with Inkscape's spiral editing: the spiral keeps its recipe (turns, divergence, inner
 * radius), and the selected spiral shows two handles.
 *  • Drag from the center to draw one (Ctrl: the end snaps to 15°).
 *  • Outer handle: drag around to roll / unroll it (more or fewer turns, the radius follows the pointer);
 *    Shift+drag: turn and scale it as a whole; Alt+drag: scale only; Ctrl: 15° steps.
 *  • Inner handle: drag to roll it up from the middle (inner radius); Alt+drag up / down: divergence;
 *    Shift+click: divergence back to 1; Alt+click: inner radius back to 0.
 * Editing its nodes by hand makes it an ordinary path (Inkscape does the same).
 */
export class SpiralTool extends DragShape {
  id = 'spiral' as const;
  hint = 'Drag from the center · drag the outer handle to roll / unroll (Shift: turn + scale, Alt: scale) · inner handle: inner radius (Alt+drag: divergence)';
  private edit: { id: string; which: 'outer' | 'inner'; p0: LiveSpiral; start: Vec; theta: number; moved: boolean; mods: { shift: boolean; alt: boolean } } | null = null;
  private hot: { id: string; which: 'outer' | 'inner' } | null = null;
  private params(a: Vec, b: Vec): SpiralParams {
    const o = this.ed.options;
    let ang = Math.atan2(b.y - a.y, b.x - a.x);
    if (this.mods.ctrl) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
    const revo = Math.max(0.05, o.spiralTurns);
    return { cx: a.x, cy: a.y, rad: Math.hypot(b.x - a.x, b.y - a.y), revo, exp: Math.max(0.01, o.spiralDivergence ?? 1), t0: Math.max(0, Math.min(0.9, o.spiralInner ?? 0)), arg: ang - 2 * Math.PI * revo };
  }
  geometry(a: Vec, b: Vec): SubPath[] { return spiralPath(this.params(a, b)); }
  protected override commit(a: Vec, b: Vec) {
    const ed = this.ed, s = ed.store, parent = s.insertionParent();
    const pa = toParent(ed, parent, a), pb = toParent(ed, parent, b);
    const sp = this.params(pa, pb);
    const node = createNode({ type: 'path', name: 'Spiral', d: spiralPath(sp), style: ed.newStyle(true) });
    s.insert(node, parent);
    normalizePathOrigin(s, node.id);
    // The recipe in the path's own space (the origin moved: the center moves with it).
    const back = invert(s.worldMatrix(node.id)), pw = s.worldMatrix(parent);
    const c = apply(back, apply(pw, { x: sp.cx, y: sp.cy }));
    const n = s.get<PathNode>(node.id)!;
    s.update(node.id, { spiral: { ...sp, cx: c.x, cy: c.y, sig: pathSig(n.d) } } as Partial<PathNode>, true);
    s.setSelection([node.id]);
    s.commit('Spiral');
  }
  /** The selected live spirals. */
  spirals(): string[] { const s = this.ed.store; return s.selection.filter((id) => !!liveSpiral(s.get(id))); }
  private handles(id: string) {
    const s = this.ed.store, sp = liveSpiral(s.get(id))!, m = s.worldMatrix(id);
    return { outer: apply(m, spiralPoint(sp, 1)), inner: apply(m, spiralPoint(sp, sp.t0)), center: apply(m, { x: sp.cx, y: sp.cy }) };
  }
  private hitHandle(screen: Vec): { id: string; which: 'outer' | 'inner' } | null {
    const vp = this.ed.viewport;
    for (const id of this.spirals()) {
      const hh = this.handles(id);
      for (const which of ['inner', 'outer'] as const) { const p = vp.toScreen(hh[which]); if (Math.hypot(p.x - screen.x, p.y - screen.y) <= 7) return { id, which }; }
    }
    return null;
  }
  /** Change the selected spirals' recipe (control bar), one undo step when `final`. */
  setParams(patch: Partial<SpiralParams>, final: boolean) {
    const s = this.ed.store, ids = this.spirals();
    for (const id of ids) this.write(id, { ...liveSpiral(s.get(id))!, ...patch });
    if (ids.length) { s.emit('change'); if (final) s.commit('Spiral settings'); }
    return ids.length;
  }
  private write(id: string, p: SpiralParams) {
    const r = spiralNode({ ...p, revo: Math.max(0.01, p.revo), exp: Math.max(0.01, Math.min(1000, p.exp)), t0: Math.max(0, Math.min(0.9, p.t0)), rad: Math.max(1e-3, p.rad) });
    this.ed.store.update(id, r as Partial<PathNode>, true);
  }
  override down(e: PointerInfo) {
    const hit = this.hitHandle(e.screen);
    if (hit) {
      const sp = liveSpiral(this.ed.store.get(hit.id))!;
      this.edit = { ...hit, p0: { ...sp }, start: e.world, theta: 2 * Math.PI * sp.revo + sp.arg, moved: false, mods: { shift: held('spiral.turn', e), alt: held('spiral.scale', e) } };
      return;
    }
    super.down(e);
  }
  override move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, d = this.edit;
    if (!dragging || !d) {
      if (!dragging) { const h = this.hitHandle(e.screen); if (JSON.stringify(h) !== JSON.stringify(this.hot)) { this.hot = h; ed.requestRender(); } ed.setCursor(h ? 'pointer' : 'crosshair'); }
      super.move(e, dragging); return;
    }
    if (!d.moved && Math.hypot(e.world.x - d.start.x, e.world.y - d.start.y) * ed.viewport.zoom < 2) return;
    d.moved = true;
    const s = ed.store, q = apply(invert(s.worldMatrix(d.id)), e.world), p = { ...d.p0 };
    const dx = q.x - p.cx, dy = q.y - p.cy, dist = Math.hypot(dx, dy);
    let ang = Math.atan2(dy, dx);
    if (e.constrain) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
    if (d.which === 'outer') {
      if (held('spiral.turn', e)) { p.rad = dist; p.arg = ang - 2 * Math.PI * p.revo; }
      else if (held('spiral.scale', e)) p.rad = dist;
      else {
        // Roll / unroll: follow the pointer around (unwrapped), the end stays under it.
        const cur = 2 * Math.PI * (this.lastRevo ?? p.revo) + p.arg;
        let da = ang - cur; da -= Math.round(da / (2 * Math.PI)) * 2 * Math.PI;
        p.revo = Math.max(0.05, (cur + da - p.arg) / (2 * Math.PI));
        p.rad = dist;
        this.lastRevo = p.revo;
      }
    } else if (held('spiral.scale', e)) {
      // Divergence by moving up / down.
      p.exp = Math.max(0.01, Math.min(1000, d.p0.exp * Math.pow(2, -(e.world.y - d.start.y) * ed.viewport.zoom / 60)));
    } else {
      p.t0 = Math.max(0, Math.min(0.9, Math.pow(Math.min(1, dist / (p.rad || 1)), 1 / p.exp)));
    }
    this.write(d.id, p);
    s.emit('change');
    ed.status(`Spiral: ${fmt(p.revo)} turns · divergence ${fmt(p.exp)} · inner radius ${fmt(p.t0)} · radius ${fmt(p.rad)} px`);
    ed.hooks.toolOptionsChanged?.();
  }
  private lastRevo: number | null = null;
  override up() {
    const d = this.edit;
    if (!d) { super.up(); return; }
    this.edit = null; this.lastRevo = null;
    const s = this.ed.store;
    if (d.moved) { s.commit('Edit spiral'); return; }
    // Clicks on the inner handle reset (Inkscape): Shift → divergence 1, Alt → inner radius 0.
    if (d.which === 'inner' && (d.mods.shift || d.mods.alt)) {
      this.write(d.id, { ...d.p0, ...(d.mods.shift ? { exp: 1 } : { t0: 0 }) });
      s.emit('change'); s.commit(d.mods.shift ? 'Reset spiral divergence' : 'Reset spiral inner radius');
      this.ed.hooks.toolOptionsChanged?.();
    }
  }
  override overlay(ctx: CanvasRenderingContext2D) {
    super.overlay(ctx);
    const ed = this.ed, k = ed.dpr, vp = ed.viewport;
    for (const id of this.spirals()) {
      const hh = this.handles(id);
      for (const which of ['outer', 'inner'] as const) {
        const p = vp.toScreen(hh[which]), on = this.hot?.id === id && this.hot.which === which || this.edit?.id === id && this.edit.which === which;
        const r = (on ? 5.5 : 4.5) * k;
        // Inkscape draws them as diamonds: the outer one filled, the inner one hollow.
        ctx.beginPath(); ctx.moveTo(p.x * k, p.y * k - r); ctx.lineTo(p.x * k + r, p.y * k); ctx.lineTo(p.x * k, p.y * k + r); ctx.lineTo(p.x * k - r, p.y * k); ctx.closePath();
        ctx.fillStyle = which === 'outer' || on ? COLORS.accent : '#ffffff'; ctx.fill();
        ctx.lineWidth = k; ctx.strokeStyle = which === 'outer' ? '#ffffff' : COLORS.accent; ctx.stroke();
      }
    }
  }
}

/** Smooth path through points (Catmull–Rom → cubic). */
export function catmullRom(pts: Vec[], closed: boolean, corners?: boolean[]): SubPath {
  const n = pts.length;
  const nodes: Anchor[] = pts.map((p) => anchor(p.x, p.y));
  for (let i = 0; i < n; i++) {
    if (corners?.[i]) continue;
    const prev = pts[closed ? (i - 1 + n) % n : Math.max(0, i - 1)], next = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
    const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
    if (closed || i > 0) { nodes[i].ix = pts[i].x - tx; nodes[i].iy = pts[i].y - ty; }
    if (closed || i < n - 1) { nodes[i].ox = pts[i].x + tx; nodes[i].oy = pts[i].y + ty; }
    nodes[i].smooth = true;
  }
  return { closed, nodes };
}

// ───────────────────────── Polygon / Star (live shapes) ─────────────────────────

/** Polygon & Star (Inkscape *): drag from the center. ↑/↓ while dragging change sides/points (Illustrator); Ctrl snaps rotation. */
export class PolyStarTool extends DragShape {
  hint: string;
  constructor(ed: Editor, public id: 'polygon' | 'star') {
    super(ed);
    this.hint = `Drag from the center · ↑/↓ while dragging: ${id === 'star' ? 'points' : 'sides'} · Ctrl: snap angle · Click: exact size`;
  }
  geometry(): SubPath[] { return []; }
  private params(a: Vec, b: Vec) {
    const R = Math.hypot(b.x - a.x, b.y - a.y);
    let rot = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI + 90;
    if (this.mods.ctrl || this.mods.shift) rot = Math.round(rot / 15) * 15;
    const pts = this.id === 'star' ? this.ed.options.starPoints : this.ed.options.polygonSides;
    return { R, rot, pts };
  }
  protected override commit(a: Vec, b: Vec) {
    const ed = this.ed, s = ed.store, { R, rot, pts } = this.params(a, b);
    const parent = s.insertionParent();
    const o = toParent(ed, parent, a);
    const node = createNode({ type: 'star', name: this.id === 'star' ? 'Star' : 'Polygon', points: pts, outer: R, inner: R * ed.options.starRatio, star: this.id === 'star', corner: 0 }) as StarNode;
    node.style = ed.newStyle();
    node.transform = { ...node.transform, x: o.x, y: o.y, rotation: rot };
    s.insert(node, parent);
    s.setSelection([node.id]);
    s.commit(node.name);
  }
  key(e: KeyboardEvent) {
    const more = toolKey('draw.more', e);
    if (!this.a || (!more && !toolKey('draw.less', e))) return false;
    const o = this.ed.options, d = more ? 1 : -1;
    if (this.id === 'star') o.starPoints = Math.max(3, Math.min(64, o.starPoints + d)); else o.polygonSides = Math.max(3, Math.min(64, o.polygonSides + d));
    this.ed.hooks.toolOptionsChanged?.();
    this.ed.requestRender();
    return true;
  }
  override overlay(ctx: CanvasRenderingContext2D) {
    if (!this.a || !this.b) return;
    const { R, rot, pts } = this.params(this.a, this.b);
    const count = this.id === 'star' ? pts * 2 : pts;
    const nodes: Anchor[] = [];
    for (let i = 0; i < count; i++) {
      const ang = ((rot - 90) * Math.PI) / 180 + (i / count) * Math.PI * 2;
      const r = this.id === 'star' && i % 2 ? R * this.ed.options.starRatio : R;
      nodes.push(anchor(this.a.x + Math.cos(ang) * r, this.a.y + Math.sin(ang) * r));
    }
    preview(this.ed, ctx, [{ closed: true, nodes }]);
    const k = this.ed.dpr, q = this.ed.viewport.toScreen(this.b);
    label(ctx, `${pts} ${this.id === 'star' ? 'points' : 'sides'} · r ${fmt(R)}`, { x: q.x * k + 50 * k, y: q.y * k + 14 * k }, k, COLORS.accent);
  }
}

// ───────────────────────── Curvature ─────────────────────────

/** Curvature tool (Illustrator Shift+~): click points, the path flows smoothly through them. Alt-click or double-click: corner. Enter/Esc finish. */
export class CurvatureTool implements Tool {
  id = 'curvature' as const;
  cursor = 'crosshair';
  hint = 'Click to place points — the curve flows through them · Alt+click: corner point · click the first point to close · Enter/Esc: finish';
  private pts: Vec[] = [];
  private corners: boolean[] = [];
  private hover: Vec | null = null;
  private pathId: string | null = null;
  constructor(private ed: Editor) {}
  busy() { return false; }
  down(e: PointerInfo) {
    const p = this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, !!e.free).p;
    if (this.pts.length >= 3) {
      const f = this.ed.viewport.toScreen(this.pts[0]);
      if (Math.hypot(f.x - e.screen.x, f.y - e.screen.y) <= 8) { this.finish(true); return; }
    }
    this.pts.push(p);
    this.corners.push(held('curve.corner', e));
    this.ed.requestRender();
  }
  dblclick() { if (this.corners.length) this.corners[this.corners.length - 1] = true; }
  move(e: PointerInfo) { this.hover = hoverSnap(this.ed, e); }
  finish(closed = false) {
    const pts = this.pts, corners = this.corners;
    this.pts = []; this.corners = []; this.pathId = null;
    if (pts.length < 2) return;
    insertPath(this.ed, [catmullRom(pts, closed, corners)], !closed, 'Curve');
    this.ed.store.commit('Curvature path');
  }
  deactivate() { this.finish(false); }
  key(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === 'Escape') { this.finish(false); return true; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && this.pts.length) { this.pts.pop(); this.corners.pop(); this.ed.requestRender(); return true; }
    return false;
  }
  overlay(ctx: CanvasRenderingContext2D) {
    if (!this.pts.length) return;
    const pts = this.hover ? [...this.pts, this.hover] : this.pts;
    preview(this.ed, ctx, [catmullRom(pts, false, [...this.corners, false])]);
    const k = this.ed.dpr;
    this.pts.forEach((p, i) => { const q = this.ed.viewport.toScreen(p); ctx.fillStyle = i === 0 ? COLORS.accent : '#fff'; ctx.strokeStyle = COLORS.accent; ctx.beginPath(); if (this.corners[i]) ctx.rect(q.x * k - 3.5 * k, q.y * k - 3.5 * k, 7 * k, 7 * k); else ctx.arc(q.x * k, q.y * k, 3.5 * k, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });
    void this.pathId;
  }
}

export type { PathNode };
