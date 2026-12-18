// The Select tool's transforms on the canvas: VectorForge's (its core/tools/select-tool.ts), on MotionForge's layers.
//  • an upright box around what is drawn, with Inkscape's arrows pushed a little outside it
//  • drag a corner or side arrow to scale: Ctrl keeps the proportions, Shift scales from the center, Alt doesn't snap
//  • click a selected layer again for the rotate and skew arrows: corners turn, sides (and the edges themselves) skew,
//    ◎ is the rotation center; click again for the scale arrows. Just outside a corner always turns
//  • Ctrl: 15° steps. Esc puts everything back
// Every gesture works out where the layers should be in the composition and writes that as Position, Rotation, Skew and
// Scale (or Size, for shapes that have one), so keyframes and Auto-key take them like any other change.
import { setValue } from '../anim/keyframes';
import { BOX_SHAPES } from '@forge/motion/core/geometry/live-shapes';
import { commit } from '../core/history';
import { evalLayer } from '@forge/motion/core/model/interp';
import { deep, fmtNum } from '@forge/motion/core/util';
import { decompose, layerWorld, parentWorld } from '@forge/motion/render/geometry';
import { S, selLayer, selLayers, topSelLayers } from '../state/app-state';
import { Prefs } from '../state/prefs';
import { Tools } from '../tools/canvas-tools';
import { cssVar } from '../ui/theme';
import { UI } from '../ui/ui';
import { doubleArrow, resizeCursor, rotateCursor, rotateHandle, rotationCenter, skewHandle } from './handles';
import { boxIn, join, type Rect } from './layer-box';
import { Snap } from './snap';
import { View } from './viewport';

type V2 = [number, number];
/** `m`: the frame's own axes (upright, or turned with the one selected layer); `b`: its box along those axes. */
interface Frame { m: DOMMatrix; b: Rect; single: any | null; pivot: V2 }
interface Item { L: any; ev: any; W0: DOMMatrix; inv: DOMMatrix; used: Set<string>; flip: 1 | -1 }
export type BoxHit = { kind: 'handle' | 'skew'; u: number; v: number } | { kind: 'rotate' } | { kind: 'pivot' };

const HANDLES: V2[] = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]];
const D = 180 / Math.PI, OUT = 9;
const at = (m: DOMMatrix, x: number, y: number): V2 => { const q = m.transformPoint(new DOMPoint(x, y)); return [q.x, q.y]; };
const r2 = (v: number) => Math.round(v * 100) / 100;
/** Shapes that keep a Size: stretching one changes that, so its stroke and corners stay as they are. */
const sized = (L: any) => L.type === 'shape' && (L.kind === 'rect' || L.kind === 'ellipse' || !!BOX_SHAPES[L.kind]);
const editable = () => topSelLayers().filter((L) => !L.locked);

