// Width tool (Illustrator's Shift+W): make a stroke thicker or thinner in places.
//  • drag on a stroke: a new width point there; drag away from the path to widen, toward it to thin;
//  • drag a width point's handle: change its width; Alt+drag its middle: slide it along the path;
//  • click a point to pick it, Delete removes it; the control bar has ready-made profiles (taper, bulge, brush…).
// The widths are stored on the style (`widthProfile`), so they travel with copy / paste and the eyedropper.
// On an object with a Power Stroke path effect the tool edits that effect's width points instead (Inkscape's
// Power Stroke knots), on the path the effect receives.
import type { Editor, PointerInfo, Tool } from '../editor';
import { apply, invert, type Vec } from '../math/matrix';
import type { Style, VNode, WidthPoint } from '../model/types';
import { effectInput, nodeGeometry } from '../geometry/compute';
import { psPoints, withPoints, type PathEffect } from '../geometry/effects';
import { nearestT, pointAtT, widthAt, WIDTH_PRESETS } from '../geometry/width';
import { topLevelSelection } from '../commands';
import { COLORS } from './draw';

const SHAPES = new Set(['path', 'rect', 'ellipse', 'star', 'offset', 'boolean']);

export class WidthTool implements Tool {
  id = 'width' as const;
  cursor = 'crosshair';
  hint = 'Drag on a stroke: a width point (away from the path widens) · drag a handle: its width · Alt+drag a point: slide it · Delete: remove the picked point · on a Power Stroke: its width points';
  /** The object whose widths show. */
  target: string | null = null;
  /** The picked width point (index into the sorted profile). */
  picked = -1;
  private drag: { kind: 'width' | 'slide'; i: number } | null = null;
  constructor(private ed: Editor) {}

  activate() { const sel = topLevelSelection(this.ed.store)[0]; if (sel && this.ok(sel)) this.target = sel; }
  deactivate() { this.drag = null; this.picked = -1; }

  private ok(id: string) { const n = this.ed.store.get(id); return !!n && SHAPES.has(n.type); }
  /** The object's Power Stroke, when it has one that's on: the tool edits its width points. */
  private fx(id: string): PathEffect | null { return this.ed.store.get(id)?.effects?.find((e) => e.kind === 'powerstroke' && e.on) ?? null; }
  private profile(id: string): WidthPoint[] {
    const e = this.fx(id);
    return (e ? psPoints(e).map((p) => ({ ...p })) : [...(this.ed.store.get(id)?.style.widthProfile ?? [])]).sort((a, b) => a.t - b.t);
  }
  /** What a width of 1 is: the power stroke's width, or the stroke width. */
  private unit(id: string) { const e = this.fx(id); return e ? e.width ?? 6 : this.ed.store.get(id)!.style.strokeWidth; }
  /** The centre line the widths sit on. */
  private geom(id: string) { const e = this.fx(id); return (e ? effectInput(this.ed.store, id, e.id) : nodeGeometry(this.ed.store, id)) ?? []; }
  private tol(id: string) { const m = this.ed.store.worldMatrix(id), k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1; return Math.max(0.02, 0.4 / (k * this.ed.viewport.zoom)); }
  private local(id: string, world: Vec) { return apply(invert(this.ed.store.worldMatrix(id)), world); }
  private setProfile(id: string, p: WidthPoint[] | undefined, commit?: string) {
    const s = this.ed.store, n = s.get(id) as VNode, e = this.fx(id);
    if (e) s.update(id, { effects: n.effects!.map((x) => (x.id === e.id ? { ...withPoints(x), points: p ?? [] } : x)) } as Partial<VNode>, true);
    else s.update(id, { style: { ...n.style, widthProfile: p?.length ? p : undefined } as Style }, true);
    s.emit('change');
    if (commit) s.commit(commit);
    this.ed.requestRender();
  }

  /** Put a ready-made profile on the selection (or the target). */
  applyPreset(key: string) {
    const s = this.ed.store, pts = WIDTH_PRESETS[key]?.points ?? [];
    const ids = topLevelSelection(s).filter((id) => this.ok(id));
    if (!ids.length && this.target) ids.push(this.target);
    for (const id of ids) this.setProfile(id, pts.map((p) => ({ ...p })));
    s.commit(`Width profile: ${WIDTH_PRESETS[key]?.label ?? key}`);
    this.picked = -1;
  }

