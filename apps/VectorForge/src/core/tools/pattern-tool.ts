// On-canvas pattern editing (Inkscape's pattern knots, reached from the Pattern mode of a fill or stroke pop-up):
// the first tile and the cells around it drawn over the object, with four handles that each follow the pointer in
// any direction:
//   ✥ origin  (square with arrows) — move the tiles (or drag inside the first tile)
//   □ size    (square, tile corner) — width and height at once; Ctrl / Shift keeps the proportions
//   ○ turn    (circle, on the tile's top edge, beyond it) — rotate around the origin; Ctrl snaps to 15°
//   ◇ spacing (diamond, cell corner) — the gaps between tiles, across and down at once
// Alt+click a handle resets what it controls. Esc or Enter goes back to the previous tool. Every drag is one undo step.
// It stays on until then (or another tool is picked): clicks elsewhere, and the pop-up closing, don't end it.
import { held } from '../bindings';
import { apply, invert, type Mat, type Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Paint, PatternPaint } from '@forge/drawing/model/types';
import { localBounds } from '@forge/drawing/geometry/compute';
import { patternCell, patternPlacement } from '@forge/drawing/paint/patterns';
import { COLORS } from './draw';

/** What the tool edits: one paint (a fill or stroke of the selection), read and written through its color pop-up. */
export interface PatternEditTarget {
  id: string;
  get(): Paint;
  set(p: Paint, final: boolean): void;
  label?: string;
}

type Knot = 'origin' | 'size' | 'turn' | 'gap' | 'body';
interface Frame { m: Mat; p: PatternPaint; o: Vec; ang: number; tw: number; th: number; cw: number; ch: number }

const R = 7; // handle hit radius (screen px)

export class PatternTool implements Tool {
  id = 'pattern' as const;
  cursor = 'default';
  hint = 'Pattern: drag ✥ or inside the tile to move · □ size (Ctrl: keep proportions) · ○ rotate (Ctrl: 15°) · ◇ spacing · Alt+click a handle: reset · Esc / Enter: done';
  private drag: { knot: Knot; start: Vec; p0: PatternPaint; f0: Frame } | null = null;
  private hover: Knot | null = null;
  constructor(private ed: Editor) {}
  busy() { return !!this.drag; }
  /** A press here works the pattern (the color pop-up stays open for it). */
  hitsHandle(screen: Vec) { return !!this.hit(screen); }

  private target(): PatternEditTarget | null { return this.ed.patternEdit; }
  /** The pattern's frame in world space, or null when the target has no pattern (any more). */
  private frame(): Frame | null {
    const t = this.target(); if (!t) return null;
    const p = t.get(); if (p.type !== 'pattern') return null;
    const s = this.ed.store; if (!s.get(t.id)) return null;
    const b = localBounds(s, t.id) ?? { x: 0, y: 0, w: p.w, h: p.h };
    const pl = patternPlacement(p, b), c = patternCell(p);
    return { m: s.worldMatrix(t.id), p, o: { x: pl.x, y: pl.y }, ang: pl.angle, tw: c.tw, th: c.th, cw: c.cw, ch: c.ch };
  }
  /** A point of the pattern's frame (tile units from the origin, turned) in world space. */
  private at(f: Frame, u: number, v: number): Vec {
    const c = Math.cos(f.ang), s = Math.sin(f.ang);
    return apply(f.m, { x: f.o.x + u * c - v * s, y: f.o.y + u * s + v * c });
  }
  /** A world point in the frame's (unturned) tile units, relative to its origin. */
  private toFrame(f: Frame, w: Vec): Vec {
    const l = apply(invert(f.m), w), dx = l.x - f.o.x, dy = l.y - f.o.y, c = Math.cos(f.ang), s = Math.sin(f.ang);
    return { x: dx * c + dy * s, y: -dx * s + dy * c };
  }
  /** Where the handles sit on screen. The turn handle sits past the tile's top-right corner along its top edge; the
   * spacing one at the cell's corner, pushed out diagonally while it would cover the size handle. */
  private knots(f: Frame): Record<Exclude<Knot, 'body'>, Vec> {
    const vp = this.ed.viewport, scr = (u: number, v: number) => vp.toScreen(this.at(f, u, v));
    const origin = scr(0, 0), size = scr(f.tw, f.th), topRight = scr(f.tw, 0);
    const ex = topRight.x - origin.x, ey = topRight.y - origin.y, el = Math.hypot(ex, ey) || 1;
    const turn = { x: topRight.x + (ex / el) * 22, y: topRight.y + (ey / el) * 22 };
    let gap = scr(f.cw, f.ch);
    if (Math.hypot(gap.x - size.x, gap.y - size.y) < 16) {
      const dx = size.x - origin.x, dy = size.y - origin.y, dl = Math.hypot(dx, dy) || 1;
      gap = { x: size.x + (dx / dl) * 16, y: size.y + (dy / dl) * 16 };
    }
    return { origin, size, turn, gap };
  }
  private hit(screen: Vec): Knot | null {
    const f = this.frame(); if (!f) return null;
    const k = this.knots(f);
    for (const n of ['origin', 'turn', 'size', 'gap'] as const) if (Math.hypot(k[n].x - screen.x, k[n].y - screen.y) <= R + 2) return n;
    const q = this.toFrame(f, this.ed.viewport.toWorld(screen));
    if (q.x >= 0 && q.y >= 0 && q.x <= f.tw && q.y <= f.th) return 'body';
    return null;
  }
  private cursorFor(k: Knot | null) { return k === 'origin' || k === 'body' ? 'move' : k === 'turn' ? 'grab' : k ? 'pointer' : 'default'; }

