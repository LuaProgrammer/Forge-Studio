import { apply, applyVec, invert, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Anchor, PathData, PathNode } from '../model/types';
import { autoSmooth, clonePath, nearestOnPath, retract, splitSegment } from '../geometry/path';
import { bakeNode, breakAt, editableAnchors, joinEndpoints, makeSegments } from '../commands';
import { COLORS, offsetDiamond } from './draw';
import type { Store } from '../model/store';
import { rectFrom } from './select-tool';
import { clickCorner, cornerKey, CornerClicks, cornerWidgets, drawCornerArc, drawWidgets, hitWidget, cycleCornerStyle, radiusFromPointer, setCornerRadius, type Widget } from './corner-widgets';

type Key = string; // `${nodeId}|${sub}|${index}`
export const akey = (id: string, s: number, i: number) => `${id}|${s}|${i}`;
export const parseKey = (k: Key) => { const [id, s, i] = k.split('|'); return { id, s: +s, i: +i }; };

type Drag =
  | { kind: 'anchors'; start: Vec; orig: Map<string, PathData>; moved: boolean; primary: Key; /** Clicked an anchor that was already picked: a click without dragging lets go of it. */ release: boolean }
  | { kind: 'handle'; k: Key; which: 'in' | 'out'; orig: PathData }
  | { kind: 'marquee'; start: Vec; base: Set<Key> }
  | { kind: 'corner'; w: Widget; targets: Widget[]; r: number; start: Vec; moved: boolean; shift: boolean }
  | { kind: 'arc'; id: string; which: 'start' | 'end' }
  | { kind: 'segment'; id: string; sub: number; seg: number; t: number; start: Vec; orig: PathData; moved: boolean };

/**
 * Node tool (Inkscape N / F2, Illustrator Direct Selection A): edit anchors and handles, round any
 * corner with Live Corner widgets, and Inkscape's node commands on the keyboard.
 */
export class DirectTool implements Tool {
  id = 'direct' as const;
  cursor = 'default';
  hint = 'Drag nodes/handles (handle + Shift: same direction, Ctrl: 15° steps, Alt: break) · Drag a segment to bend it · Shift: add · Ctrl+click: cusp⇄smooth · Dbl-click segment: add node · Corner circles: round · Shift+C cusp · Shift+S smooth · Shift+Y symmetric · Shift+L lines · Shift+U curves · Ins add · Shift+J join · Shift+B break · Del delete';
  sel = new Set<Key>();
  private drag: Drag | null = null;

  constructor(private ed: Editor) {}

  activate() { this.sel.clear(); }
  busy() { return !!this.drag; }

  targets(): string[] {
    const s = this.ed.store;
    return s.selection.filter((id) => { const t = s.get(id)?.type; return t === 'path' || t === 'rect' || t === 'star'; });
  }

  /** Ellipses keep their shape handles in the node tool, like Inkscape: the arc start and end. */
  private ellipses(): string[] { const s = this.ed.store; return s.selection.filter((id) => s.get(id)?.type === 'ellipse'); }
  private arcPoint(id: string, which: 'start' | 'end'): Vec {
    const n = this.ed.store.get(id) as Extract<ReturnType<Store['get']>, { type: 'ellipse' }>;
    const a = (((which === 'start' ? n.start : n.end) ?? 0) * Math.PI) / 180;
    return { x: n.w / 2 + (n.w / 2) * Math.cos(a), y: n.h / 2 + (n.h / 2) * Math.sin(a) };
  }
  private hitArc(screen: Vec): { id: string; which: 'start' | 'end' } | null {
    for (const id of this.ellipses()) for (const which of ['start', 'end'] as const) {
      const p = this.toScreen(id, this.arcPoint(id, which));
      if (Math.hypot(p.x - screen.x, p.y - screen.y) <= 7) return { id, which };
    }
    return null;
  }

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
  /** The anchor a widget sits on (rectangles and stars number their corners like their path). */
  private anchorOf(w: Widget): Key { return akey(w.node, Math.max(0, w.sub), w.i); }
  private cornerClicks = new CornerClicks();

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

