import { apply, invert, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Paint, Style, VNode } from '../model/types';
import { topLevelSelection } from '../commands';
import { COLORS } from './draw';
import { addMeasure, angleOf, beginMeasureDrag, constrainAngle, drawDimension, endMeasureDrag, hitMeasure, inspectAt, lenText, measureState, moveMeasureDrag, type MeasureDrag } from '../measures';
import { Snapper } from '../snapping/snapper';
import { rectFrom } from './select-tool';
import { localBounds, worldBounds } from '../geometry/compute';
import { isPointKind } from '../paint/gradx';
import { colorAtPoint } from '../paint/gradconvert';
import type { MeshTool } from './mesh-tool';

type Grad = Extract<Paint, { type: 'linear' | 'radial' }>;
type Line = { x1: number; y1: number; x2: number; y2: number };

/**
 * Gradient tool (Inkscape G, Illustrator G): drag across selected objects to set the gradient's
 * direction (linear) or center and radius (radial). Drag the end handles or the stops on the line, or the line itself
 * to move the whole gradient. Double-click the line to add a stop; drag a stop far off the line to remove it; Delete
 * removes the picked stop and the arrow keys nudge it (Shift: 10×).
 *
 * Every gradient kind has its handles here: the line kinds use the line (conic and diamond turn around its start,
 * diamond has a side handle for its width), stacked gradients show every layer's line (grab one to edit that layer),
 * the point kinds (freeform, diffusion, aurora) show their color points (drag to move, double-click to add, the ring
 * sets a point's reach, Delete removes, swatches color the picked one), and mesh gradients their grid (this tool took
 * over the Mesh tool).
 *
 * Everything snaps (VectorCraft's gradient annotator): the ends to nodes, box corners and centers, paths, guides and
 * the construction guides through the other end; the stops to the other stops, the quarters of the line and halfway
 * between two stops. Shift keeps 45°, Alt skips snapping.
 */
export class GradientTool implements Tool {
  id = 'gradient' as const;
  cursor = 'crosshair';
  hint = 'Drag across the selection to set the gradient · drag ends/stops to edit · double-click the line: add stop · drag a stop away: remove · Shift: 45°';
  private drag: { kind: 'new'; a: Vec; b: Vec } | { kind: 'end'; which: 0 | 1 } | { kind: 'stop'; i: number } | { kind: 'body'; start: Vec; a0: Vec; b0: Vec }
    | { kind: 'ratio' } | { kind: 'point'; i: number; start: Vec; p0: Vec; moved: boolean } | { kind: 'reach'; i: number } | { kind: 'mesh' } | null = null;
  constructor(private ed: Editor) {}
  busy() { return !!this.drag; }

