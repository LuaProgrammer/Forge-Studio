import { held } from '../bindings';
import { apply, invert, type Mat, type Vec } from '../math/matrix';
import { dragArcKnot, drawArcKnots, hitArcKnot, pressArcKnot, releaseArcKnot, type ArcDrag, type ArcKnot } from './arc-knots';
import type { Editor, PointerInfo, Tool } from '../editor';
import { createNode, solid } from '../model/factory';
import type { PathNode, VNode } from '../model/types';
import { anchor } from '../geometry/path';
import { normalizePathOrigin } from '../commands';
import { COLORS, fmt, label } from './draw';
import { clearHoverSnap, hoverSnap } from './hover-snap';
import { flattenPath } from '../geometry/path';
import { nodeGeometry, worldBounds } from '../geometry/compute';
import { canHoldText } from '../geometry/textshape';
import { defaultTextOnPath } from '../geometry/textpath';
import { CURSOR_TEXT_IN_SHAPE, CURSOR_TEXT_ON_PATH } from './textcursors';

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
  /** The path last drawn, and whether an Undo stepped back into it (so Redo picks the drawing up again). */
  private lastId: string | null = null;
  private resumable = false;

  constructor(private ed: Editor) {}
  busy() { return this.dragging; }
  building() { return this.pathId; }

  /** Every node is its own undo step (Illustrator): Undo while drawing takes the last node away and drawing goes on;
   *  Redo puts it back. Undoing the first node removes the path. */
  undo() {
    if (!this.pathId) return false;
    const s = this.ed.store;
    s.undo();
    const n = this.node();
    if (!n || n.type !== 'path' || n.d[0]?.closed) this.pathId = null;
    this.resumable = true;
    this.ed.requestRender();
    return true;
  }
  redo() {
    if (!this.pathId && !this.resumable) return false;
    const s = this.ed.store;
    s.redo();
    const n = this.lastId ? s.get<PathNode>(this.lastId) : null;
    this.pathId = n && n.type === 'path' && !n.d[0]?.closed ? n.id : null;
    if (this.pathId) s.setSelection([this.pathId]);
    this.ed.requestRender();
    return true;
  }

  private node() { return this.pathId ? this.ed.store.get<PathNode>(this.pathId) ?? null : null; }

  private local(p: Vec): Vec { const n = this.node(); return n ? apply(invert(this.ed.store.worldMatrix(n.id)), p) : p; }

  private constrain(p: Vec, e: PointerInfo): Vec {
    const n = this.node();
    if (!(held('line.angle', e) || e.constrain) || !n) return p;
    const sp = n.d[0];
    const last = this.ed.store.worldMatrix(n.id);
    const a = apply(last, sp.nodes[sp.nodes.length - 1]);
    const ang = Math.round(Math.atan2(p.y - a.y, p.x - a.x) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(p.x - a.x, p.y - a.y);
    return { x: a.x + Math.cos(ang) * len, y: a.y + Math.sin(ang) * len };
  }

  /** The node the next one leaves from (world), for the construction guides. */
  private lastWorld(): Vec | null { const n = this.node(); if (!n) return null; const sp = n.d[0]; return apply(this.ed.store.worldMatrix(n.id), sp.nodes[sp.nodes.length - 1]); }
  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    let w = this.constrain(ed.snapper.snapDrag(e.world, ed.viewport.zoom, { bypass: !!e.free, what: 'point', from: held('line.angle', e) || e.constrain ? null : this.lastWorld() }).p, e);
    const n = this.node();
    if (!n) {
      ed.snapper.prepare([], ed.viewport.visibleWorld());
      w = ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free).p;
      const parent = s.insertionParent();
      const p = toParent(ed, parent, w);
      const node = createNode({ type: 'path', d: [{ closed: false, nodes: [anchor(p.x, p.y)] }], style: ed.newStyle(true) });
      s.insert(node, parent);
      s.setSelection([node.id]);
      this.pathId = this.lastId = node.id;
      this.resumable = true;
      this.dragging = true;
      return;
    }
    const sp = n.d[0];
    const first = ed.viewport.toScreen(apply(s.worldMatrix(n.id), sp.nodes[0]));
    if (sp.nodes.length >= 2 && Math.hypot(first.x - e.screen.x, first.y - e.screen.y) <= 10) {
      this.nearFirst = false; ed.snapper.hint = null;
      sp.closed = true;
      if (n.style.fill.type === 'none' && this.ed.currentStyle.fill.type !== 'none') n.style = { ...n.style, fill: JSON.parse(JSON.stringify(this.ed.currentStyle.fill)) };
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

  /** The pointer is on the first node: a click closes the path (it lights up, Inkscape). */
  private nearFirst = false;
  private firstNode(): Vec | null { const n = this.node(); if (!n || n.d[0].nodes.length < 2) return null; return apply(this.ed.store.worldMatrix(n.id), n.d[0].nodes[0]); }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, n = this.node();
    // Hovering before the first click snaps to what is there now (measurements and guide lines included).
    if (!n && !dragging) ed.snapper.fresh(ed.viewport.visibleWorld());
    let w = this.constrain(ed.snapper.snapDrag(e.world, ed.viewport.zoom, { bypass: !!e.free || dragging, what: 'point', from: held('line.angle', e) || e.constrain ? null : this.lastWorld() }).p, e);
    const f = this.firstNode();
    const near = !dragging && !!f && Math.hypot(ed.viewport.toScreen(f).x - e.screen.x, ed.viewport.toScreen(f).y - e.screen.y) <= 10;
    if (near && f) { w = f; ed.snapper.hint = { p: f, text: 'Click to close the path' }; }
    if (near !== this.nearFirst) { this.nearFirst = near; if (!near) ed.snapper.hint = null; ed.setCursor(near ? 'pointer' : this.cursor); }
    this.hover = w;
    if (!dragging || !n || !this.dragging) { ed.requestRender(); return; }
    const sp = n.d[0];
    const a = this.closing ? sp.nodes[0] : sp.nodes[sp.nodes.length - 1];
    const q = this.local(e.world);
    // Dragging sets the outgoing handle; incoming mirrors it (Alt: cusp).
    if (this.closing) { a.ix = 2 * a.x - q.x; a.iy = 2 * a.y - q.y; if (!held('node.break', e)) { a.ox = q.x; a.oy = q.y; a.smooth = true; } }
    else { a.ox = q.x; a.oy = q.y; if (!held('node.break', e)) { a.ix = 2 * a.x - q.x; a.iy = 2 * a.y - q.y; a.smooth = true; } }
    ed.store.changed(n.id);
  }

  up() {
    if (!this.dragging) return;
    this.dragging = false;
    if (this.closing) { this.closing = false; this.finish(); return; }
    // The node (with the handles its drag gave it) is one undo step.
    if (this.node()) this.ed.store.commit('Pen node');
  }

  finish() {
    const s = this.ed.store, n = this.node();
    this.pathId = null;
    this.resumable = false;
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
      if (!n.d[0].nodes.length) { this.ed.store.remove(n.id); this.pathId = null; this.resumable = false; } else this.ed.store.changed(n.id);
      this.ed.store.commit('Delete pen node');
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
        const big = i === 0 && this.nearFirst, r = (big ? 5.5 : 3.5) * k;
        ctx.fillStyle = big ? '#ff4f5e' : i === 0 ? COLORS.accent : '#fff'; ctx.strokeStyle = big ? '#fff' : COLORS.accent;
        ctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r); ctx.strokeRect(p.x - r, p.y - r, 2 * r, 2 * r);
      });
    }
  }
}