  activate() { this.ed.requestRender(); }
  deactivate() { this.drag = null; this.hover = null; this.ed.requestRender(); }
  /** Back to the tool used before. */
  private done() { this.ed.patternEdit = null; this.ed.setTool(this.ed.previousTool === 'pattern' ? 'select' : this.ed.previousTool); }

  key(e: KeyboardEvent) {
    if (e.key === 'Escape' || e.key === 'Enter') { if (this.drag) { this.target()?.set(this.drag.p0, true); this.drag = null; } this.done(); return true; }
    return false;
  }

  down(e: PointerInfo) {
    const f = this.frame();
    if (!f) { this.done(); return; }
    const k = this.hit(e.screen);
    if (!k) return;
    if (held('pattern.reset', e) && k !== 'body') {
      // Alt+click: reset what the handle controls.
      const reset: Partial<PatternPaint> = k === 'origin' ? { dx: 0, dy: 0 } : k === 'turn' ? { rotation: 0 } : k === 'size' ? { scale: 100, scaleY: undefined } : { spacingX: 0, spacingY: 0 };
      this.target()!.set({ ...f.p, ...reset }, true);
      return;
    }
    this.drag = { knot: k, start: e.world, p0: { ...f.p }, f0: f };
  }

  move(e: PointerInfo, dragging: boolean) {
    if (!dragging || !this.drag) {
      const k = this.hit(e.screen);
      if (k !== this.hover) { this.hover = k; this.ed.requestRender(); }
      this.ed.setCursor(this.cursorFor(k));
      return;
    }
    const t = this.target(); if (!t) return;
    const { knot, start, p0, f0 } = this.drag;
    const constrain = e.constrain ?? e.ctrl, straight = held('line.angle', e);
    let next: PatternPaint = { ...p0 };
    if (knot === 'origin' || knot === 'body') {
      // Move by the pointer's travel in the object's own space (any direction).
      const inv = invert(f0.m), a = apply(inv, start), b = apply(inv, e.world);
      let dx = b.x - a.x, dy = b.y - a.y;
      if (straight) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      next = { ...p0, dx: (p0.dx ?? 0) + dx, dy: (p0.dy ?? 0) + dy };
    } else if (knot === 'size') {
      // The tile's far corner follows the pointer: width and height at once (in the turned frame).
      const q = this.toFrame(f0, e.world);
      let w = Math.max(0.5, q.x), hh = Math.max(0.5, q.y);
      if (constrain || straight) { const k = Math.max(w / f0.tw, hh / f0.th); w = f0.tw * k; hh = f0.th * k; }
      const sx = (w / p0.w) * 100, sy = (hh / p0.h) * 100;
      next = { ...p0, scale: round(sx), scaleY: Math.abs(sx - sy) < 1e-6 ? undefined : round(sy) };
    } else if (knot === 'turn') {
      const l = apply(invert(f0.m), e.world), l0 = apply(invert(f0.m), start);
      let a = (p0.rotation ?? 0) + ((Math.atan2(l.y - f0.o.y, l.x - f0.o.x) - Math.atan2(l0.y - f0.o.y, l0.x - f0.o.x)) * 180) / Math.PI;
      if (constrain) a = Math.round(a / 15) * 15;
      a = ((a % 360) + 540) % 360 - 180;
      next = { ...p0, rotation: round(a) };
    } else {
      // Spacing: the cell's corner follows the pointer (gaps across and down at once, as % of the tile).
      const q = this.toFrame(f0, e.world), d0 = this.toFrame(f0, start);
      const cw = f0.cw + (q.x - d0.x), ch = f0.ch + (q.y - d0.y);
      next = { ...p0, spacingX: round(Math.max(-90, (cw / f0.tw - 1) * 100)), spacingY: round(Math.max(-90, (ch / f0.th - 1) * 100)) };
      if (constrain) next.spacingY = next.spacingX;
    }
    t.set(next, false);
    this.ed.requestRender();
  }

