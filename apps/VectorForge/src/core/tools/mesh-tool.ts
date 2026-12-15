// Mesh tool (Illustrator's, U): mesh gradients on any filled shape.
//
// Click inside a filled object: it gets a mesh with a point where you clicked (its fill color everywhere). Click inside
// a mesh: a new row and column run through that spot. Drag points to bend the color flow (Shift: add to the picked
// points; Shift+drag: a rubber band round several). Picked points take a color from the control bar, any swatch or the Color panel. Alt+click a point (or
// Delete) removes its row and column; Esc lets go of the points.
import { held, toolKey } from '../bindings';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { MeshPaint, Paint, VNode } from '@forge/drawing/model/types';
import { apply, invert, type Vec } from '@forge/drawing/math/matrix';
import { localBounds } from '@forge/drawing/geometry/compute';
import { paintColor } from '@forge/drawing/renderer/paint';
import { addMeshLines, cloneMesh, createMesh, meshColorAt, mi, moveMeshPoint, removeMeshLines } from '@forge/drawing/paint/mesh';
import { COLORS } from './draw';
import { rectFrom } from './select-tool';

const fillable = (n: VNode | undefined) => !!n && (n.type === 'path' || n.type === 'rect' || n.type === 'ellipse' || n.type === 'star' || n.type === 'boolean' || n.type === 'offset');

export class MeshTool implements Tool {
  id = 'mesh' as const;
  cursor = 'crosshair';
  hint = 'Click a filled object: mesh point · click inside a mesh: new row and column · drag points · Shift: pick more, Shift+drag: rubber band · Alt+click / Del: remove a line · color: control bar or swatches';
  /** The object whose mesh is being edited, and the picked points. */
  target: string | null = null;
  picked = new Set<number>();
  private drag: { start: Vec; orig: MeshPaint; moved: boolean; release: number | null; k: number } | null = null;
  /** Shift+drag away from the points: a rubber band that picks the points inside it (a click without moving still adds lines). */
  private band: { e0: PointerInfo; end: Vec; moved: boolean } | null = null;

  constructor(private ed: Editor) {
    // Swatches and the color boxes color the picked points while this tool is on.
    ed.hooks.paintOverride = (p, which, commit) => {
      // The Gradient tool edits meshes now (and colors the points of point gradients).
      if (ed.tool?.id === 'gradient' && (ed.tool as unknown as { paintOverride?: typeof ed.hooks.paintOverride }).paintOverride?.(p, which, commit)) return true;
      if ((ed.tool !== this && ed.tool?.id !== 'gradient') || which !== 'fill' || !this.picked.size || p.type !== 'solid' || !this.mesh()) return false;
      this.setPointColor(p.color, p.alpha, commit !== false);
      return true;
    };
    ed.store.on('selection', () => { const s = ed.store; if (this.target && !s.selection.includes(this.target)) { this.target = null; this.picked.clear(); } });
  }
  busy() { return !!this.drag || !!this.band; }
  activate() {
    const s = this.ed.store, id = s.selection.find((x) => s.get(x)?.style.fill.type === 'mesh');
    this.target = id ?? null; this.picked.clear();
  }

  mesh(): MeshPaint | null { const n = this.target ? this.ed.store.get(this.target) : null; return n?.style.fill.type === 'mesh' ? n.style.fill : null; }
  private box() { return (this.target && localBounds(this.ed.store, this.target)) || { x: 0, y: 0, w: 1, h: 1 }; }
  /** World position of mesh point k. */
  private world(k: number, mesh?: MeshPaint): Vec {
    const m = mesh ?? this.mesh()!, b = this.box(), p = m.pts[k];
    return apply(this.ed.store.worldMatrix(this.target!), { x: b.x + p[0] * b.w, y: b.y + p[1] * b.h });
  }
  /** World point → 0…1 of the target's bounds. */
  private unit(id: string, w: Vec): Vec {
    const b = localBounds(this.ed.store, id) ?? { x: 0, y: 0, w: 1, h: 1 }, q = apply(invert(this.ed.store.worldMatrix(id)), w);
    return { x: (q.x - b.x) / (b.w || 1), y: (q.y - b.y) / (b.h || 1) };
  }
  hitPoint(screen: Vec): number | null {
    const m = this.mesh(); if (!m) return null;
    for (let k = m.pts.length - 1; k >= 0; k--) { const p = this.ed.viewport.toScreen(this.world(k)); if (Math.hypot(p.x - screen.x, p.y - screen.y) <= 6) return k; }
    return null;
  }
  private put(m: MeshPaint, commit: string | false) {
    const s = this.ed.store;
    s.update(this.target!, { style: { fill: m } } as Partial<VNode>, true);
    s.emit('change');
    if (commit) s.commit(commit);
    this.ed.hooks.toolOptionsChanged?.();
  }