  /** Apply an edit to every selected anchor (grouped per path, converting shapes first). */
  editSelected(label: string, fn: (d: PathData, list: { s: number; i: number }[]) => void) {
    const s = this.ed.store;
    const byNode = new Map<string, { s: number; i: number }[]>();
    for (const k of this.sel) { const q = parseKey(k); if (!byNode.has(q.id)) byNode.set(q.id, []); byNode.get(q.id)!.push(q); }
    if (!byNode.size) return;
    for (const [id, list] of byNode) {
      const p = this.ensurePath(id);
      const nd = clonePath(p.d);
      fn(nd, list);
      p.d = nd.filter((sp) => sp.nodes.length >= 1);
      if (!p.d.length) s.remove(id); else s.changed(id);
    }
    s.commit(label);
  }

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const arc = this.hitArc(e.screen);
    if (arc) { this.drag = { kind: 'arc', ...arc }; return; }
    const cw = hitWidget(ed, this.widgets(), e.screen);
    if (cw) {
      const all = this.widgets(), picked = all.filter((w) => this.sel.has(this.anchorOf(w)));
      const isPicked = this.sel.has(this.anchorOf(cw));
      if (e.ctrl) { cycleCornerStyle(ed, isPicked ? picked : [cw]); return; }
      // A real double-click (Preferences › Editing): the Corners window for every picked corner plus this one.
      const before = this.cornerClicks.down(ed, cw, e.screen, this.sel);
      if (before) {
        const keys = new Set(before.length ? [...before, this.anchorOf(cw)] : []);
        this.sel = keys;
        ed.requestRender();
        ed.hooks.cornerOptions?.(keys.size ? all.filter((w) => keys.has(this.anchorOf(w))) : all);
        return;
      }
      this.drag = { kind: 'corner', w: cw, targets: isPicked ? picked : [cw], r: cw.r, start: e.screen, moved: false, shift: e.shift };
      return;
    }
    this.cornerClicks.reset();
    const h = this.hitHandle(e.screen);
    if (h) {
      const { id } = parseKey(h.k);
      const p = this.ensurePath(id);
      this.drag = { kind: 'handle', k: h.k, which: h.which, orig: clonePath(p.d) };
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
      const release = !e.shift && this.sel.has(a);
      if (e.shift) { if (this.sel.has(a)) this.sel.delete(a); else this.sel.add(a); }
      else if (!this.sel.has(a)) { this.sel.clear(); this.sel.add(a); }
      const ids = [...new Set([...this.sel].map((k) => parseKey(k).id))];
      const orig = new Map(ids.map((id) => [id, clonePath(this.geom(id) ?? [])]));
      ed.snapper.prepare(ids, ed.viewport.visibleWorld());
      this.drag = { kind: 'anchors', start: e.world, orig, moved: false, primary: a, release };
      ed.requestRender();
      return;
    }
    // A curve segment of an edited path: drag it to bend it (Inkscape / Illustrator); a click without dragging is a click.
    if (!e.shift && !e.ctrl) for (const id of this.targets()) {
      const g = this.geom(id); if (!g) continue;
      const m = s.worldMatrix(id), near = nearestOnPath(g, apply(invert(m), e.world));
      if (near && near.t > 0.02 && near.t < 0.98 && near.dist * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) * ed.viewport.zoom <= 5) {
        this.drag = { kind: 'segment', id, sub: near.sub, seg: near.seg, t: near.t, start: e.world, orig: clonePath(g), moved: false };
        return;
      }
    }
    const hit = ed.hit(e.world, true);
    if (hit && !this.targets().includes(hit)) {
      s.setSelection(e.shift ? [...s.selection, hit] : [hit]);
      if (!e.shift) this.sel.clear();
      return;
    }
    if (!e.shift) this.sel.clear();
    this.drag = { kind: 'marquee', start: e.world, base: new Set(this.sel) };
    ed.requestRender();
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, s = ed.store, d = this.drag;
    if (!dragging || !d) {
      ed.setCursor(this.hitArc(e.screen) || hitWidget(ed, this.widgets(), e.screen) || this.hitAnchor(e.screen) || this.hitHandle(e.screen) ? 'pointer' : 'default');
      const hov = ed.hitLeaf(e.world);
      if (hov !== ed.hoverId) { ed.hoverId = hov; ed.requestRender(); }
      return;
    }
    if (d.kind === 'arc') {
      // Inkscape: drag the arc ends; with the pointer inside the ellipse it's a chord, outside a slice (pie).
      const n = s.get(d.id) as Extract<ReturnType<Store['get']>, { type: 'ellipse' }>;
      const q = apply(invert(s.worldMatrix(d.id)), e.world);
      const ux = (q.x - n.w / 2) / (n.w / 2 || 1), uy = (q.y - n.h / 2) / (n.h / 2 || 1);
      let ang = (Math.atan2(uy, ux) * 180) / Math.PI;
      if (e.ctrl) ang = Math.round(ang / 15) * 15;
      ang = ((ang % 360) + 360) % 360;
      const inside = ux * ux + uy * uy < 1;
      const start = n.start ?? 0, end = n.end ?? 0;
      s.update(d.id, { start: d.which === 'start' ? ang : start, end: d.which === 'end' ? ang : end, arc: inside ? 'chord' : 'slice' } as never);
      ed.status(`${d.which === 'start' ? 'Start' : 'End'} ${Math.round(ang * 10) / 10}° · ${inside ? 'chord (pointer inside)' : 'slice (pointer outside)'} · Ctrl: 15° steps`);
      return;
    }
    if (d.kind === 'corner') {
      if (!d.moved && Math.hypot(e.screen.x - d.start.x, e.screen.y - d.start.y) < 3) return;
      d.moved = true;
      d.r = radiusFromPointer(d.w, e.world);
      if (ed.snapper.pixelOn && !e.alt) d.r = Math.round(d.r);
      setCornerRadius(ed, d.targets, d.r);
      ed.status(`Corner radius ${Math.round(d.r * 100) / 100}`);
      return;
    }
    if (d.kind === 'anchors') {
      let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) * ed.viewport.zoom < 2) return;
      if (!d.moved) for (const id of d.orig.keys()) this.ensurePath(id);
      d.moved = true;
      if (e.ctrl) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const pk = parseKey(d.primary);
      const pa = d.orig.get(pk.id)![pk.s].nodes[pk.i];
      const pw = apply(s.worldMatrix(pk.id), pa);
      const sp = ed.snapper.snapPoint({ x: pw.x + dx, y: pw.y + dy }, ed.viewport.zoom, e.alt);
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
      let q = apply(invert(s.worldMatrix(id)), e.world);
      // Ctrl snaps the handle angle to 15° (Inkscape).
      if (e.ctrl) { const ang = Math.round(Math.atan2(q.y - a.y, q.x - a.x) / (Math.PI / 12)) * (Math.PI / 12); const L = Math.hypot(q.x - a.x, q.y - a.y); q = { x: a.x + Math.cos(ang) * L, y: a.y + Math.sin(ang) * L }; }
      // Shift keeps the handle's direction and only changes its length.
      if (e.shift) {
        const hx = (d.which === 'in' ? a.ix : a.ox) - a.x, hy = (d.which === 'in' ? a.iy : a.oy) - a.y, L0 = Math.hypot(hx, hy);
        if (L0 > 1e-9) { const ux = hx / L0, uy = hy / L0, L = Math.max(0, (q.x - a.x) * ux + (q.y - a.y) * uy); q = { x: a.x + ux * L, y: a.y + uy * L }; }
      }
      if (d.which === 'in') { a.ix = q.x; a.iy = q.y; } else { a.ox = q.x; a.oy = q.y; }
      // Alt drags the handle on its own: the node becomes a cusp (Illustrator's Option-drag, Inkscape's Shift+C).
      if (e.alt) a.smooth = false;
      else if (a.smooth) mirror(a, d.which);
      node.d = nd;
      s.changed(id);
      return;
    }
    if (d.kind === 'marquee') {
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
      ed.requestRender();
    }
  }

  up() {
    const d = this.drag, ed = this.ed;
    this.drag = null;
    ed.overlay = { lines: [], distances: [], marquee: null };
    if (!d) return;
    if (d.kind === 'anchors' && d.moved) ed.store.commit('Move nodes');
    // Clicking a picked node again without dragging lets go of it.
    if (d.kind === 'anchors' && !d.moved && d.release) this.sel.delete(d.primary);
    if (d.kind === 'handle') ed.store.commit('Edit handle');
    if (d.kind === 'segment') { if (d.moved) ed.store.commit('Bend segment'); else this.sel.clear(); }
    if (d.kind === 'arc') {
      const n = ed.store.get(d.id) as { start?: number; end?: number } | undefined;
      // Start and end on the same angle: a whole ellipse again.
      if (n && n.start !== undefined && n.end !== undefined && Math.abs(n.start - n.end) < 0.01) ed.store.update(d.id, { start: undefined, end: undefined } as never);
      ed.store.commit('Arc');
    }
    if (d.kind === 'corner') { if (d.moved) ed.store.commit('Round corners'); else clickCorner(this.sel, this.anchorOf(d.w), d.shift); }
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
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel.size) { this.deleteSelected(); return true; }
    if (e.key === 'Escape') {
      if (this.drag) { s.revert(); this.drag = null; return true; }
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
      switch (K) {
        case 'c': this.editSelected('Make cusp', (d, l) => l.forEach((q) => { d[q.s].nodes[q.i].smooth = false; })); return true;
        case 's': this.editSelected('Make smooth', (d, l) => l.forEach((q) => smoothAlign(d[q.s].nodes[q.i], false))); return true;
        case 'y': this.editSelected('Make symmetric', (d, l) => l.forEach((q) => smoothAlign(d[q.s].nodes[q.i], true))); return true;
        case 'a': this.editSelected('Auto-smooth', (d, l) => l.forEach((q) => autoSmooth(d[q.s], q.i))); return true;
        case 'l': this.editSelected('Make lines', (d, l) => { for (const si of new Set(l.map((q) => q.s))) makeSegments(d[si], new Set(l.filter((q) => q.s === si).map((q) => q.i)), 'line'); }); return true;
        case 'u': this.editSelected('Make curves', (d, l) => { for (const si of new Set(l.map((q) => q.s))) makeSegments(d[si], new Set(l.filter((q) => q.s === si).map((q) => q.i)), 'curve'); }); return true;
        case 'j': {
          const ks = [...this.sel].map(parseKey);
          if (ks.length === 2) {
            for (const id of new Set(ks.map((k) => k.id))) this.ensurePath(id);
            if (joinEndpoints(s, [ks[0].id, ks[0].s, ks[0].i], [ks[1].id, ks[1].s, ks[1].i])) { this.sel.clear(); s.setSelection([ks[0].id]); s.commit('Join nodes'); }
          } else this.ed.status('Select two end nodes to join');
          return true;
        }
        case 'b': {
          const ks = [...this.sel].map(parseKey).sort((a, b) => b.i - a.i);
          for (const k of ks) { this.ensurePath(k.id); breakAt(s, k.id, k.s, k.i); }
          this.sel.clear();
          s.commit('Break path');
          return true;
        }
      }
    }
    if (e.key === 'Insert' || (e.key === '+' && !e.ctrlKey)) {
      // Insert a node in the middle of every segment between two selected nodes.
      this.editSelected('Insert nodes', (d, l) => {
        for (const si of new Set(l.map((q) => q.s))) {
          const idx = new Set(l.filter((q) => q.s === si).map((q) => q.i));
          const sp = d[si];
          for (let i = sp.nodes.length - (sp.closed ? 1 : 2); i >= 0; i--) {
            const j = (i + 1) % sp.nodes.length;
            if (idx.has(i) && idx.has(j)) splitSegment(sp, i, 0.5);
          }
        }
      });
      this.sel.clear();
      return true;
    }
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

  overlay(ctx: CanvasRenderingContext2D) {
    const k = this.ed.dpr, vp = this.ed.viewport;
    const D = (id: string, p: Vec) => { const q = this.toScreen(id, p); return { x: q.x * k, y: q.y * k }; };
    for (const id of this.ellipses()) {
      ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
      this.ed.renderer.outline(ctx, id, [vp.zoom * k, 0, 0, vp.zoom * k, vp.panX * k, vp.panY * k]); ctx.stroke();
      for (const which of ['start', 'end'] as const) offsetDiamond(ctx, D(id, this.arcPoint(id, which)), k * this.ed.cues.handleSize);
    }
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
        const r = 4 * k;
        ctx.fillStyle = selected ? COLORS.accent : '#fff';
        ctx.strokeStyle = COLORS.accent;
        ctx.beginPath();
        // Inkscape node shapes: diamond = cusp, square = smooth, circle = auto/symmetric
        if (a.smooth) ctx.rect(p.x - r * 0.85, p.y - r * 0.85, r * 1.7, r * 1.7);
        else { ctx.moveTo(p.x, p.y - r * 1.2); ctx.lineTo(p.x + r * 1.2, p.y); ctx.lineTo(p.x, p.y + r * 1.2); ctx.lineTo(p.x - r * 1.2, p.y); ctx.closePath(); }
        ctx.fill(); ctx.stroke();
      }));
    }
    const d = this.drag;
    const ws = this.widgets();
    drawWidgets(this.ed, ctx, ws, d?.kind === 'corner' && d.moved ? d.w : null, new Set(ws.filter((w) => this.sel.has(this.anchorOf(w))).map(cornerKey)));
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
