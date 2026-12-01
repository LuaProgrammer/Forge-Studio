import { apply, applyVec, invert, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Anchor, PathData, PathNode, SubPath } from '../model/types';
import { autoSmooth, clonePath, nearestOnPath, retract, splitSegment } from '../geometry/path';
import { bakeNode, breakAt, editableAnchors, joinEndpoints, joinWithSegment, makeSegments } from '../commands';
import { COLORS, doubleArrow, drawNode, resizeCursor, rotateCursor, rotateHandle, rotationCenter } from './draw';
import { dragArcKnot, drawArcKnots, hitArcKnot, knotEllipses, pressArcKnot, releaseArcKnot, type ArcDrag } from './arc-knots';
import { rectFrom } from './select-tool';
import { addWidthPoint, dragWidthPoint, drawWidthHandles, hitWidthHandle, removeWidthPoint, strokeEdgeAt, widthProfile } from './width-edit';
import { cornerDoubleClick, cornerDragTo, cornerPress, cornerRelease, cornerSel, cornerTargets, cornerWidgets, drawCornerArc, drawWidgets, hitWidget, cycleCornerStyle, wkey, type CornerDrag, type Widget } from './corner-widgets';

type Key = string; // `${nodeId}|${sub}|${index}`
export const akey = (id: string, s: number, i: number) => `${id}|${s}|${i}`;
export const parseKey = (k: Key) => { const [id, s, i] = k.split('|'); return { id, s: +s, i: +i }; };

type Drag =
  | { kind: 'anchors'; start: Vec; orig: Map<string, PathData>; moved: boolean; primary: Key; toggle?: boolean }
  | { kind: 'handle'; k: Key; which: 'in' | 'out'; orig: PathData }
  | { kind: 'marquee'; start: Vec; base: Set<Key>; hadNodes: boolean; empty: boolean; moved?: boolean }
  | ({ kind: 'corner' } & CornerDrag)
  | ({ kind: 'arc' } & ArcDrag)
  | { kind: 'segment'; id: string; sub: number; seg: number; t: number; start: Vec; orig: PathData; moved: boolean }
  | { kind: 'nodexf'; h: NodeHandle; box: Box; orig: Map<string, PathData>; a0: number; start: Vec }
  /** The stroke's width at one place (a width point: `i`, or -1 until the drag starts and one is added at `t`). */
  | { kind: 'width'; id: string; i: number; t: number; start: Vec };

type Box = { x: number; y: number; w: number; h: number };
export type NodeAction = 'insert' | 'delete' | 'join' | 'break' | 'joinSeg' | 'delSeg' | 'cusp' | 'smooth' | 'symmetric' | 'auto' | 'line' | 'curve';
/** A transform handle around the selected nodes: (u, v) on their box, 0.5 = the middle of a side. */
type NodeHandle = { u: number; v: number; rotate: boolean };
const NODE_HANDLES: [number, number][] = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];

/**
 * Node tool (Inkscape N / F2, Illustrator Direct Selection A): edit anchors and handles, round any
 * corner with Live Corner widgets, and Inkscape's node commands on the keyboard.
 */
export class DirectTool implements Tool {
  id = 'direct' as const;
  cursor = 'default';
  hint = 'Drag nodes/handles (handle + Shift: same direction, Ctrl: 15° steps, Alt: break) · Drag a segment to bend it · Shift: add · Ctrl+click: cusp⇄smooth · Dbl-click segment: add node · Drag the edge of a wide stroke: its width there (click a width point + Delete, or double-click it: remove) · Corner circles: round · Shift+C cusp · Shift+S smooth · Shift+Y symmetric · Shift+L lines · Shift+U curves · Ins add · Shift+J join · Shift+B break · Del delete';
  sel = new Set<Key>();
  private drag: Drag | null = null;
  /** The width point picked last (its handle clicked or dragged): Delete removes it. */
  wPick: { id: string; i: number } | null = null;

  constructor(private ed: Editor) { ed.store.on('selection', () => cornerSel.clear()); }

  activate() { this.sel.clear(); cornerSel.clear(); }
  busy() { return !!this.drag; }

  targets(): string[] {
    const s = this.ed.store;
    return s.selection.filter((id) => { const t = s.get(id)?.type; return t === 'path' || t === 'rect' || t === 'star'; });
  }

  /** Ellipses keep their shape knots in the node tool, like Inkscape (start, end, radii, center: see arc-knots.ts). */
  private ellipses(): string[] { return knotEllipses(this.ed); }
  private hitArc(screen: Vec) { return hitArcKnot(this.ed, screen); }

  private geom(id: string): PathData | null { return editableAnchors(this.ed.store, id); }
  private toScreen(id: string, p: Vec): Vec { return this.ed.viewport.toScreen(apply(this.ed.store.worldMatrix(id), p)); }

  /** Ensure node is an editable path (rect/ellipse/star convert in place, same anchor order). */
  private ensurePath(id: string): PathNode {
    const s = this.ed.store;
    if (s.get(id)?.type !== 'path') bakeNode(s, id);
    return s.get<PathNode>(id)!;
  }

  /**
   * Corner widgets on every corner of the edited shapes (too many on screen: only the picked anchors'). A widget is
   * picked when its anchor is: the picked ones are filled, and the Corners window and dragging act on all of them.
   */
  private widgets(): Widget[] {
    const ids = this.targets();
    if (!ids.length) return [];
    let w = cornerWidgets(this.ed, ids);
    if (w.length > 80 && this.sel.size) w = cornerWidgets(this.ed, ids, this.sel);
    return w.length > 80 ? [] : w;
  }

  private hitAnchor(screen: Vec): Key | null {
    for (const id of this.targets()) {
      const d = this.geom(id); if (!d) continue;
      for (let si = 0; si < d.length; si++) for (let i = d[si].nodes.length - 1; i >= 0; i--) {
        const p = this.toScreen(id, d[si].nodes[i]);
        if (Math.abs(p.x - screen.x) <= 6 && Math.abs(p.y - screen.y) <= 6) return akey(id, si, i);
      }
    }
    return null;
  }