  /** Each width point's middle and its two handles, in screen space. */
  private handles(id: string) {
    const s = this.ed.store, d = this.geom(id), W = s.worldMatrix(id), sw = this.unit(id), vp = this.ed.viewport;
    return this.profile(id).map((p) => {
      const at = pointAtT(d, p.t, this.tol(id));
      if (!at) return null;
      const h = (sw / 2) * p.w;
      const S = (q: Vec) => vp.toScreen(apply(W, q));
      return { mid: S(at.at), a: S({ x: at.at.x + at.normal.x * h, y: at.at.y + at.normal.y * h }), b: S({ x: at.at.x - at.normal.x * h, y: at.at.y - at.normal.y * h }) };
    });
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const s = this.ed.store;
    // A handle or a point of the object already showing.
    if (this.target && s.get(this.target)) {
      const hs = this.handles(this.target);
      for (let i = 0; i < hs.length; i++) {
        const h = hs[i]; if (!h) continue;
        const d = (q: Vec) => Math.hypot(q.x - e.screen.x, q.y - e.screen.y);
        if (d(h.mid) <= 7 && e.alt) { this.picked = i; this.drag = { kind: 'slide', i }; this.ed.requestRender(); return; }
        if (d(h.a) <= 7 || d(h.b) <= 7 || d(h.mid) <= 7) { this.picked = i; this.drag = { kind: 'width', i }; this.ed.requestRender(); return; }
      }
    }
    // On a stroke: a new width point there.
    const leaf = this.ed.hitLeaf(e.world);
    const id = leaf && this.ok(leaf) ? leaf : this.target && s.get(this.target) ? this.target : null;
    if (!id) { this.target = null; this.picked = -1; this.ed.requestRender(); return; }
    const n = s.get(id)!;
    const fx = this.fx(id);
    if (!fx && (n.style.stroke.type === 'none' || n.style.strokeWidth <= 0)) { this.ed.status('Give the object a stroke first: the Width tool changes its width along the path'); this.target = id; return; }
    const d = this.geom(id);
    const near = nearestT(d, this.local(id, e.world), this.tol(id));
    const W = s.worldMatrix(id), k = Math.sqrt(Math.abs(W[0] * W[3] - W[1] * W[2])) || 1;
    const reach = Math.max(8, (this.unit(id) / 2) * Math.max(1, ...this.profile(id).map((p) => p.w)) * k * this.ed.viewport.zoom + 4);
    if (!near || near.dist * k * this.ed.viewport.zoom > reach) { this.target = leaf && this.ok(leaf) ? leaf : null; this.picked = -1; this.ed.requestRender(); return; }
    this.target = id;
    const prof = this.profile(id);
    const p = { t: near.t, w: widthAt(prof, near.t) };
    // A profile that was uniform gets its ends pinned at 1, so the new point only changes the stroke around it.
    const next = prof.length || fx ? [...prof, p] : [{ t: 0, w: 1 }, p, { t: 1, w: 1 }];
    next.sort((a, b) => a.t - b.t);
    this.setProfile(id, next);
    this.picked = next.indexOf(p);
    this.drag = { kind: 'width', i: this.picked };
  }

  move(e: PointerInfo, dragging: boolean) {
    const s = this.ed.store, dr = this.drag, id = this.target;
    if (!dragging || !dr || !id || !s.get(id)) {
      const leaf = this.ed.hitLeaf(e.world);
      this.ed.setCursor(leaf && this.ok(leaf) ? 'crosshair' : 'default');
      return;
    }
    const d = this.geom(id), prof = this.profile(id), p = prof[dr.i];
    if (!p) return;
    const q = this.local(id, e.world), sw = this.unit(id);
    if (dr.kind === 'slide') {
      const near = nearestT(d, q, this.tol(id));
      if (near) p.t = Math.max(0, Math.min(1, near.t));
    } else {
      const at = pointAtT(d, p.t, this.tol(id));
      if (!at) return;
      const off = Math.abs((q.x - at.at.x) * at.normal.x + (q.y - at.at.y) * at.normal.y);
      p.w = Math.max(0, Math.min(40, (off * 2) / Math.max(1e-6, sw)));
      this.ed.status(`Width ${Math.round(p.w * sw * 100) / 100} px (${Math.round(p.w * 100)} %)`);
    }
    const sorted = [...prof].sort((a, b) => a.t - b.t);
    this.picked = sorted.indexOf(p);
    dr.i = this.picked;
    this.setProfile(id, sorted);
  }

  up() {
    if (this.drag && this.target) this.ed.store.commit(this.drag.kind === 'slide' ? 'Move width point' : 'Width');
    this.drag = null;
  }

  key(e: KeyboardEvent) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.target && this.picked >= 0) {
      const prof = this.profile(this.target);
      prof.splice(this.picked, 1);
      // Only the pinned ends left at full width: back to a plain stroke.
      const plain = !this.fx(this.target) && prof.every((p) => Math.abs(p.w - 1) < 1e-6);
      this.setProfile(this.target, plain ? undefined : prof, 'Remove width point');
      this.picked = -1;
      return true;
    }
    if (e.key === 'Escape' && this.picked >= 0) { this.picked = -1; this.ed.requestRender(); return true; }
    return false;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const id = this.target;
    if (!id || !this.ed.store.get(id)) return;
    const k = this.ed.dpr;
    ctx.save();
    this.handles(id).forEach((h, i) => {
      if (!h) return;
      const on = i === this.picked;
      ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
      ctx.beginPath(); ctx.moveTo(h.a.x * k, h.a.y * k); ctx.lineTo(h.b.x * k, h.b.y * k); ctx.stroke();
      for (const p of [h.a, h.b]) {
        ctx.beginPath(); const r = 4 * k;
        ctx.moveTo(p.x * k, p.y * k - r); ctx.lineTo(p.x * k + r, p.y * k); ctx.lineTo(p.x * k, p.y * k + r); ctx.lineTo(p.x * k - r, p.y * k); ctx.closePath();
        ctx.fillStyle = on ? COLORS.accent : '#ffffff'; ctx.fill(); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(h.mid.x * k, h.mid.y * k, 3 * k, 0, Math.PI * 2);
      ctx.fillStyle = on ? COLORS.accent : '#ffffff'; ctx.fill(); ctx.stroke();
    });
    ctx.restore();
  }
}