  private target() {
    const s = this.ed.store, ids = topLevelSelection(s).filter((id) => { const t = s.get(id)?.type; return t !== 'group' && t !== 'layer' && t !== 'image'; });
    return ids;
  }
  private pk(): 'fill' | 'stroke' { return this.ed.paintTarget; }
  private grad(id: string): Grad | null { const p = this.ed.store.get(id)?.style[this.pk()]; return p && (p.type === 'linear' || p.type === 'radial') ? p : null; }
  /** The mesh tool does the mesh gradients (fills only). */
  private meshTool() { return this.ed.tools.get('mesh') as MeshTool | undefined; }
  private meshMode(): boolean {
    const id = this.target()[0];
    if (!id || this.pk() !== 'fill' || this.ed.store.get(id)?.style.fill.type !== 'mesh') return false;
    const mt = this.meshTool(); if (!mt) return false;
    if (mt.target !== id) { mt.target = id; mt.picked.clear(); }
    return true;
  }
  /** Stacked: which layer is edited (0 the base). */
  private layer(g: Grad) { return g.type === 'linear' && g.kind === 'stacked' ? Math.max(0, Math.min(this.ed.gradLayer, g.layers?.length ?? 0)) : 0; }
  private lineOf(g: Grad): Line | null {
    if (g.type !== 'linear') return null;
    const k = this.layer(g);
    return k ? g.layers![k - 1] : g;
  }
  private stopsOf(g: Grad) { const k = this.layer(g); return k && g.type === 'linear' ? g.layers![k - 1].stops : g.stops; }
  private withStops(g: Grad, stops: Grad['stops']): Grad {
    const k = this.layer(g);
    return k && g.type === 'linear' ? { ...g, layers: g.layers!.map((L, i) => (i === k - 1 ? { ...L, stops } : L)) } : ({ ...g, stops } as Grad);
  }
  private pointy(g: Grad | null): g is Extract<Grad, { type: 'linear' }> { return !!g && isPointKind(g); }
  /** World endpoints of the first target's gradient (the active layer's line). */
  private ends(): { id: string; a: Vec; b: Vec; g: Grad } | null {
    const id = this.target()[0]; if (!id) return null;
    const g = this.grad(id); if (!g || this.pointy(g)) return null;
    const m = this.ed.store.worldMatrix(id);
    const L = this.lineOf(g);
    if (L) return { id, g, a: apply(m, { x: L.x1, y: L.y1 }), b: apply(m, { x: L.x2, y: L.y2 }) };
    const r = g as Extract<Grad, { type: 'radial' }>;
    return { id, g, a: apply(m, { x: r.cx, y: r.cy }), b: apply(m, { x: r.cx + r.r, y: r.cy }) };
  }
  private setFromWorld(a: Vec, b: Vec) {
    const s = this.ed.store;
    for (const id of this.target()) {
      const n = s.get(id)!;
      const inv = invert(s.worldMatrix(id));
      const la = apply(inv, a), lb = apply(inv, b);
      const cur = n.style[this.pk()];
      let g: Paint;
      if (cur.type === 'radial') g = { ...cur, cx: la.x, cy: la.y, fx: la.x, fy: la.y, r: Math.hypot(lb.x - la.x, lb.y - la.y) };
      else if (cur.type === 'linear' && !isPointKind(cur)) {
        // Keep the kind and its settings; only the (active layer's) line moves.
        const line = { x1: la.x, y1: la.y, x2: lb.x, y2: lb.y }, k = this.layer(cur);
        g = k ? { ...cur, layers: cur.layers!.map((L, i) => (i === k - 1 ? { ...L, ...line } : L)) } : { ...cur, ...line };
      } else {
        const stops = [{ offset: 0, color: cur.type === 'solid' ? cur.color : '#ffffff', alpha: cur.type === 'solid' ? cur.alpha : 1 }, { offset: 1, color: '#000000', alpha: 1 }];
        g = { type: 'linear', x1: la.x, y1: la.y, x2: lb.x, y2: lb.y, stops };
      }
      s.update(id, { style: { [this.pk()]: g } as Partial<Style> }, true);
    }
    s.emit('change');
  }
  private put(id: string, g: Paint) { this.ed.store.update(id, { style: { [this.pk()]: g } as Partial<Style> }, true); this.ed.store.emit('change'); }
  /** Stop squares sit on a rail beside the line (so the ones at the ends don't cover the end handles). */
  private static RAIL = 14;
  private stopSpot(A: Vec, B: Vec, t: number): Vec {
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    return { x: A.x + dx * t + nx * GradientTool.RAIL, y: A.y + dy * t + ny * GradientTool.RAIL };
  }
  /** Diamond: the side handle (world), across the line at `ratio` of its length. */
  private ratioSpot(e: { a: Vec; b: Vec; g: Grad }): Vec | null {
    if (e.g.type !== 'linear' || e.g.kind !== 'diamond') return null;
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, r = e.g.ratio ?? 1;
    return { x: e.a.x - dy * r, y: e.a.y + dx * r };
  }
  /** Point kinds: the points in world space (with their reach). */
  private points(): { id: string; g: Extract<Grad, { type: 'linear' }>; pts: { p: Vec; r: number; i: number }[] } | null {
    const id = this.target()[0]; if (!id) return null;
    const g = this.grad(id); if (!this.pointy(g)) return null;
    const m = this.ed.store.worldMatrix(id), k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    return { id, g, pts: (g.pts ?? []).map((q, i) => ({ p: apply(m, q), r: (q.r ?? 0) * k, i })) };
  }
  /** Stacked: the other layers' lines (world), to grab one. */
  private otherLines(): { k: number; a: Vec; b: Vec }[] {
    const id = this.target()[0], g = id ? this.grad(id) : null;
    if (!id || g?.type !== 'linear' || g.kind !== 'stacked') return [];
    const m = this.ed.store.worldMatrix(id), cur = this.layer(g);
    return [g as Line, ...(g.layers ?? [])].map((L, k) => ({ k, a: apply(m, { x: L.x1, y: L.y1 }), b: apply(m, { x: L.x2, y: L.y2 }) })).filter((x) => x.k !== cur);
  }
  private hitHandles(screen: Vec) {
    const vp = this.ed.viewport;
    const pp = this.points();
    if (pp) {
      const sel = Math.min(this.ed.gradStop, pp.pts.length - 1);
      const q = pp.pts[sel];
      if (q && pp.g.kind !== 'freeform' && q.r > 0) { const R = vp.toScreen({ x: q.p.x + q.r, y: q.p.y }); if (Math.hypot(R.x - screen.x, R.y - screen.y) <= 7) return { kind: 'reach' as const, i: sel }; }
      for (const x of [...pp.pts].reverse()) { const P = vp.toScreen(x.p); if (Math.hypot(P.x - screen.x, P.y - screen.y) <= 8) return { kind: 'point' as const, i: x.i }; }
      return null;
    }
    const e = this.ends(); if (!e) return null;
    const A = vp.toScreen(e.a), B = vp.toScreen(e.b);
    const stops = this.stopsOf(e.g);
    // The selected stop first (it is drawn on top), then the others.
    const order = stops.map((_, i) => i).sort((i, j) => (i === this.ed.gradStop ? -1 : j === this.ed.gradStop ? 1 : 0));
    for (const i of order) {
      const p = this.stopSpot(A, B, stops[i].offset);
      if (Math.abs(p.x - screen.x) <= 8 && Math.abs(p.y - screen.y) <= 8) return { kind: 'stop' as const, i };
    }
    if (Math.hypot(A.x - screen.x, A.y - screen.y) <= 7) return { kind: 'end' as const, which: 0 as const };
    if (Math.hypot(B.x - screen.x, B.y - screen.y) <= 7) return { kind: 'end' as const, which: 1 as const };
    const rs = this.ratioSpot(e);
    if (rs) { const R = vp.toScreen(rs); if (Math.hypot(R.x - screen.x, R.y - screen.y) <= 7) return { kind: 'ratio' as const }; }
    // Another layer's end (stacked): pick that layer.
    for (const o of this.otherLines()) for (const [w, p] of [[0, o.a], [1, o.b]] as const) {
      const P = vp.toScreen(p);
      if (Math.hypot(P.x - screen.x, P.y - screen.y) <= 7) return { kind: 'layer' as const, k: o.k, which: w };
    }
    const dx = B.x - A.x, dy = B.y - A.y, L2 = dx * dx + dy * dy || 1, t = ((screen.x - A.x) * dx + (screen.y - A.y) * dy) / L2;
    if (t > 0 && t < 1 && Math.hypot(A.x + dx * t - screen.x, A.y + dy * t - screen.y) <= 4) return { kind: 'body' as const };
    return null;
  }
  /** For the color pop-up: is this screen point on one of the tool's handles? */
  hitsHandle(screen: Vec) {
    if (this.meshMode()) { const mt = this.meshTool()!; return (mt as unknown as { hitPoint(p: Vec): number | null }).hitPoint(screen) !== null; }
    return !!this.hitHandles(screen);
  }
  /** Swatches and color boxes color the picked color point (point kinds) or the picked mesh points. */
  paintOverride(p: Paint, which: 'fill' | 'stroke', commit: string | false): boolean {
    if (p.type !== 'solid' || which !== this.pk()) return false;
    const pp = this.points();
    if (!pp) return false;
    const i = Math.min(this.ed.gradStop, pp.pts.length - 1);
    if (i < 0) return false;
    this.put(pp.id, { ...pp.g, pts: (pp.g.pts ?? []).map((q, j) => (j === i ? { ...q, color: p.color, alpha: p.alpha } : q)) });
    if (commit !== false) this.ed.store.commit('Color point');
    this.ed.hooks.toolOptionsChanged?.();
    return true;
  }
  /** Points a gradient end may land on besides the snapper's: the targets' own centers and box corners. */
  private extras(): { p: Vec; text: string }[] {
    const out: { p: Vec; text: string }[] = [];
    for (const id of this.target().slice(0, 8)) {
      const b = worldBounds(this.ed.store, id); if (!b) continue;
      out.push({ p: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, text: 'Object center' });
      for (const [u, v] of [[0, 0.5], [1, 0.5], [0.5, 0], [0.5, 1]]) out.push({ p: { x: b.x + b.w * u, y: b.y + b.h * v }, text: 'Bounding box midpoint' });
    }
    return out;
  }
  /** Snap a dragged gradient end `p` (leaving from `from`); Shift keeps 45° steps from it. */
  private snapEnd(e: PointerInfo, p: Vec, from: Vec | null): Vec {
    const ed = this.ed;
    if (e.shift && from) {
      // On its 45° step: a snap is projected back onto the step.
      const sp = ed.snapper.snapDrag(p, ed.viewport.zoom, { bypass: e.alt, what: 'gradient', handle: true, extra: this.extras() });
      const dx = p.x - from.x, dy = p.y - from.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
      const t = Math.max(0, (sp.p.x - from.x) * ux + (sp.p.y - from.y) * uy);
      ed.overlay.lines = [];
      return { x: from.x + ux * t, y: from.y + uy * t };
    }
    const sp = ed.snapper.snapDrag(p, ed.viewport.zoom, { bypass: e.alt, what: 'gradient', handle: true, from, extra: this.extras() });
    ed.overlay.lines = sp.lines;
    return sp.p;
  }
  down(e: PointerInfo) {
    if (!this.target().length) { const hit = this.ed.hit(e.world); if (hit) this.ed.store.setSelection([hit]); return; }
    this.ed.snapper.prepare([], this.ed.viewport.visibleWorld());
    if (this.meshMode()) {
      const mt = this.meshTool()!, hitP = (mt as unknown as { hitPoint(p: Vec): number | null }).hitPoint(e.screen);
      const hit = this.ed.hit(e.world, true);
      // Another object: pick it (the Mesh tool would give it a mesh).
      if (hitP === null && hit && hit !== mt.target) { this.ed.store.setSelection([hit]); return; }
      if (hitP === null && !hit) { mt.picked.clear(); this.ed.requestRender(); this.ed.hooks.toolOptionsChanged?.(); return; }
      this.drag = { kind: 'mesh' }; mt.down(e); return;
    }
    const h = this.hitHandles(e.screen);
    if (h?.kind === 'point') {
      const pp = this.points()!;
      if (this.ed.gradStop !== h.i) { this.ed.gradStop = h.i; this.ed.store.emit('change'); this.ed.hooks.toolOptionsChanged?.(); }
      this.drag = { kind: 'point', i: h.i, start: e.world, p0: pp.pts[h.i].p, moved: false };
      return;
    }
    if (h?.kind === 'reach') { this.drag = { kind: 'reach', i: h.i }; return; }
    if (this.points()) {
      // Point gradients: a click on another object picks it; elsewhere nothing (double-click adds a point).
      const hit = this.ed.hit(e.world);
      if (hit && !this.target().includes(hit)) this.ed.store.setSelection([hit]);
      return;
    }
    if (h?.kind === 'layer') {
      this.ed.gradLayer = h.k; this.ed.gradStop = 0; this.ed.store.emit('change'); this.ed.hooks.toolOptionsChanged?.();
      this.drag = { kind: 'end', which: h.which }; return;
    }
    if (h?.kind === 'body') { const en = this.ends()!; this.drag = { kind: 'body', start: e.world, a0: en.a, b0: en.b }; return; }
    if (h?.kind === 'ratio') { this.drag = { kind: 'ratio' }; return; }
    if (h) { this.drag = h; if (h.kind === 'stop' && this.ed.gradStop !== h.i) { this.ed.gradStop = h.i; this.ed.store.emit('change'); } return; }
    const a = this.snapEnd(e, e.world, null);
    this.drag = { kind: 'new', a, b: a };
  }
  move(e: PointerInfo, dragging: boolean) {
    const d = this.drag;
    if (d?.kind === 'mesh' || (!d && this.meshMode())) { this.meshTool()!.move(e, dragging); return; }
    if (!dragging || !d) { const hh = this.hitHandles(e.screen); this.ed.setCursor(hh ? (hh.kind === 'body' ? 'move' : 'pointer') : 'crosshair'); return; }
    const ends = this.ends();
    const ed = this.ed;
    if (d.kind === 'point' || d.kind === 'reach') {
      const pp = this.points(); if (!pp) return;
      const inv = invert(ed.store.worldMatrix(pp.id)), pts = [...(pp.g.pts ?? [])];
      if (d.kind === 'point') {
        if (!d.moved && Math.hypot(e.world.x - d.start.x, e.world.y - d.start.y) * ed.viewport.zoom < 2) return;
        d.moved = true;
        const others = pp.pts.filter((x) => x.i !== d.i).map((x) => ({ p: x.p, text: 'Color point' }));
        const sp = ed.snapper.snapDrag({ x: d.p0.x + e.world.x - d.start.x, y: d.p0.y + e.world.y - d.start.y }, ed.viewport.zoom, { bypass: e.alt, what: 'handle', handle: true, extra: [...others, ...this.extras()] });
        ed.overlay.lines = sp.lines;
        const q = apply(inv, sp.p);
        pts[d.i] = { ...pts[d.i], x: q.x, y: q.y };
      } else {
        const c = pp.pts[d.i].p, m = ed.store.worldMatrix(pp.id), k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
        pts[d.i] = { ...pts[d.i], r: Math.max(1, Math.hypot(e.world.x - c.x, e.world.y - c.y) / k) };
        ed.status(`Reach ${Math.round(pts[d.i].r!)} px`);
      }
      this.put(pp.id, { ...pp.g, pts });
      return;
    }
    if (d.kind === 'ratio' && ends) {
      const dx = ends.b.x - ends.a.x, dy = ends.b.y - ends.a.y, L2 = dx * dx + dy * dy || 1;
      const r = Math.max(0.05, Math.abs((e.world.x - ends.a.x) * -dy + (e.world.y - ends.a.y) * dx) / L2);
      for (const id of this.target()) { const g = this.grad(id); if (g?.type === 'linear' && g.kind === 'diamond') this.put(id, { ...g, ratio: Math.round(r * 1000) / 1000 }); }
      ed.status(`Diamond shape ${Math.round(r * 100)} %`);
      return;
    }
    if (d.kind === 'new') {
      d.b = this.snapEnd(e, e.world, d.a);
      if (Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * ed.viewport.zoom > 3) this.setFromWorld(d.a, d.b);
    } else if (d.kind === 'end' && ends) {
      const other = d.which ? ends.a : ends.b;
      const p = this.snapEnd(e, e.world, other);
      this.setFromWorld(d.which ? ends.a : p, d.which ? p : ends.b);
    } else if (d.kind === 'body') {
      // The whole gradient by the grabbed spot: whichever end lands nearer a target snaps.
      let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
      if (e.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const a = { x: d.a0.x + dx, y: d.a0.y + dy }, b = { x: d.b0.x + dx, y: d.b0.y + dy };
      const o = { bypass: e.alt, what: 'gradient' as const, handle: true, extra: this.extras() };
      const sa = ed.snapper.snapDrag(a, ed.viewport.zoom, o), sb = ed.snapper.snapDrag(b, ed.viewport.zoom, o);
      const da = Math.hypot(sa.p.x - a.x, sa.p.y - a.y), db = Math.hypot(sb.p.x - b.x, sb.p.y - b.y);
      const useA = !!sa.hint && (!sb.hint || da <= db);
      const off = useA ? { x: sa.p.x - a.x, y: sa.p.y - a.y } : sb.hint ? { x: sb.p.x - b.x, y: sb.p.y - b.y } : { x: 0, y: 0 };
      ed.snapper.hint = useA ? sa.hint ?? null : sb.hint ?? null;
      ed.overlay.lines = useA ? sa.lines : sb.lines;
      this.setFromWorld({ x: a.x + off.x, y: a.y + off.y }, { x: b.x + off.x, y: b.y + off.y });
    } else if (d.kind === 'stop' && ends) {
      const p = e.world;
      const ax = ends.b.x - ends.a.x, ay = ends.b.y - ends.a.y, L2 = ax * ax + ay * ay || 1;
      let t = Math.max(0, Math.min(1, ((p.x - ends.a.x) * ax + (p.y - ends.a.y) * ay) / L2));
      const off = Math.abs((p.x - ends.a.x) * ay - (p.y - ends.a.y) * ax) / Math.sqrt(L2) * ed.viewport.zoom - GradientTool.RAIL;
      // Stops snap along the line: to the other stops, the quarters, and halfway between two neighbors.
      const st = ed.snapper.settings;
      ed.snapper.hint = null;
      if (st.enabled && st.stops && st.handles && !e.alt && off <= 48) {
        const g0 = this.grad(ends.id);
        const others = (g0 ? this.stopsOf(g0) : []).filter((_, j) => j !== d.i).map((x) => x.offset).sort((x, y) => x - y);
        const cands = [0, 0.25, 0.5, 0.75, 1].map((v) => ({ v, text: `${Math.round(v * 100)} %` }));
        for (const o of others) cands.push({ v: o, text: 'another stop' });
        const lo = [...others].reverse().find((o) => o <= t), hi = others.find((o) => o >= t);
        if (lo !== undefined && hi !== undefined && hi - lo > 1e-6) cands.push({ v: (lo + hi) / 2, text: 'halfway between stops' });
        const lenPx = Math.sqrt(L2) * ed.viewport.zoom || 1;
        const hit = Snapper.snapValue(t, cands, st.threshold / lenPx);
        if (hit) {
          t = hit.v;
          ed.snapper.hint = { p: { x: ends.a.x + ax * t, y: ends.a.y + ay * t }, text: `Gradient stop to ${hit.text}` };
        }
      }
      const s = ed.store;
      for (const id of this.target()) {
        const g = this.grad(id); if (!g) continue;
        const cur = this.stopsOf(g);
        const stops = cur.map((st2, j) => (j === d.i ? { ...st2, offset: t } : st2));
        s.update(id, { style: { [this.pk()]: this.withStops(g, off > 48 && cur.length > 2 ? cur.filter((_, j) => j !== d.i) : stops) } as Partial<Style> }, true);
      }
      if (off > 48) { this.drag = null; ed.gradStop = Math.max(0, d.i - 1); ed.snapper.hint = null; }
      ed.status(`Stop at ${Math.round(t * 1000) / 10} %${ed.snapper.hint ? ' · ' + ed.snapper.hint.text : ''} · Alt: no snapping · drag off the line: remove`);
      s.emit('change');
    }
  }
  /** Delete removes the picked stop or point (never below two stops / one point), the arrow keys nudge a stop 1 % (Shift: 10 %). */
  key(e: KeyboardEvent) {
    if (this.meshMode()) return this.meshTool()!.key(e);
    const pp = this.points();
    if (pp) {
      if ((e.key === 'Delete' || e.key === 'Backspace') && pp.pts.length > 1) {
        const i = Math.min(this.ed.gradStop, pp.pts.length - 1);
        this.put(pp.id, { ...pp.g, pts: (pp.g.pts ?? []).filter((_, j) => j !== i) });
        this.ed.gradStop = Math.max(0, i - 1);
        this.ed.store.commit('Remove color point'); this.ed.hooks.toolOptionsChanged?.();
        return true;
      }
      return false;
    }
    const ends = this.ends(); if (!ends) return false;
    const s = this.ed.store, stops0 = this.stopsOf(ends.g), i = Math.min(this.ed.gradStop, stops0.length - 1);
    if ((e.key === 'Delete' || e.key === 'Backspace') && stops0.length > 2) {
      if (this.layer(ends.g)) { for (const id of this.target()) { const g = this.grad(id); if (g) this.put(id, this.withStops(g, this.stopsOf(g).filter((_, j) => j !== i))); } this.ed.gradStop = Math.max(0, i - 1); s.commit('Remove gradient stop'); return true; }
      gradientStopAction(this.ed, 'remove'); return true;
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const step = (e.shiftKey ? 0.1 : 0.01) * (e.key === 'ArrowLeft' ? -1 : 1);
      for (const id of this.target()) {
        const g = this.grad(id); if (!g) continue;
        const st = this.stopsOf(g); if (!st[i]) continue;
        s.update(id, { style: { [this.pk()]: this.withStops(g, st.map((x, j) => (j === i ? { ...x, offset: Math.max(0, Math.min(1, x.offset + step)) } : x))) } as Partial<Style> }, true);
      }
      s.emit('change'); s.commit('Nudge gradient stop');
      return true;
    }
    return false;
  }
  up(e: PointerInfo) {
    const d = this.drag;
    this.ed.overlay.lines = []; this.ed.snapper.hint = null;
    if (d?.kind === 'mesh' || (!d && this.meshMode())) { this.drag = null; this.meshTool()!.up(); return; }
    if (!d) return;
    this.drag = null;
    if (d.kind === 'point') { if (d.moved) this.ed.store.commit('Move color point'); return; }
    if (d.kind === 'reach') { this.ed.store.commit('Color point reach'); return; }
    if (d.kind === 'ratio') { this.ed.store.commit('Diamond shape'); return; }
    // A plain click (no drag) on another object picks it, like Inkscape's gradient tool; on empty space it does nothing.
    if (d.kind === 'new' && Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * this.ed.viewport.zoom <= 3) {
      const hit = this.ed.hit(e.world);
      if (hit && !this.target().includes(hit)) this.ed.store.setSelection([hit]);
      return;
    }
    this.ed.store.commit('Gradient');
    // The control bar's gradient actions follow (a solid fill just became a gradient).
    this.ed.hooks.toolOptionsChanged?.();
  }
  dblclick(e: PointerInfo) {
    if (this.meshMode()) return;
    const pp = this.points();
    if (pp) {
      // A new color point where you double-click, in the color already there.
      const id = pp.id, m = this.ed.store.worldMatrix(id), q = apply(invert(m), e.world), b = localBounds(this.ed.store, id) ?? { x: 0, y: 0, w: 100, h: 100 };
      if (!this.ed.hit(e.world) || this.ed.hit(e.world) !== id) { if (!this.ed.hit(e.world)) this.ed.setTool('select'); return; }
      const c = colorAtPoint(pp.g, q.x, q.y, b), R = Math.max(b.w, b.h) * 0.3;
      const pts = [...(pp.g.pts ?? []), { x: q.x, y: q.y, color: c.color, alpha: Math.max(0.2, c.alpha), ...(pp.g.kind !== 'freeform' ? { r: R } : {}) }];
      this.put(id, { ...pp.g, pts });
      this.ed.gradStop = pts.length - 1;
      this.ed.store.commit('Add color point'); this.ed.hooks.toolOptionsChanged?.();
      return;
    }
    const ends = this.ends();
    // Double-click away from the gradient line and from any object: done editing, back to the Selection tool.
    const leave = () => { if (!this.ed.hit(e.world)) this.ed.setTool('select'); };
    if (!ends) { leave(); return; }
    const ax = ends.b.x - ends.a.x, ay = ends.b.y - ends.a.y, L2 = ax * ax + ay * ay || 1;
    const t = ((e.world.x - ends.a.x) * ax + (e.world.y - ends.a.y) * ay) / L2;
    const off = Math.abs((e.world.x - ends.a.x) * ay - (e.world.y - ends.a.y) * ax) / Math.sqrt(L2) * this.ed.viewport.zoom;
    if (t <= 0 || t >= 1 || off > 8) { leave(); return; }
    const s = this.ed.store;
    for (const id of this.target()) {
      const g = this.grad(id); if (!g) continue;
      const st = this.stopsOf(g);
      const sorted = [...st].sort((x, y) => x.offset - y.offset);
      const after = sorted.find((x) => x.offset >= t) ?? sorted[sorted.length - 1];
      s.update(id, { style: { [this.pk()]: this.withStops(g, [...st, { ...after, offset: t }].sort((x, y) => x.offset - y.offset)) } as Partial<Style> }, true);
    }
    s.emit('change'); s.commit('Add gradient stop');
  }
  overlay(ctx: CanvasRenderingContext2D) {
    if (this.meshMode()) { this.meshTool()!.overlay(ctx); return; }
    const k = this.ed.dpr, vp = this.ed.viewport;
    const line = (a: Vec, b: Vec) => { ctx.beginPath(); ctx.moveTo(a.x * k, a.y * k); ctx.lineTo(b.x * k, b.y * k); };
    const dot = (p: Vec, r: number, fill: string, stroke = 'rgba(0,0,0,.55)') => { ctx.beginPath(); ctx.arc(p.x * k, p.y * k, r * k, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = stroke; ctx.lineWidth = k; ctx.stroke(); };
    const pp = this.points();
    if (pp) {
      // Color points: a dot in its color with a white ring; the picked one larger, with its reach as a dashed ring.
      const sel = Math.min(this.ed.gradStop, pp.pts.length - 1);
      for (const q of pp.pts) {
        const P = vp.toScreen(q.p), on = q.i === sel;
        if (on && pp.g.kind !== 'freeform' && q.r > 0) {
          const R = q.r * vp.zoom;
          ctx.save(); ctx.setLineDash([4 * k, 3 * k]); ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 2.5 * k;
          ctx.beginPath(); ctx.arc(P.x * k, P.y * k, R * k, 0, Math.PI * 2); ctx.stroke();
          ctx.strokeStyle = '#fff'; ctx.lineWidth = k; ctx.stroke(); ctx.restore();
          dot({ x: P.x + R, y: P.y }, 4, '#fff');
        }
        const g = pp.g.pts![q.i];
        dot(P, on ? 8 : 6.5, on ? COLORS.accent : '#ffffff');
        ctx.globalAlpha = g.alpha; dot(P, on ? 5.5 : 4.5, g.color, 'transparent'); ctx.globalAlpha = 1;
      }
      return;
    }
    const e = this.ends(); if (!e) return;
    const A = vp.toScreen(e.a), B = vp.toScreen(e.b);
    // Stacked: the other layers' lines, thin, with hollow ends to grab.
    for (const o of this.otherLines()) {
      const a = vp.toScreen(o.a), b = vp.toScreen(o.b);
      ctx.setLineDash([3 * k, 3 * k]); ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = k; line(a, b); ctx.stroke(); ctx.setLineDash([]);
      dot(a, 3, 'rgba(0,0,0,.4)', '#fff'); dot(b, 3, 'rgba(0,0,0,.4)', '#fff');
    }
    // The line: white with a soft dark edge so it reads on any color.
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 3 * k; line(A, B); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.25 * k; line(A, B); ctx.stroke();
    const kind = e.g.type === 'linear' ? e.g.kind ?? 'linear' : 'radial';
    const R = Math.hypot(B.x - A.x, B.y - A.y);
    if (kind === 'radial' || kind === 'conic') { ctx.beginPath(); ctx.arc(A.x * k, A.y * k, R * k, 0, Math.PI * 2); ctx.setLineDash([4 * k, 3 * k]); ctx.stroke(); ctx.setLineDash([]); }
    if (kind === 'reflected' || kind === 'repeating') {
      // The mirrored / repeated stretch behind the start, dashed.
      const C = kind === 'reflected' ? { x: 2 * A.x - B.x, y: 2 * A.y - B.y } : { x: B.x + (B.x - A.x), y: B.y + (B.y - A.y) };
      ctx.setLineDash([4 * k, 3 * k]); line(kind === 'reflected' ? A : B, C); ctx.stroke(); ctx.setLineDash([]);
    }
    const rs = this.ratioSpot(e);
    if (rs) {
      // Diamond: its outline, and the side handle.
      const S = vp.toScreen(rs), dx = B.x - A.x, dy = B.y - A.y, ox = S.x - A.x, oy = S.y - A.y;
      ctx.setLineDash([4 * k, 3 * k]); ctx.beginPath();
      ctx.moveTo((A.x + dx) * k, (A.y + dy) * k); ctx.lineTo((A.x + ox) * k, (A.y + oy) * k); ctx.lineTo((A.x - dx) * k, (A.y - dy) * k); ctx.lineTo((A.x - ox) * k, (A.y - oy) * k); ctx.closePath();
      ctx.stroke(); ctx.setLineDash([]);
      line(A, S); ctx.stroke();
      const r = 4.5 * k; ctx.beginPath(); ctx.moveTo(S.x * k, S.y * k - r); ctx.lineTo(S.x * k + r, S.y * k); ctx.lineTo(S.x * k, S.y * k + r); ctx.lineTo(S.x * k - r, S.y * k); ctx.closePath();
      ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = COLORS.accent; ctx.stroke();
    }
    for (const p of [A, B]) dot(p, 3.5, '#fff');
    // Stops: squares on a rail beside the line (color over a checker), the selected one in the accent color.
    const stops = this.stopsOf(e.g);
    const sel = Math.min(this.ed.gradStop, stops.length - 1);
    const order = stops.map((_, i) => i).sort((i, j) => (i === sel ? 1 : j === sel ? -1 : 0));
    for (const i of order) {
      const st = stops[i], q = this.stopSpot(A, B, st.offset), on = i === sel;
      const s = (on ? 8 : 7) * k, x = q.x * k, y = q.y * k;
      ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(x - s - k, y - s, 2 * s + 2 * k, 2 * s + 2 * k);
      ctx.fillStyle = on ? COLORS.accent : '#fff'; ctx.fillRect(x - s, y - s, 2 * s, 2 * s);
      const t = s - 2 * k;
      const c = 3 * k;
      for (let yy = -t, r = 0; yy < t; yy += c, r++) for (let xx = -t, cc = 0; xx < t; xx += c, cc++) { ctx.fillStyle = (r + cc) % 2 ? '#bdbdbd' : '#fff'; ctx.fillRect(x + xx, y + yy, Math.min(c, t - xx), Math.min(c, t - yy)); }
      ctx.globalAlpha = st.alpha; ctx.fillStyle = st.color; ctx.fillRect(x - t, y - t, 2 * t, 2 * t); ctx.globalAlpha = 1;
    }
  }
}

export type GradStopAction = 'add' | 'remove' | 'left' | 'right' | 'distribute' | 'reverse' | 'harmonize';
/**
 * The gradient's stop actions (Halftone Maker's gradient editor): add a stop in the widest gap, remove the picked
 * one, move it one place left or right (it swaps places with its neighbor and keeps where the stops are), spread the
 * stops evenly, turn the gradient around, and harmonize (the in-between stops' colors blended evenly from the two
 * ends, like a smooth ramp). They act on the selection's gradients in the active paint (fill or stroke).
 */
export function gradientStopAction(ed: Editor, act: GradStopAction) {
  const s = ed.store, pk = ed.paintTarget;
  const ids = topLevelSelection(s).filter((id) => { const p = s.get(id)?.style[pk]; return p?.type === 'linear' || p?.type === 'radial'; });
  if (!ids.length) return;
  const sel = ed.gradStop;
  let nextSel = sel;
  for (const id of ids) {
    const g = s.get(id)!.style[pk] as Grad;
    const order = g.stops.map((st, i) => ({ st, i })).sort((x, y) => x.st.offset - y.st.offset);
    const pos = Math.max(0, order.findIndex((o) => o.i === Math.min(sel, g.stops.length - 1)));
    let stops = g.stops.map((x) => ({ ...x }));
    if (act === 'add') {
      let best = 0, gap = -1;
      for (let k = 0; k + 1 < order.length; k++) { const d = order[k + 1].st.offset - order[k].st.offset; if (d > gap) { gap = d; best = k; } }
      const a = order[best].st, b = order[Math.min(best + 1, order.length - 1)].st;
      stops.push({ offset: (a.offset + b.offset) / 2, color: mixHex(a.color, b.color, 0.5), alpha: (a.alpha + b.alpha) / 2 });
      nextSel = stops.length - 1;
    } else if (act === 'remove') {
      if (stops.length <= 2) continue;
      stops.splice(Math.min(sel, stops.length - 1), 1); nextSel = Math.max(0, Math.min(sel, stops.length - 1) - 1);
    } else if (act === 'left' || act === 'right') {
      const q = pos + (act === 'left' ? -1 : 1);
      if (q < 0 || q >= order.length) continue;
      const i = order[pos].i, j = order[q].i;
      // Swap colors and alphas; the places stay, so the picked color moves one place over.
      const ci = stops[i], cj = stops[j];
      stops[i] = { ...ci, color: cj.color, alpha: cj.alpha }; stops[j] = { ...cj, color: ci.color, alpha: ci.alpha };
      nextSel = j;
    } else if (act === 'distribute') {
      stops = order.map((o, k) => ({ ...o.st, offset: order.length > 1 ? k / (order.length - 1) : 0 }));
      nextSel = Math.max(0, order.findIndex((o) => o.i === sel));
    } else if (act === 'reverse') {
      stops = stops.map((x) => ({ ...x, offset: 1 - x.offset })).reverse();
      nextSel = Math.max(0, stops.length - 1 - sel);
    } else if (act === 'harmonize') {
      const a = order[0].st, b = order[order.length - 1].st, span = b.offset - a.offset || 1;
      stops = order.map((o) => { const t = (o.st.offset - a.offset) / span; return { ...o.st, color: mixHex(a.color, b.color, t), alpha: a.alpha + (b.alpha - a.alpha) * t }; });
    }
    s.update(id, { style: { [pk]: { ...g, stops } } as Partial<Style> }, true);
  }
  ed.gradStop = nextSel;
  s.emit('change');
  s.commit({ add: 'Add gradient stop', remove: 'Remove gradient stop', left: 'Move stop left', right: 'Move stop right', distribute: 'Distribute stops', reverse: 'Reverse gradient', harmonize: 'Harmonize stops' }[act]);
  ed.hooks.toolOptionsChanged?.();
}
/** Two #rrggbb colors mixed (t = 0: a, 1: b), in linear light so the middle doesn't go muddy. */
function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => { const v = h.replace('#', ''); const f = v.length === 3 ? v.split('').map((c) => c + c).join('') : v.slice(0, 6); return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) / 255); };
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), srgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
  const A = p(a), B = p(b);
  return '#' + A.map((x, i) => Math.round(Math.max(0, Math.min(1, srgb(lin(x) + (lin(B[i]) - lin(x)) * t))) * 255).toString(16).padStart(2, '0')).join('');
}

