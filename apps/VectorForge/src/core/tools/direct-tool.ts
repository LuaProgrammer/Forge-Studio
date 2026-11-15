import { apply, applyVec, invert, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Anchor, PathData, PathNode } from '../model/types';
import { nodeGeometry } from '../geometry/compute';
import { autoSmooth, clonePath, nearestOnPath, retract, splitSegment } from '../geometry/path';
import { bakeNode } from '../commands';
import { COLORS } from './draw';
import { rectFrom } from './select-tool';

type Key = string; // `${nodeId}|${sub}|${index}`
const key = (id: string, s: number, i: number) => `${id}|${s}|${i}`;
const parse = (k: Key) => { const [id, s, i] = k.split('|'); return { id, s: +s, i: +i }; };

type Drag =
  | { kind: 'anchors'; start: Vec; orig: Map<string, PathData>; moved: boolean; primary: Key }
  | { kind: 'handle'; k: Key; which: 'in' | 'out'; orig: PathData }
  | { kind: 'marquee'; start: Vec; base: Set<Key> };

/** A — direct node editing of Bézier anchors and handles (shapes convert to paths on first edit). */
export class DirectTool implements Tool {
  id = 'direct' as const;
  cursor = 'default';
  hint = 'Drag anchors/handles · Shift: multi-select · Alt-drag handle: break symmetry · Dbl-click anchor: corner/smooth · Dbl-click segment: add node · Del: remove nodes';
  sel = new Set<Key>();
  private drag: Drag | null = null;

  constructor(private ed: Editor) {}

  activate() { this.sel.clear(); }
  busy() { return !!this.drag; }

  private targets(): string[] {
    const s = this.ed.store;
    return s.selection.filter((id) => { const t = s.get(id)?.type; return t === 'path' || t === 'rect' || t === 'ellipse'; });
  }

  private geom(id: string): PathData | null { return nodeGeometry(this.ed.store, id); }
  private toScreen(id: string, p: Vec): Vec { return this.ed.viewport.toScreen(apply(this.ed.store.worldMatrix(id), p)); }

  /** Ensure node is an editable path (converts rect/ellipse in place, same anchor order). */
  private ensurePath(id: string): PathNode {
    const s = this.ed.store;
    if (s.get(id)?.type !== 'path') bakeNode(s, id);
    return s.get<PathNode>(id)!;
  }

  private hitAnchor(screen: Vec): Key | null {
    for (const id of this.targets()) {
      const d = this.geom(id); if (!d) continue;
      for (let si = 0; si < d.length; si++) for (let i = d[si].nodes.length - 1; i >= 0; i--) {
        const p = this.toScreen(id, d[si].nodes[i]);
        if (Math.abs(p.x - screen.x) <= 6 && Math.abs(p.y - screen.y) <= 6) return key(id, si, i);
      }
    }
    return null;
  }

  private visibleHandles(): { k: Key; which: 'in' | 'out' }[] {
    const out: { k: Key; which: 'in' | 'out' }[] = [];
    const add = new Set<Key>();
    for (const k of this.sel) {
      const { id, s, i } = parse(k);
      const d = this.geom(id); if (!d || !d[s]) continue;
      const n = d[s].nodes.length;
      add.add(k);
      if (d[s].closed || i > 0) add.add(key(id, s, (i - 1 + n) % n));
      if (d[s].closed || i < n - 1) add.add(key(id, s, (i + 1) % n));
    }
    for (const k of add) {
      const { id, s, i } = parse(k);
      const a = this.geom(id)?.[s]?.nodes[i];
      if (!a) continue;
      if (a.ix !== a.x || a.iy !== a.y) out.push({ k, which: 'in' });
      if (a.ox !== a.x || a.oy !== a.y) out.push({ k, which: 'out' });
    }
    return out;
  }