// ───────────────────────── Rectangle / Ellipse ─────────────────────────

/** R / O — drag to draw. Shift: square/circle · Ctrl: from center · Alt: no snapping. */
export class ShapeTool implements Tool {
  cursor = 'crosshair';
  hint: string;
  private start: Vec | null = null;
  private nodeId: string | null = null;
  private kind: 'rect' | 'ellipse';

  constructor(private ed: Editor, public id: 'rect' | 'ellipse' | 'roundrect') {
    this.kind = id === 'ellipse' ? 'ellipse' : 'rect';
    this.hint = `Drag to draw ${id === 'ellipse' ? 'an ellipse' : id === 'roundrect' ? 'a rounded rectangle' : 'a rectangle'} · Ctrl: ${id === 'ellipse' ? 'circle' : 'square'} · Shift: from center · Alt: no snapping · Click: enter size`;
  }
  private make(w: number, h: number) {
    const node = createNode({ type: this.kind, w, h } as Partial<VNode> & { type: 'rect' | 'ellipse' });
    node.style = this.ed.newStyle();
    if (this.id === 'roundrect' && node.type === 'rect') { const r = this.ed.options.roundRadius; node.radius = [r, r, r, r]; }
    return node;
  }
  busy() { return !!this.start || !!this.knot; }
  /** Ellipse tool: the selected ellipses' knots (Inkscape's: start / end, radii, center). */
  private knot: ArcDrag | null = null;
  private hover: { id: string; which: ArcKnot } | null = null;