  /** The picked points' color (the first one's). */
  pointColor(): { color: string; alpha: number } | null {
    const m = this.mesh(), k = [...this.picked][0];
    return m && k !== undefined ? { color: m.colors[k], alpha: m.alphas[k] ?? 1 } : null;
  }
  setPointColor(color: string, alpha: number, final: boolean) {
    const m = this.mesh(); if (!m || !this.picked.size) return;
    const out = cloneMesh(m);
    for (const k of this.picked) { out.colors[k] = color; out.alphas[k] = alpha; }
    this.put(out, final ? 'Mesh point color' : false);
  }
  /** Change the number of rows / columns (control bar): a fresh even grid that keeps the colors where they were. */
  setGrid(rows: number, cols: number) {
    const m = this.mesh(); if (!m) return;
    rows = Math.max(1, Math.min(32, Math.round(rows))); cols = Math.max(1, Math.min(32, Math.round(cols)));
    if (rows === m.rows && cols === m.cols) return;
    const out = createMesh(rows, cols, m.colors[0]);
    // Sample the old mesh's colors at the new points.
    out.pts.forEach((p, k) => { const c = meshColorAt(m, p[0], p[1]); out.colors[k] = c.color; out.alphas[k] = c.alpha; });
    this.picked.clear();
    this.put(out, 'Mesh grid');
  }
  /** Back to a plain fill (the color of the first point). */
  release() {
    const m = this.mesh(); if (!m) return;
    this.ed.store.update(this.target!, { style: { fill: { type: 'solid', color: m.colors[0], alpha: m.alphas[0] ?? 1 } } } as Partial<VNode>, true);
    this.picked.clear();
    this.ed.store.emit('change'); this.ed.store.commit('Remove mesh');
    this.ed.hooks.toolOptionsChanged?.();
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const ed = this.ed;
    const k = this.hitPoint(e.screen);
    if (k !== null) {
      if (held('mesh.delete', e)) { const out = removeMeshLines(this.mesh()!, k); if (out) { this.picked.clear(); this.put(out, 'Delete mesh line'); } return; }
      let release: number | null = null;
      if (held('sel.add', e)) { if (this.picked.has(k)) this.picked.delete(k); else this.picked.add(k); }
      else if (!this.picked.has(k)) { this.picked.clear(); this.picked.add(k); }
      else release = k;
      this.drag = { start: e.world, orig: cloneMesh(this.mesh()!), moved: false, release, k };
      ed.snapper.prepare([], ed.viewport.visibleWorld());
      ed.hooks.toolOptionsChanged?.(); ed.requestRender();
      return;
    }
    if (held('mesh.delete', e)) return;
    if (held('sel.add', e) && this.mesh()) { this.band = { e0: e, end: e.world, moved: false }; return; }
    this.clickAt(e);
  }

