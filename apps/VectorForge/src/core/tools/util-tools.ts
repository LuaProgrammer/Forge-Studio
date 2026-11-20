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
  /** Stop squares sit on a rail beside the line (so the ones at the ends don't cover the end handles). */
  private static RAIL = 14;
  private stopSpot(A: Vec, B: Vec, t: number): Vec {
    const dx = B.x - A.x, dy = B.y - A.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
    return { x: A.x + dx * t + nx * GradientTool.RAIL, y: A.y + dy * t + ny * GradientTool.RAIL };
  }
  private hitHandles(screen: Vec) {
    const e = this.ends(); if (!e) return null;
    const vp = this.ed.viewport;
    const A = vp.toScreen(e.a), B = vp.toScreen(e.b);
    // The selected stop first (it is drawn on top), then the others.
    const order = e.g.stops.map((_, i) => i).sort((i, j) => (i === this.ed.gradStop ? -1 : j === this.ed.gradStop ? 1 : 0));
    for (const i of order) {
      const p = this.stopSpot(A, B, e.g.stops[i].offset);
      if (Math.abs(p.x - screen.x) <= 8 && Math.abs(p.y - screen.y) <= 8) return { kind: 'stop' as const, i };
    }
    if (Math.hypot(A.x - screen.x, A.y - screen.y) <= 7) return { kind: 'end' as const, which: 0 as const };
    if (Math.hypot(B.x - screen.x, B.y - screen.y) <= 7) return { kind: 'end' as const, which: 1 as const };
    return null;
  }
  down(e: PointerInfo) {
    if (!this.target().length) { const hit = this.ed.hit(e.world); if (hit) this.ed.store.setSelection([hit]); return; }
    const h = this.hitHandles(e.screen);
    if (h) { this.drag = h; if (h.kind === 'stop' && this.ed.gradStop !== h.i) { this.ed.gradStop = h.i; this.ed.store.emit('change'); } return; }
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
      const off = Math.abs((p.x - ends.a.x) * ay - (p.y - ends.a.y) * ax) / Math.sqrt(L2) * this.ed.viewport.zoom - GradientTool.RAIL;
      const s = this.ed.store;
      for (const id of this.target()) {
        const g = this.grad(id); if (!g) continue;
        const stops = g.stops.map((st, j) => (j === d.i ? { ...st, offset: t } : st));
        s.update(id, { style: { [this.pk()]: { ...g, stops: off > 48 && g.stops.length > 2 ? g.stops.filter((_, j) => j !== d.i) : stops } } as Partial<Style> }, true);
      }
      if (off > 48) { this.drag = null; this.ed.gradStop = Math.max(0, d.i - 1); }
      s.emit('change');
    }
  }
  up(e: PointerInfo) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    // A plain click (no drag) on another object picks it, like Inkscape's gradient tool; on empty space it does nothing.
    if (d.kind === 'new' && Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * this.ed.viewport.zoom <= 3) {
      const hit = this.ed.hit(e.world);
      if (hit && !this.target().includes(hit)) this.ed.store.setSelection([hit]);
      return;
    }
    this.ed.store.commit('Gradient');
  }
  dblclick(e: PointerInfo) {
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
    const line = (a: Vec, b: Vec) => { ctx.beginPath(); ctx.moveTo(a.x * k, a.y * k); ctx.lineTo(b.x * k, b.y * k); };
    // The line: white with a soft dark edge so it reads on any color.
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 3 * k; line(A, B); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.25 * k; line(A, B); ctx.stroke();
    if (e.g.type === 'radial') { ctx.beginPath(); ctx.arc(A.x * k, A.y * k, Math.hypot(B.x - A.x, B.y - A.y) * k, 0, Math.PI * 2); ctx.setLineDash([4 * k, 3 * k]); ctx.stroke(); ctx.setLineDash([]); }
    for (const p of [A, B]) { ctx.beginPath(); ctx.arc(p.x * k, p.y * k, 3.5 * k, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = k; ctx.stroke(); }
    // Stops: squares on a rail beside the line (color over a checker), the selected one in the accent color.
    const sel = Math.min(this.ed.gradStop, e.g.stops.length - 1);
    const order = e.g.stops.map((_, i) => i).sort((i, j) => (i === sel ? 1 : j === sel ? -1 : 0));
    for (const i of order) {
      const st = e.g.stops[i], q = this.stopSpot(A, B, st.offset), on = i === sel;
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

