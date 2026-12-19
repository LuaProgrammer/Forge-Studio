import { held, toolKey } from '../bindings';
import type { Rect, Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import { allArtboards, artboardAt, artboardById, artworkOn, addArtboard, deleteArtboard, duplicateArtboard, setArtboardRect, PAGE, type AB } from '../artboards';
import { doubleArrow, label, resizeCursor } from './draw';
import { rectFrom } from './select-tool';

type Drag =
  | { kind: 'new'; start: Vec; r: Rect | null }
  | { kind: 'move'; id: string; start: Vec; r0: Rect; art: string[]; moved: boolean; copy: boolean }
  | { kind: 'size'; id: string; u: number; v: number; r0: Rect };

const HANDLES: [number, number][] = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];

/**
 * Artboard tool (Illustrator's, Shift+O): drag on empty canvas for a new artboard, click one to pick it, drag it to
 * move it (with what's on it; Alt+drag moves a copy), drag its handles to resize it (Shift keeps proportions, Ctrl
 * from the center). Delete removes the picked artboard, Ctrl+D duplicates it, Esc goes back to the Selection tool.
 * Edges snap to other artboards and objects. Its name, X / Y / W / H, New, Duplicate and Delete are in the tool
 * controls bar.
 */
export class ArtboardTool implements Tool {
  id = 'artboard' as const;
  cursor = 'crosshair';
  hint = 'Drag on empty canvas: new artboard · Click: pick · Drag: move with its artwork (Alt: copy) · Handles: resize (Shift: proportions, Ctrl: from center) · Del: delete · Ctrl+D: duplicate';
  /** The picked artboard. */
  picked: string = PAGE;
  /** Move the artwork that is on an artboard with it. */
  moveArt = true;
  private drag: Drag | null = null;
  constructor(private ed: Editor) {}
  busy() { return !!this.drag; }
  activate() { this.ed.requestRender(); }