  private visibleHandles(): { k: Key; which: 'in' | 'out' }[] {
    const out: { k: Key; which: 'in' | 'out' }[] = [];
    if (!this.ed.options.nodeShowHandles) return out;
    const add = new Set<Key>();
    for (const k of this.sel) {
      const { id, s, i } = parseKey(k);
      const d = this.geom(id); if (!d || !d[s]) continue;
      const n = d[s].nodes.length;
      add.add(k);
      if (d[s].closed || i > 0) add.add(akey(id, s, (i - 1 + n) % n));
      if (d[s].closed || i < n - 1) add.add(akey(id, s, (i + 1) % n));
    }
    for (const k of add) {
      const { id, s, i } = parseKey(k);
      const a = this.geom(id)?.[s]?.nodes[i];
      if (!a) continue;
      if (a.ix !== a.x || a.iy !== a.y) out.push({ k, which: 'in' });
      if (a.ox !== a.x || a.oy !== a.y) out.push({ k, which: 'out' });
    }
    return out;
  }

  private hitHandle(screen: Vec) {
    for (const h of this.visibleHandles()) {
      const { id, s, i } = parseKey(h.k);
      const a = this.geom(id)![s].nodes[i];
      const p = this.toScreen(id, h.which === 'in' ? { x: a.ix, y: a.iy } : { x: a.ox, y: a.oy });
      if (Math.hypot(p.x - screen.x, p.y - screen.y) <= 6) return h;
    }
    return null;
  }