  private hitHandle(screen: Vec) {
    for (const h of this.visibleHandles()) {
      const { id, s, i } = parse(h.k);
      const a = this.geom(id)![s].nodes[i];
      const p = this.toScreen(id, h.which === 'in' ? { x: a.ix, y: a.iy } : { x: a.ox, y: a.oy });
      if (Math.hypot(p.x - screen.x, p.y - screen.y) <= 6) return h;
    }
    return null;
  }

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const h = this.hitHandle(e.screen);
    if (h) {
      const { id } = parse(h.k);
      const p = this.ensurePath(id);
      this.drag = { kind: 'handle', k: h.k, which: h.which, orig: clonePath(p.d) };
      return;
    }
    const a = this.hitAnchor(e.screen);
    if (a) {
      if (e.shift) { if (this.sel.has(a)) this.sel.delete(a); else this.sel.add(a); }
      else if (!this.sel.has(a)) { this.sel.clear(); this.sel.add(a); }
      const ids = [...new Set([...this.sel].map((k) => parse(k).id))];
      const orig = new Map(ids.map((id) => [id, clonePath(this.ensurePath(id).d)]));
      ed.snapper.prepare(ids, ed.viewport.visibleWorld());
      this.drag = { kind: 'anchors', start: e.world, orig, moved: false, primary: a };
      ed.requestRender();
      return;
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
      ed.setCursor(this.hitAnchor(e.screen) || this.hitHandle(e.screen) ? 'pointer' : 'default');
      const hov = ed.hitLeaf(e.world);
      if (hov !== ed.hoverId) { ed.hoverId = hov; ed.requestRender(); }
      return;
    }
    if (d.kind === 'anchors') {
      let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) * ed.viewport.zoom < 2) return;
      d.moved = true;
      if (e.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      // Snap the primary anchor's world position.
      const pk = parse(d.primary);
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
          const q = parse(k); if (q.id !== id) continue;
          const a = nd[q.s]?.nodes[q.i]; if (!a) continue;
          a.x += dl.x; a.y += dl.y; a.ix += dl.x; a.iy += dl.y; a.ox += dl.x; a.oy += dl.y;
        }
        node.d = nd;
        s.changed(id);
      }
      return;
    }
    if (d.kind === 'handle') {
      const { id, s: si, i } = parse(d.k);
      const node = s.get<PathNode>(id)!;
      const nd = clonePath(d.orig);
      const a = nd[si].nodes[i];
      const q = apply(invert(s.worldMatrix(id)), ed.snapper.snapPoint(e.world, ed.viewport.zoom, true).p);
      if (d.which === 'in') { a.ix = q.x; a.iy = q.y; } else { a.ox = q.x; a.oy = q.y; }
      if (a.smooth && !e.alt) mirror(a, d.which);
      if (e.alt) a.smooth = false;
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
          if (w.x >= r.x && w.x <= r.x + r.w && w.y >= r.y && w.y <= r.y + r.h) this.sel.add(key(id, si, i));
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
    if (d.kind === 'handle') ed.store.commit('Edit handle');
    ed.requestRender();
  }

  dblclick(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const a = this.hitAnchor(e.screen);
    if (a) {
      const { id, s: si, i } = parse(a);
      const p = this.ensurePath(id);
      const nd = clonePath(p.d);
      const anc = nd[si].nodes[i];
      if (anc.smooth || anc.ix !== anc.x || anc.ox !== anc.x || anc.iy !== anc.y || anc.oy !== anc.y) retract(anc);
      else autoSmooth(nd[si], i);
      p.d = nd; s.changed(id); s.commit('Toggle node type');
      return;
    }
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
        this.sel = new Set([key(id, near.sub, near.seg + 1)]);
        s.commit('Add node');
        return;
      }
    }
    // Double-click elsewhere returns to the select tool.
    ed.setTool('select');
  }

  key(e: KeyboardEvent): boolean {
    const s = this.ed.store;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel.size) {
      const byNode = new Map<string, { s: number; i: number }[]>();
      for (const k of this.sel) { const q = parse(k); if (!byNode.has(q.id)) byNode.set(q.id, []); byNode.get(q.id)!.push(q); }
      for (const [id, list] of byNode) {
        const p = this.ensurePath(id);
        const nd = clonePath(p.d);
        list.sort((a, b) => b.i - a.i).forEach((q) => nd[q.s]?.nodes.splice(q.i, 1));
        p.d = nd.filter((sp) => sp.nodes.length >= 2);
        if (!p.d.length) s.remove(id); else s.changed(id);
      }
      this.sel.clear();
      s.commit('Delete nodes');
      return true;
    }
    if (e.key === 'Escape' || e.key === 'Enter') {
      if (this.drag) { s.revert(); this.drag = null; return true; }
      this.ed.setTool('select');
      return true;
    }
    if (e.key.toLowerCase() === 'a' && (e.ctrlKey || e.metaKey)) {
      for (const id of this.targets()) this.geom(id)?.forEach((sp, si) => sp.nodes.forEach((_, i) => this.sel.add(key(id, si, i))));
      this.ed.requestRender();
      return true;
    }
    if (e.key.startsWith('Arrow') && this.sel.size) {
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      const ids = new Set([...this.sel].map((k) => parse(k).id));
      for (const id of ids) {
        const p = this.ensurePath(id);
        const dl = applyVec(invert(s.worldMatrix(id)), { x: dx, y: dy });
        const nd = clonePath(p.d);
        for (const k of this.sel) { const q = parse(k); if (q.id !== id) continue; const a = nd[q.s].nodes[q.i]; a.x += dl.x; a.y += dl.y; a.ix += dl.x; a.iy += dl.y; a.ox += dl.x; a.oy += dl.y; }
        p.d = nd; s.changed(id);
      }
      s.commit('Nudge nodes');
      return true;
    }
    return false;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const k = this.ed.dpr;
    const D = (id: string, p: Vec) => { const q = this.toScreen(id, p); return { x: q.x * k, y: q.y * k }; };
    for (const id of this.targets()) {
      const g = this.geom(id); if (!g) continue;
      // Path outline
      ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
      this.ed.renderer.outline(ctx, id, [this.ed.viewport.zoom * k, 0, 0, this.ed.viewport.zoom * k, this.ed.viewport.panX * k, this.ed.viewport.panY * k]);
      ctx.stroke();
    }
    // Handles
    ctx.lineWidth = k;
    for (const h of this.visibleHandles()) {
      const { id, s, i } = parse(h.k);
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
        const selected = this.sel.has(key(id, si, i));
        const r = 4 * k;
        ctx.fillStyle = selected ? COLORS.accent : '#fff';
        ctx.strokeStyle = COLORS.accent;
        ctx.beginPath();
        if (a.smooth) ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        else ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
        ctx.fill(); ctx.stroke();
      }));
    }
  }
}

function mirror(a: Anchor, moved: 'in' | 'out') {
  const mx = moved === 'in' ? a.ix - a.x : a.ox - a.x, my = moved === 'in' ? a.iy - a.y : a.oy - a.y;
  const ml = Math.hypot(mx, my) || 1;
  const ox = moved === 'in' ? a.ox - a.x : a.ix - a.x, oy = moved === 'in' ? a.oy - a.y : a.iy - a.y;
  const ol = Math.hypot(ox, oy) || ml;
  const nx = a.x - (mx / ml) * ol, ny = a.y - (my / ml) * ol;
  if (moved === 'in') { a.ox = nx; a.oy = ny; } else { a.ix = nx; a.iy = ny; }
}
