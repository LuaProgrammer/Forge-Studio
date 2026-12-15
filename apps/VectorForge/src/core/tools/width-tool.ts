// Width tool (Illustrator's Shift+W): the one place a stroke's width along the path is changed on the canvas.
//  • the selection's width points show as soon as the tool is picked;
//  • drag the edge of a stroke (the cursor turns into a resize arrow): a new width point there, at the width the
//    pointer is dragged to — this used to live in the Node tool;
//  • drag anywhere on a stroke: a new width point there; drag away from the path to widen, toward it to thin;
//  • drag a width point's handle: change its width; Alt+drag its middle: slide it along the path;
//  • click a point to pick it, Delete (or a double-click, or Ctrl+Alt+click) removes it; the control bar has
//    ready-made profiles (taper, bulge, brush…). Properties › Weight points lists the same points as numbers.
// The widths are stored on the style (`widthProfile`), so they travel with copy / paste and the eyedropper.
// On an object with a Power Stroke path effect the tool edits that effect's width points instead (Inkscape's
// Power Stroke knots), on the path the effect receives.
// A drag is applied once per frame however fast the pointer reports (high-rate mice sent dozens of updates per frame,
// each rebuilding the stroke), and the path is measured once per shape (width-edit.ts keeps it).
import { held } from '../bindings';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Vec } from '@forge/drawing/math/matrix';
import { nearestT, WIDTH_PRESETS } from '@forge/drawing/geometry/width';
import { topLevelSelection } from '@forge/drawing/commands';
import { resizeCursor } from './draw';
import { addWidthPoint, dragWidthPoint, drawWidthHandles, hasWidth, removeWidthPoint, screenScale, setWidthProfile, strokeEdgeAt, toLocal, widthGeom, widthHandles, widthOk, widthProfile, widthTol, widthUnit } from './width-edit';

type Drag = { kind: 'width' | 'slide'; id: string; i: number; t: number; start: Vec; at: Vec | null };

export class WidthTool implements Tool {
  id = 'width' as const;
  cursor = 'crosshair';
  hint = 'Drag the edge of a stroke (or anywhere on it): a width point · drag a point’s handle: its width · Alt+drag a point: slide it along · Delete, double-click or Ctrl+Alt+click: remove a point · on a Power Stroke: its width points';
  /** The object whose widths show (the selection's first stroke, or the last one clicked). */
  target: string | null = null;
  /** The picked width point (index into the sorted profile). */
  picked = -1;
  private drag: Drag | null = null;
  private frame = 0;
  constructor(private ed: Editor) {}

  activate() {
    const sel = topLevelSelection(this.ed.store).find((id) => this.ok(id));
    this.target = sel ?? null; this.picked = -1;
    this.ed.requestRender();
  }
  deactivate() { this.flush(); this.drag = null; this.picked = -1; }

  private ok(id: string) { return widthOk(this.ed, id) && !this.ed.store.isLocked(id); }
  /** Each width point's middle and its two handles, in screen space. */
  handles(id: string) { return widthHandles(this.ed, id); }
  /** The objects whose width points show: the target and the rest of the selection. */
  private shown(): string[] {
    const s = this.ed.store, out = topLevelSelection(s).filter((id) => this.ok(id));
    if (this.target && s.get(this.target) && !out.includes(this.target)) out.unshift(this.target);
    return out;
  }

  /** Put a ready-made profile on the selection (or the target). */
  applyPreset(key: string) {
    const s = this.ed.store, pts = WIDTH_PRESETS[key]?.points ?? [];
    const ids = topLevelSelection(s).filter((id) => this.ok(id));
    if (!ids.length && this.target) ids.push(this.target);
    for (const id of ids) setWidthProfile(this.ed, id, pts.map((p) => ({ ...p })));
    s.commit(`Width profile: ${WIDTH_PRESETS[key]?.label ?? key}`);
    this.picked = -1;
  }

  /** A width point's handle or middle under the pointer, on any shown object. */
  private hitPoint(screen: Vec): { id: string; i: number; mid: boolean } | null {
    for (const id of this.shown()) {
      const hs = widthHandles(this.ed, id);
      for (let i = 0; i < hs.length; i++) {
        const h = hs[i]; if (!h) continue;
        const d = (q: Vec) => Math.hypot(q.x - screen.x, q.y - screen.y);
        if (d(h.mid) <= 7) return { id, i, mid: true };
        if (d(h.a) <= 7 || d(h.b) <= 7) return { id, i, mid: false };
      }
    }
    return null;
  }

  /** The edge of a stroke under the pointer: the shown objects first, then whatever stroke is under it. */
  private edgeAt(world: Vec): { id: string; t: number; angle: number } | null {
    const under = this.ed.hitLeaf(world);
    const cands = [...this.shown(), ...(under && this.ok(under) && !this.shown().includes(under) ? [under] : [])];
    for (const id of cands) { const e = strokeEdgeAt(this.ed, id, world); if (e) return { id, ...e }; }
    return null;
  }