/** What a transform of the selection starts from. */
export function transformItems(): Item[] {
  return editable().map((L) => {
    const ev = evalLayer(L, S.t), PM = parentWorld(L, S.t);
    return { L, ev: deep(ev), W0: layerWorld(L, S.t, ev), inv: PM.inverse(), used: new Set<string>(), flip: PM.a * PM.d - PM.b * PM.c < 0 ? -1 : 1 };
  });
}
/** Write a property when it differs from where the gesture began (once written, it keeps following the gesture). */
function put(it: Item, name: string, v: any) {
  const was = it.ev[name] ?? 0, same = Array.isArray(v) ? v.every((x, i) => Math.abs(x - was[i]) < 0.006) : Math.abs(v - was) < 0.006;
  if (same && !it.used.has(name)) return;
  it.used.add(name); setValue(it.L, name, v);
}
/** Put a layer where the composition matrix `W` says. `turn`: how far this gesture turned it (so full turns count). */
function setWorld(it: Item, W: DOMMatrix, turn = 0, scale0 = it.ev.scale) {
  const d = decompose(it.inv.multiply(W), it.ev.anchor, { rotation: it.ev.rotation + turn * it.flip, scale: scale0 });
  put(it, 'position', d.position.map(r2)); put(it, 'rotation', r2(d.rotation)); put(it, 'scale', d.scale.map(r2)); put(it, 'skew', Math.max(-89, Math.min(89, r2(d.skew))));
}
/** Apply a composition-space matrix to the layers, from where they were when the items were taken. */
export function applyTransform(items: Item[], M: DOMMatrix, turn = 0) {
  for (const it of items) {
    const W = M.multiply(it.W0), w = it.W0, e = 1e-6 * Math.hypot(w.a, w.b, w.c, w.d);
    // A stretch along the shape's own sides goes into its Size.
    const straight = Math.abs(w.b) < e && Math.abs(w.c) < e, across = Math.abs(w.a) < e && Math.abs(w.d) < e;
    if (sized(it.L) && (straight || across) && Math.abs(M.b) < 1e-9 && Math.abs(M.c) < 1e-9) {
      const fx = straight ? M.a : M.d, fy = straight ? M.d : M.a, size = [it.ev.size[0] * Math.abs(fx), it.ev.size[1] * Math.abs(fy)].map((v) => Math.max(0.5, Math.round(v * 10) / 10));
      put(it, 'size', size);
      // The layer itself only moves (and mirrors, when the box is pulled through itself).
      setWorld(it, W.multiply(new DOMMatrix([1 / Math.abs(fx || 1), 0, 0, 1 / Math.abs(fy || 1), 0, 0])), turn);
      continue;
    }
    setWorld(it, W, turn);
  }
}