  /** Inkscape: with two or more nodes selected, scale handles (click a selected node: rotate handles) go around them. */
  xfMode: 'scale' | 'rotate' = 'scale';
  private nodeBox(): Box | null {
    if (this.sel.size < 2 || !this.ed.options.nodeHandles) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const k of this.sel) {
      const { id, s, i } = parseKey(k);
      const a = this.geom(id)?.[s]?.nodes[i]; if (!a) continue;
      const w = apply(this.ed.store.worldMatrix(id), a);
      x0 = Math.min(x0, w.x); y0 = Math.min(y0, w.y); x1 = Math.max(x1, w.x); y1 = Math.max(y1, w.y);
    }
    if (!Number.isFinite(x0)) return null;
    const b = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    return b.w * this.ed.viewport.zoom < 0.5 && b.h * this.ed.viewport.zoom < 0.5 ? null : b;
  }
  /** Screen spots of the handles: pushed out from the box so they never sit on a node. */
  private nodeHandles(): { h: NodeHandle; p: Vec; out: number; along: number }[] {
    const b = this.nodeBox(); if (!b) return [];
    const vp = this.ed.viewport, z = vp.zoom;
    const flatX = b.w * z < 4, flatY = b.h * z < 4;
    const c = vp.toScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
    const out: { h: NodeHandle; p: Vec; out: number; along: number }[] = [];
    // Nodes in a straight line (the box is flat one way) keep only the two handles at its ends.
    const list: [number, number][] = flatX && flatY ? [] : flatX ? [[0.5, 0], [0.5, 1]] : flatY ? [[0, 0.5], [1, 0.5]]
      : NODE_HANDLES.filter(([u, v]) => this.xfMode === 'scale' || (u !== 0.5 && v !== 0.5));
    for (const [u, v] of list) {
      const q = vp.toScreen({ x: b.x + b.w * u, y: b.y + b.h * v });
      let dx = q.x - c.x, dy = q.y - c.y;
      if (u === 0.5) { const a = vp.toScreen({ x: b.x + b.w / 2, y: b.y + b.h * v + (v ? 1 : -1) }); dx = a.x - q.x; dy = a.y - q.y; }
      if (v === 0.5) { const a = vp.toScreen({ x: b.x + b.w * u + (u ? 1 : -1), y: b.y + b.h / 2 }); dx = a.x - q.x; dy = a.y - q.y; }
      const L = Math.hypot(dx, dy) || 1, off = 14 * this.ed.cues.handleSize;
      const p = { x: q.x + (dx / L) * off, y: q.y + (dy / L) * off };
      const e0 = vp.toScreen({ x: b.x, y: b.y }), e1 = vp.toScreen({ x: b.x + 1, y: b.y });
      out.push({ h: { u, v, rotate: this.xfMode === 'rotate' }, p, out: Math.atan2(dy, dx), along: Math.atan2(e1.y - e0.y, e1.x - e0.x) });
    }
    return out;
  }
  private hitNodeHandle(screen: Vec) {
    for (const nh of this.nodeHandles()) if (Math.hypot(nh.p.x - screen.x, nh.p.y - screen.y) <= 9 * this.ed.cues.handleSize) return nh;
    return null;
  }
  /** Move the selected anchors (and their handles) through a world-space map. */
  private mapSelected(orig: Map<string, PathData>, f: (p: Vec) => Vec) {
    const s = this.ed.store;
    for (const [id, o] of orig) {
      const node = s.get<PathNode>(id); if (!node) continue;
      const m = s.worldMatrix(id), inv = invert(m);
      const g = (x: number, y: number) => apply(inv, f(apply(m, { x, y })));
      const nd = clonePath(o);
      for (const k of this.sel) {
        const q = parseKey(k); if (q.id !== id) continue;
        const a = nd[q.s]?.nodes[q.i]; if (!a) continue;
        const p = g(a.x, a.y), pi = g(a.ix, a.iy), po = g(a.ox, a.oy);
        a.x = p.x; a.y = p.y; a.ix = pi.x; a.iy = pi.y; a.ox = po.x; a.oy = po.y;
      }
      node.d = nd;
      s.changed(id);
    }
  }

  /** Apply an edit to every selected anchor (grouped per path, converting shapes first). */
  editSelected(label: string, fn: (d: PathData, list: { s: number; i: number }[], id: string) => void) {
    const s = this.ed.store;
    const byNode = new Map<string, { s: number; i: number }[]>();
    for (const k of this.sel) { const q = parseKey(k); if (!byNode.has(q.id)) byNode.set(q.id, []); byNode.get(q.id)!.push(q); }
    if (!byNode.size) return;
    for (const [id, list] of byNode) {
      const p = this.ensurePath(id);
      const nd = clonePath(p.d);
      fn(nd, list, id);
      p.d = nd.filter((sp) => sp.nodes.length >= 1);
      if (!p.d.length) s.remove(id); else s.changed(id);
    }
    s.commit(label);
  }

  /**
   * What width the pointer would change: a width point's side handle on an edited path (its index), else the edge of
   * a wide stroke on an edited path or the shape under the pointer (i = -1, where along the path: t).
   */
  private widthAt(e: { screen: Vec; world: Vec; shift?: boolean }): { id: string; i: number; t: number; angle?: number } | null {
    const ed = this.ed, s = ed.store;
    for (const id of this.targets()) {
      if (!widthProfile(ed, id).length) continue;
      const i = hitWidthHandle(ed, id, e.screen);
      if (i >= 0) return { id, i, t: widthProfile(ed, id)[i].t };
    }
    if (e.shift) return null;
    const under = ed.hitLeaf(e.world);
    const cands = [...this.targets(), ...(under && !this.targets().includes(under) && ['path', 'rect', 'star'].includes(s.get(under)?.type ?? '') && !s.isLocked(under) ? [under] : [])];
    for (const id of cands) {
      const edge = strokeEdgeAt(ed, id, e.world);
      if (edge) return { id, i: -1, t: edge.t, angle: edge.angle };
    }
    return null;
  }

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const arc = this.hitArc(e.screen);
    if (arc) { const d = pressArcKnot(ed, arc, e); if (d) this.drag = { kind: 'arc', ...d }; ed.requestRender(); return; }
    const cw = hitWidget(ed, this.widgets(), e.screen);
    if (cw) {
      const all = this.widgets();
      // Without selected nodes or corners a widget works on its own corner; with nodes selected, on all of theirs.
      const scope = this.sel.size ? all : [cw];
      if (e.ctrl) { cycleCornerStyle(ed, cornerTargets(scope, cw, false)); return; }
      if (e.clicks >= 2) { const onNodes = all.filter((w) => this.sel.has(akey(w.node, Math.max(0, w.sub), w.i))); ed.hooks.cornerOptions?.(cornerDoubleClick(cw, all, onNodes.length > 1 && onNodes.includes(cw) ? onNodes : cornerTargets(scope, cw, false))); ed.requestRender(); return; }
      const cd = cornerPress(cw, cornerSel.size || e.shift ? all : scope, e.shift);
      if (cd) this.drag = { kind: 'corner', ...cd };
      ed.requestRender();
      return;
    }
    const nh = this.hitNodeHandle(e.screen);
    if (nh) {
      const box = this.nodeBox()!;
      const ids = [...new Set([...this.sel].map((k) => parseKey(k).id))];
      for (const id of ids) this.ensurePath(id);
      const orig = new Map(ids.map((id) => [id, clonePath(s.get<PathNode>(id)!.d)]));
      const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      this.drag = { kind: 'nodexf', h: nh.h, box, orig, a0: Math.atan2(e.world.y - c.y, e.world.x - c.x), start: e.world };
      return;
    }
    const h = this.hitHandle(e.screen);
    if (h) {
      const { id } = parseKey(h.k);
      const p = this.ensurePath(id);
      this.drag = { kind: 'handle', k: h.k, which: h.which, orig: clonePath(p.d) };
      // Bézier handles snap too (nodes, paths, guides, construction guides through their node).
      ed.snapper.prepare([], ed.viewport.visibleWorld());
      return;
    }
    const a = this.hitAnchor(e.screen);
    if (a) {
      // Inkscape: Ctrl+click toggles cusp/smooth, Ctrl+Alt+click deletes.
      if (e.ctrl) {
        this.sel = new Set([a]);
        if (e.alt) this.deleteSelected();
        else this.editSelected('Toggle node type', (d, list) => { for (const q of list) { const n = d[q.s].nodes[q.i]; if (n.smooth || n.ix !== n.x || n.ox !== n.x) retract(n); else autoSmooth(d[q.s], q.i); } });
        return;
      }
      // Clicking a node that is already selected (with others) flips the handles around them: scale ⇄ rotate.
      const toggle = !e.shift && this.sel.has(a) && this.sel.size >= 2;
      if (e.shift) { if (this.sel.has(a)) this.sel.delete(a); else this.sel.add(a); }
      else if (!this.sel.has(a)) { this.sel.clear(); this.sel.add(a); this.xfMode = 'scale'; }
      const ids = [...new Set([...this.sel].map((k) => parseKey(k).id))];
      const orig = new Map(ids.map((id) => [id, clonePath(this.geom(id) ?? [])]));
      ed.snapper.prepare(ids, ed.viewport.visibleWorld());
      // The edited paths' own nodes that stay put are snap targets too (a node lines up with its neighbors).
      const still: Vec[] = [];
      for (const id of ids) { const m = s.worldMatrix(id); (this.geom(id) ?? []).forEach((sp, si) => sp.nodes.forEach((n, i) => { if (!this.sel.has(akey(id, si, i))) still.push(apply(m, n)); })); }
      ed.snapper.addPoints(still);
      this.drag = { kind: 'anchors', start: e.world, orig, moved: false, primary: a, toggle };
      ed.requestRender();
      return;
    }
    // A width point's side handle, or the edge of a wide stroke: its width there (the Width tool, without changing tools).
    const wt = this.widthAt(e);
    this.wPick = null;
    if (wt) {
      if (!this.targets().includes(wt.id)) { s.setSelection([wt.id]); this.sel.clear(); }
      // Ctrl+Alt+click or a double-click on a width point removes it.
      if (wt.i >= 0 && ((e.ctrl && e.alt) || e.clicks >= 2)) { removeWidthPoint(ed, wt.id, wt.i); ed.requestRender(); return; }
      this.drag = { kind: 'width', id: wt.id, i: wt.i, t: wt.t, start: e.world };
      ed.requestRender();
      return;
    }
    // Anywhere along a path's outline (Inkscape): drag to bend that segment. Works on the paths being edited and on any
    // other path or shape under the pointer, which gets selected on the way. A click without dragging is a click.
    if (!e.shift && !e.ctrl) {
      const under = ed.hitLeaf(e.world);
      const cands = [...this.targets(), ...(under && !this.targets().includes(under) && ['path', 'rect', 'star'].includes(s.get(under)?.type ?? '') && !s.isLocked(under) ? [under] : [])];
      for (const id of cands) {
        const g = this.geom(id); if (!g) continue;
        const m = s.worldMatrix(id), near = nearestOnPath(g, apply(invert(m), e.world));
        if (near && near.t > 0.004 && near.t < 0.996 && near.dist * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * ed.viewport.zoom <= 7) {
          if (!this.targets().includes(id)) { s.setSelection([id]); this.sel.clear(); }
          this.drag = { kind: 'segment', id, sub: near.sub, seg: near.seg, t: near.t, start: e.world, orig: clonePath(g), moved: false };
          return;
        }
      }
    }
    const hit = ed.hit(e.world, true);
    if (hit && !this.targets().includes(hit)) {
      s.setSelection(e.shift ? [...s.selection, hit] : [hit]);
      if (!e.shift) this.sel.clear();
      return;
    }
    // Empty space: a press starts a rubber band over the nodes. A single click only lets go of the selected nodes;
    // the path stays in the Node tool. A double-click on empty space goes back to the Selection tool.
    if (e.clicks <= 1) this.beforeClick = { sel: [...s.selection], nodes: new Set(this.sel) };
    const hadNodes = this.sel.size > 0;
    if (!e.shift) this.sel.clear();
    this.drag = { kind: 'marquee', start: e.world, base: new Set(this.sel), hadNodes, empty: !hit };
    ed.requestRender();
  }
  /** What was selected before the first click of a possible double-click (a double-click on empty space keeps it). */
  private beforeClick: { sel: string[]; nodes: Set<Key> } | null = null;

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, s = ed.store, d = this.drag;
    if (!dragging || !d) {
      const nh = this.hitNodeHandle(e.screen);
      if (nh) ed.setCursor(nh.h.rotate ? rotateCursor((nh.out * 180) / Math.PI + 135) : resizeCursor(((nh.h.u === 0.5 || nh.h.v === 0.5 ? nh.out : nh.out) * 180) / Math.PI));
      else if (this.hitArc(e.screen) || hitWidget(ed, this.widgets(), e.screen) || this.hitAnchor(e.screen) || this.hitHandle(e.screen)) ed.setCursor('pointer');
      else {
        const wt = this.widthAt(e);
        ed.setCursor(wt ? (wt.i >= 0 ? 'pointer' : resizeCursor(wt.angle ?? 0)) : 'default');
      }
      const hov = ed.hitLeaf(e.world);
      if (hov !== ed.hoverId) { ed.hoverId = hov; ed.requestRender(); }
      return;
    }
    if (d.kind === 'arc') { dragArcKnot(ed, d, e); return; }
    if (d.kind === 'width') {
      if (d.i < 0) {
        if (Math.hypot(e.world.x - d.start.x, e.world.y - d.start.y) * ed.viewport.zoom < 2) return;
        d.i = addWidthPoint(ed, d.id, d.t);
      }
      d.i = dragWidthPoint(ed, d.id, d.i, e.world);
      return;
    }
    if (d.kind === 'nodexf') {
      const b = d.box, c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
      if (d.h.rotate) {
        let ang = Math.atan2(e.world.y - c.y, e.world.x - c.x) - d.a0;
        if (e.constrain) ang = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12);
        const co = Math.cos(ang), si = Math.sin(ang);
        this.mapSelected(d.orig, (p) => ({ x: c.x + (p.x - c.x) * co - (p.y - c.y) * si, y: c.y + (p.x - c.x) * si + (p.y - c.y) * co }));
        let deg = ((ang * 180) / Math.PI) % 360; if (deg < 0) deg += 360;
        ed.status(`Rotate ${this.sel.size} nodes: ${Math.round(deg * 10) / 10}° · Ctrl: 15° steps`);
        return;
      }
      const { u, v } = d.h;
      // Scale from the opposite side (Shift: from the middle); Ctrl keeps the proportions. Dragging past the other
      // side mirrors the nodes, and dragging inward pulls them toward each other.
      const ox = e.alt2 ? c.x : b.x + b.w * (1 - u), oy = e.alt2 ? c.y : b.y + b.h * (1 - v);
      const hx = b.x + b.w * u, hy = b.y + b.h * v;
      // The handle sits a little outside the box: the box edge follows the pointer's travel, not the pointer itself.
      const px = hx + e.world.x - d.start.x, py = hy + e.world.y - d.start.y;
      let sx = u === 0.5 || Math.abs(hx - ox) < 1e-9 ? 1 : (px - ox) / (hx - ox);
      let sy = v === 0.5 || Math.abs(hy - oy) < 1e-9 ? 1 : (py - oy) / (hy - oy);
      if (e.constrain) {
        if (u === 0.5) sx = sy; else if (v === 0.5) sy = sx;
        else { const m = Math.max(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx || 1) * m; sy = Math.sign(sy || 1) * m; }
      }
      this.mapSelected(d.orig, (p) => ({ x: ox + (p.x - ox) * sx, y: oy + (p.y - oy) * sy }));
      ed.status(`Scale ${this.sel.size} nodes: ${Math.round(sx * 1000) / 10}% × ${Math.round(sy * 1000) / 10}% · Shift: from the middle · Ctrl: keep proportions`);
      return;
    }
    if (d.kind === 'corner') {
      cornerDragTo(ed, d, e.world, ed.snapper.pixelOn && !e.alt);
      ed.status(d.relative ? `${d.targets.length} corners, each ${d.r - d.w.r >= 0 ? '+' : '−'}${Math.round(Math.abs(d.r - d.w.r) * 100) / 100}` : `Corner radius ${Math.round(d.r * 100) / 100}`);
      return;
    }
    if (d.kind === 'anchors') {
      let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) * ed.viewport.zoom < 2) return;
      if (!d.moved) for (const id of d.orig.keys()) this.ensurePath(id);
      d.moved = true;
      if (e.constrain) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const pk = parseKey(d.primary);
      const pa = d.orig.get(pk.id)![pk.s].nodes[pk.i];
      const pw = apply(s.worldMatrix(pk.id), pa);
      const sp = ed.snapper.snapPoint({ x: pw.x + dx, y: pw.y + dy }, ed.viewport.zoom, e.alt, pa.smooth ? 'smooth' : 'cusp');
      dx = sp.p.x - pw.x; dy = sp.p.y - pw.y;
      ed.overlay.lines = sp.lines;
      for (const [id, orig] of d.orig) {
        const node = s.get<PathNode>(id)!;
        const dl = applyVec(invert(s.worldMatrix(id)), { x: dx, y: dy });
        const nd = clonePath(orig);
        for (const k of this.sel) {
          const q = parseKey(k); if (q.id !== id) continue;
          const a = nd[q.s]?.nodes[q.i]; if (!a) continue;
          a.x += dl.x; a.y += dl.y; a.ix += dl.x; a.iy += dl.y; a.ox += dl.x; a.oy += dl.y;
        }
        node.d = nd;
        s.changed(id);
      }
      return;
    }
    if (d.kind === 'segment') {
      if (!d.moved && Math.hypot(e.world.x - d.start.x, e.world.y - d.start.y) * ed.viewport.zoom < 3) return;
      if (!d.moved) { this.ensurePath(d.id); this.sel.clear(); }
      d.moved = true;
      const node = s.get<PathNode>(d.id)!, inv = invert(s.worldMatrix(d.id));
      const dl = applyVec(inv, { x: e.world.x - d.start.x, y: e.world.y - d.start.y });
      const nd = clonePath(d.orig), sp = nd[d.sub];
      const a = sp.nodes[d.seg], b = sp.nodes[(d.seg + 1) % sp.nodes.length];
      if (!a || !b) return;
      bendSegment(a, b, d.t, dl);
      if (a.smooth) mirror(a, 'out');
      if (b.smooth) mirror(b, 'in');
      node.d = nd;
      s.changed(d.id);
      ed.status('Bending the segment · Esc cancels');
      return;
    }
    if (d.kind === 'handle') {
      const { id, s: si, i } = parseKey(d.k);
      const node = s.get<PathNode>(id)!;
      const nd = clonePath(d.orig);
      const a = nd[si].nodes[i];
      // The handle snaps as a point leaving its node (unless Ctrl or Shift hold it to an angle or a line).
      let wq = e.world;
      if (!e.ctrl && !e.shift) {
        const sp = ed.snapper.snapDrag(e.world, ed.viewport.zoom, { bypass: e.alt, what: 'handle', handle: true, from: apply(s.worldMatrix(id), d.orig[si].nodes[i]) });
        wq = sp.p; ed.overlay.lines = sp.lines;
      } else ed.snapper.hint = null;
      let q = apply(invert(s.worldMatrix(id)), wq);
      // Ctrl snaps the handle angle to 15° (Inkscape).
      if (e.constrain) { const ang = Math.round(Math.atan2(q.y - a.y, q.x - a.x) / (Math.PI / 12)) * (Math.PI / 12); const L = Math.hypot(q.x - a.x, q.y - a.y); q = { x: a.x + Math.cos(ang) * L, y: a.y + Math.sin(ang) * L }; }
      // Shift keeps both handles pointing where they point and changes their length together: the one you drag
      // follows the pointer along its own line, the other grows or shrinks by the same amount along its line.
      let both = false;
      if (e.shift) {
        const hx = (d.which === 'in' ? a.ix : a.ox) - a.x, hy = (d.which === 'in' ? a.iy : a.oy) - a.y, L0 = Math.hypot(hx, hy);
        if (L0 > 1e-9) {
          const ux = hx / L0, uy = hy / L0, L = Math.max(0, (q.x - a.x) * ux + (q.y - a.y) * uy);
          q = { x: a.x + ux * L, y: a.y + uy * L };
          const ox = (d.which === 'in' ? a.ox : a.ix) - a.x, oy = (d.which === 'in' ? a.oy : a.iy) - a.y, O0 = Math.hypot(ox, oy);
          if (O0 > 1e-9) {
            const O = Math.max(0, O0 + (L - L0)), px = a.x + (ox / O0) * O, py = a.y + (oy / O0) * O;
            if (d.which === 'in') { a.ox = px; a.oy = py; } else { a.ix = px; a.iy = py; }
            both = true;
          }
        }
      }
      if (d.which === 'in') { a.ix = q.x; a.iy = q.y; } else { a.ox = q.x; a.oy = q.y; }
      // Alt drags the handle on its own: the node becomes a cusp (Illustrator's Option-drag, Inkscape's Shift+C).
      if (e.alt) a.smooth = false;
      else if (a.smooth && !both) mirror(a, d.which);
      node.d = nd;
      s.changed(id);
      return;
    }
    if (d.kind === 'marquee') {
      if (!d.moved && Math.hypot(e.world.x - d.start.x, e.world.y - d.start.y) * ed.viewport.zoom < 3) return;
      d.moved = true;
      const r = rectFrom(d.start, e.world);
      ed.overlay.marquee = r;
      this.sel = new Set(d.base);
      for (const id of this.targets()) {
        const g = this.geom(id); if (!g) continue;
        const m = s.worldMatrix(id);
        g.forEach((sp, si) => sp.nodes.forEach((a, i) => {
          const w = apply(m, a);
          if (w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h) this.sel.add(akey(id, si, i));
        }));
      }
      // The corner handles of the boxed nodes are picked with them (Preferences › Editing), so dragging any of them
      // rounds just those corners.
      if (ed.options.marqueeCorners !== false) {
        cornerSel.clear();
        for (const k of this.sel) { const { id, s: si, i } = parseKey(k); const n = s.get(id); cornerSel.add(wkey({ node: id, sub: n?.type === 'path' ? si : -1, i })); }
      }
      ed.requestRender();
    }
  }

  up(_e: PointerInfo) {
    const d = this.drag, ed = this.ed;
    this.drag = null;
    ed.overlay = { lines: [], distances: [], marquee: null };
    if (!d) return;
    if (d.kind === 'anchors' && d.moved) ed.store.commit('Move nodes');
    if (d.kind === 'anchors' && !d.moved && d.toggle) { this.xfMode = this.xfMode === 'scale' ? 'rotate' : 'scale'; ed.status(this.xfMode === 'rotate' ? 'Rotate handles around the selected nodes · click a selected node again for scale handles' : 'Scale handles around the selected nodes'); }
    if (d.kind === 'nodexf') ed.store.commit(d.h.rotate ? 'Rotate nodes' : 'Scale nodes');
    if (d.kind === 'handle') ed.store.commit('Edit handle');
    if (d.kind === 'width' && d.i >= 0) { ed.store.commit('Width'); this.wPick = { id: d.id, i: d.i }; ed.status('Width point picked · Delete removes it · double-click a point to remove it'); }
    if (d.kind === 'segment') { if (d.moved) ed.store.commit('Bend segment'); else this.sel.clear(); }
    if (d.kind === 'arc') releaseArcKnot(ed, d);
    if (d.kind === 'corner') { cornerRelease(d); if (d.moved) ed.store.commit('Round corners'); }
    ed.requestRender();
  }

  dblclick(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    if (hitWidget(ed, this.widgets(), e.screen)) return;
    const a = this.hitAnchor(e.screen);
    if (a) return;
    for (const id of this.targets()) {
      const g = this.geom(id); if (!g) continue;
      const local = apply(invert(s.worldMatrix(id)), e.world);
      const near = nearestOnPath(g, local);
      const m = s.worldMatrix(id);
      if (near && near.dist * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * ed.viewport.zoom <= 6) {
        const p = this.ensurePath(id);
        const nd = clonePath(p.d);
        splitSegment(nd[near.sub], near.seg, near.t);
        p.d = nd; s.changed(id);
        this.sel = new Set([akey(id, near.sub, near.seg + 1)]);
        s.commit('Add node');
        return;
      }
    }
    // A double-click on nothing at all: done editing nodes, back to the Selection tool with the path still selected.
    if (ed.hit(e.world, true)) return;
    const b = this.beforeClick;
    this.beforeClick = null;
    if (b) s.setSelection(b.sel.filter((id) => s.get(id)));
    ed.setTool('select');
  }

  private deleteSelected() {
    this.editSelected('Delete nodes', (d, list) => {
      list.sort((a, b) => b.i - a.i).forEach((q) => d[q.s]?.nodes.splice(q.i, 1));
      for (let i = d.length - 1; i >= 0; i--) if (d[i].nodes.length < 2) d.splice(i, 1);
    });
    this.sel.clear();
  }

  key(e: KeyboardEvent): boolean {
    const s = this.ed.store;
    const K = e.key.toLowerCase();
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.wPick && s.get(this.wPick.id)) { removeWidthPoint(this.ed, this.wPick.id, this.wPick.i); this.wPick = null; this.ed.requestRender(); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel.size) { this.deleteSelected(); return true; }
    if (e.key === 'Escape') {
      if (this.drag) { s.revert(); this.drag = null; return true; }
      if (this.wPick) { this.wPick = null; this.ed.requestRender(); return true; }
      if (cornerSel.size) { cornerSel.clear(); this.ed.requestRender(); return true; }
      if (this.sel.size) { this.sel.clear(); this.ed.requestRender(); return true; }
      return false;
    }
    if ((e.ctrlKey || e.metaKey) && K === 'a' && !e.shiftKey) {
      for (const id of this.targets()) this.geom(id)?.forEach((sp, si) => sp.nodes.forEach((_, i) => this.sel.add(akey(id, si, i))));
      this.ed.requestRender();
      return true;
    }
    if (!this.sel.size) return false;
    if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const map: Record<string, NodeAction> = { c: 'cusp', s: 'smooth', y: 'symmetric', a: 'auto', l: 'line', u: 'curve', j: 'join', b: 'break' };
      if (map[K]) { this.nodeAction(map[K]); return true; }
    }
    if (e.altKey && !e.ctrlKey && !e.shiftKey && (K === 'j' || K === 'b')) { this.nodeAction(K === 'j' ? 'joinSeg' : 'delSeg'); return true; }
    if (e.key === 'Insert' || (e.key === '+' && !e.ctrlKey)) { this.nodeAction('insert'); return true; }
    if (e.key.startsWith('Arrow')) {
      const step = (e.shiftKey ? 10 : 1) * this.ed.options.nudge;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const ids = new Set([...this.sel].map((k) => parseKey(k).id));
      for (const id of ids) {
        const p = this.ensurePath(id);
        const dl = applyVec(invert(s.worldMatrix(id)), { x: dx, y: dy });
        const nd = clonePath(p.d);
        for (const k of this.sel) { const q = parseKey(k); if (q.id !== id) continue; const a = nd[q.s].nodes[q.i]; a.x += dl.x; a.y += dl.y; a.ix += dl.x; a.iy += dl.y; a.ox += dl.x; a.oy += dl.y; }
        p.d = nd; s.changed(id);
      }
      s.commit('Nudge nodes');
      return true;
    }
    return false;
  }

  /**
   * Inkscape's node commands (the Node tool's buttons in the tool controls bar and their keys). They work on the
   * selected nodes; Insert keeps the old and the new nodes selected, so pressing it again keeps splitting.
   */
  nodeAction(kind: NodeAction) {
    const s = this.ed.store;
    const need = kind === 'insert' || kind === 'join' || kind === 'joinSeg' || kind === 'delSeg' ? 2 : 1;
    if (this.sel.size < need) { this.ed.status(need === 2 ? 'Select at least two nodes first' : 'Select one or more nodes first'); return; }
    const runs = (sp: SubPath, idx: Set<number>) => {
      // Contiguous runs of selected nodes along a subpath (a closed one may wrap around).
      const n = sp.nodes.length, out: number[][] = [];
      if (idx.size === n && sp.closed) return [[...Array(n).keys()]];
      let start = 0;
      if (sp.closed) { start = [...Array(n).keys()].find((i) => !idx.has(i)) ?? 0; }
      let cur: number[] = [];
      for (let k = 0; k < n; k++) {
        const i = (start + k) % n;
        if (idx.has(i)) cur.push(i); else if (cur.length) { out.push(cur); cur = []; }
      }
      if (cur.length) out.push(cur);
      return out;
    };
    switch (kind) {
      case 'cusp': this.editSelected('Make cusp', (d, l) => l.forEach((q) => { const a = d[q.s].nodes[q.i]; a.smooth = false; })); break;
      case 'smooth': this.editSelected('Make smooth', (d, l) => l.forEach((q) => smoothAlign(d[q.s].nodes[q.i], false))); break;
      case 'symmetric': this.editSelected('Make symmetric', (d, l) => l.forEach((q) => smoothAlign(d[q.s].nodes[q.i], true))); break;
      case 'auto': this.editSelected('Auto-smooth', (d, l) => l.forEach((q) => autoSmooth(d[q.s], q.i))); break;
      case 'line': case 'curve':
        this.editSelected(kind === 'line' ? 'Make lines' : 'Make curves', (d, l) => { for (const si of new Set(l.map((q) => q.s))) makeSegments(d[si], new Set(l.filter((q) => q.s === si).map((q) => q.i)), kind); });
        break;
      case 'delete': this.deleteSelected(); break;
      case 'insert': {
        // A new node in the middle of every segment between two selected nodes; old and new stay selected.
        const keep = new Set<Key>();
        this.editSelected('Insert nodes', (d, l, id) => {
          for (const si of new Set(l.map((q) => q.s))) {
            const idx = new Set(l.filter((q) => q.s === si).map((q) => q.i));
            const sp = d[si], n0 = sp.nodes.length;
            const picked = sp.nodes.map((_, i) => idx.has(i));
            for (let i = n0 - (sp.closed ? 1 : 2); i >= 0; i--) {
              const j = (i + 1) % n0;
              if (idx.has(i) && idx.has(j)) { splitSegment(sp, i, 0.5); picked.splice(i + 1, 0, true); }
            }
            picked.forEach((on, i) => { if (on) keep.add(akey(id, si, i)); });
          }
        });
        this.sel = keep;
        break;
      }
      case 'break': {
        const ks = [...this.sel].map(parseKey).sort((a, b) => b.s - a.s || b.i - a.i);
        for (const k of ks) { this.ensurePath(k.id); breakAt(s, k.id, k.s, k.i); }
        this.sel.clear();
        s.commit('Break path');
        break;
      }
      case 'join': {
        const ks = [...this.sel].map(parseKey);
        // Two end nodes: join them into one (Inkscape's Join). Otherwise, each run of neighboring selected nodes
        // merges into one node in the middle of them.
        if (ks.length === 2) {
          for (const id of new Set(ks.map((k) => k.id))) this.ensurePath(id);
          if (joinEndpoints(s, [ks[0].id, ks[0].s, ks[0].i], [ks[1].id, ks[1].s, ks[1].i])) { this.sel.clear(); s.setSelection([ks[0].id]); s.commit('Join nodes'); break; }
        }
        let merged = 0;
        this.editSelected('Merge nodes', (d, l) => {
          for (const si of [...new Set(l.map((q) => q.s))].sort((a, b) => b - a)) {
            const sp = d[si];
            const groups = runs(sp, new Set(l.filter((q) => q.s === si).map((q) => q.i))).filter((g) => g.length > 1);
            const drop = new Set<number>();
            for (const g of groups) {
              const first = sp.nodes[g[0]], last = sp.nodes[g[g.length - 1]];
              const cx = g.reduce((a, i) => a + sp.nodes[i].x, 0) / g.length, cy = g.reduce((a, i) => a + sp.nodes[i].y, 0) / g.length;
              const nn = { ...first, x: cx, y: cy, ix: first.ix - first.x + cx, iy: first.iy - first.y + cy, ox: last.ox - last.x + cx, oy: last.oy - last.y + cy };
              sp.nodes[g[0]] = nn;
              g.slice(1).forEach((i) => drop.add(i));
              merged++;
            }
            sp.nodes = sp.nodes.filter((_, i) => !drop.has(i));
          }
        });
        this.sel.clear();
        if (!merged) this.ed.status('Select two end nodes, or neighboring nodes, to join');
        break;
      }
      case 'joinSeg': {
        const ks = [...this.sel].map(parseKey);
        if (ks.length !== 2) { this.ed.status('Select two end nodes to join with a segment'); return; }
        for (const id of new Set(ks.map((k) => k.id))) this.ensurePath(id);
        if (joinWithSegment(s, [ks[0].id, ks[0].s, ks[0].i], [ks[1].id, ks[1].s, ks[1].i])) { this.sel.clear(); s.setSelection([ks[0].id]); s.commit('Join with segment'); }
        else this.ed.status('Select two end nodes to join with a segment');
        break;
      }
      case 'delSeg': {
        // Remove each segment whose both ends are selected (Inkscape's “Delete segment between two nodes”).
        this.editSelected('Delete segment', (d, l) => {
          for (const si of [...new Set(l.map((q) => q.s))].sort((a, b) => b - a)) {
            const idx = new Set(l.filter((q) => q.s === si).map((q) => q.i));
            let sp = d[si];
            const n = sp.nodes.length;
            const cuts: number[] = [];
            for (let i = 0; i < n - (sp.closed ? 0 : 1); i++) if (idx.has(i) && idx.has((i + 1) % n)) cuts.push(i);
            if (!cuts.length) continue;
            if (sp.closed) {
              // Open the ring at the first cut, then the rest are cuts in an open path.
              const c = cuts[0];
              const rot = [...sp.nodes.slice(c + 1), ...sp.nodes.slice(0, c + 1)].map((a) => ({ ...a }));
              sp = { closed: false, nodes: rot };
              cuts.splice(0, 1);
              for (let k = 0; k < cuts.length; k++) cuts[k] = (cuts[k] - c - 1 + n) % n;
            }
            const pieces: SubPath[] = [];
            let from = 0;
            for (const c of cuts.sort((a, b) => a - b)) { pieces.push({ closed: false, nodes: sp.nodes.slice(from, c + 1) }); from = c + 1; }
            pieces.push({ closed: false, nodes: sp.nodes.slice(from) });
            for (const pc of pieces) { const a = pc.nodes[0], z = pc.nodes[pc.nodes.length - 1]; if (a) { pc.nodes[0] = { ...a, ix: a.x, iy: a.y }; } if (z) { pc.nodes[pc.nodes.length - 1] = { ...pc.nodes[pc.nodes.length - 1], ox: z.x, oy: z.y }; } }
            d.splice(si, 1, ...pieces.filter((pc) => pc.nodes.length >= 2));
          }
        });
        this.sel.clear();
        break;
      }
    }
    this.ed.requestRender();
  }

  /** The middle of the selected nodes (world), for the X / Y boxes of the tool controls. */
  nodeCenter(): Vec | null {
    const b = this.selectedBox();
    return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null;
  }
  selectedBox(): Box | null {
    if (!this.sel.size) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const k of this.sel) {
      const { id, s, i } = parseKey(k);
      const a = this.geom(id)?.[s]?.nodes[i]; if (!a) continue;
      const w = apply(this.ed.store.worldMatrix(id), a);
      x0 = Math.min(x0, w.x); y0 = Math.min(y0, w.y); x1 = Math.max(x1, w.x); y1 = Math.max(y1, w.y);
    }
    return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
  }
  /** Move the selected nodes so their middle lands at (x or y). */
  moveNodesTo(axis: 'x' | 'y', v: number, final: boolean) {
    const c = this.nodeCenter(); if (!c) return;
    const s = this.ed.store, dx = axis === 'x' ? v - c.x : 0, dy = axis === 'y' ? v - c.y : 0;
    for (const id of new Set([...this.sel].map((k) => parseKey(k).id))) {
      const p = this.ensurePath(id);
      const dl = applyVec(invert(s.worldMatrix(id)), { x: dx, y: dy });
      const nd = clonePath(p.d);
      for (const k of this.sel) { const q = parseKey(k); if (q.id !== id) continue; const a = nd[q.s]?.nodes[q.i]; if (!a) continue; a.x += dl.x; a.y += dl.y; a.ix += dl.x; a.iy += dl.y; a.ox += dl.x; a.oy += dl.y; }
      p.d = nd; s.changed(id);
    }
    s.emit('change');
    if (final) s.commit('Move nodes');
  }
  /** Called when the node selection changes (the tool controls bar follows it). */
  private selKey = '';
  private noticeSel() {
    const k = this.sel.size > 500 ? String(this.sel.size) : [...this.sel].join(',');
    if (k !== this.selKey) { this.selKey = k; this.ed.hooks.nodeSelection?.(); }
  }

  overlay(ctx: CanvasRenderingContext2D) {
    this.noticeSel();
    const k = this.ed.dpr, vp = this.ed.viewport;
    const D = (id: string, p: Vec) => { const q = this.toScreen(id, p); return { x: q.x * k, y: q.y * k }; };
    for (const id of this.ellipses()) {
      ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
      this.ed.renderer.outline(ctx, id, [vp.zoom * k, 0, 0, vp.zoom * k, vp.panX * k, vp.panY * k]); ctx.stroke();
    }
    drawArcKnots(this.ed, ctx, null, this.drag?.kind === 'arc' ? this.drag : null);
    for (const id of this.targets()) {
      ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
      this.ed.renderer.outline(ctx, id, [vp.zoom * k, 0, 0, vp.zoom * k, vp.panX * k, vp.panY * k]);
      ctx.stroke();
    }
    ctx.lineWidth = k;
    for (const h of this.visibleHandles()) {
      const { id, s, i } = parseKey(h.k);
      const a = this.geom(id)![s].nodes[i];
      const p = D(id, a), q = D(id, h.which === 'in' ? { x: a.ix, y: a.iy } : { x: a.ox, y: a.oy });
      ctx.strokeStyle = 'rgba(76,141,255,0.8)';
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(q.x, q.y, 3.5 * k, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = COLORS.accent; ctx.stroke();
    }
    for (const id of this.targets()) {
      const g = this.geom(id); if (!g) continue;
      g.forEach((sp, si) => sp.nodes.forEach((a, i) => {
        const p = D(id, a);
        const selected = this.sel.has(akey(id, si, i));
        // Inkscape node shapes: diamond = cusp, square = smooth (in the look set in Preferences).
        drawNode(ctx, p, a.smooth ? 'square' : 'diamond', selected, k);
      }));
    }
    if (!this.drag || this.drag.kind === 'nodexf') {
      const hk = k * this.ed.cues.handleSize;
      for (const nh of this.nodeHandles()) {
        const p = { x: nh.p.x * k, y: nh.p.y * k };
        if (nh.h.rotate) rotateHandle(ctx, p, nh.out, hk);
        else doubleArrow(ctx, p, nh.h.u === 0.5 || nh.h.v === 0.5 ? nh.out : nh.out, hk);
      }
      const b = this.nodeBox();
      if (b && this.xfMode === 'rotate') { const c = vp.toScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 }); rotationCenter(ctx, { x: c.x * k, y: c.y * k }, k * this.ed.cues.centerSize); }
    }
    for (const id of this.targets()) if (widthProfile(this.ed, id).length) drawWidthHandles(this.ed, ctx, id, this.drag?.kind === 'width' && this.drag.id === id ? this.drag.i : this.wPick?.id === id ? this.wPick.i : -1, false);
    const d = this.drag;
    const ws = this.widgets();
    drawWidgets(this.ed, ctx, ws, d?.kind === 'corner' && d.moved ? d.w : null);
    if (d?.kind === 'corner') drawCornerArc(this.ed, ctx, d.w, d.r);
  }
}