  down(e: PointerInfo) {
    if (this.kind === 'ellipse') {
      const hit = hitArcKnot(this.ed, e.screen);
      if (hit) { this.knot = pressArcKnot(this.ed, hit, e); this.ed.requestRender(); return; }
    }
    this.ed.snapper.prepare([], this.ed.viewport.visibleWorld());
    this.start = this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, !!e.free).p;
    this.nodeId = null;
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, s = ed.store;
    if (this.knot) { if (dragging) { dragArcKnot(ed, this.knot, e); ed.requestRender(); } return; }
    if (!dragging && this.kind === 'ellipse') {
      const h = hitArcKnot(ed, e.screen);
      if ((h?.id ?? '') + (h?.which ?? '') !== (this.hover?.id ?? '') + (this.hover?.which ?? '')) { this.hover = h; ed.requestRender(); }
      this.cursor = h ? 'pointer' : 'crosshair'; ed.setCursor(this.cursor);
      if (h) ed.status(h.which === 'start' || h.which === 'end' ? 'Drag to make an arc: inside the ellipse an open arc, outside a slice · Ctrl: 15° steps · Alt: keep the gap · Shift+click: whole' : h.which === 'center' ? 'Drag to move the ellipse' : 'Drag to change the radius · Ctrl: circle');
      if (h) { clearHoverSnap(ed); return; }
    }
    if (!dragging) { hoverSnap(ed, e); return; }
    if (!dragging || !this.start) return;
    const sp = ed.snapper.snapDrag(e.world, ed.viewport.zoom, { bypass: !!e.free, what: 'point', from: this.start });
    ed.overlay.lines = sp.lines;
    let p = sp.p;
    const a = this.start;
    let w = p.x - a.x, h = p.y - a.y;
    // Inkscape: Ctrl = square/circle, Shift = from the center.
    if (e.constrain) { const m = Math.max(Math.abs(w), Math.abs(h)); w = m * Math.sign(w || 1); h = m * Math.sign(h || 1); p = { x: a.x + w, y: a.y + h }; }
    let x0 = Math.min(a.x, p.x), y0 = Math.min(a.y, p.y), W = Math.abs(w), H = Math.abs(h);
    if (e.alt2) { x0 = a.x - W; y0 = a.y - H; W *= 2; H *= 2; }
    if (W * ed.viewport.zoom < 2 && H * ed.viewport.zoom < 2 && !this.nodeId) return;
    const parent = s.insertionParent();
    const o = toParent(ed, parent, { x: x0, y: y0 });
    if (!this.nodeId) {
      const node = this.make(W, H);
      node.transform = { ...node.transform, x: o.x, y: o.y, pivotX: W / 2, pivotY: H / 2 };
      s.insert(node, parent);
      s.setSelection([node.id]);
      this.nodeId = node.id;
    } else {
      s.update(this.nodeId, { w: W, h: H, transform: { x: o.x, y: o.y, pivotX: W / 2, pivotY: H / 2 } } as Partial<VNode>);
    }
    ed.fitFresh(this.nodeId);
  }

  up(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    ed.overlay.lines = [];
    if (this.knot) { releaseArcKnot(ed, this.knot); this.knot = null; ed.requestRender(); return; }
    if (this.start && !this.nodeId) {
      // Plain click (Illustrator): ask for the size, placed at the click point.
      const at = { x: Math.round(e.world.x), y: Math.round(e.world.y) };
      const place = (w: number, h: number) => {
        const parent = s.insertionParent();
        const o = toParent(ed, parent, at);
        const node = this.make(w, h);
        node.transform = { ...node.transform, x: o.x, y: o.y, pivotX: w / 2, pivotY: h / 2 };
        s.insert(node, parent);
        s.setSelection([node.id]);
        s.commit(this.id === 'ellipse' ? 'Ellipse' : 'Rectangle');
      };
      this.start = null;
      if (ed.hooks.askSize) ed.hooks.askSize(this.id === 'ellipse' ? 'Ellipse' : 'Rectangle', place); else place(100, 100);
      return;
    }
    if (this.start && this.nodeId) s.commit(this.id === 'ellipse' ? 'Ellipse' : 'Rectangle');
    this.start = null;
    this.nodeId = null;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    if (this.kind === 'ellipse') drawArcKnots(this.ed, ctx, this.hover, this.knot);
    if (!this.nodeId) return;
    const ed = this.ed, k = ed.dpr;
    const n = ed.store.get(this.nodeId);
    if (!n || (n.type !== 'rect' && n.type !== 'ellipse')) return;
    const p = ed.viewport.toScreen(apply(ed.store.worldMatrix(n.id), { x: n.w / 2, y: n.h }));
    label(ctx, `${fmt(n.w)} × ${fmt(n.h)}`, { x: p.x * k, y: p.y * k + 16 * k }, k, COLORS.accent);
  }
}

