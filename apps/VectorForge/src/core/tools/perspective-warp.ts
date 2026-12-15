// Perspective Warp (MotionForge's warp tool): the selection tilted in perspective by four corners, straight lines
// staying straight. Like the Envelope Warp it is live and re-editable: each object gets a `perspective` path effect
// holding the corners in its own coordinates; Release removes it, Expand bakes it into paths.
//
// The tool: drag a corner (it snaps; Shift keeps it on one axis), a side's middle handle (both its corners move), or
// inside the quad to slide it. Double-click a corner to put it back. A corner never crosses into a shape that can't
// be seen in perspective (the quad stays convex).
import { held } from '../bindings';
import type { PointerInfo } from '../editor';
import { apply, type Mat, type Rect, type Vec } from '@forge/drawing/math/matrix';
import type { PathEffect } from '@forge/drawing/geometry/effects';
import { convexQuad, flatQuad, perspectiveSurface, type Quad } from '@forge/drawing/geometry/perspective';
import { COLORS } from './draw';
import { LiveWarpTool } from './envelope-warp';

type Part = { part: 'corner' | 'edge'; i: number } | { part: 'body' };
const UNIT: Rect = { x: 0, y: 0, w: 1, h: 1 };
const NAMES = ['TL', 'TR', 'BR', 'BL'];
const mid = (a: Vec, b: Vec) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export class PerspectiveWarpTool extends LiveWarpTool {
  id = 'perspective' as const;
  protected kind = 'perspective' as const;
  protected label = 'Perspective warp';
  hint = 'Drag the corners or side handles, or drag inside to slide · Shift: one axis · double-click a corner to reset it · the warp stays live: Release removes it, Expand makes paths';
  declare protected drag: { part: Part; start: Vec; q0: Quad; moved?: boolean } | null;
  private hot: string | null = null;

  protected flat(box: Rect) { return flatQuad(box); }
  protected read(e: PathEffect) { return { D: e.persp!.D as Mat, pts: e.persp!.quad }; }
  protected data(D: number[], quad: Vec[]) { return { persp: { D, quad } }; }

  private hitPart(screen: Vec): Part | null {
    const q = this.grid; if (!q) return null;
    const S = (p: Vec) => this.ed.viewport.toScreen(p), r = 8 * this.ed.cues.handleSize;
    const near = (p: Vec) => { const s = S(p); return Math.hypot(s.x - screen.x, s.y - screen.y) <= r; };
    for (let i = 0; i < 4; i++) if (near(q[i])) return { part: 'corner', i };
    for (let i = 0; i < 4; i++) if (near(mid(q[i], q[(i + 1) % 4]))) return { part: 'edge', i };
    const s = q.map(S);
    let inside = false;
    for (let i = 0, k = 3; i < 4; k = i++) if ((s[i].y > screen.y) !== (s[k].y > screen.y) && screen.x < ((s[k].x - s[i].x) * (screen.y - s[i].y)) / (s[k].y - s[i].y) + s[i].x) inside = !inside;
    return inside ? { part: 'body' } : null;
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const part = this.hitPart(e.screen);
    if (part && this.grid && this.frame) {
      this.drag = { part, start: e.world, q0: this.grid.map((p) => ({ ...p })) };
      this.ed.snapper.prepare(this.ed.store.selection, this.ed.viewport.visibleWorld());
      return;
    }
    // Off the quad: pick another object (its own warp, if it has one, comes up).
    const hit = this.ed.hit(e.world);
    this.ed.store.setSelection(hit ? [hit] : []);
  }

  /** Double-click a corner: it goes back where it started. */
  dblclick(e: PointerInfo) {
    const part = this.hitPart(e.screen);
    if (part?.part !== 'corner' || !this.grid || !this.frame) return;
    const q = this.grid.map((p) => ({ ...p }));
    q[part.i] = apply(this.frame, flatQuad(UNIT)[part.i]);
    if (!convexQuad(q)) return;
    this.grid = q; this.write('Reset perspective corner');
  }

  move(e: PointerInfo, dragging: boolean) {
    const d = this.drag;
    if (!dragging || !d || !this.grid) {
      const p = this.hitPart(e.screen), key = !p ? null : p.part === 'body' ? 'body' : p.part + p.i;
      if (key !== this.hot) { this.hot = key; this.ed.requestRender(); }
      this.ed.setCursor(!p ? 'crosshair' : p.part === 'body' ? 'move' : 'pointer');
      return;
    }
    let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) * this.ed.viewport.zoom < 2) return;
    d.moved = true;
    const axis = held('line.angle', e) ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : null;
    if (d.part.part === 'corner') {
      // The corner snaps (to the art around, guides and the other corners).
      const i = d.part.i, p0 = d.q0[i];
      const others = d.q0.map((p) => ({ p, text: 'Warp corner' })).filter((_, j) => j !== i);
      const sp = this.ed.snapper.snapDrag({ x: p0.x + dx, y: p0.y + dy }, this.ed.viewport.zoom, { bypass: held('envelope.free', e), what: 'handle', handle: true, extra: others });
      dx = sp.p.x - p0.x; dy = sp.p.y - p0.y; this.ed.overlay.lines = sp.lines;
    }
    if (axis === 'x') dy = 0; else if (axis === 'y') dx = 0;
    const moving = d.part.part === 'corner' ? [d.part.i] : d.part.part === 'edge' ? [d.part.i, (d.part.i + 1) % 4] : [0, 1, 2, 3];
    const q = d.q0.map((p, i) => (moving.includes(i) ? { x: p.x + dx, y: p.y + dy } : { ...p }));
    if (!convexQuad(q)) return;
    this.grid = q;
    this.write();
  }

  up() {
    this.ed.overlay.lines = []; this.ed.snapper.hint = null;
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.moved) this.write(this.label);
    this.ed.hooks.toolOptionsChanged?.();
    this.ed.requestRender();
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const q = this.grid; if (!q || !this.frame) return;
    const ed = this.ed, k = ed.dpr, hs = ed.cues.handleSize, S = (p: Vec) => { const s = ed.viewport.toScreen(p); return [s.x * k, s.y * k] as const; };
    const at = perspectiveSurface(q), frame = this.frame;
    const path = (pts: readonly (readonly [number, number])[], close = true) => { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p))); if (close) ctx.closePath(); };
    ctx.save();
    // The box before the warp, faintly.
    ctx.strokeStyle = 'rgba(128,128,128,.55)'; ctx.lineWidth = k;
    path(flatQuad(UNIT).map((p) => S(apply(frame, p)))); ctx.stroke();
    // The quad, and a dashed mesh showing the perspective.
    ctx.strokeStyle = COLORS.accent; ctx.globalAlpha = 0.6; ctx.setLineDash([3 * k, 4 * k]);
    for (let i = 1; i < 4; i++) { path([S(at(i / 4, 0).p), S(at(i / 4, 1).p)], false); ctx.stroke(); path([S(at(0, i / 4).p), S(at(1, i / 4).p)], false); ctx.stroke(); }
    ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.lineWidth = 1.5 * k;
    path(q.map(S)); ctx.stroke();
    const part = this.drag?.part, dragKey = part && part.part !== 'body' ? part.part + part.i : null;
    for (let i = 0; i < 4; i++) {
      const [x, y] = S(mid(q[i], q[(i + 1) % 4])), hot = this.hot === 'edge' + i || dragKey === 'edge' + i;
      ctx.beginPath(); ctx.arc(x, y, 3.5 * k * hs, 0, Math.PI * 2);
      ctx.fillStyle = hot ? COLORS.accent : '#ffffff'; ctx.fill(); ctx.lineWidth = k; ctx.stroke();
    }
    ctx.font = `600 ${9 * k}px system-ui, sans-serif`;
    for (let i = 0; i < 4; i++) {
      const [x, y] = S(q[i]), hot = this.hot === 'corner' + i || dragKey === 'corner' + i, r = 4.5 * k * hs;
      ctx.beginPath(); ctx.rect(x - r, y - r, r * 2, r * 2);
      ctx.fillStyle = hot ? COLORS.accent : '#ffffff'; ctx.fill(); ctx.lineWidth = k; ctx.strokeStyle = COLORS.accent; ctx.stroke();
      ctx.fillStyle = COLORS.accent; ctx.fillText(NAMES[i], x + 9 * k, y - 7 * k);
    }
    ctx.restore();
  }
}