export const Box = {
  /** Scale arrows, or the rotate and skew arrows. A click on what is selected switches; a new selection starts over. */
  rotateFor: '',
  key() { return selLayers().map((l) => l.id).join(','); },
  get rotating() { return S.tool === 'select' && !!this.rotateFor && this.rotateFor === this.key(); },
  toggle() { this.rotateFor = this.rotating ? '' : this.key(); },
  /** The rotation center of several layers, when it was moved (one layer turns around its anchor). */
  center: null as null | { key: string; p: V2 },

  frame(): Frame | null {
    const Ls = editable().length ? topSelLayers() : selLayers(); if (!Ls.length) return null;
    const one = selLayers().length === 1 ? selLayer() : null;
    let m = new DOMMatrix();
    if (one && Prefs.boxTurns) { const w = layerWorld(one, S.t); m = new DOMMatrix().rotateSelf(Math.atan2(w.b, w.a) * D); }
    const inv = m.inverse(), bs = Ls.map((L) => boxIn(L, inv)).filter(Boolean) as Rect[]; if (!bs.length) return null;
    const b = join(bs);
    if (one) { const ev = evalLayer(one, S.t); return { m, b, single: one, pivot: at(layerWorld(one, S.t, ev), ev.anchor[0], ev.anchor[1]) }; }
    return { m, b, single: null, pivot: this.center?.key === this.key() ? this.center.p : at(m, b.x + b.w / 2, b.y + b.h / 2) };
  },
  point(f: Frame, u: number, v: number): V2 { return at(f.m, f.b.x + f.b.w * u, f.b.y + f.b.h * v); },
  screen(f: Frame, u: number, v: number) { const p = this.point(f, u, v); return View.c2s(p[0], p[1]); },
  /** Where an arrow sits: the box's point pushed a little outward. */
  handle(f: Frame, u: number, v: number): V2 {
    const p = this.screen(f, u, v), c = this.screen(f, 0.5, 0.5), dx = p[0] - c[0], dy = p[1] - c[1];
    // (A side's arrow goes straight out from it, a corner's along the diagonal.)
    const l = Math.hypot(dx, dy); if (l > 1e-6) return [p[0] + (dx / l) * OUT, p[1] + (dy / l) * OUT];
    const a = Math.atan2(f.m.b, f.m.a), x = Math.sign(u - 0.5), y = Math.sign(v - 0.5), k = Math.hypot(x, y) || 1;
    return [p[0] + ((x * Math.cos(a) - y * Math.sin(a)) / k) * OUT, p[1] + ((x * Math.sin(a) + y * Math.cos(a)) / k) * OUT];
  },
  tiny(f: Frame) { const a = this.screen(f, 0, 0), b = this.screen(f, 1, 1); return Math.hypot(a[0] - b[0], a[1] - b[1]) < 16; },
  inside(f: Frame, c: number[]) { const q = at(f.m.inverse(), c[0], c[1]); return q[0] >= f.b.x && q[0] <= f.b.x + f.b.w && q[1] >= f.b.y && q[1] <= f.b.y + f.b.h; },

  hit(p: { sx: number; sy: number; c: number[] }): BoxHit | null {
    const f = this.frame(); if (!f || !editable().length) return null;
    const rot = this.rotating;
    if (rot) { const s = View.c2s(f.pivot[0], f.pivot[1]); if (Math.hypot(s[0] - p.sx, s[1] - p.sy) <= 9) return { kind: 'pivot' }; }
    const tiny = this.tiny(f);
    for (const [u, v] of HANDLES) {
      const side = u === 0.5 || v === 0.5; if (tiny && side) continue;
      const h = this.handle(f, u, v);
      if (Math.abs(h[0] - p.sx) <= 8 && Math.abs(h[1] - p.sy) <= 8) return !rot ? { kind: 'handle', u, v } : side ? { kind: 'skew', u, v } : { kind: 'rotate' };
    }
    if (rot) {
      // Skew from anywhere along a side, not too close to the corners.
      for (const [u0, v0, u1, v1, hu, hv] of [[0, 0, 1, 0, 0.5, 0], [1, 0, 1, 1, 1, 0.5], [0, 1, 1, 1, 0.5, 1], [0, 0, 0, 1, 0, 0.5]]) {
        const a = this.screen(f, u0, v0), b = this.screen(f, u1, v1), len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 30) continue;
        const t = ((p.sx - a[0]) * (b[0] - a[0]) + (p.sy - a[1]) * (b[1] - a[1])) / (len * len), d = Math.abs((p.sx - a[0]) * (b[1] - a[1]) - (p.sy - a[1]) * (b[0] - a[0])) / len;
        if (t > 12 / len && t < 1 - 12 / len && d <= 5) return { kind: 'skew', u: hu, v: hv };
      }
    }
    for (const [u, v] of HANDLES) {
      if (u === 0.5 || v === 0.5) continue;
      const c = this.screen(f, u, v), d = Math.hypot(c[0] - p.sx, c[1] - p.sy);
      if (d > 17 && d <= 32 && !this.inside(f, p.c)) return { kind: 'rotate' };
    }
    return null;
  },
  cursor(h: BoxHit, p: { sx: number; sy: number }): string {
    const f = this.frame(); if (!f || h.kind === 'pivot') return 'move';
    if (h.kind === 'rotate') { const c = View.c2s(f.pivot[0], f.pivot[1]); return rotateCursor(Math.atan2(p.sy - c[1], p.sx - c[0]) * D + 135); }
    const { u, v } = h as { u: number; v: number };
    const a = h.kind === 'handle' ? this.screen(f, 0.5, 0.5) : this.screen(f, u === 0.5 ? 0 : u, v === 0.5 ? 0 : v), b = h.kind === 'handle' ? this.screen(f, u, v) : this.screen(f, u === 0.5 ? 1 : u, v === 0.5 ? 1 : v);
    return resizeCursor(Math.atan2(b[1] - a[1], b[0] - a[0]) * D);
  },

  /** Start a gesture on a handle: the drag the viewport keeps. */
  start(h: BoxHit, e: PointerEvent, p: any) {
    const f = this.frame()!;
    if (h.kind === 'pivot' && f.single) { Tools.anchor.start(f.single, e, p); return; }
    View.drag = { type: 'xbox', h, f, items: transformItems(), c0: p.c, last: Math.atan2(p.c[1] - f.pivot[1], p.c[0] - f.pivot[0]), turn: 0, moved: false };
  },
  move(e: PointerEvent, p: any, G: any) {
    const h = G.h as BoxHit, f = G.f as Frame, ctrl = e.ctrlKey || e.metaKey;
    if (!G.moved && Math.hypot(p.c[0] - G.c0[0], p.c[1] - G.c0[1]) * S.zoom < 2) return;
    G.moved = true;
    if (h.kind === 'pivot') {
      const box = [0, 0.5, 1].flatMap((u) => [0, 0.5, 1].map((v) => this.point(f, u, v)));
      let q: number[] = p.c;
      if (Snap.active(e)) { const near = box.map((b) => ({ b, d: Math.hypot(b[0] - q[0], b[1] - q[1]) })).sort((a, b) => a.d - b.d)[0]; q = near.d < 9 / S.zoom ? near.b : Snap.point(p.c, e); }
      this.center = { key: this.key(), p: [q[0], q[1]] }; View.request(); return;
    }
    if (h.kind === 'rotate') {
      const a = Math.atan2(p.c[1] - f.pivot[1], p.c[0] - f.pivot[0]); let d = a - G.last;
      if (d > Math.PI) d -= 2 * Math.PI; else if (d < -Math.PI) d += 2 * Math.PI;
      G.last = a; G.turn += d * D;
      let turn = G.turn; const one = f.single ? G.items[0] : null;
      // Ctrl: the layer's own angle lands on 15° steps (several layers: the amount does).
      if (ctrl) turn = one ? (Math.round((one.ev.rotation + turn * one.flip) / 15) * 15 - one.ev.rotation) * one.flip : Math.round(turn / 15) * 15;
      if (one) { one.used.add('rotation'); setValue(one.L, 'rotation', r2(one.ev.rotation + turn * one.flip)); }
      else applyTransform(G.items, new DOMMatrix().translateSelf(f.pivot[0], f.pivot[1]).rotateSelf(turn).translateSelf(-f.pivot[0], -f.pivot[1]), turn);
      const shown = one ? one.ev.rotation + turn * one.flip : turn, n = Math.trunc(shown / 360);
      G.tip = () => `${fmtNum(shown, 1)}°${n ? ` (${n}× ${shown - n * 360 >= 0 ? '+' : '−'}${fmtNum(Math.abs(shown - n * 360), 1)}°)` : ''}`;
      UI.live(); return;
    }
    const inv = f.m.inverse(), { b } = f, wrap = (M: DOMMatrix) => f.m.multiply(M).multiply(inv);
    if (h.kind === 'skew') {
      const q = at(inv, p.c[0], p.c[1]), q0 = at(inv, G.c0[0], G.c0[1]), across = h.u === 0.5;
      // The dragged side moves and the one across from it stays (Shift: both sides, around the middle).
      const mid = across ? b.y + b.h / 2 : b.x + b.w / 2, hold = e.shiftKey ? mid : across ? b.y + b.h * (1 - h.v) : b.x + b.w * (1 - h.u), arm = (across ? b.y + b.h * h.v : b.x + b.w * h.u) - hold;
      let k = Math.abs(arm) > 1e-9 ? (across ? q[0] - q0[0] : q[1] - q0[1]) / arm : 0;
      if (ctrl) k = Math.tan((Math.round((Math.atan(k) * D) / 15) * 15) / D);
      k = Math.max(-57, Math.min(57, k));
      applyTransform(G.items, wrap(across ? new DOMMatrix([1, 0, k, 1, -k * hold, 0]) : new DOMMatrix([1, k, 0, 1, 0, -k * hold])));
      G.tip = () => `Skew ${fmtNum(Math.atan(k) * D, 1)}°`;
      UI.live(); return;
    }
    const { u, v } = h as { u: number; v: number }, au = e.shiftKey ? 0.5 : 1 - u, av = e.shiftKey ? 0.5 : 1 - v;
    const A = [b.x + b.w * au, b.y + b.h * av], H = [b.x + b.w * u, b.y + b.h * v];
    // (The arrow sits outside the box: what is dragged is the box's own point, by as much as the pointer moves.)
    const h0 = at(f.m, H[0], H[1]), pc = Snap.point([p.c[0] - G.c0[0] + h0[0], p.c[1] - G.c0[1] + h0[1]], e, { skip: new Set(G.items.map((it) => it.L.id)) }), q = at(inv, pc[0], pc[1]);
    let fx = u === 0.5 ? 1 : (q[0] - A[0]) / (H[0] - A[0] || 1e-9), fy = v === 0.5 ? 1 : (q[1] - A[1]) / (H[1] - A[1] || 1e-9);
    if (ctrl) {
      if (u === 0.5) fx = Math.abs(fy); else if (v === 0.5) fy = Math.abs(fx);
      else { const m = Math.max(Math.abs(fx), Math.abs(fy)); fx = m * (Math.sign(fx) || 1); fy = m * (Math.sign(fy) || 1); }
    }
    const least = (x: number, side: number) => { const m = Math.max(1e-4, 0.5 / Math.max(1, side)); return Math.abs(x) < m ? m * (Math.sign(x) || 1) : x; };
    fx = least(fx, b.w); fy = least(fy, b.h);
    applyTransform(G.items, wrap(new DOMMatrix([fx, 0, 0, fy, A[0] * (1 - fx), A[1] * (1 - fy)])));
    G.tip = () => `${fmtNum(Math.abs(b.w * fx), 1)} × ${fmtNum(Math.abs(b.h * fy), 1)}`;
    UI.live();
  },
  up(G: any) {
    if (!G.moved || G.h.kind === 'pivot') return;
    commit(G.h.kind === 'handle' ? 'Scale' : G.h.kind === 'skew' ? 'Skew' : 'Rotate');
    UI.refreshProps();
  },

  /** The selected layers' boxes, the arrows and the size. */
  draw(x: CanvasRenderingContext2D) {
    const f = this.frame(); if (!f) return;
    // Each selected layer's own box, dashed in white and blue so it shows on anything (VectorForge's).
    const dashed = (pts: number[][]) => {
      const path = () => { x.beginPath(); pts.forEach((q, i) => (i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]))); x.closePath(); x.stroke(); };
      x.lineWidth = 1; x.setLineDash([]); x.strokeStyle = '#fff'; path(); x.strokeStyle = '#2a2aff'; x.setLineDash([4, 4]); path(); x.setLineDash([]);
    };
    const half = (q: number[]) => [Math.round(q[0]) + 0.5, Math.round(q[1]) + 0.5], upright = Math.abs(f.m.b) < 1e-9;
    const corners = (b: Rect, m?: DOMMatrix) => [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map((q) => { const w = m ? at(m, q[0], q[1]) : q, s = View.c2s(w[0], w[1]); return upright ? half(s) : s; });
    x.save();
    if (f.single) dashed(corners(f.b, f.m)); else for (const L of selLayers()) { const b = boxIn(L); if (b) dashed(corners(b)); }
    const busy = !!View.drag, rot = this.rotating;
    if (S.tool === 'select' && editable().length && !busy) {
      const tiny = this.tiny(f), c = this.screen(f, 0.5, 0.5);
      for (const [u, v] of HANDLES) {
        const side = u === 0.5 || v === 0.5; if (tiny && side) continue;
        const h = this.handle(f, u, v), a = this.screen(f, u === 0.5 ? 0 : u, v === 0.5 ? 0 : v), b = this.screen(f, u === 0.5 ? 1 : u, v === 0.5 ? 1 : v);
        const along = side ? Math.atan2(b[1] - a[1], b[0] - a[0]) : 0, out = Math.atan2(h[1] - c[1], h[0] - c[0]), p = { x: h[0], y: h[1] };
        if (!rot) doubleArrow(x, p, side ? along + Math.PI / 2 : out, 1); else if (side) skewHandle(x, p, along, 1); else rotateHandle(x, p, out, 1);
      }
    }
    if (S.tool === 'select') {
      if (rot) { const s = View.c2s(f.pivot[0], f.pivot[1]); rotationCenter(x, { x: s[0], y: s[1] }, 1); }
      if (!busy) {
        const low = corners(f.b, f.m), y = Math.max(...low.map((q) => q[1])), mid = low.reduce((s, q) => s + q[0], 0) / 4;
        Snap.pill(x, mid, y + 26, `${fmtNum(f.b.w, 1)} × ${fmtNum(f.b.h, 1)}`, cssVar('accent') || '#7b61ff');
      }
    }
    x.restore();
  },
};