// ───────────────────────── Text ─────────────────────────

/** What a new text says before you type (selected, so typing replaces it). */
export const SAMPLE_TEXT = 'Sample Text';

/**
 * T — click to place text (point text: lines break where you press Enter), drag to draw a text box (Inkscape's
 * flowed text: lines also wrap at the box's width). Click existing text to edit it. New text starts as “Sample
 * Text”, selected, so typing replaces it.
 */
type TextTarget = { kind: 'none' | 'edit' } | { kind: 'shape'; id: string } | { kind: 'path'; id: string; at: number };

export class TextTool implements Tool {
  id = 'text' as const;
  cursor = 'text';
  hint = 'Click to add text · Click inside a shape: text inside it · Click its outline: text along it · Drag to draw a text box (lines wrap) · Click existing text to edit · Esc to finish';
  private start: { world: Vec; screen: Vec; snapped: Vec; target: TextTarget } | null = null;
  private box: { a: Vec; b: Vec } | null = null;
  constructor(private ed: Editor) {}

  busy() { return !!this.start; }

  /** Outlines on the page, flattened in world space, for finding the one under the pointer. */
  private outlines = new Map<string, { key: string; rings: { pts: Vec[]; cum: number[] }[] }>();
  private outline(id: string) {
    const s = this.ed.store, m = s.worldMatrix(id), key = `${s.version}|${m.join()}`;
    const hit = this.outlines.get(id);
    if (hit && hit.key === key) return hit.rings;
    const d = nodeGeometry(s, id);
    const rings = d ? flattenPath(d, 0.25, m as Mat).filter((r) => r.pts.length > 1).map((r) => {
      const pts = r.closed ? [...r.pts, r.pts[0]] : r.pts, cum = [0];
      for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      return { pts, cum };
    }) : [];
    if (this.outlines.size > 400) this.outlines.clear();
    this.outlines.set(id, { key, rings });
    return rings;
  }