  up() {
    const d = this.drag; this.drag = null;
    if (!d) return;
    const t = this.target(); if (!t) return;
    const p = t.get();
    if (p.type === 'pattern') t.set(p, true);
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const f = this.frame(); if (!f) return;
    const k = this.ed.dpr, vp = this.ed.viewport;
    const pt = (u: number, v: number) => { const s = vp.toScreen(this.at(f, u, v)); return { x: s.x * k, y: s.y * k }; };
    const quad = (u0: number, v0: number, u1: number, v1: number) => {
      const a = pt(u0, v0), b = pt(u1, v0), c = pt(u1, v1), d = pt(u0, v1);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath();
    };
    ctx.save();
    // The cells around the first one, faint: how the grid runs (and where it's turned to).
    ctx.lineWidth = k; ctx.strokeStyle = 'rgba(76,141,255,.55)'; ctx.setLineDash([3 * k, 3 * k]);
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (i || j) { quad(i * f.cw, j * f.ch, i * f.cw + f.tw, j * f.ch + f.th); ctx.stroke(); }
    ctx.setLineDash([]);
    // The cell (tile plus gaps) dashed, the first tile solid: dark under light so it reads on anything.
    if (f.cw !== f.tw || f.ch !== f.th) { ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 2.5 * k; quad(0, 0, f.cw, f.ch); ctx.stroke(); ctx.strokeStyle = '#fff'; ctx.lineWidth = k; ctx.setLineDash([4 * k, 3 * k]); quad(0, 0, f.cw, f.ch); ctx.stroke(); ctx.setLineDash([]); }
    quad(0, 0, f.tw, f.th);
    ctx.fillStyle = this.hover === 'body' || this.drag?.knot === 'body' ? 'rgba(76,141,255,.14)' : 'rgba(76,141,255,.06)'; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,.55)'; ctx.lineWidth = 3 * k; ctx.stroke();
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = 1.5 * k; ctx.stroke();
    const kn = this.knots(f), active = this.drag?.knot ?? this.hover;
    // The turn handle's arm.
    const tr = pt(f.tw, 0);
    ctx.beginPath(); ctx.moveTo(tr.x, tr.y); ctx.lineTo(kn.turn.x * k, kn.turn.y * k); ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = k; ctx.stroke();
    // Handles: a dark halo, then white (accent while hovered / dragged) with an accent rim, so they read on any tile.
    const face = (on: boolean) => {
      ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.lineWidth = 3 * k; ctx.stroke();
      ctx.fillStyle = on ? COLORS.accent : '#fff'; ctx.fill();
      ctx.strokeStyle = on ? '#fff' : COLORS.accent; ctx.lineWidth = 1.3 * k; ctx.stroke();
    };
    // ✥ origin: a square with four arrow heads (moves any way).
    {
      const { x, y } = { x: kn.origin.x * k, y: kn.origin.y * k }, s = 5.5 * k, on = active === 'origin';
      ctx.beginPath(); ctx.rect(x - s, y - s, 2 * s, 2 * s); face(on);
      ctx.fillStyle = on ? COLORS.accent : '#fff'; ctx.strokeStyle = 'rgba(0,0,0,.6)';
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const tx = x + dx * 13 * k, ty = y + dy * 13 * k, bx = x + dx * 8.5 * k, by = y + dy * 8.5 * k, px = -dy * 3.6 * k, py = dx * 3.6 * k;
        ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(bx + px, by + py); ctx.lineTo(bx - px, by - py); ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    }
    // □ size.
    { const s = 5.5 * k; ctx.beginPath(); ctx.rect(kn.size.x * k - s, kn.size.y * k - s, 2 * s, 2 * s); face(active === 'size'); }
    // ○ turn.
    { ctx.beginPath(); ctx.arc(kn.turn.x * k, kn.turn.y * k, 6 * k, 0, Math.PI * 2); face(active === 'turn'); }
    // ◇ spacing.
    { const s = 7 * k, x = kn.gap.x * k, y = kn.gap.y * k; ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y); ctx.closePath(); face(active === 'gap'); }
    // A readout of what's being changed.
    if (this.drag) {
      const p = f.p, txt = this.drag.knot === 'turn' ? `${(p.rotation ?? 0).toFixed(1)}°`
        : this.drag.knot === 'size' ? (p.scaleY !== undefined ? `${p.scale.toFixed(1)}% × ${p.scaleY.toFixed(1)}%` : `${p.scale.toFixed(1)}%`)
          : this.drag.knot === 'gap' ? `gap ${p.spacingX.toFixed(0)}% × ${p.spacingY.toFixed(0)}%`
            : `${(p.dx ?? 0).toFixed(1)}, ${(p.dy ?? 0).toFixed(1)}`;
      const at = this.drag.knot === 'body' ? kn.origin : kn[this.drag.knot];
      ctx.font = `${11 * k}px system-ui, sans-serif`;
      const w = ctx.measureText(txt).width + 10 * k, x = at.x * k + 14 * k, y = at.y * k + 14 * k;
      ctx.fillStyle = COLORS.accent; ctx.beginPath(); ctx.roundRect?.(x, y, w, 17 * k, 3 * k); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(txt, x + 5 * k, y + 8.5 * k);
    }
    ctx.restore();
  }
}

const round = (v: number) => Math.round(v * 100) / 100;
