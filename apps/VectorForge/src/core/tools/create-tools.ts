import { apply, invert, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import { createNode, defaultStyle, none, solid } from '../model/factory';
import type { PathNode, VNode } from '../model/types';
import { anchor } from '../geometry/path';
import { normalizePathOrigin } from '../commands';
import { COLORS, fmt, label } from './draw';

/** Convert a world point to the local space of the insertion parent. */
function toParent(ed: Editor, parent: string | null, p: Vec): Vec {
  return apply(invert(ed.store.worldMatrix(parent)), p);
}

// ───────────────────────── Pen ─────────────────────────

/** P — cubic Bézier pen. Click: corner · Drag: smooth · Click first node: close · Enter/Esc: finish. */
export class PenTool implements Tool {
  id = 'pen' as const;
  cursor = 'crosshair';
  hint = 'Click: corner node · Drag: curve · Alt-drag: cusp · Shift: 45° · Click first node to close · Enter/Esc to finish';
  private pathId: string | null = null;
  private dragging = false;
  private closing = false;
  private hover: Vec | null = null;

  constructor(private ed: Editor) {}
  busy() { return this.dragging; }

  private node() { return this.pathId ? this.ed.store.get<PathNode>(this.pathId) ?? null : null; }

  private local(p: Vec): Vec { const n = this.node(); return n ? apply(invert(this.ed.store.worldMatrix(n.id)), p) : p; }

  private constrain(p: Vec, e: PointerInfo): Vec {
    const n = this.node();
    if (!e.shift || !n) return p;
    const sp = n.d[0];
    const last = this.ed.store.worldMatrix(n.id);
    const a = apply(last, sp.nodes[sp.nodes.length - 1]);
    const ang = Math.round(Math.atan2(p.y - a.y, p.x - a.x) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(p.x - a.x, p.y - a.y);
    return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
  }

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    let w = this.constrain(ed.snapper.snapPoint(e.world, ed.viewport.zoom, e.alt).p, e);
    const n = this.node();
    if (!n) {
      ed.snapper.prepare([], ed.viewport.visibleWorld());
      w = ed.snapper.snapPoint(e.world, ed.viewport.zoom, e.alt).p;
      const parent = s.insertionParent();
      const p = toParent(ed, parent, w);
      const node = createNode({ type: 'path', d: [{ closed: false, nodes: [anchor(p.x, p.y)] }], style: defaultStyle({ fill: none(), stroke: solid('#e6e9ef'), strokeWidth: 2, lineCap: 'round', lineJoin: 'round' }) });
      s.insert(node, parent);
      s.setSelection([node.id]);
      this.pathId = node.id;
      this.dragging = true;
      return;
    }
    const sp = n.d[0];
    const first = ed.viewport.toScreen(apply(s.worldMatrix(n.id), sp.nodes[0]));
    if (sp.nodes.length >= 2 && Math.hypot(first.x - e.screen.x, first.y - e.screen.y) <= 8) {
      sp.closed = true;
      if (n.style.fill.type === 'none') n.style = { ...n.style, fill: solid('#4c8dff') };
      this.closing = true;
      this.dragging = true;
      s.changed(n.id);
      return;
    }
    const p = this.local(w);
    sp.nodes.push(anchor(p.x, p.y));
    s.changed(n.id);
    this.dragging = true;
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, n = this.node();
    const w = this.constrain(ed.snapper.snapPoint(e.world, ed.viewport.zoom, e.alt || dragging).p, e);
    this.hover = w;
    if (!dragging || !n || !this.dragging) { ed.requestRender(); return; }
    const sp = n.d[0];
    const a = this.closing ? sp.nodes[0] : sp.nodes[sp.nodes.length - 1];
    const q = this.local(e.world);
    // Dragging sets the outgoing handle; incoming mirrors it (Alt: cusp).
    if (this.closing) { a.ix = 2 * a.x - q.x; a.iy = 2 * a.y - q.y; if (!e.alt) { a.ox = q.x; a.oy = q.y; a.smooth = true; } }
    else { a.ox = q.x; a.oy = q.y; if (!e.alt) { a.ix = 2 * a.x - q.x; a.iy = 2 * a.y - q.y; a.smooth = true; } }
    ed.store.changed(n.id);
  }

  up() {
    this.dragging = false;
    if (this.closing) { this.closing = false; this.finish(); }
  }

  finish() {
    const s = this.ed.store, n = this.node();
    this.pathId = null;
    if (!n) return;
    if (n.d[0].nodes.length < 2) { s.remove(n.id); s.commit('Pen'); return; }
    normalizePathOrigin(s, n.id);
    s.setSelection([n.id]);
    s.commit('Pen path');
    this.ed.requestRender();
  }

  deactivate() { this.finish(); this.hover = null; }

  key(e: KeyboardEvent) {
    if (e.key === 'Enter' || e.key === 'Escape') { this.finish(); if (e.key === 'Escape') this.ed.setTool('select'); return true; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && this.node()) {
      const n = this.node()!;
      n.d[0].nodes.pop();
      if (!n.d[0].nodes.length) { this.ed.store.remove(n.id); this.pathId = null; } else this.ed.store.changed(n.id);
      return true;
    }
    return false;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const ed = this.ed, k = ed.dpr, n = this.node();
    const D = (p: Vec) => { const q = ed.viewport.toScreen(p); return { x: q.x * k, y: q.y * k }; };
    if (n && this.hover && !this.dragging) {
      const m = ed.store.worldMatrix(n.id);
      const sp = n.d[0];
      const last = sp.nodes[sp.nodes.length - 1];
      const a = D(apply(m, last)), c1 = D(apply(m, { x: last.ox, y: last.oy })), h = D(this.hover);
      ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k; ctx.setLineDash([4 * k, 3 * k]);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.bezierCurveTo(c1.x, c1.y, h.x, h.y, h.x, h.y); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (n) {
      const m = ed.store.worldMatrix(n.id);
      n.d[0].nodes.forEach((a, i) => {
        const p = D(apply(m, a));
        if (a.ox !== a.x || a.oy !== a.y) {
          for (const h of [{ x: a.ix, y: a.iy }, { x: a.ox, y: a.oy }]) {
            const q = D(apply(m, h));
            ctx.strokeStyle = 'rgba(76,141,255,.8)'; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
            ctx.beginPath(); ctx.arc(q.x, q.y, 3 * k, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.stroke();
          }
        }
        ctx.fillStyle = i === 0 ? COLORS.accent : '#fff'; ctx.strokeStyle = COLORS.accent;
        ctx.fillRect(p.x - 3.5 * k, p.y - 3.5 * k, 7 * k, 7 * k); ctx.strokeRect(p.x - 3.5 * k, p.y - 3.5 * k, 7 * k, 7 * k);
      });
    }
  }
}

// ───────────────────────── Rectangle / Ellipse ─────────────────────────

/** R / O — drag to draw. Shift: square/circle · Ctrl: from centre · Alt: no snapping. */
export class ShapeTool implements Tool {
  cursor = 'crosshair';
  hint: string;
  private start: Vec | null = null;
  private nodeId: string | null = null;

  constructor(private ed: Editor, public id: 'rect' | 'ellipse') {
    this.hint = `Drag to draw ${id === 'rect' ? 'a rectangle' : 'an ellipse'} · Shift: ${id === 'rect' ? 'square' : 'circle'} · Ctrl: from centre · Alt: bypass snapping`;
  }
  busy() { return !!this.start; }

  down(e: PointerInfo) {
    this.ed.snapper.prepare([], this.ed.viewport.visibleWorld());
    this.start = this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, e.alt).p;
    this.nodeId = null;
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, s = ed.store;
    if (!dragging || !this.start) return;
    const sp = ed.snapper.snapPoint(e.world, ed.viewport.zoom, e.alt);
    ed.overlay.lines = sp.lines;
    let p = sp.p;
    const a = this.start;
    let w = p.x - a.x, h = p.y - a.y;
    if (e.shift) { const m = Math.max(Math.abs(w), Math.abs(h)); w = m * Math.sign(w || 1); h = m * Math.sign(h || 1); p = { x: a.x + w, y: a.y + h }; }
    let x0 = Math.min(a.x, p.x), y0 = Math.min(a.y, p.y), W = Math.abs(w), H = Math.abs(h);
    if (e.ctrl) { x0 = a.x - W; y0 = a.y - H; W *= 2; H *= 2; }
    if (W * ed.viewport.zoom < 2 && H * ed.viewport.zoom < 2 && !this.nodeId) return;
    const parent = s.insertionParent();
    const o = toParent(ed, parent, { x: x0, y: y0 });
    if (!this.nodeId) {
      const node = createNode({ type: this.id, w: W, h: H } as Partial<VNode> & { type: 'rect' | 'ellipse' });
      node.transform = { ...node.transform, x: o.x, y: o.y, pivotX: W / 2, pivotY: H / 2 };
      if (this.id === 'ellipse') node.style = defaultStyle({ fill: solid('#ff4f5e') });
      s.insert(node, parent);
      s.setSelection([node.id]);
      this.nodeId = node.id;
    } else {
      s.update(this.nodeId, { w: W, h: H, transform: { x: o.x, y: o.y, pivotX: W / 2, pivotY: H / 2 } } as Partial<VNode>);
    }
  }

  up(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    ed.overlay.lines = [];
    if (this.start && !this.nodeId) {
      // Plain click: drop a 100×100 shape centred on the cursor.
      const parent = s.insertionParent();
      const o = toParent(ed, parent, { x: Math.round(e.world.x - 50), y: Math.round(e.world.y - 50) });
      const node = createNode({ type: this.id, w: 100, h: 100 } as Partial<VNode> & { type: 'rect' | 'ellipse' });
      node.transform = { ...node.transform, x: o.x, y: o.y, pivotX: 50, pivotY: 50 };
      if (this.id === 'ellipse') node.style = defaultStyle({ fill: solid('#ff4f5e') });
      s.insert(node, parent);
      s.setSelection([node.id]);
    }
    if (this.start) s.commit(this.id === 'rect' ? 'Rectangle' : 'Ellipse');
    this.start = null;
    this.nodeId = null;
    ed.setTool('select');
  }

  overlay(ctx: CanvasRenderingContext2D) {
    if (!this.nodeId) return;
    const ed = this.ed, k = ed.dpr;
    const n = ed.store.get(this.nodeId);
    if (!n || (n.type !== 'rect' && n.type !== 'ellipse')) return;
    const p = ed.viewport.toScreen(apply(ed.store.worldMatrix(n.id), { x: n.w / 2, y: n.h }));
    label(ctx, `${fmt(n.w)} × ${fmt(n.h)}`, { x: p.x * k, y: p.y * k + 16 * k }, k, COLORS.accent);
  }
}

// ───────────────────────── Text ─────────────────────────

/** T — click to place text (or click existing text to edit). */
export class TextTool implements Tool {
  id = 'text' as const;
  cursor = 'text';
  hint = 'Click to add text · Click existing text to edit · Esc to finish';
  constructor(private ed: Editor) {}

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const hit = ed.hitLeaf(e.world, (id) => s.get(id)?.type === 'text');
    if (hit) { s.setSelection([hit]); ed.editText(hit, false); return; }
    const parent = s.insertionParent();
    const p = toParent(ed, parent, ed.snapper.snapPoint(e.world, ed.viewport.zoom, e.alt).p);
    const node = createNode({ type: 'text', text: '' });
    node.style = defaultStyle({ fill: solid('#ffffff') });
    node.transform = { ...node.transform, x: p.x, y: p.y - node.fontSize * 0.8 };
    s.insert(node, parent);
    s.setSelection([node.id]);
    ed.editText(node.id, true);
  }
}

