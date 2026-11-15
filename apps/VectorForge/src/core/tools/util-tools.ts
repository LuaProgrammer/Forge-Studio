import { apply, invert, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Paint, Style, VNode } from '../model/types';
import { topLevelSelection } from '../commands';
import { COLORS, fmt, label } from './draw';
import { rectFrom } from './select-tool';

type Grad = Extract<Paint, { type: 'linear' | 'radial' }>;

/**
 * Gradient tool (Inkscape G, Illustrator G): drag across selected objects to set the gradient's
 * direction (linear) or center and radius (radial). Drag the end handles or the stops on the line.
 * Double-click the line to add a stop; drag a stop far off the line to remove it.
 */
export class GradientTool implements Tool {
  id = 'gradient' as const;
  cursor = 'crosshair';
  hint = 'Drag across the selection to set the gradient · drag ends/stops to edit · double-click the line: add stop · drag a stop away: remove · Shift: 45°';
  private drag: { kind: 'new'; a: Vec; b: Vec } | { kind: 'end'; which: 0 | 1 } | { kind: 'stop'; i: number } | null = null;
  constructor(private ed: Editor) {}
  busy() { return !!this.drag; }

  private target() {
    const s = this.ed.store, ids = topLevelSelection(s).filter((id) => { const t = s.get(id)?.type; return t !== 'group' && t !== 'layer' && t !== 'image'; });
    return ids;
  }
  private pk(): 'fill' | 'stroke' { return this.ed.paintTarget; }
  private grad(id: string): Grad | null { const p = this.ed.store.get(id)?.style[this.pk()]; return p && (p.type === 'linear' || p.type === 'radial') ? p : null; }
  /** World endpoints of the first target's gradient. */
  private ends(): { id: string; a: Vec; b: Vec; g: Grad } | null {
    const id = this.target()[0]; if (!id) return null;
    const g = this.grad(id); if (!g) return null;
    const m = this.ed.store.worldMatrix(id);
    if (g.type === 'linear') return { id, g, a: apply(m, { x: g.x1, y: g.y1 }), b: apply(m, { x: g.x2, y: g.y2 }) };
    return { id, g, a: apply(m, { x: g.cx, y: g.cy }), b: apply(m, { x: g.cx + g.r, y: g.cy }) };
  }
  private setFromWorld(a: Vec, b: Vec) {
    const s = this.ed.store;
    for (const id of this.target()) {
      const n = s.get(id)!;
      const inv = invert(s.worldMatrix(id));
      const la = apply(inv, a), lb = apply(inv, b);
      const cur = n.style[this.pk()];
      const stops = cur.type === 'linear' || cur.type === 'radial' ? cur.stops
        : [{ offset: 0, color: cur.type === 'solid' ? cur.color : '#ffffff', alpha: cur.type === 'solid' ? cur.alpha : 1 }, { offset: 1, color: '#000000', alpha: 1 }];
      const g: Paint = cur.type === 'radial'
        ? { type: 'radial', cx: la.x, cy: la.y, fx: la.x, fy: la.y, r: Math.hypot(lb.x - la.x, lb.y - la.y), stops }
        : { type: 'linear', x1: la.x, y1: la.y, x2: lb.x, y2: lb.y, stops };
      s.update(id, { style: { [this.pk()]: g } as Partial<Style> }, true);
    }
    s.emit('change');
  }
  private hitHandles(screen: Vec) {
    const e = this.ends(); if (!e) return null;
    const vp = this.ed.viewport;
    const A = vp.toScreen(e.a), B = vp.toScreen(e.b);
    for (const [i, st] of e.g.stops.entries()) {
      const p = { x: A.x + (B.x - A.x) * st.offset, y: A.y + (B.y - A.y) * st.offset };
      if (st.offset > 0.001 && st.offset < 0.999 && Math.hypot(p.x - screen.x, p.y - screen.y) <= 6) return { kind: 'stop' as const, i };
    }
    if (Math.hypot(A.x - screen.x, A.y - screen.y) <= 7) return { kind: 'end' as const, which: 0 as const };
    if (Math.hypot(B.x - screen.x, B.y - screen.y) <= 7) return { kind: 'end' as const, which: 1 as const };
    return null;
  }
  down(e: PointerInfo) {
    if (!this.target().length) { const hit = this.ed.hit(e.world); if (hit) this.ed.store.setSelection([hit]); return; }
    const h = this.hitHandles(e.screen);
    if (h) { this.drag = h; return; }
    this.drag = { kind: 'new', a: e.world, b: e.world };
  }
  move(e: PointerInfo, dragging: boolean) {
    const d = this.drag;
    if (!dragging || !d) { this.ed.setCursor(this.hitHandles(e.screen) ? 'pointer' : 'crosshair'); return; }
    const ends = this.ends();
    let p = e.world;
    const anchor = d.kind === 'new' ? d.a : d.kind === 'end' && ends ? (d.which ? ends.a : ends.b) : null;
    if (e.shift && anchor) { const ang = Math.round(Math.atan2(p.y - anchor.y, p.x - anchor.x) / (Math.PI / 4)) * (Math.PI / 4); const L = Math.hypot(p.x - anchor.x, p.y - anchor.y); p = { x: anchor.x + Math.cos(ang) * L, y: anchor.y + Math.sin(ang) * L }; }
    if (d.kind === 'new') { d.b = p; if (Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * this.ed.viewport.zoom > 3) this.setFromWorld(d.a, d.b); }
    else if (d.kind === 'end' && ends) this.setFromWorld(d.which ? ends.a : p, d.which ? p : ends.b);
    else if (d.kind === 'stop' && ends) {
      const ax = ends.b.x - ends.a.x, ay = ends.b.y - ends.a.y, L2 = ax * ax + ay * ay || 1;
      const t = Math.max(0, Math.min(1, ((p.x - ends.a.x) * ax + (p.y - ends.a.y) * ay) / L2));
      const off = Math.abs((p.x - ends.a.x) * ay - (p.y - ends.a.y) * ax) / Math.sqrt(L2) * this.ed.viewport.zoom;
      const s = this.ed.store;
      for (const id of this.target()) {
        const g = this.grad(id); if (!g) continue;
        const stops = g.stops.map((st, j) => (j === d.i ? { ...st, offset: t } : st));
        s.update(id, { style: { [this.pk()]: { ...g, stops: off > 48 && g.stops.length > 2 ? g.stops.filter((_, j) => j !== d.i) : stops } } as Partial<Style> }, true);
      }
      if (off > 48) this.drag = null;
      s.emit('change');
    }
  }
  up() { if (this.drag) { this.drag = null; this.ed.store.commit('Gradient'); } }
  dblclick(e: PointerInfo) {
    const ends = this.ends(); if (!ends) return;
    const ax = ends.b.x - ends.a.x, ay = ends.b.y - ends.a.y, L2 = ax * ax + ay * ay || 1;
    const t = ((e.world.x - ends.a.x) * ax + (e.world.y - ends.a.y) * ay) / L2;
    if (t <= 0 || t >= 1) return;
    const s = this.ed.store;
    for (const id of this.target()) {
      const g = this.grad(id); if (!g) continue;
      const sorted = [...g.stops].sort((x, y) => x.offset - y.offset);
      const after = sorted.find((x) => x.offset >= t) ?? sorted[sorted.length - 1];
      s.update(id, { style: { [this.pk()]: { ...g, stops: [...g.stops, { ...after, offset: t }].sort((x, y) => x.offset - y.offset) } } as Partial<Style> }, true);
    }
    s.emit('change'); s.commit('Add gradient stop');
  }
  overlay(ctx: CanvasRenderingContext2D) {
    const e = this.ends(); if (!e) return;
    const k = this.ed.dpr, vp = this.ed.viewport;
    const A = vp.toScreen(e.a), B = vp.toScreen(e.b);
    ctx.strokeStyle = '#000'; ctx.lineWidth = 3 * k; ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2 * k; ctx.stroke();
    if (e.g.type === 'radial') { ctx.beginPath(); ctx.arc(A.x * k, A.y * k, Math.hypot(B.x - A.x, B.y - A.y) * k, 0, Math.PI * 2); ctx.setLineDash([4 * k, 3 * k]); ctx.stroke(); ctx.setLineDash([]); }
    for (const st of e.g.stops) {
      const p = { x: (A.x + (B.x - A.x) * st.offset) * k, y: (A.y + (B.y - A.y) * st.offset) * k };
      ctx.fillStyle = st.color; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.rect(p.x - 5 * k, p.y - 5 * k, 10 * k, 10 * k); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#000'; ctx.lineWidth = k; ctx.strokeRect(p.x - 6 * k, p.y - 6 * k, 12 * k, 12 * k);
    }
    for (const p of [A, B]) { ctx.beginPath(); ctx.arc(p.x * k, p.y * k, 4 * k, 0, Math.PI * 2); ctx.fillStyle = COLORS.accent; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.stroke(); }
  }
}

