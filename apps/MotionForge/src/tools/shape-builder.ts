// The Shape Builder, working like VectorForge's (Inkscape's, with Illustrator's extras).
//
// The selected shapes are cut into every region where they overlap (and the areas they enclose); the originals are
// hidden and the rest of the composition fades while you build. Then:
//   • drag (or click) across pieces to include them: they merge into one piece and show blue; applying gives the
//     included pieces the build's fill (← / → step it through the project swatches; "From shapes" keeps the look of
//     the shape the drag started on);
//   • Shift (or the Remove mode button) switches between including and removing the pieces a drag touches; "Straight
//     line" makes a drag touch what the line from its start crosses;
//   • untouched pieces show grayed out and see-through with dashed outlines. Applying builds only the included
//     pieces once there are any ("Keep untouched" builds the others too, each with its own look);
//   • Delete removes the piece under the pointer; Ctrl+Z / Ctrl+Shift+Z step back and forth inside the build;
//   • Enter, ✓ or switching to another tool applies; Esc cancels (a drag first, then the build).
// Lines and outlines without a fill, text, images and groups don't take part.
import * as booleans from '../engine/boolean';
import { setStatic, newLayer, P } from '../core/model/project';
import { css, hex2rgba } from '../core/color';
import { flatten } from '../core/geometry/path';
import { groupLayers } from '../core/groups';
import { commit } from '../core/history';
import { removeLayer, selectMany, setTool } from '../core/layer-ops';
import { evalLayer } from '../core/model/interp';
import { copyPaints } from '../core/model/paints';
import { $, clamp, deep, h, uid } from '../core/util';
import { solid } from '../demos/demos';
import { centerPath } from '../io/svg-import';
import { layerShape, layerWorld } from '../render/geometry';
import { S, layerById, selLayers } from '../state/app-state';
import { Prefs, savePrefs } from '../state/prefs';
import { pickColor } from '../ui/components/color-popup';
import { makeFloatDraggable } from '../ui/components/float-drag';
import { toast } from '../ui/components/toast';
import { icon } from '../ui/icons';
import { cssVar } from '../ui/theme';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';
import { jsEngine } from '../vforge/core/geometry/boolean';
import { Fit } from './curve-fit';

export interface BuilderOptions { mode: 'add' | 'remove'; straight: boolean; gap: number; keepOriginals: boolean; keepUntouched: boolean; group: boolean; canvasOpacity: number; cursorSwatches: boolean }
export const BUILDER_DEFAULTS: BuilderOptions = { mode: 'add', straight: false, gap: 0, keepOriginals: false, keepUntouched: false, group: false, canvasOpacity: 50, cursorSwatches: false };

type MP = booleans.MultiPolygon;
interface Box { x0: number; y0: number; x1: number; y1: number }
interface Piece { mp: MP; box: Box; src: string; merged: boolean; removed: boolean }
interface Task { remove: boolean; start: number[]; at: number[]; last: number[]; startPiece: number; touched: Set<number>; straight: boolean; moved: boolean; sx: number; sy: number }

