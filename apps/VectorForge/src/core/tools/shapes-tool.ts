// Shapes tool: drag to draw the live basic shape picked in the control bar (arrow, heart, gear, speech bubble…).
// Ctrl: equal width and height · Shift: from the center · Alt: no snapping · click: type a size. Before pressing,
// the snap indicator shows where the shape will start. The new shape keeps its settings (control bar / Properties).
import { apply, invert, type Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import { createNode } from '@forge/drawing/model/factory';
import type { PathNode, VNode } from '@forge/drawing/model/types';
import { liveShape, shapeDef, shapeNode, shapeParams, type ShapeKind } from '@forge/drawing/geometry/shapes';
import { COLORS, fmt, label } from './draw';
import { hoverSnap } from './hover-snap';

/** A kind's name (a removed custom shape: “Shape”). */
export const shapeName = (k: ShapeKind) => shapeDef(k)?.name ?? 'Shape';
const toParent = (ed: Editor, parent: string | null, p: Vec) => apply(invert(ed.store.worldMatrix(parent)), p);

/** The selected live shapes (what the control bar's settings change when there are any). */
export function selectedShapes(ed: Editor): string[] { const s = ed.store; return s.selection.filter((id) => !!liveShape(s.get(id))); }

/**
 * Change settings of live shapes (one undo step when `final`). With no ids, the tool's settings for new shapes of
 * that kind change instead.
 */
export function setShapeParams(ed: Editor, ids: string[], patch: Record<string, number>, final: boolean, kind?: ShapeKind) {
  const s = ed.store;
  if (!ids.length) {
    const k = kind ?? ed.options.shapeKind;
    ed.options.shapeParams = { ...ed.options.shapeParams, [k]: { ...(ed.options.shapeParams[k] ?? {}), ...patch } };
    return;
  }
  for (const id of ids) {
    const ls = liveShape(s.get(id));
    if (ls) s.update(id, shapeNode(ls.kind, ls.w, ls.h, { ...ls.p, ...patch }) as Partial<VNode>, true);
  }
  s.emit('change');
  if (final) s.commit('Shape settings');
}

/** Turn selected live shapes into another kind, keeping their size and place. */
export function setShapeKind(ed: Editor, ids: string[], kind: ShapeKind) {
  const s = ed.store;
  for (const id of ids) {
    const ls = liveShape(s.get(id));
    if (ls) s.update(id, { ...shapeNode(kind, ls.w, ls.h, ed.options.shapeParams[kind] ?? {}), name: shapeName(kind) } as Partial<VNode>, true);
  }
  if (ids.length) { s.emit('change'); s.commit('Shape kind'); }
}

export class ShapesTool implements Tool {
  id = 'shapes' as const;
  cursor = 'crosshair';
  hint = 'Drag to draw the shape picked in the control bar · Ctrl: equal sides · Shift: from the center · Alt: no snapping · Click: enter size';
  private start: Vec | null = null;
  private nodeId: string | null = null;
  constructor(private ed: Editor) {}
  busy() { return !!this.start; }

  private make(kind: ShapeKind, w: number, h: number) {
    const node = createNode({ type: 'path', name: shapeName(kind), ...shapeNode(kind, w, h, this.ed.options.shapeParams[kind] ?? {}) } as Partial<VNode> & { type: 'path' });
    node.style = this.ed.newStyle();
    return node as PathNode;
  }

  down(e: PointerInfo) {
    this.ed.snapper.fresh(this.ed.viewport.visibleWorld());
    this.start = this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, !!e.free).p;
    this.nodeId = null;
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, s = ed.store;
    if (!dragging) { if (!this.start) hoverSnap(ed, e); return; }
    if (!this.start) return;
    const sp = ed.snapper.snapDrag(e.world, ed.viewport.zoom, { bypass: !!e.free, what: 'point', from: this.start });
    ed.overlay.lines = sp.lines;
    let p = sp.p;
    const a = this.start;
    let w = p.x - a.x, h = p.y - a.y;
    if (e.constrain) {
      // Ctrl: the shape's natural proportions (a square for most; the heart and the crescent their own).
      const kind0 = ed.options.shapeKind, ar = shapeDef(kind0)?.aspect?.(shapeParams(kind0, ed.options.shapeParams[kind0])) ?? 1;
      const m = Math.max(Math.abs(w) / ar, Math.abs(h));
      w = m * ar * Math.sign(w || 1); h = m * Math.sign(h || 1); p = { x: a.x + w, y: a.y + h };
    }
    let x0 = Math.min(a.x, p.x), y0 = Math.min(a.y, p.y), W = Math.abs(w), H = Math.abs(h);
    if (e.alt2) { x0 = a.x - W; y0 = a.y - H; W *= 2; H *= 2; }
    if (W * ed.viewport.zoom < 2 && H * ed.viewport.zoom < 2 && !this.nodeId) return;
    W = Math.max(W, 0.01); H = Math.max(H, 0.01);
    const parent = s.insertionParent(), o = toParent(ed, parent, { x: x0, y: y0 }), kind = ed.options.shapeKind;
    if (!this.nodeId) {
      const node = this.make(kind, W, H);
      node.transform = { ...node.transform, x: o.x, y: o.y, pivotX: W / 2, pivotY: H / 2 };
      s.insert(node, parent);
      s.setSelection([node.id]);
      this.nodeId = node.id;
    } else {
      s.update(this.nodeId, { ...shapeNode(kind, W, H, ed.options.shapeParams[kind] ?? {}), transform: { x: o.x, y: o.y, pivotX: W / 2, pivotY: H / 2 } } as Partial<VNode>);
    }
    ed.fitFresh(this.nodeId!);
  }

  up(e: PointerInfo) {
    const ed = this.ed, s = ed.store, kind = ed.options.shapeKind;
    ed.overlay.lines = [];
    if (this.start && !this.nodeId) {
      // A click: ask for the size, placed at the click point (like the Rectangle tool).
      const at = { ...this.start };
      const place = (w: number, h: number) => {
        const parent = s.insertionParent(), o = toParent(ed, parent, at), node = this.make(kind, Math.max(0.01, w), Math.max(0.01, h));
        node.transform = { ...node.transform, x: o.x, y: o.y, pivotX: w / 2, pivotY: h / 2 };
        s.insert(node, parent);
        s.setSelection([node.id]);
        s.commit(shapeName(kind));
      };
      this.start = null;
      if (ed.hooks.askSize) ed.hooks.askSize(shapeName(kind), place); else place(100, 100);
      void e;
      return;
    }
    if (this.start && this.nodeId) s.commit(shapeName(kind));
    this.start = null;
    this.nodeId = null;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    if (!this.nodeId) return;
    const ed = this.ed, k = ed.dpr, ls = liveShape(ed.store.get(this.nodeId));
    if (!ls) return;
    const p = ed.viewport.toScreen(apply(ed.store.worldMatrix(this.nodeId), { x: ls.w / 2, y: ls.h }));
    label(ctx, `${shapeName(ls.kind)} · ${fmt(ls.w)} × ${fmt(ls.h)}`, { x: p.x * k, y: p.y * k + 16 * k }, k, COLORS.accent);
  }
}