const STYLE_KEYS: (keyof Style)[] = ['fill', 'stroke', 'strokeWidth', 'lineCap', 'lineJoin', 'miterLimit', 'dash', 'fillRule', 'opacity', 'blendMode', 'blur'];

/**
 * Eyedropper (Inkscape D / F7, Illustrator I), working like the eyedropper in every color selector:
 *  • click: the color you see under the pointer becomes the selection's fill (Shift: its stroke) — or the color for
 *    new objects when nothing is selected;
 *  • Ctrl+click an object: copy its whole look (fill, stroke, width, dashes, effects) instead;
 *  • the control bar's "Pick from screen" takes the color from anywhere on any monitor (the shared screen picker).
 */
export class EyedropperTool implements Tool {
  id = 'eyedropper' as const;
  cursor = 'crosshair';
  hint = 'Click: the color under the pointer to the fill (Shift: stroke) · Ctrl+click an object: copy its whole look · Pick from screen (control bar): any color on any monitor';
  /** What a plain click takes: the color (Inkscape) or the whole look (Illustrator). */
  mode: 'color' | 'look' = 'color';
  /** The last picked color (shown in the control bar). */
  last: string | null = null;
  constructor(private ed: Editor) {}

  /** The document's color at a page point as drawn (no selection marks), over the page color. */
  sample(world: Vec): string {
    const ed = this.ed, z = ed.viewport.zoom * ed.dpr;
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
    const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
    const bg = ed.store.doc.background;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 1, 1);
    if (bg.alpha > 0) { ctx.globalAlpha = bg.alpha; ctx.fillStyle = bg.color; ctx.fillRect(0, 0, 1, 1); ctx.globalAlpha = 1; }
    ed.renderer.draw(ctx, [z, 0, 0, z, -world.x * z, -world.y * z]);
    const d = ctx.getImageData(0, 0, 1, 1).data;
    return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
  }

  /** Put a picked color where the eyedropper sends it: the selection's fill or stroke, else the style for new objects. */
  applyColor(color: string, to: 'fill' | 'stroke' = this.ed.paintTarget) {
    const s = this.ed.store, ed = this.ed;
    this.last = color;
    const paint: Paint = { type: 'solid', color, alpha: 1 };
    const targets = topLevelSelection(s);
    if (targets.length) {
      const leaves = (id: string): string[] => { const n = s.get(id) as VNode; return n.type === 'group' || n.type === 'layer' ? n.children.flatMap(leaves) : [id]; };
      for (const id of targets.flatMap(leaves)) {
        const n = s.get(id)!;
        // Keep the old opacity of that paint, and give a stroke a width when it had none.
        const old = n.style[to];
        const p = old.type === 'solid' ? { ...paint, alpha: old.alpha } : paint;
        s.update(id, { style: { ...n.style, [to]: p, ...(to === 'stroke' && !n.style.strokeWidth ? { strokeWidth: 1 } : {}) } }, true);
      }
      s.emit('change');
      s.commit(to === 'fill' ? 'Eyedropper fill' : 'Eyedropper stroke');
    } else {
      ed.currentStyle = { ...ed.currentStyle, [to]: paint };
      ed.status(`Picked ${color.slice(1).toUpperCase()} for new objects' ${to}`);
    }
    ed.hooks.toolOptionsChanged?.();
  }

  private copyLook(leaf: string) {
    const s = this.ed.store, ed = this.ed;
    const src = s.get(leaf)!.style;
    const targets = topLevelSelection(s).filter((id) => id !== leaf);
    const look = (): Partial<Style> => { const out: Partial<Style> = {}; for (const k of STYLE_KEYS) (out as Record<string, unknown>)[k] = JSON.parse(JSON.stringify(src[k])); return out; };
    if (targets.length) {
      const leaves = (id: string): string[] => { const n = s.get(id) as VNode; return n.type === 'group' || n.type === 'layer' ? n.children.flatMap(leaves) : [id]; };
      for (const id of targets.flatMap(leaves)) s.update(id, { style: look() }, true);
      s.emit('change');
      s.commit('Eyedropper look');
    } else {
      ed.currentStyle = { ...ed.currentStyle, ...look() };
      ed.hooks.toolOptionsChanged?.();
      ed.status('Picked the look for new objects');
    }
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    if (e.ctrl || this.mode === 'look') { const leaf = this.ed.hitLeaf(e.world); if (leaf) this.copyLook(leaf); return; }
    this.applyColor(this.sample(e.world), e.shift ? 'stroke' : 'fill');
  }
}