const STYLE_KEYS: (keyof Style)[] = ['fill', 'stroke', 'strokeWidth', 'lineCap', 'lineJoin', 'miterLimit', 'dash', 'fillRule', 'opacity', 'blendMode', 'blur'];

/** Eyedropper (Inkscape D / F7, Illustrator I): click an object to copy its look to the selection, or to the style for new objects. */
export class EyedropperTool implements Tool {
  id = 'eyedropper' as const;
  cursor = 'copy';
  hint = 'Click an object: copy its fill, stroke and effects to the selection (or to new objects if nothing is selected) · Shift+click: only the color into the active Fill/Stroke';
  constructor(private ed: Editor) {}
  down(e: PointerInfo) {
    const s = this.ed.store, ed = this.ed;
    const leaf = ed.hitLeaf(e.world);
    if (!leaf) return;
    const src = s.get(leaf)!.style;
    const targets = topLevelSelection(s).filter((id) => id !== leaf);
    const pick = (): Partial<Style> => {
      if (e.shift) { const p = src.fill.type !== 'none' ? src.fill : src.stroke; return { [ed.paintTarget]: JSON.parse(JSON.stringify(p)) } as Partial<Style>; }
      const out: Partial<Style> = {};
      for (const k of STYLE_KEYS) (out as Record<string, unknown>)[k] = JSON.parse(JSON.stringify(src[k]));
      return out;
    };
    if (targets.length) {
      const leaves = (id: string): string[] => { const n = s.get(id) as VNode; return n.type === 'group' || n.type === 'layer' ? n.children.flatMap(leaves) : [id]; };
      for (const id of targets.flatMap(leaves)) s.update(id, { style: pick() }, true);
      s.emit('change');
      s.commit('Eyedropper');
    } else {
      ed.currentStyle = { ...ed.currentStyle, ...pick() };
      ed.hooks.toolOptionsChanged?.();
      ed.status('Picked the style for new objects');
    }
  }
}