  private pickedBox(): AB | null { return artboardById(this.ed.store.doc, this.picked) ?? allArtboards(this.ed.store.doc)[0] ?? null; }
  private handleAt(screen: Vec) {
    const a = this.pickedBox(); if (!a) return null;
    const vp = this.ed.viewport;
    for (const [u, v] of HANDLES) { const p = vp.toScreen({ x: a.x + a.w * u, y: a.y + a.h * v }); if (Math.abs(p.x - screen.x) <= 7 && Math.abs(p.y - screen.y) <= 7) return { u, v }; }
    return null;
  }
  /** An artboard's name label above its top-left corner (click it to pick, drag it to move). */
  private labelAt(screen: Vec): AB | null {
    const vp = this.ed.viewport;
    for (const a of [...allArtboards(this.ed.store.doc)].reverse()) { const p = vp.toScreen({ x: a.x, y: a.y }); if (screen.x >= p.x && screen.x <= p.x + 140 && screen.y >= p.y - 18 && screen.y <= p.y) return a; }
    return null;
  }
  private changed() { this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); }

  down(e: PointerInfo) {
    const ed = this.ed, s = ed.store;
    const hnd = this.handleAt(e.screen);
    if (hnd) { const a = this.pickedBox()!; this.drag = { kind: 'size', id: a.id, u: hnd.u, v: hnd.v, r0: { x: a.x, y: a.y, w: a.w, h: a.h } }; ed.snapper.prepare([`__ab:${a.id}`], ed.viewport.visibleWorld()); return; }
    const a = this.labelAt(e.screen) ?? artboardAt(s.doc, e.world);
    if (a) {
      this.picked = a.id; this.changed();
      ed.snapper.prepare([...artworkOn(s, a), `__ab:${a.id}`], ed.viewport.visibleWorld());
      this.drag = { kind: 'move', id: a.id, start: e.world, r0: { x: a.x, y: a.y, w: a.w, h: a.h }, art: this.moveArt ? artworkOn(s, a) : [], moved: false, copy: held('artboard.copy', e) };
      return;
    }
    ed.snapper.prepare([], ed.viewport.visibleWorld());
    this.drag = { kind: 'new', start: ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free).p, r: null };
  }

  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, s = ed.store, d = this.drag;
    if (!dragging || !d) {
      const h = this.handleAt(e.screen);
      if (h) { const a = this.pickedBox()!, c = ed.viewport.toScreen({ x: a.x + a.w / 2, y: a.y + a.h / 2 }), p = ed.viewport.toScreen({ x: a.x + a.w * h.u, y: a.y + a.h * h.v }); ed.setCursor(resizeCursor((Math.atan2(p.y - c.y, p.x - c.x) * 180) / Math.PI)); }
      else ed.setCursor(this.labelAt(e.screen) || artboardAt(s.doc, e.world) ? 'move' : 'crosshair');
      return;
    }
    if (d.kind === 'new') {
      const p = ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free).p;
      d.r = rectFrom(d.start, p);
      ed.status(`New artboard ${Math.round(d.r.w)} × ${Math.round(d.r.h)}`);
      ed.requestRender();
      return;
    }
    if (d.kind === 'move') {
      let dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) * ed.viewport.zoom < 3) return;
      if (!d.moved && d.copy) {
        // Alt+drag: the copy moves, the original stays.
        const nb = duplicateArtboard(s, d.id, { x: d.r0.x, y: d.r0.y });
        if (nb) { d.id = nb.id; this.picked = nb.id; d.art = this.moveArt ? artworkOn(s, nb).filter((x) => !d.art.includes(x)) : []; }
      }
      d.moved = true;
      if (held('artboard.keep', e)) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const sn = ed.snapper.snapRect({ ...d.r0, x: d.r0.x + dx, y: d.r0.y + dy }, ed.viewport.zoom, !!e.free && !d.copy);
      dx += sn.dx; dy += sn.dy;
      ed.overlay.lines = sn.lines;
      const cur = artboardById(s.doc, d.id)!;
      const shift = setArtboardRect(s, d.id, { x: d.r0.x + dx, y: d.r0.y + dy, w: cur.w, h: cur.h }, this.moveArt, d.art);
      if (shift.x || shift.y) this.followPage(shift, d);
      ed.status(`Artboard X ${Math.round(d.r0.x + dx)} · Y ${Math.round(d.r0.y + dy)}`);
      return;
    }
    // Resize from a handle.
    const center = held('artboard.center', e);
    const r0 = d.r0, ox = center ? r0.x + r0.w / 2 : r0.x + r0.w * (1 - d.u), oy = center ? r0.y + r0.h / 2 : r0.y + r0.h * (1 - d.v);
    const p = ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free).p;
    let x0 = r0.x, x1 = r0.x + r0.w, y0 = r0.y, y1 = r0.y + r0.h;
    if (d.u !== 0.5) { const fx = p.x; if (center) { const hw = Math.abs(fx - ox); x0 = ox - hw; x1 = ox + hw; } else if (d.u === 1) { x0 = Math.min(ox, fx); x1 = Math.max(ox, fx); } else { x0 = Math.min(fx, ox); x1 = Math.max(fx, ox); } }
    if (d.v !== 0.5) { const fy = p.y; if (center) { const hh = Math.abs(fy - oy); y0 = oy - hh; y1 = oy + hh; } else { y0 = Math.min(fy, oy); y1 = Math.max(fy, oy); } }
    if (held('artboard.keep', e) && d.u !== 0.5 && d.v !== 0.5) {
      const k = Math.max((x1 - x0) / r0.w, (y1 - y0) / r0.h);
      const w = r0.w * k, h = r0.h * k;
      if (center) { x0 = ox - w / 2; x1 = ox + w / 2; y0 = oy - h / 2; y1 = oy + h / 2; }
      else { x0 = d.u === 1 ? ox : ox - w; x1 = x0 + w; y0 = d.v === 1 ? oy : oy - h; y1 = y0 + h; }
    }
    ed.overlay.lines = [];
    const shift = setArtboardRect(s, d.id, { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) }, false);
    if (shift.x || shift.y) this.followPage(shift, d);
    ed.status(`Artboard ${Math.round(x1 - x0)} × ${Math.round(y1 - y0)}`);
  }

  /** The page moved by moving the world the other way: the view and the drag follow so nothing jumps. */
  private followPage(shift: Vec, d: Drag) {
    const vp = this.ed.viewport;
    vp.panX += shift.x * vp.zoom; vp.panY += shift.y * vp.zoom;
    if (d.kind === 'move') { d.start = { x: d.start.x - shift.x, y: d.start.y - shift.y }; d.r0 = { ...d.r0, x: d.r0.x - shift.x, y: d.r0.y - shift.y }; }
    if (d.kind === 'size') d.r0 = { ...d.r0, x: d.r0.x - shift.x, y: d.r0.y - shift.y };
    if (d.kind !== 'new') this.ed.snapper.prepare([...(d.kind === 'move' ? d.art : []), `__ab:${d.id}`], vp.visibleWorld());
    this.ed.store.emit('view');
  }

  up() {
    const ed = this.ed, s = ed.store, d = this.drag;
    this.drag = null;
    ed.overlay = { lines: [], distances: [], marquee: null };
    if (!d) return;
    if (d.kind === 'new') {
      if (d.r && d.r.w * ed.viewport.zoom > 4 && d.r.h * ed.viewport.zoom > 4) {
        const first = !!s.doc.noPage, at = { x: Math.round(d.r.x * 100) / 100, y: Math.round(d.r.y * 100) / 100 };
        const a = addArtboard(s, d.r); this.picked = a.id;
        // The first one after all were deleted becomes the page (the world moved): the view follows so nothing jumps.
        if (first) this.followPage(at, d);
        s.commit('New artboard');
      }
    } else if (d.kind === 'move') { if (d.moved) s.commit(d.copy ? 'Duplicate artboard' : 'Move artboard'); }
    else s.commit('Resize artboard');
    this.changed();
  }

  dblclick(e: PointerInfo) {
    // Double-click empty space: back to the Selection tool (like every other tool).
    if (!artboardAt(this.ed.store.doc, e.world) && !this.labelAt(e.screen)) this.ed.setTool('select');
  }

  key(e: KeyboardEvent): boolean {
    const s = this.ed.store;
    if (e.key === 'Escape') { if (this.drag) { s.revert(); this.drag = null; return true; } this.ed.setTool('select'); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') { this.remove(); return true; }
    if (toolKey('artboard.duplicate', e)) { this.duplicate(); return true; }
    return false;
  }
  remove() {
    const s = this.ed.store;
    // Deleting the page makes the next artboard the page: the world moves, the view follows.
    const next = this.picked === PAGE && !s.doc.noPage ? s.doc.artboards?.[0] : undefined;
    if (!deleteArtboard(s, this.picked)) { this.ed.status('There is no artboard to delete'); return; }
    if (next) { const vp = this.ed.viewport; vp.panX += next.x * vp.zoom; vp.panY += next.y * vp.zoom; s.emit('view'); }
    this.picked = allArtboards(s.doc)[0]?.id ?? PAGE; s.commit('Delete artboard'); this.changed();
  }
  duplicate() {
    const s = this.ed.store, nb = duplicateArtboard(s, this.picked);
    if (nb) { this.picked = nb.id; s.commit('Duplicate artboard'); this.changed(); }
  }
  /** A new artboard the size of the picked one, beside the others. */
  addNew() {
    const s = this.ed.store, all = allArtboards(s.doc);
    const a = this.pickedBox() ?? { x: 0, y: 0, w: s.doc.width, h: s.doc.height };
    const gap = Math.max(20, Math.round(Math.min(a.w, a.h) * 0.1));
    const x = all.length ? Math.max(...all.map((b) => b.x + b.w)) + gap : a.x;
    const nb = addArtboard(s, { x, y: a.y, w: a.w, h: a.h });
    this.picked = nb.id; s.commit('New artboard'); this.changed();
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const ed = this.ed, vp = ed.viewport, k = ed.dpr, d = this.drag;
    if (d?.kind === 'new' && d.r) {
      const p = vp.toScreen(d.r);
      ctx.setLineDash([5 * k, 4 * k]); ctx.strokeStyle = '#4c8dff'; ctx.lineWidth = k;
      ctx.strokeRect(p.x * k + 0.5, p.y * k + 0.5, d.r.w * vp.zoom * k, d.r.h * vp.zoom * k); ctx.setLineDash([]);
      label(ctx, `${Math.round(d.r.w)} × ${Math.round(d.r.h)}`, { x: (p.x + (d.r.w * vp.zoom) / 2) * k, y: (p.y + d.r.h * vp.zoom + 14) * k }, k, '#4c8dff');
    }
    const a = this.pickedBox();
    if (!a) return;
    const p = vp.toScreen(a);
    ctx.strokeStyle = '#4c8dff'; ctx.lineWidth = 2 * k;
    ctx.strokeRect(p.x * k, p.y * k, a.w * vp.zoom * k, a.h * vp.zoom * k);
    if (d?.kind !== 'move') {
      const c = { x: (p.x + (a.w * vp.zoom) / 2) * k, y: (p.y + (a.h * vp.zoom) / 2) * k };
      for (const [u, v] of HANDLES) {
        const q = { x: (p.x + a.w * vp.zoom * u) * k, y: (p.y + a.h * vp.zoom * v) * k };
        const side = u === 0.5 || v === 0.5;
        doubleArrow(ctx, q, side ? (u === 0.5 ? Math.PI / 2 : 0) : Math.atan2(q.y - c.y, q.x - c.x), k * ed.cues.handleSize, 15);
      }
    }
  }
}