/**
 * Measure (Inkscape M, with VectorCraft's Measure & Inspect): drag between two points to read the distance, angle and
 * offsets in the document's unit, with the pieces between the outlines the line crosses. Both ends snap (nodes,
 * crossings, edges, guides, construction guides through the start, square onto a path); Shift keeps 15° steps, Alt
 * skips snapping, Esc during a drag brings back the measurement before.
 *
 * A finished measurement is kept (Keep, on by default) as a measurement layer: listed in Layers › Measurements,
 * drawn over the art, never exported. Drag its ends or its line to move it, Delete removes the picked one, and things
 * snap to it. Hovering a path reads it: open or closed, nodes, segment and path length, area.
 */
export class MeasureTool implements Tool {
  id = 'measure' as const;
  cursor = 'crosshair';
  hint = 'Drag to measure · drag a measurement’s end or line to move it · Shift: 15° · Alt: no snapping · Del: delete the picked one · Esc: cancel';
  private a: Vec | null = null;
  private b: Vec | null = null;
  /** The measurement shown before the drag under way (Esc brings it back). */
  private prev: { a: Vec; b: Vec } | null = null;
  private edit: MeasureDrag | null = null;
  private hover: { lines: string[]; seg: Vec[]; at: Vec } | null = null;
  constructor(private ed: Editor) {}
  busy() { return !!this.a || !!this.edit; }
  deactivate() { this.a = this.b = null; this.hover = null; measureState.hot = null; }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const ed = this.ed;
    this.hover = null;
    const hm = e.alt ? null : hitMeasure(ed, e.screen);
    if (hm) { this.edit = beginMeasureDrag(ed, hm.m, hm.part, e.world); ed.requestRender(); return; }
    if (measureState.sel) { measureState.sel = null; ed.store.emit('selection'); }
    ed.snapper.prepare([], ed.viewport.visibleWorld());
    this.prev = this.a && this.b ? { a: this.a, b: this.b } : this.prev;
    this.a = ed.snapper.snapDrag(e.world, ed.viewport.zoom, { bypass: e.alt, what: 'measure' }).p;
    this.b = this.a;
  }
  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed;
    if (this.edit) { if (dragging) moveMeasureDrag(ed, this.edit, e.world, e.alt, e.shift); return; }
    if (!dragging || !this.a) {
      // Not dragging: light up the measurement under the pointer, else read the path under it.
      const hm = hitMeasure(ed, e.screen);
      const hid = hm?.m.id ?? null;
      if (hid !== measureState.hot) { measureState.hot = hid; ed.requestRender(); }
      ed.setCursor(hm ? (hm.part === 'line' ? 'move' : 'pointer') : 'crosshair');
      const want = !hm && ed.options.measureInspect ? inspectAt(ed, e.world) : null;
      if (want || this.hover) { this.hover = want ? { ...want, at: e.screen } : null; ed.requestRender(); }
      return;
    }
    let p = e.shift || e.ctrl ? constrainAngle(this.a, e.world) : e.world;
    // Snapped as a drawn segment from the start: construction guides through it, perpendicular onto a path.
    const sp = ed.snapper.snapDrag(p, ed.viewport.zoom, { bypass: e.alt, what: 'measure', from: this.a });
    if (e.shift || e.ctrl) {
      // Keep the step: a snap off the ray is projected back onto it.
      const dx = p.x - this.a.x, dy = p.y - this.a.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
      const t = (sp.p.x - this.a.x) * ux + (sp.p.y - this.a.y) * uy;
      p = { x: this.a.x + ux * Math.max(0, t), y: this.a.y + uy * Math.max(0, t) };
    } else p = sp.p;
    ed.overlay.lines = sp.lines;
    this.b = p;
    ed.status(`${lenText(ed, Math.hypot(p.x - this.a.x, p.y - this.a.y))} · ${angleOf(this.a, p)}° · Δx ${lenText(ed, p.x - this.a.x)} · Δy ${lenText(ed, p.y - this.a.y)}${sp.hint ? ' · ' + sp.hint.text : ''}`);
    ed.requestRender();
  }
  up() {
    const ed = this.ed;
    if (this.edit) { endMeasureDrag(ed, this.edit); this.edit = null; return; }
    if (!this.a || !this.b) return;
    ed.overlay.lines = [];
    const long = Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y) * ed.viewport.zoom > 3;
    if (!long) { this.a = this.b = null; ed.requestRender(); return; }
    if (ed.options.measureKeep) { addMeasure(ed, this.a, this.b, this.keepOpts()); this.a = this.b = null; this.prev = null; }
    ed.requestRender();
  }
  key(e: KeyboardEvent) {
    if (e.key === 'Escape' && (this.a || this.edit)) {
      if (this.edit) { this.ed.store.revert(); this.edit = null; }
      else if (this.prev) { this.a = this.prev.a; this.b = this.prev.b; }
      else this.a = this.b = null;
      this.ed.overlay.lines = []; this.ed.snapper.hint = null;
      this.ed.requestRender(); return true;
    }
    // Enter keeps the measurement on screen as a measurement layer (when Keep is off).
    if (e.key === 'Enter' && this.a && this.b && !this.ed.options.measureKeep) { addMeasure(this.ed, this.a, this.b, this.keepOpts()); this.a = this.b = null; this.ed.requestRender(); return true; }
    return false;
  }
  /** Keep the measurement shown (Keep off) as a measurement layer. */
  private keepOpts() { return { legs: this.ed.options.measureLegs, guide: this.ed.options.measureGuides }; }
  keepCurrent() { if (this.a && this.b) { addMeasure(this.ed, this.a, this.b, this.keepOpts()); this.a = this.b = null; this.ed.requestRender(); } }
  overlay(ctx: CanvasRenderingContext2D) {
    const ed = this.ed, k = ed.dpr;
    if (this.a && this.b && (this.a.x !== this.b.x || this.a.y !== this.b.y)) drawDimension(ctx, ed, this.a, this.b, { live: true, segments: ed.options.measureSegments });
    const hv = this.hover;
    if (hv && !this.a) {
      // The segment under the pointer, then the readouts beside the pointer.
      if (hv.seg.length > 1) {
        ctx.save(); ctx.strokeStyle = COLORS.snap; ctx.lineWidth = 2.5 * k; ctx.lineCap = 'round'; ctx.beginPath();
        hv.seg.forEach((w, i) => { const p = ed.viewport.toScreen(w); if (i) ctx.lineTo(p.x * k, p.y * k); else ctx.moveTo(p.x * k, p.y * k); });
        ctx.stroke(); ctx.restore();
      }
      ctx.save();
      ctx.font = `600 ${10.5 * k}px Inter, system-ui, sans-serif`;
      const w = Math.max(...hv.lines.map((l) => ctx.measureText(l).width)) + 14 * k, lh = 15 * k, hh = hv.lines.length * lh + 8 * k;
      const x = hv.at.x * k + 16 * k, y = hv.at.y * k + 18 * k;
      ctx.fillStyle = 'rgba(28,28,28,.92)'; ctx.beginPath(); ctx.roundRect(x, y, w, hh, 4 * k); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      hv.lines.forEach((l, i) => { ctx.fillStyle = i ? '#e6e6e6' : COLORS.snap; ctx.fillText(l, x + 7 * k, y + 5 * k + i * lh); });
      ctx.restore();
    }
  }
}