  private pick(id: string) {
    const s = this.ed.store;
    this.target = id;
    if (!s.selection.includes(id)) s.setSelection([id]);
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const ed = this.ed, s = ed.store;
    // A width point of an object already showing: remove, slide or change its width.
    const hp = this.hitPoint(e.screen);
    if (hp) {
      this.target = hp.id;
      if (e.clicks >= 2 || held('node.delete', e)) { removeWidthPoint(ed, hp.id, hp.i); this.picked = -1; return; }
      this.picked = hp.i;
      this.drag = { kind: hp.mid && held('width.slide', e) ? 'slide' : 'width', id: hp.id, i: hp.i, t: 0, start: e.world, at: null };
      ed.requestRender();
      return;
    }
    // The edge of a stroke: a width point there once the pointer moves (a click alone only picks the object).
    const edge = this.edgeAt(e.world);
    if (edge) {
      this.pick(edge.id);
      this.picked = -1;
      this.drag = { kind: 'width', id: edge.id, i: -1, t: edge.t, start: e.world, at: null };
      ed.requestRender();
      return;
    }
    // On a stroke (or near the shown one): a new width point there.
    const leaf = ed.hitLeaf(e.world);
    const id = leaf && this.ok(leaf) ? leaf : this.target && s.get(this.target) ? this.target : null;
    if (!id) { this.target = null; this.picked = -1; ed.requestRender(); return; }
    if (!hasWidth(ed, id)) { ed.status('Give the object a stroke first: the Width tool changes its width along the path'); this.pick(id); return; }
    const near = nearestT(widthGeom(ed, id), toLocal(ed, id, e.world), widthTol(ed, id));
    const k = screenScale(ed, id);
    const reach = Math.max(8, (widthUnit(ed, id) / 2) * Math.max(1, ...widthProfile(ed, id).map((p) => p.w)) * k + 4);
    if (!near || near.dist * k > reach) { this.target = leaf && this.ok(leaf) ? leaf : null; this.picked = -1; ed.requestRender(); return; }
    this.pick(id);
    this.picked = -1;
    this.drag = { kind: 'width', id, i: -1, t: near.t, start: e.world, at: null };
  }

  move(e: PointerInfo, dragging: boolean) {
    const dr = this.drag;
    if (!dragging || !dr || !this.ed.store.get(dr.id)) {
      const hp = this.hitPoint(e.screen);
      if (hp) { this.ed.setCursor(hp.mid && held('width.slide', e) ? 'ew-resize' : 'pointer'); return; }
      const edge = this.edgeAt(e.world);
      if (edge) { this.ed.setCursor(resizeCursor(edge.angle)); return; }
      const leaf = this.ed.hitLeaf(e.world);
      this.ed.setCursor(leaf && this.ok(leaf) ? 'crosshair' : 'default');
      return;
    }
    dr.at = e.world;
    if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.apply(); });
  }

  /** Apply the latest pointer position of the drag (once per frame). */
  private apply() {
    const dr = this.drag, ed = this.ed;
    if (!dr?.at || !ed.store.get(dr.id)) return;
    const at = dr.at;
    dr.at = null;
    if (dr.i < 0) {
      if (Math.hypot(at.x - dr.start.x, at.y - dr.start.y) * ed.viewport.zoom < 2) { dr.at = null; return; }
      dr.i = addWidthPoint(ed, dr.id, dr.t);
    }
    this.picked = dr.i = dragWidthPoint(ed, dr.id, dr.i, at, dr.kind === 'slide');
  }
  private flush() { if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; } this.apply(); }

  up() {
    this.flush();
    const dr = this.drag;
    if (dr && dr.i >= 0) {
      this.ed.store.commit(dr.kind === 'slide' ? 'Move width point' : 'Width');
      this.picked = dr.i;
      this.ed.status('Width point picked · Delete removes it · double-click a point to remove it');
    }
    this.drag = null;
    this.ed.requestRender();
  }

  key(e: KeyboardEvent) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.target && this.picked >= 0 && this.ed.store.get(this.target)) {
      removeWidthPoint(this.ed, this.target, this.picked);
      this.picked = -1;
      return true;
    }
    if (e.key === 'Escape') {
      if (this.drag) { if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; } this.ed.store.revert(); this.drag = null; return true; }
      if (this.picked >= 0) { this.picked = -1; this.ed.requestRender(); return true; }
    }
    return false;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    for (const id of this.shown()) if (this.ed.store.get(id) && hasWidth(this.ed, id)) drawWidthHandles(this.ed, ctx, id, id === this.target ? this.picked : -1);
  }
}