  /** A click away from the points: a new row and column there (or a new mesh on another filled object). */
  private clickAt(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const hit = ed.hit(e.world, true);
    const n = hit ? s.get(hit) : undefined;
    if (!hit || !fillable(n) || s.isLocked(hit)) { this.picked.clear(); ed.requestRender(); ed.hooks.toolOptionsChanged?.(); return; }
    const u = this.unit(hit, e.world);
    const cur: Paint = n!.style.fill;
    const base = cur.type === 'mesh' ? cur : createMesh(1, 1, cur.type === 'none' ? (ed.currentStyle.fill.type === 'solid' ? ed.currentStyle.fill.color : '#808080') : paintColor(cur), cur.type === 'solid' ? cur.alpha : 1);
    const add = addMeshLines(base, Math.max(0, Math.min(1, u.x)), Math.max(0, Math.min(1, u.y)));
    if (!add) return;
    if (!s.selection.includes(hit)) s.setSelection([hit]);
    this.target = hit;
    this.picked = new Set([add.point]);
    this.put(add.mesh, cur.type === 'mesh' ? 'Add mesh point' : 'Create mesh');
    ed.requestRender();
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, d = this.drag, band = this.band;
    if (band && dragging) {
      band.end = e.world;
      if (!band.moved && Math.hypot(e.world.x - band.e0.world.x, e.world.y - band.e0.world.y) * ed.viewport.zoom < 3) return;
      band.moved = true;
      ed.overlay.marquee = rectFrom(band.e0.world, e.world);
      ed.requestRender();
      return;
    }
    if (!dragging || !d) { ed.setCursor(this.hitPoint(e.screen) !== null ? 'pointer' : 'crosshair'); return; }
    const z = ed.viewport.zoom;
    if (!d.moved && Math.hypot(e.world.x - d.start.x, e.world.y - d.start.y) * z < 3) return;
    d.moved = true;
    // The grabbed point snaps (to the art, guides, the other mesh points) and the others move with it.
    const k0 = d.k, w0 = this.world(k0, d.orig);
    const others = d.orig.pts.map((_, j) => j).filter((j) => !this.picked.has(j)).map((j) => ({ p: this.world(j, d.orig), text: 'Mesh point' }));
    const sp = ed.snapper.snapDrag({ x: w0.x + e.world.x - d.start.x, y: w0.y + e.world.y - d.start.y }, z, { bypass: !!e.free, what: 'handle', handle: true, extra: others });
    ed.overlay.lines = sp.lines;
    const a = this.unit(this.target!, w0), b = this.unit(this.target!, sp.p);
    const out = cloneMesh(d.orig);
    for (const k of this.picked) { const p = d.orig.pts[k]; moveMeshPoint(out, k, p[0] + b.x - a.x, p[1] + b.y - a.y); }
    this.put(out, false);
  }
  up() {
    const d = this.drag; this.drag = null;
    this.ed.overlay.lines = []; this.ed.snapper.hint = null;
    const band = this.band; this.band = null;
    if (band) {
      this.ed.overlay.marquee = null;
      if (!band.moved) { this.clickAt(band.e0); return; }
      const m = this.mesh(), r = rectFrom(band.e0.world, band.end);
      if (m) m.pts.forEach((_, k) => { const p = this.world(k); if (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) this.picked.add(k); });
      this.ed.status(`${this.picked.size} mesh point${this.picked.size === 1 ? '' : 's'} picked · drag one to move them all · Del removes their lines`);
      this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender();
      return;
    }
    if (!d) return;
    if (d.moved) this.ed.store.commit('Move mesh points');
    else if (d.release !== null) { this.picked.delete(d.release); this.ed.hooks.toolOptionsChanged?.(); }
    this.ed.requestRender();
  }
  key(e: KeyboardEvent) {
    // With a point picked, Ctrl+A picks every point of the mesh (not every object).
    if (this.picked.size && toolKey('handles.selectAll', e)) { this.mesh()?.pts.forEach((_, k) => this.picked.add(k)); this.ed.requestRender(); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.picked.size && this.mesh()) {
      let m: MeshPaint | null = this.mesh();
      // Highest first, so earlier indices stay valid.
      for (const k of [...this.picked].sort((x, y) => y - x)) m = (m && removeMeshLines(m, k)) ?? m;
      this.picked.clear();
      if (m) this.put(m, 'Delete mesh lines');
      return true;
    }
    if (e.key === 'Escape' && this.picked.size) { this.picked.clear(); this.ed.requestRender(); this.ed.hooks.toolOptionsChanged?.(); return true; }
    return false;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const m = this.mesh(); if (!m) return;
    const ed = this.ed, k = ed.dpr, S = (j: number) => { const p = ed.viewport.toScreen(this.world(j)); return { x: p.x * k, y: p.y * k }; };
    ctx.save();
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
    ctx.beginPath();
    for (let r = 0; r <= m.rows; r++) for (let c = 0; c <= m.cols; c++) {
      const p = S(mi(m, r, c));
      if (c < m.cols) { const q = S(mi(m, r, c + 1)); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); }
      if (r < m.rows) { const q = S(mi(m, r + 1, c)); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); }
    }
    ctx.stroke();
    m.pts.forEach((_, j) => {
      const p = S(j), on = this.picked.has(j), r = 4 * k;
      ctx.beginPath(); ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x + r, p.y); ctx.lineTo(p.x, p.y + r); ctx.lineTo(p.x - r, p.y); ctx.closePath();
      ctx.fillStyle = on ? COLORS.accent : m.colors[j]; ctx.fill();
      ctx.strokeStyle = on ? '#ffffff' : COLORS.accent; ctx.stroke();
    });
    ctx.restore();
  }
}