/** Hand (H / Space): drag to scroll. */
export class HandTool implements Tool {
  id = 'hand' as const;
  cursor = 'grab';
  hint = 'Drag to scroll the canvas';
  private last: Vec | null = null;
  constructor(private ed: Editor) {}
  down(e: PointerInfo) { this.last = e.screen; this.ed.setCursor('grabbing'); }
  move(e: PointerInfo, dragging: boolean) {
    if (!dragging || !this.last) return;
    this.ed.viewport.panX += e.screen.x - this.last.x; this.ed.viewport.panY += e.screen.y - this.last.y;
    this.last = e.screen; this.ed.requestRender();
  }
  up() { this.last = null; this.ed.setCursor('grab'); }
}

/** Zoom (Z / F3): click to zoom in, Shift/Alt+click out, drag a box to zoom to it. */
export class ZoomTool implements Tool {
  id = 'zoom' as const;
  cursor = 'zoom-in';
  hint = 'Click: zoom in · Shift or Alt+click: zoom out · Drag: zoom to the box';
  private a: Vec | null = null;
  private b: Vec | null = null;
  constructor(private ed: Editor) {}
  down(e: PointerInfo) { this.a = e.world; this.b = e.world; }
  move(e: PointerInfo, dragging: boolean) { if (dragging && this.a) { this.b = e.world; this.ed.overlay.marquee = rectFrom(this.a, this.b); this.ed.requestRender(); } }
  up(e: PointerInfo) {
    const vp = this.ed.viewport;
    this.ed.overlay.marquee = null;
    if (this.a && this.b && Math.hypot(this.b.x - this.a.x, this.b.y - this.a.y) * vp.zoom > 6) vp.fit(rectFrom(this.a, this.b), 20);
    else vp.zoomAt(e.screen, e.shift || e.alt ? 1 / 1.5 : 1.5);
    this.a = this.b = null;
    this.ed.store.emit('view');
    this.ed.requestRender();
  }
}

