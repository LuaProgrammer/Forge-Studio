// Frame tool (Figma's F; Shift+A here, as F and Shift+F are taken): drag a frame; click for one the size of the last device picked. A frame drawn
// inside another frame goes into it. Esc goes back to the Selection tool.
import type { Vec, Rect } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import { COLORS, fmt, label } from './draw';
import { rectFrom } from './select-tool';
import { DEVICES, isFrame, newFrame } from '../frames';
import { worldBounds } from '../geometry/compute';
import { clearHoverSnap, hoverSnap } from './hover-snap';

export class FrameTool implements Tool {
  id = 'frame' as const;
  cursor = 'crosshair';
  hint = 'Drag to draw a frame · Click for a frame the size of the device picked in Properties · Inside a frame: a frame in it · Esc: Selection tool';
  /** The device a click makes (the last one picked in the Frame section). */
  device = 'desktop';
  private drag: { start: Vec; r: Rect | null; screen: Vec } | null = null;
  constructor(private ed: Editor) {}
  busy() { return !!this.drag; }

  /** The innermost frame under a point (the new frame goes in it). */
  private frameAt(p: Vec): string | null {
    const s = this.ed.store;
    let best: string | null = null, area = Infinity;
    for (const n of Object.values(s.doc.nodes)) {
      if (!isFrame(n) || !s.isVisible(n.id) || s.isLocked(n.id)) continue;
      const b = worldBounds(s, n.id);
      if (b && p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h && b.w * b.h < area) { area = b.w * b.h; best = n.id; }
    }
    return best;
  }

  down(e: PointerInfo) {
    const ed = this.ed;
    ed.snapper.prepare([], ed.viewport.visibleWorld());
    this.drag = { start: ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free).p, r: null, screen: e.screen };
  }
  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, d = this.drag;
    if (!dragging || !d) { hoverSnap(ed, e); return; }
    if (Math.hypot(e.screen.x - d.screen.x, e.screen.y - d.screen.y) < 4 && !d.r) return;
    d.r = rectFrom(d.start, ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free).p);
    ed.status(`Frame ${fmt(d.r.w)} × ${fmt(d.r.h)}`);
    ed.requestRender();
  }
  up() {
    const ed = this.ed, s = ed.store, d = this.drag;
    this.drag = null;
    if (!d) return;
    const inside = this.frameAt(d.start);
    let r = d.r, device: string | undefined;
    if (!r || r.w < 2 || r.h < 2) {
      // A click: a device-sized frame there (inside a frame: a 100 × 100 one, as in Figma).
      const dev = DEVICES.find((x) => x.id === this.device) ?? DEVICES[0];
      r = inside ? { x: d.start.x, y: d.start.y, w: 100, h: 100 } : { x: d.start.x, y: d.start.y, w: dev.w, h: dev.h };
      if (!inside) device = dev.id;
    }
    const parent = inside ?? s.insertionParent();
    const g = newFrame(s, r, parent, device);
    s.setSelection([g.id]);
    s.commit('New frame');
    clearHoverSnap(ed);
    ed.setTool('select');
  }
  key(e: KeyboardEvent): boolean {
    if (e.key === 'Escape') { this.drag = null; this.ed.setTool('select'); return true; }
    return false;
  }
  overlay(ctx: CanvasRenderingContext2D) {
    const r = this.drag?.r;
    if (!r) return;
    const ed = this.ed, k = ed.dpr, p = ed.viewport.toScreen(r);
    ctx.save();
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
    ctx.strokeRect(p.x * k + 0.5, p.y * k + 0.5, r.w * ed.viewport.zoom * k, r.h * ed.viewport.zoom * k);
    ctx.restore();
    label(ctx, `${fmt(r.w)} × ${fmt(r.h)}`, { x: (p.x + (r.w * ed.viewport.zoom) / 2) * k, y: (p.y + r.h * ed.viewport.zoom + 16) * k }, k, COLORS.accent);
  }
}