  /** What's under the pointer: existing text (edit it), an outline (text along it) or a shape's inside (text in it). */
  private targetAt(world: Vec): TextTarget {
    const ed = this.ed, s = ed.store;
    if (ed.hitLeaf(world, (id) => s.get(id)?.type === 'text')) return { kind: 'edit' };
    // On an outline (within a few pixels): the nearest one, topmost first when they tie.
    const tol = 5 / ed.viewport.zoom;
    let best: TextTarget = { kind: 'none' }, bd = tol;
    const order = s.orderedIds();
    for (let k = order.length - 1; k >= 0; k--) {
      const id = order[k], n = s.get(id);
      if (!n || !['path', 'rect', 'ellipse', 'star', 'boolean', 'offset'].includes(n.type) || !s.isVisible(id) || s.isLocked(id)) continue;
      const b = worldBounds(s, id);
      if (!b || world.x < b.x - tol || world.x > b.x + b.w + tol || world.y < b.y - tol || world.y > b.y + b.h + tol) continue;
      // Only the first ring: text runs along a path's first subpath.
      const r = this.outline(id)[0];
      if (!r) continue;
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], c = r.pts[i], dx = c.x - a.x, dy = c.y - a.y, L2 = dx * dx + dy * dy || 1;
        const u = Math.max(0, Math.min(1, ((world.x - a.x) * dx + (world.y - a.y) * dy) / L2));
        const dd = Math.hypot(a.x + dx * u - world.x, a.y + dy * u - world.y);
        if (dd < bd) { bd = dd; const total = r.cum[r.cum.length - 1] || 1; best = { kind: 'path', id, at: ((r.cum[i - 1] + Math.sqrt(L2) * u) / total) * 100 }; }
      }
    }
    if (best.kind === 'path') return best;
    // Inside a shape (or a group of them), as the Selection tool would pick it.
    let under: string | undefined = ed.levelStack(world, s.scope)[0];
    // Inside frames: the shape under the pointer in them (the frame itself only takes ordinary text).
    for (let i = 0; i < 16 && under && s.get(under)?.type === 'group' && (s.get(under) as { frame?: unknown }).frame; i++) under = ed.levelStack(world, under)[0];
    const n = under ? s.get(under) : undefined;
    // (A frame isn't a shape to fill: text typed on it is ordinary text that goes into the frame.)
    if (n && canHoldText(n) && !(n.type === 'group' && (n.clip || n.frame))) return { kind: 'shape', id: under! };
    return { kind: 'none' };
  }

  private setTarget(t: TextTarget) {
    const c = t.kind === 'shape' ? CURSOR_TEXT_IN_SHAPE : t.kind === 'path' ? CURSOR_TEXT_ON_PATH : 'text';
    if (c !== this.cursor) { this.cursor = c; this.ed.setCursor(c); }
    this.ed.status(t.kind === 'shape' ? 'Click: type inside this shape' : t.kind === 'path' ? 'Click: type along this outline' : this.hint);
  }

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const hit = ed.hitLeaf(e.world, (id) => s.get(id)?.type === 'text');
    if (hit) { s.setSelection([hit]); ed.editText(hit, false); return; }
    this.start = { world: e.world, screen: e.screen, snapped: ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free).p, target: this.targetAt(e.world) };
    this.box = null;
  }

  move(e: PointerInfo, dragging: boolean) {
    if (!dragging && !this.start) { hoverSnap(this.ed, e); this.setTarget(this.targetAt(e.world)); }
    if (!this.start || !dragging) return;
    const far = Math.hypot(e.screen.x - this.start.screen.x, e.screen.y - this.start.screen.y) > 6;
    this.box = far ? { a: this.start.snapped, b: this.ed.snapper.snapPoint(e.world, this.ed.viewport.zoom, !!e.free).p } : null;
    this.ed.requestRender();
  }

  up() {
    const st = this.start, box = this.box;
    this.start = null; this.box = null;
    if (!st) return;
    const ed = this.ed, s = ed.store;
    const parent = s.insertionParent();
    const node = createNode({ type: 'text', text: SAMPLE_TEXT });
    node.style = ed.newStyle();
    if (node.style.fill.type === 'none') node.style.fill = solid('#000000');
    const tg = box ? { kind: 'none' as const } : st.target;
    if (box) {
      // A text box: its top-left corner and width in the parent's space.
      const a = toParent(ed, parent, { x: Math.min(box.a.x, box.b.x), y: Math.min(box.a.y, box.b.y) });
      const b = toParent(ed, parent, { x: Math.max(box.a.x, box.b.x), y: Math.max(box.a.y, box.b.y) });
      node.boxWidth = Math.max(node.fontSize, b.x - a.x);
      node.transform = { ...node.transform, x: a.x, y: a.y };
    } else if (tg.kind === 'shape') {
      node.inShape = { ref: tg.id, padding: 0 };
    } else if (tg.kind === 'path') {
      node.onPath = { ...defaultTextOnPath(tg.id), start: Math.max(0, Math.min(99, tg.at)) };
    } else {
      const p = toParent(ed, parent, st.snapped);
      node.transform = { ...node.transform, x: p.x, y: p.y - node.fontSize * 0.8 };
    }
    s.insert(node, parent);
    // Inside a shape or along a path: the text sits where the object is (only its place, so the letters keep their
    // size and shape) and follows it from now on.
    if (tg.kind === 'shape' || tg.kind === 'path') { const w = s.worldMatrix(tg.id); s.setWorldMatrix(node.id, [1, 0, 0, 1, w[4], w[5]]); }
    s.setSelection([node.id]);
    ed.requestRender();
    ed.editText(node.id, true);
  }

  overlay(ctx: CanvasRenderingContext2D) {
    if (!this.box) return;
    const ed = this.ed, k = ed.dpr;
    const a = ed.viewport.toScreen(this.box.a), b = ed.viewport.toScreen(this.box.b);
    const x = Math.min(a.x, b.x) * k, y = Math.min(a.y, b.y) * k, w = Math.abs(b.x - a.x) * k, hh = Math.abs(b.y - a.y) * k;
    ctx.save();
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k; ctx.setLineDash([4 * k, 3 * k]);
    ctx.strokeRect(x + 0.5, y + 0.5, w, hh);
    ctx.restore();
    label(ctx, `${fmt(Math.abs(this.box.b.x - this.box.a.x))} wide`, { x: x + w / 2, y: y + hh + 16 * k }, k, COLORS.accent);
  }
}