/** Measure (Inkscape M): drag to measure distance, angle and offsets. */
export class MeasureTool implements Tool {
  id = 'measure' as const;
  cursor = 'crosshair';
  hint = 'Drag to measure · Shift/Ctrl: snap angle · Esc: clear';
  private a: Vec | null = null;
  private b: Vec | null = null;
  constructor(private ed: Editor) {}
  down(e: PointerInfo) { this.a = this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, e.alt).p; this.b = this.a; }
  move(e: PointerInfo, dragging: boolean) {
    if (!dragging || !this.a) return;
    let p = this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, e.alt).p;
    if (e.shift || e.ctrl) { const ang = Math.round(Math.atan2(p.y - this.a.y, p.x - this.a.x) / (Math.PI / 12)) * (Math.PI / 12), L = Math.hypot(p.x - this.a.x, p.y - this.a.y); p = { x: this.a.x + Math.cos(ang) * L, y: this.a.y + Math.sin(ang) * L }; }
    this.b = p; this.ed.requestRender();
  }
  key(e: KeyboardEvent) { if (e.key === 'Escape' && this.a) { this.a = this.b = null; this.ed.requestRender(); return true; } return false; }
  overlay(ctx: CanvasRenderingContext2D) {
    if (!this.a || !this.b) return;
    const k = this.ed.dpr, vp = this.ed.viewport, A = vp.toScreen(this.a), B = vp.toScreen(this.b);
    ctx.strokeStyle = COLORS.snap; ctx.lineWidth = k;
    ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke();
    ctx.setLineDash([3 * k, 3 * k]); ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke(); ctx.setLineDash([]);
    const dx = this.b.x - this.a.x, dy = this.b.y - this.a.y;
    label(ctx, `${fmt(Math.hypot(dx, dy))} px  ·  ${fmt((-Math.atan2(dy, dx) * 180) / Math.PI)}°`, { x: ((A.x + B.x) / 2) * k, y: ((A.y + B.y) / 2) * k - 14 * k }, k);
    label(ctx, `Δx ${fmt(dx)}  Δy ${fmt(dy)}`, { x: B.x * k + 60 * k, y: B.y * k + 14 * k }, k, '#333');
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