/** Past these the cut is given up: pieces multiply with every overlapping shape. */
const MAX_PIECES = 400, MAX_MS = 2500;
const ringArea = (r: number[][]) => { let s = 0; for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; s += p[0] * q[1] - q[0] * p[1]; } return Math.abs(s / 2); };
const area = (mp: MP) => mp.reduce((a, poly) => a + poly.reduce((b, ring, i) => b + (i ? -1 : 1) * ringArea(ring), 0), 0);
const boxOf = (mp: MP): Box => {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const poly of mp) for (const q of poly[0] ?? []) { b.x0 = Math.min(b.x0, q[0]); b.y0 = Math.min(b.y0, q[1]); b.x1 = Math.max(b.x1, q[0]); b.y1 = Math.max(b.y1, q[1]); }
  return b;
};
function inside(p: number[], mp: MP) {
  let c = false;
  for (const poly of mp) for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
const cross = (a: number[], b: number[], c: number[]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const segmentsCross = (a: number[], b: number[], c: number[], d: number[]) => ((cross(c, d, a) > 0) !== (cross(c, d, b) > 0)) && ((cross(a, b, c) > 0) !== (cross(a, b, d) > 0));
/** Does the segment a→b touch the piece (an end inside, or crossing an edge)? */
function touches(a: number[], b: number[], pc: Piece) {
  const bx = pc.box;
  if (Math.max(a[0], b[0]) < bx.x0 || Math.min(a[0], b[0]) > bx.x1 || Math.max(a[1], b[1]) < bx.y0 || Math.min(a[1], b[1]) > bx.y1) return false;
  if (inside(a, pc.mp) || inside(b, pc.mp)) return true;
  for (const poly of pc.mp) for (const r of poly) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (segmentsCross(a, b, r[j], r[i])) return true;
  return false;
}

export const Builder = {
  st: null as null | { ids: string[]; pieces: Piece[] },
  bar: null as HTMLElement | null,
  undoStack: [] as Piece[][], redoStack: [] as Piece[][],
  task: null as Task | null,
  hover: -1,
  shift: false,
  /** The build's fill for included pieces (null: from the shapes). */
  fill: null as null | number[],
  get opts(): BuilderOptions { return { ...BUILDER_DEFAULTS, ...(Prefs.builder || {}) }; },
  setOpts(o: Partial<BuilderOptions>) { Prefs.builder = { ...this.opts, ...o }; savePrefs(); this.showBar(); View.request(); },
  /** Layers drawn as pieces while building (the viewport leaves them out of the composition). */
  get hidden(): Set<string> | null { return this.st ? new Set(this.st.ids) : null; },
  get changed() { return this.undoStack.length > 0; },
  regionOf(L: any): MP | null {
    const ev = evalLayer(L, S.t), M = layerWorld(L, S.t, ev), subs = layerShape(L, ev) || [];
    let reg: any = null;
    for (const f of flatten(subs.filter((s: any) => s.c))) {
      const ring = f.pts.map((q: number[]) => { const w = M.transformPoint(new DOMPoint(q[0], q[1])); return [w.x, w.y]; }); if (ring.length < 3) continue;
      const poly: MP = [[ring]]; reg = reg ? booleans.xor(reg, poly) : poly;
    }
    return reg;
  },
  /** Set by collect when it gave up: the shapes cross in too many places to cut apart in reasonable time. */
  tooMany: false,
  /** Cut the selection into pieces. */
  collect(ids: string[]): Piece[] | null {
    this.tooMany = false;
    const began = performance.now();
    const check = (n: number) => { if (n > MAX_PIECES || performance.now() - began > MAX_MS) { this.tooMany = true; throw new Error('too many pieces'); } };
    const order = ids.map(layerById).filter(Boolean).sort((a: any, b: any) => P.layers.indexOf(b) - P.layers.indexOf(a)); // bottom first
    let frags: { mp: MP; src: string; box: Box }[] = [];
    try {
      const shapes: MP[] = [];
      let covered: MP = [];
      for (const L of order) {
        const R = this.regionOf(L); if (!R || !R.length) continue;
        shapes.push(R);
        const rb = boxOf(R), next: { mp: MP; src: string; box: Box }[] = [];
        // Slivers are dropped as they appear, so they don't multiply with every further shape.
        const keep = (mp: MP, src: string) => { if (mp.length && area(mp) > 0.4) next.push({ mp, src, box: boxOf(mp) }); };
        for (const f of frags) {
          // Pieces away from this shape stay as they are.
          if (f.box.x1 < rb.x0 || f.box.x0 > rb.x1 || f.box.y1 < rb.y0 || f.box.y0 > rb.y1) { next.push(f); continue; }
          keep(booleans.intersection(f.mp, R), L.id); keep(booleans.difference(f.mp, R), f.src);
          check(next.length);
        }
        keep(covered.length ? booleans.difference(R, covered) : R, L.id);
        covered = covered.length ? booleans.union(covered, R) : R;
        frags = next;
        check(frags.length);
      }
      // The areas the shapes enclose (holes between them), with small gaps closed first.
      if (shapes.length) {
        const g = Math.max(0, this.opts.gap);
        let union: MP = booleans.union(shapes[0], ...shapes.slice(1)), closed = union;
        if (g > 0) {
          const rings = union.flatMap((poly) => poly.map((r) => r.slice(0, -1).map(([x, y]) => ({ x, y }))));
          const off = jsEngine.offset(jsEngine.offset(rings, 1, g / 2), 1, -g / 2);
          closed = off.reduce((m: MP, r) => booleans.xor(m, [[r.map((q) => [q.x, q.y])]]), [] as MP);
        }
        for (const poly of closed) for (const hole of poly.slice(1)) {
          let reg: MP = [[hole]];
          reg = booleans.difference(reg, union);
          for (const part of reg) if (area([part]) > Math.max(0.5, g)) frags.push({ mp: [part], src: this.nearest(part[0][0], order), box: boxOf([part]) });
        }
      }
    } catch (e) { if (!this.tooMany) console.error(e); return null; }
    const pieces: Piece[] = [];
    for (const f of frags) for (const poly of f.mp) { const mp = [poly]; if (area(mp) > 0.4) pieces.push({ mp, box: boxOf(mp), src: f.src, merged: false, removed: false }); }
    return pieces;
  },
  /** The shape nearest to a point (an enclosed area takes the look of what surrounds it). */
  nearest(p: number[], order: any[]) {
    let best = order[order.length - 1].id, bd = Infinity;
    for (const L of order) for (const poly of this.regionOf(L) ?? []) for (const q of poly[0]) { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = L.id; } }
    return best;
  },
  start() {
    const Ls = selLayers().filter((l: any) => l.type === 'path' || l.type === 'shape');
    if (!Ls.length) { toast('Select the shapes to build with first (Shift+click for more than one), then use the Shape builder'); setTool('select'); return false; }
    const ids = Ls.map((l: any) => l.id), pieces = this.collect(ids);
    if (!pieces || !pieces.length) { toast(pieces ? 'The selection has no closed shapes to build with' : this.tooMany ? 'These shapes cross in too many places for the Shape builder: select fewer of them' : 'Could not split these shapes', 3000); setTool('select'); return false; }
    this.st = { ids, pieces };
    this.undoStack = []; this.redoStack = []; this.task = null; this.hover = -1;
    this.listen(true);
    this.showBar(); View.request(); return true;
  },
  /** Read the selection again after an option that changes the pieces (only before anything was built). */
  rebuild() {
    if (!this.st || this.changed) return false;
    const pieces = this.collect(this.st.ids); if (pieces) this.st.pieces = pieces; View.request(); return true;
  },
  onKeys: null as null | ((e: KeyboardEvent) => void),
  listen(on: boolean) {
    if (this.onKeys) { removeEventListener('keydown', this.onKeys, true); removeEventListener('keyup', this.onKeys, true); this.onKeys = null; }
    if (!on) return;
    this.onKeys = (e) => { if (e.shiftKey !== this.shift) { this.shift = e.shiftKey; View.request(); } };
    addEventListener('keydown', this.onKeys, true); addEventListener('keyup', this.onKeys, true);
  },
  pieceAt(c: number[], removed = false) {
    const B = this.st; if (!B) return -1;
    for (let i = B.pieces.length - 1; i >= 0; i--) { const pc = B.pieces[i], b = pc.box; if (pc.removed === removed && c[0] >= b.x0 && c[0] <= b.x1 && c[1] >= b.y0 && c[1] <= b.y1 && inside(c, pc.mp)) return i; }
    return -1;
  },
  removing(shift: boolean) { return (this.opts.mode === 'remove') !== shift; },

  // ───── gestures ─────
  down(e: any, p: any) {
    if (!this.st || e.button) return;
    const start = this.pieceAt(p.c);
    this.task = { remove: this.removing(e.shiftKey), start: p.c, at: p.c, last: p.c, startPiece: start, touched: new Set(start >= 0 ? [start] : []), straight: this.opts.straight, moved: false, sx: p.sx, sy: p.sy };
    View.request();
  },
  move(e: any, p: any, dragging: boolean) {
    const B = this.st; if (!B) return;
    this.shift = e.shiftKey;
    this.hover = this.pieceAt(p.c);
    const t = this.task;
    if (t && dragging) {
      t.at = p.c;
      if (Math.hypot(p.sx - t.sx, p.sy - t.sy) > 3) t.moved = true;
      if (t.straight) t.touched = new Set(B.pieces.map((pc, k) => (!pc.removed && touches(t.start, t.at, pc) ? k : -1)).filter((k) => k >= 0));
      else {
        // Along the pointer's path, so fast moves don't skip pieces.
        B.pieces.forEach((pc, k) => { if (!pc.removed && !t.touched.has(k) && touches(t.last, t.at, pc)) t.touched.add(k); });
        t.last = t.at;
      }
    }
    View.request();
  },
  up() {
    const B = this.st, t = this.task; this.task = null;
    if (!B || !t) return;
    let touched = [...t.touched].filter((k) => k >= 0 && k < B.pieces.length);
    if (!touched.length) {
      // A click where a piece was removed brings it back.
      const r = !t.moved ? this.pieceAt(t.at, true) : -1;
      if (r >= 0) { this.snapshot(); const next = B.pieces.slice(); next[r] = { ...next[r], removed: false }; B.pieces = next; this.after(); }
      View.request(); return;
    }
    this.snapshot();
    const next = B.pieces.slice();
    if (t.remove) {
      for (const k of touched) next[k] = { ...next[k], removed: true };
      B.pieces = next;
    } else {
      // Merge (a click keeps one piece as it is).
      const list = touched.map((k) => next[k]);
      let mp = list[0].mp;
      try { if (list.length > 1) mp = booleans.union(list[0].mp, ...list.slice(1).map((x) => x.mp)); } catch (e) { console.error(e); }
      const look = t.startPiece >= 0 && touched.includes(t.startPiece) ? next[t.startPiece] : list[list.length - 1];
      const merged: Piece = { mp, box: boxOf(mp), src: look.src, merged: true, removed: false };
      const set = new Set(touched), top = Math.max(...touched);
      const keep = next.filter((_, k) => !set.has(k));
      keep.splice(Math.min(keep.length, top - touched.filter((k) => k < top).length), 0, merged);
      B.pieces = keep;
    }
    this.after();
  },
  snapshot() { if (!this.st) return; this.undoStack.push(this.st.pieces); this.redoStack = []; },
  after() { if (View.mouse) this.hover = this.pieceAt(View.mouse.c); this.showBar(); View.request(); },
  undo() { if (!this.st) return false; const prev = this.undoStack.pop(); if (prev) { this.redoStack.push(this.st.pieces); this.st.pieces = prev; this.after(); } else toast('Nothing to undo in this build (Esc cancels it)'); return true; },
  redo() { if (!this.st) return false; const nx = this.redoStack.pop(); if (nx) { this.undoStack.push(this.st.pieces); this.st.pieces = nx; this.after(); } return true; },
  key(e: KeyboardEvent): boolean {
    if (!this.st) return false;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && (k === 'z' || k === 'y')) { if (k === 'y' || e.shiftKey) this.redo(); else this.undo(); return true; }
    if (e.key === 'Enter') { if (this.task) this.up(); else this.apply(); return true; }
    if (e.key === 'Escape') { if (this.task) { this.task = null; View.request(); } else this.cancel(); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !mod) {
      if (this.hover >= 0) { this.snapshot(); const next = this.st.pieces.slice(); next[this.hover] = { ...next[this.hover], removed: true }; this.st.pieces = next; this.after(); }
      return true;
    }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !mod && !e.shiftKey && !e.altKey) { this.stepSwatch(e.key === 'ArrowRight' ? 1 : -1); return true; }
    return false;
  },
  swatches(): number[][] { return (P.swatches || []).map((s: string) => hex2rgba(s)); },
  swatchIndex() { const list = this.swatches(); return this.fill ? list.findIndex((c) => css(c) === css(this.fill)) : -1; },
  stepSwatch(dir: 1 | -1) {
    const list = this.swatches();
    if (!list.length) return toast('Add project swatches in the color picker to step through them here');
    let i = this.swatchIndex();
    i = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
    this.fill = list[i]; this.showBar(); View.request();
  },

  // ───── drawing ─────
  paintCss(id: string) { const L = layerById(id); const p = L ? evalLayer(L, S.t).fill : null; return p && p.type === 'solid' ? p.color : p && p.stops ? p.stops[Math.floor(p.stops.length / 2)][1] : [154, 154, 154, 1]; },
  path2d(mp: MP) { const out = new Path2D(); for (const poly of mp) for (const ring of poly) { ring.forEach((q, i) => { const s = View.c2s(q[0], q[1]); i ? out.lineTo(s[0], s[1]) : out.moveTo(s[0], s[1]); }); out.closePath(); } return out; },
  draw(x: CanvasRenderingContext2D) {
    const B = this.st; if (!B) return;
    const acc = cssVar('accent') || '#7b61ff', t = this.task, removingNow = t ? t.remove : this.removing(this.shift);
    const touched = t ? t.touched : new Set(this.hover >= 0 ? [this.hover] : []);
    x.save();
    // Untouched pieces show grayed out and see-through; included ones blue; removed ones not at all.
    const paths = B.pieces.map((pc) => (pc.removed ? null : this.path2d(pc.mp)));
    B.pieces.forEach((pc, i) => {
      const p = paths[i]; if (!p) return;
      if (pc.merged) x.fillStyle = 'rgba(45,140,235,.55)';
      else { const c = this.paintCss(pc.src), g = Math.round(110 + ((0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]) / 255) * 100); x.fillStyle = `rgba(${g},${g},${g},.5)`; }
      x.fill(p, 'evenodd');
    });
    B.pieces.forEach((pc, i) => {
      const p = paths[i]; if (!p) return;
      const picked = !!t && touched.has(i), hot = !t && touched.has(i);
      if (picked) { x.fillStyle = removingNow ? 'rgba(255,79,94,.7)' : 'rgba(45,140,235,.72)'; x.fill(p, 'evenodd'); }
      else if (hot) { x.fillStyle = removingNow ? 'rgba(255,79,94,.35)' : 'rgba(45,140,235,.35)'; x.fill(p, 'evenodd'); }
      const color = pc.merged && !picked && !hot ? '#2d8ceb' : picked || hot ? (removingNow ? '#ff4f5e' : '#2d8ceb') : 'rgba(235,235,235,.9)';
      x.setLineDash([]); x.strokeStyle = 'rgba(0,0,0,.45)'; x.lineWidth = picked || hot ? 2.5 : 2; x.stroke(p);
      x.setLineDash(pc.merged ? [6, 3] : [4, 3]); x.strokeStyle = color; x.lineWidth = picked || hot ? 1.5 : 1; x.stroke(p);
    });
    x.setLineDash([]);
    if (t?.straight) { const a = View.c2s(t.start[0], t.start[1]), b = View.c2s(t.at[0], t.at[1]); x.strokeStyle = t.remove ? '#ff4f5e' : acc; x.lineWidth = 1.5; x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); }
    // The build's fill and its neighbors by the pointer.
    if (this.opts.cursorSwatches && View.mouse && !t) {
      const list = this.swatches(), i = this.swatchIndex();
      const chips = list.length ? [list[(i < 0 ? list.length - 1 : i - 1 + list.length) % list.length], this.fill, list[(i < 0 ? 0 : i + 1) % list.length]] : [this.fill];
      const sz = 14, gap = 3, x0 = View.mouse.sx - (chips.length * sz + (chips.length - 1) * gap) / 2, y0 = View.mouse.sy - 30;
      chips.forEach((c, j) => {
        const px = x0 + j * (sz + gap), mid = chips.length === 3 ? j === 1 : true;
        x.fillStyle = c ? css(c) : '#9a9a9a'; x.fillRect(px, y0, sz, sz);
        x.strokeStyle = mid ? '#fff' : 'rgba(0,0,0,.6)'; x.lineWidth = mid ? 2 : 1; x.strokeRect(px, y0, sz, sz);
      });
    }
    x.restore();
  },

  // ───── finishing ─────
  /** Make the pieces (Enter, ✓, or leaving the tool). */
  apply(leaving = false) {
    const B = this.st; if (!B) return;
    const o = this.opts, originals = B.ids.map(layerById).filter(Boolean);
    if (!originals.length) { this.end(); return; }
    const topIdx = Math.min(...originals.map((l: any) => P.layers.indexOf(l)));
    // Once something was included, only the included pieces are built; a build that only removed keeps the rest.
    const leaveOut = !o.keepUntouched && B.pieces.some((p) => p.merged && !p.removed);
    const made: any[] = []; let leftOut = 0;
    for (const pc of B.pieces) {
      if (pc.removed) continue;
      if (leaveOut && !pc.merged) { leftOut++; continue; }
      const subs: any[] = []; for (const poly of pc.mp) for (const ring of poly) { const sub = Fit.ring(ring.slice(0, -1), 0.35, 35); if (sub) subs.push(sub); }
      if (!subs.length) continue;
      const top = layerById(pc.src) ?? originals[0];
      const L = newLayer('path', { name: (top ? top.name : 'Shape') + ' piece' });
      const c = centerPath(subs); setStatic(L, 'path', subs); setStatic(L, 'position', [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100]);
      if (top) {
        // The piece takes the shape's look as it is at this moment: every fill, stroke and stroke setting.
        const ev = evalLayer(top, S.t); copyPaints(top, L, () => uid('k'));
        for (const n of Object.keys(L.props)) if (/^(fill|stroke|strokeWidth|dashOffset)\d*$/.test(n)) setStatic(L, n, deep(ev[n]));
        for (const n of Object.keys(L.props)) delete L.props[n].k;
        setStatic(L, 'opacity', ev.opacity);
      }
      if (pc.merged && this.fill) setStatic(L, 'fill', { ...solid('#ffffff'), color: this.fill.slice() });
      made.push(L);
    }
    const left = B.ids.slice();
    this.end();
    if (!o.keepOriginals) for (const id of left) removeLayer(id);
    P.layers.splice(clamp(o.keepOriginals ? topIdx : topIdx, 0, P.layers.length), 0, ...made);
    if (!leaving) S.tool = 'select';
    if (o.group && made.length > 1) { const G = groupLayers(made, { name: 'Built shape' }); if (G) selectMany([G.id], false); }
    else if (made.length) selectMany(made.map((l) => l.id), false);
    commit('Shape builder'); UI.refreshAll();
    toast(`Shape builder: ${made.length} shape${made.length === 1 ? '' : 's'} built${leftOut ? ` · ${leftOut} untouched left out (“Keep untouched” keeps them)` : ''}`);
  },
  /** Leaving the tool applies what was built. */
  leave() { if (this.changed) this.apply(true); else this.end(); },
  end() { this.st = null; this.task = null; this.undoStack = []; this.redoStack = []; this.hover = -1; this.listen(false); if (this.bar) this.bar.remove(); this.bar = null; View.request(); },
  cancel() { this.end(); setTool('select'); },
  showBar() {
    if (this.bar) this.bar.remove();
    if (!this.st) return;
    const o = this.opts;
    const toggle = (label: string, key: keyof BuilderOptions, title: string, after?: () => void) => h('button', { class: 'btn sm' + (o[key] ? ' on' : ''), title, onclick: () => { this.setOpts({ [key]: !this.opts[key] }); after?.(); } }, label);
    const mode = (m: 'add' | 'remove', label: string, ic: string) => h('button', { class: 'btn sm' + (o.mode === m ? ' on' : ''), title: `${label}: what a plain drag does (Shift does the other)`, onclick: () => this.setOpts({ mode: m }) }, h('span', { html: icon(ic, 12) }), label);
    const gap = h('input', { type: 'number', min: 0, max: 100, step: 1, value: o.gap, style: 'width:52px', title: this.changed ? 'The gap can only change before anything is built' : 'Close gaps up to this many px when finding the areas the shapes enclose', disabled: this.changed });
    gap.onchange = () => { this.setOpts({ gap: Math.max(0, Number(gap.value) || 0) }); this.rebuild(); };
    const swatch = h('button', { class: 'btn sm', title: 'The fill included pieces get · ← → step through the project swatches · right-click: from the shapes', onclick: () => { const start = this.fill ?? this.paintCss(this.st!.ids[0]); pickColor(start.slice(), (c: number[]) => { this.fill = c.slice(); View.request(); }, () => this.showBar()); } },
      this.fill ? h('span', { style: `display:inline-block;width:12px;height:12px;border-radius:2px;background:${css(this.fill)}` }) : 'From shapes');
    swatch.oncontextmenu = (e: Event) => { e.preventDefault(); this.fill = null; this.showBar(); View.request(); };
    this.bar = h('div', { id: 'builderbar', class: 'floatbar' },
      h('span', { class: 'nlab grip', title: 'Drag over pieces to merge · Shift: remove · Del removes the piece under the pointer · Ctrl+Z steps back · Enter applies · Esc cancels' }, '⋮⋮ Shape builder'),
      mode('add', 'Add', 'plus'), mode('remove', 'Remove', 'minus'), h('span', { class: 'nsep' }),
      h('span', { class: 'unit' }, 'Fill'), swatch,
      toggle('Straight line', 'straight', 'A drag touches what the straight line from its start crosses'),
      h('span', { class: 'unit' }, 'Gap'), gap,
      toggle('Keep originals', 'keepOriginals', 'Keep the selected shapes; the built ones go on top'),
      toggle('Keep untouched', 'keepUntouched', 'Also build the pieces you never touched'),
      toggle('Group', 'group', 'Put the built shapes into one group'),
      toggle('Chips', 'cursorSwatches', 'Show the fill and its neighbor swatches above the pointer'),
      h('span', { class: 'nsep' }),
      h('button', { class: 'btn sm', title: 'Cancel (Esc)', onclick: () => this.cancel() }, 'Cancel'),
      h('button', { class: 'btn sm primary', title: 'Apply (Enter)', onclick: () => this.apply() }, '✓ Apply'));
    $('#viewport').append(this.bar); makeFloatDraggable(this.bar, 'builderBarPos');
  },
};
