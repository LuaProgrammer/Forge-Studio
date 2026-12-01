// Width tool (Illustrator's Shift+W): make a stroke thicker or thinner in places.
//  • drag on a stroke: a new width point there; drag away from the path to widen, toward it to thin;
//  • drag a width point's handle: change its width; Alt+drag its middle: slide it along the path;
//  • click a point to pick it, Delete removes it; the control bar has ready-made profiles (taper, bulge, brush…).
// The widths are stored on the style (`widthProfile`), so they travel with copy / paste and the eyedropper.
// On an object with a Power Stroke path effect the tool edits that effect's width points instead (Inkscape's
// Power Stroke knots), on the path the effect receives. The Node tool shares this (width-edit.ts): there, dragging
// the edge of a wide stroke does the same without changing tools.
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Vec } from '../math/matrix';
import { nearestT, WIDTH_PRESETS } from '../geometry/width';
import { topLevelSelection } from '../commands';
import { addWidthPoint, dragWidthPoint, drawWidthHandles, hasWidth, removeWidthPoint, screenScale, setWidthProfile, toLocal, widthGeom, widthHandles, widthOk, widthProfile, widthTol, widthUnit } from './width-edit';

export class WidthTool implements Tool {
  id = 'width' as const;
  cursor = 'crosshair';
  hint = 'Drag on a stroke: a width point (away from the path widens) · drag a handle: its width · Alt+drag a point: slide it · Delete or double-click: remove a point · on a Power Stroke: its width points';
  /** The object whose widths show. */
  target: string | null = null;
  /** The picked width point (index into the sorted profile). */
  picked = -1;
  private drag: { kind: 'width' | 'slide'; i: number } | null = null;
  constructor(private ed: Editor) {}

  activate() { const sel = topLevelSelection(this.ed.store)[0]; if (sel && this.ok(sel)) this.target = sel; }
  deactivate() { this.drag = null; this.picked = -1; }

  private ok(id: string) { return widthOk(this.ed, id); }
  /** Each width point's middle and its two handles, in screen space. */
  handles(id: string) { return widthHandles(this.ed, id); }

  /** Put a ready-made profile on the selection (or the target). */
  applyPreset(key: string) {
    const s = this.ed.store, pts = WIDTH_PRESETS[key]?.points ?? [];
    const ids = topLevelSelection(s).filter((id) => this.ok(id));
    if (!ids.length && this.target) ids.push(this.target);
    for (const id of ids) setWidthProfile(this.ed, id, pts.map((p) => ({ ...p })));
    s.commit(`Width profile: ${WIDTH_PRESETS[key]?.label ?? key}`);
    this.picked = -1;
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const ed = this.ed, s = ed.store;
    // A handle or a point of the object already showing.
    if (this.target && s.get(this.target)) {
      const hs = widthHandles(ed, this.target);
      for (let i = 0; i < hs.length; i++) {
        const h = hs[i]; if (!h) continue;
        const d = (q: Vec) => Math.hypot(q.x - e.screen.x, q.y - e.screen.y);
        if (d(h.mid) <= 7 && e.alt) { this.picked = i; this.drag = { kind: 'slide', i }; ed.requestRender(); return; }
        if ((d(h.a) <= 7 || d(h.b) <= 7 || d(h.mid) <= 7) && e.clicks >= 2) { removeWidthPoint(ed, this.target, i); this.picked = -1; return; }
        if (d(h.a) <= 7 || d(h.b) <= 7 || d(h.mid) <= 7) { this.picked = i; this.drag = { kind: 'width', i }; ed.requestRender(); return; }
      }
    }
    // On a stroke: a new width point there.
    const leaf = ed.hitLeaf(e.world);
    const id = leaf && this.ok(leaf) ? leaf : this.target && s.get(this.target) ? this.target : null;
    if (!id) { this.target = null; this.picked = -1; ed.requestRender(); return; }
    if (!hasWidth(ed, id)) { ed.status('Give the object a stroke first: the Width tool changes its width along the path'); this.target = id; return; }
    const near = nearestT(widthGeom(ed, id), toLocal(ed, id, e.world), widthTol(ed, id));
    const k = screenScale(ed, id);
    const reach = Math.max(8, (widthUnit(ed, id) / 2) * Math.max(1, ...widthProfile(ed, id).map((p) => p.w)) * k + 4);
    if (!near || near.dist * k > reach) { this.target = leaf && this.ok(leaf) ? leaf : null; this.picked = -1; ed.requestRender(); return; }
    this.target = id;
    this.picked = addWidthPoint(ed, id, near.t);
    this.drag = { kind: 'width', i: this.picked };
  }

  move(e: PointerInfo, dragging: boolean) {
    const dr = this.drag, id = this.target;
    if (!dragging || !dr || !id || !this.ed.store.get(id)) {
      const leaf = this.ed.hitLeaf(e.world);
      this.ed.setCursor(leaf && this.ok(leaf) ? 'crosshair' : 'default');
      return;
    }
    this.picked = dr.i = dragWidthPoint(this.ed, id, dr.i, e.world, dr.kind === 'slide');
  }

  up() {
    if (this.drag && this.target) this.ed.store.commit(this.drag.kind === 'slide' ? 'Move width point' : 'Width');
    this.drag = null;
  }

  key(e: KeyboardEvent) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.target && this.picked >= 0) {
      removeWidthPoint(this.ed, this.target, this.picked);
      this.picked = -1;
      return true;
    }
    if (e.key === 'Escape' && this.picked >= 0) { this.picked = -1; this.ed.requestRender(); return true; }
    return false;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const id = this.target;
    if (!id || !this.ed.store.get(id)) return;
    drawWidthHandles(this.ed, ctx, id, this.picked);
  }
}