/**
 * Bend the segment a→b so the point at `t` moves by `dl` (local units) and its ends stay put. Both control points move,
 * shared out by how close `t` is to each end (a smooth hand-off: near an end, mostly that end's handle moves). A
 * straight segment gets handles at its thirds first.
 */
export function bendSegment(a: Anchor, b: Anchor, t: number, dl: Vec) {
  const straight = a.ox === a.x && a.oy === a.y && b.ix === b.x && b.iy === b.y;
  if (straight) { a.ox = a.x + (b.x - a.x) / 3; a.oy = a.y + (b.y - a.y) / 3; b.ix = a.x + (b.x - a.x) * 2 / 3; b.iy = a.y + (b.y - a.y) * 2 / 3; }
  // Share of the move taken by b's handle: 0 near a, 1 near b, eased in between.
  const w = t <= 1 / 6 ? 0 : t >= 5 / 6 ? 1 : 0.5 - 0.5 * Math.cos(((t - 1 / 6) / (2 / 3)) * Math.PI);
  const u = 1 - t, ka = (1 - w) / (3 * t * u * u), kb = w / (3 * t * t * u);
  a.ox += dl.x * ka; a.oy += dl.y * ka;
  b.ix += dl.x * kb; b.iy += dl.y * kb;
}

function mirror(a: Anchor, moved: 'in' | 'out') {
  const mx = moved === 'in' ? a.ix - a.x : a.ox - a.x, my = moved === 'in' ? a.iy - a.y : a.oy - a.y;
  const ml = Math.hypot(mx, my) || 1;
  const ox = moved === 'in' ? a.ox - a.x : a.ix - a.x, oy = moved === 'in' ? a.oy - a.y : a.iy - a.y;
  const ol = Math.hypot(ox, oy) || ml;
  const nx = a.x - (mx / ml) * ol, ny = a.y - (my / ml) * ol;
  if (moved === 'in') { a.ox = nx; a.oy = ny; } else { a.ix = nx; a.iy = ny; }
}

/** Align handles through the anchor (smooth); symmetric also equalizes their lengths. */
function smoothAlign(a: Anchor, symmetric: boolean) {
  const ix = a.ix - a.x, iy = a.iy - a.y, ox = a.ox - a.x, oy = a.oy - a.y;
  const li = Math.hypot(ix, iy), lo = Math.hypot(ox, oy);
  if (!li && !lo) return;
  let tx = (li ? ox / (lo || 1) - ix / li : ox / lo), ty = (li ? oy / (lo || 1) - iy / li : oy / lo);
  if (!lo) { tx = -ix / li; ty = -iy / li; }
  const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
  const L = symmetric ? (li + lo) / 2 : 0;
  const nli = symmetric ? L : li || lo, nlo = symmetric ? L : lo || li;
  a.ix = a.x - tx * nli; a.iy = a.y - ty * nli; a.ox = a.x + tx * nlo; a.oy = a.y + ty * nlo;
  a.smooth = true;
}
