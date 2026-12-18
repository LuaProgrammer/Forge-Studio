// The gradient tool, working like VectorForge's (and Inkscape's / Illustrator's): drag across a shape to set the
// gradient; drag the end handles, the stops (squares on a rail beside the line) or the line itself; double-click the
// line for a new stop, a stop for its color; drag a stop away or press Delete to remove it; the arrow keys nudge it.
// Shift+drag rubber-bands several handles and Shift+click adds one: they move together. Ends and stops snap.
import { easeAt } from '@forge/drawing/paint/gradops';
import { bar, ControlBar, type BarGroups } from '../ui/control-bar';
import { setValue } from '../anim/keyframes';
import { css, lerpColor } from '@forge/motion/core/color';
import { commit } from '../core/history';
import { selectLayer } from '../core/layer-ops';
import { evalLayer } from '@forge/motion/core/model/interp';
import { $, clamp, deep, h, lerp } from '@forge/motion/core/util';
import { gradPoints, layerBounds, layerWorld, srcBounds } from '@forge/motion/render/geometry';
import { hitLayer, hitTestLayer } from '../render/hit';
import { warpGradOn, warpMap, warpUnmap } from '@forge/motion/render/warp';
import { S, selLayer, selLayers } from '../state/app-state';
import { pickColor } from '../ui/components/color-popup';
import { dd } from '../ui/components/dropdown-field';
import { toast } from '../ui/components/toast';
import { icon } from '../ui/icons';
import { accentA } from '../ui/theme';
import { Props } from '../ui/properties/panel';
import { UI } from '../ui/ui';
import { Snap } from '../view/snap';
import { View } from '../view/viewport';

/** Stop squares sit on a rail this far beside the line, so the ones at the ends don't cover the end handles. */
const RAIL = 14;
const TYPES: [string, string][] = [['linear', 'Linear'], ['radial', 'Radial'], ['angular', 'Angular'], ['diamond', 'Diamond']];
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const isGrad = (p: any) => !!p && TYPES.some((t) => t[0] === p.type);
const ordered = (stops: any[]) => stops.map((st, i) => ({ st, i })).sort((a, b) => a.st[0] - b.st[0]);
/** The color of the gradient at t. */
function colorAt(stops: any[], t: number, smooth = 0) {
  const s = ordered(stops).map((o) => o.st);
  if (t <= s[0][0]) return s[0][1].slice();
  for (let i = 0; i < s.length - 1; i++) if (t <= s[i + 1][0]) return lerpColor(s[i][1], s[i + 1][1], easeAt((t - s[i][0]) / Math.max(1e-6, s[i + 1][0] - s[i][0]), smooth));
  return s[s.length - 1][1].slice();
}

export type StopAction = 'add' | 'remove' | 'left' | 'right' | 'distribute' | 'reverse' | 'harmonize';
/** VectorForge's stop actions on a stop list; returns the new list and the picked stop. */
export function stopAction(stops0: any[], sel: number, act: StopAction): { stops: any[]; sel: number } {
  const order = ordered(stops0), pos = Math.max(0, order.findIndex((o) => o.i === Math.min(sel, stops0.length - 1)));
  let stops = deep(stops0) as any[], next = sel;
  if (act === 'add') {
    // In the widest gap.
    let best = 0, gap = -1;
    for (let k = 0; k + 1 < order.length; k++) { const d = order[k + 1].st[0] - order[k].st[0]; if (d > gap) { gap = d; best = k; } }
    const a = order[best].st, b = order[Math.min(best + 1, order.length - 1)].st;
    stops.push([r3((a[0] + b[0]) / 2), lerpColor(a[1], b[1], 0.5)]); next = stops.length - 1;
  } else if (act === 'remove') {
    if (stops.length > 2) { stops.splice(Math.min(sel, stops.length - 1), 1); next = Math.max(0, Math.min(sel, stops.length) - 1); }
  } else if (act === 'left' || act === 'right') {
    // The picked color moves one place over; the places stay.
    const q = pos + (act === 'left' ? -1 : 1);
    if (q >= 0 && q < order.length) { const i = order[pos].i, j = order[q].i, c = stops[i][1]; stops[i][1] = stops[j][1]; stops[j][1] = c; next = j; }
  } else if (act === 'distribute') {
    stops = order.map((o, k) => [order.length > 1 ? r3(k / (order.length - 1)) : 0, o.st[1]]);
    next = Math.max(0, order.findIndex((o) => o.i === sel));
  } else if (act === 'reverse') {
    stops = stops.map((s) => [r3(1 - s[0]), s[1]]).reverse(); next = Math.max(0, stops.length - 1 - sel);
  } else if (act === 'harmonize') {
    // The in-between colors blended evenly from the first to the last.
    const a = order[0].st, b = order[order.length - 1].st, span = b[0] - a[0] || 1;
    stops = order.map((o) => [o.st[0], lerpColor(a[1], b[1], (o.st[0] - a[0]) / span)]);
    next = Math.max(0, order.findIndex((o) => o.i === sel));
  }
  return { stops, sel: next };
}

export const GradientTool = {
  which: 'fill' as 'fill' | 'stroke',
  /** The picked stop. */
  stop: 0,
  /** Handles picked with Shift: 'a' / 'b' the ends, 's<i>' stops. */
  picked: new Set<string>(),
  sig: '',
  isGrad,
  pickPaint(L: any): 'fill' | 'stroke' {
    const ev = evalLayer(L, S.t);
    if (this.which === 'stroke' && L.type !== 'image') return 'stroke';
    if (!isGrad(ev.fill) && isGrad(ev.stroke)) return 'stroke';
    return 'fill';
  },
  geo(L: any) {
    if (!L) return null;
    const ev = evalLayer(L, S.t), which = this.pickPaint(L), paint = ev[which]; if (!paint) return null;
    const wg = warpGradOn(L, ev, paint), b = wg ? srcBounds(L, ev) : layerBounds(L, ev), M = layerWorld(L, S.t, ev), T0 = View.T(M), WM = wg ? warpMap(b, ev.warp) : null;
    const T = wg ? (x: number, y: number) => (T0 as any)(...WM(x, y)) : T0, g = isGrad(paint) ? gradPoints(paint, b) : null;
    const sig = L.id + ':' + which;
    if (sig !== this.sig) { this.sig = sig; this.picked.clear(); this.stop = 0; }
    return { L, ev, which, paint, b, M, T, g, wg, s0: g && (T as any)(...g.p0), s1: g && (T as any)(...g.p1) };
  },
  /** A canvas point in the gradient's (layer) coordinates. */
  loc(L: any, c: number[]) { const ev = evalLayer(L, S.t), q = View.toLocal(L, c), paint = ev[this.pickPaint(L)]; if (!warpGradOn(L, ev, paint)) return q; return warpUnmap(srcBounds(L, ev), ev.warp, q[0], q[1]); },
  /** A gradient point on the canvas (composition coordinates). */
  world(L: any, q: number[]) { const ev = evalLayer(L, S.t), paint = ev[this.pickPaint(L)]; const w = warpGradOn(L, ev, paint) ? warpMap(srcBounds(L, ev), ev.warp)(q[0], q[1]) : q; const m = layerWorld(L, S.t, ev).transformPoint(new DOMPoint(w[0], w[1])); return [m.x, m.y]; },
  rail(G: any, t: number) {
    const dx = G.s1[0] - G.s0[0], dy = G.s1[1] - G.s0[1], L = Math.hypot(dx, dy) || 1;
    return [lerp(G.s0[0], G.s1[0], t) - (dy / L) * RAIL, lerp(G.s0[1], G.s1[1], t) + (dx / L) * RAIL];
  },
  proj(G: any, p: any) { const dx = G.s1[0] - G.s0[0], dy = G.s1[1] - G.s0[1], L2 = dx * dx + dy * dy || 1; return clamp(((p.sx - G.s0[0]) * dx + (p.sy - G.s0[1]) * dy) / L2, 0, 1); },
  /** Screen position of a handle. */
  handleAt(G: any, key: string): number[] {
    if (key === 'a') return G.s0;
    if (key === 'b') return G.s1;
    const t = G.paint.stops[Number(key.slice(1))]?.[0] ?? 0;
    return [lerp(G.s0[0], G.s1[0], t), lerp(G.s0[1], G.s1[1], t)];
  },
  allKeys(G: any) { return ['a', 'b', ...G.paint.stops.map((_: any, i: number) => 's' + i)]; },
  hit(G: any, p: any): { part: string; i?: number; t?: number; key?: string } | null {
    if (!G || !G.g) return null;
    const near = (s: number[], r: number) => Math.hypot(s[0] - p.sx, s[1] - p.sy) <= r;
    const stops = G.paint.stops;
    // The picked stop first (it is drawn on top).
    const order = stops.map((_: any, i: number) => i).sort((i: number, j: number) => (i === this.stop ? -1 : j === this.stop ? 1 : 0));
    for (const i of order) { const q = this.rail(G, stops[i][0]); if (Math.abs(q[0] - p.sx) <= 8 && Math.abs(q[1] - p.sy) <= 8) return { part: 'stop', i, key: 's' + i }; }
    if (near(G.s0, 8)) return { part: 'p0', key: 'a' };
    if (near(G.s1, 8)) return { part: 'p1', key: 'b' };
    const t = this.proj(G, p), q = [lerp(G.s0[0], G.s1[0], t), lerp(G.s0[1], G.s1[1], t)];
    if (t > 0 && t < 1 && near(q, 4.5)) return { part: 'line', t };
    return null;
  },
  cursor(p: any) {
    const h0 = this.hit(this.geo(selLayer()), p);
    return h0 ? (h0.part === 'line' ? 'move' : 'pointer') : 'crosshair';
  },
  write(L: any, which: string, paint: any) { setValue(L, which, paint); UI.live(); },
  /** Write p0 / p1 into a copy of the paint, keeping its angle readout in step. */
  withEnds(paint: any, p0: number[], p1: number[]) {
    const pt = deep(paint); pt.p0 = p0.slice(); pt.p1 = p1.slice();
    pt.angle = Math.round((Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180 / Math.PI + 90) * 10) / 10;
    return pt;
  },
  /** The layer's center and box edge midpoints (canvas coordinates), for the ends to land on. */
  extras(L: any) {
    const ev = evalLayer(L, S.t), b = layerBounds(L, ev), M = layerWorld(L, S.t, ev);
    return ([[0.5, 0.5, 'Object center'], [0, 0.5, 'Bounding box midpoint'], [1, 0.5, 'Bounding box midpoint'], [0.5, 0, 'Bounding box midpoint'], [0.5, 1, 'Bounding box midpoint']] as [number, number, string][])
      .map(([u, v, text]) => { const q = M.transformPoint(new DOMPoint(b.x + b.w * u, b.y + b.h * v)); return { p: { x: q.x, y: q.y }, text }; });
  },
  /** A dragged end: snapped (construction guides through the other end); Shift keeps 45°, Ctrl 15°. */
  snapEnd(e: any, p: any, L: any, from: number[] | null): number[] {
    let c = Snap.point(p.c, e, { handle: true, what: 'gradient', from, extra: this.extras(L) });
    const step = e.shiftKey ? Math.PI / 4 : e.ctrlKey || e.metaKey ? Math.PI / 12 : 0;
    if (step && from) {
      const dx = p.c[0] - from[0], dy = p.c[1] - from[1], a = Math.round(Math.atan2(dy, dx) / step) * step;
      const t = Math.max(0, (c[0] - from[0]) * Math.cos(a) + (c[1] - from[1]) * Math.sin(a));
      c = [from[0] + Math.cos(a) * t, from[1] + Math.sin(a) * t];
      Snap.clear();
    }
    return c;
  },
  down(e: any, p: any) {
    let L = selLayer();
    let G = L ? this.geo(L) : null;
    const h0 = this.hit(G, p), under = hitLayer(p.c, S.t, View.hitCtx);
    if (h0?.key) {
      if (h0.part === 'stop' && this.stop !== h0.i) { this.stop = h0.i!; this.refreshBar(); }
      if (e.shiftKey) { if (this.picked.has(h0.key)) this.picked.delete(h0.key); else this.picked.add(h0.key); View.request(); return; }
      if (this.picked.has(h0.key) && this.picked.size > 1) {
        View.drag = { tool: 'gradient', part: 'multi', L, which: G!.which, paint0: deep(G!.paint), pts: deep(G!.g), grab: h0.key, c0: p.c };
        return;
      }
      this.picked = new Set([h0.key]);
    } else if (e.shiftKey && !h0 && G?.g) {
      View.drag = { tool: 'gradient', part: 'marquee', L, x0: p.sx, y0: p.sy, r: null }; return;
    }
    if (!h0 && under && (!L || (under.id !== L.id && !hitTestLayer(L, p.c, S.t, View.hitCtx)))) {
      selectLayer(under.id); L = under; this.showBar(); G = this.geo(L);
      if (!G) return;
    }
    if (!L || !G) return toast('Select a shape or text layer first');
    if (L.type === 'image' || L.type === 'model' || L.type === 'null') return toast('Images, 3D models and groups have no fill to edit');
    if (h0) { View.drag = { tool: 'gradient', L, which: G.which, part: h0.part, i: h0.i, paint0: deep(G.paint), pts: deep(G.g), c0: p.c }; return; }
    // Drag out a new gradient line.
    this.picked.clear();
    const pt = deep(G.paint);
    if (!isGrad(pt)) { const c0 = pt.type === 'solid' || pt.type === 'vf' ? pt.color.slice() : [255, 255, 255, 1]; delete pt.vf; delete pt.f; pt.type = 'linear'; pt.stops = [[0, c0], [1, [0, 0, 0, 1]]]; }
    View.drag = { tool: 'gradient', L, which: G.which, part: 'new', paint0: pt, a: this.snapEnd(e, p, L, null) };
  },
  move(e: any, p: any, D: any) {
    if (D.part === 'marquee') { D.r = { x: Math.min(D.x0, p.sx), y: Math.min(D.y0, p.sy), w: Math.abs(p.sx - D.x0), h: Math.abs(p.sy - D.y0) }; View.request(); return; }
    if (!D.moved && D.c0 && Math.hypot(p.c[0] - D.c0[0], p.c[1] - D.c0[1]) * S.zoom < 2) return;
    const L = D.L;
    if (D.part === 'new') {
      const b = this.snapEnd(e, p, L, D.a);
      if (Math.hypot(b[0] - D.a[0], b[1] - D.a[1]) * S.zoom <= 3) return;
      D.moved = true;
      this.write(L, D.which, this.withEnds(D.paint0, this.loc(L, D.a), this.loc(L, b)));
      return;
    }
    D.moved = true;
    const W0 = this.world(L, D.pts.p0), W1 = this.world(L, D.pts.p1);
    if (D.part === 'p0' || D.part === 'p1') {
      const c = this.snapEnd(e, p, L, D.part === 'p0' ? W1 : W0), q = this.loc(L, c);
      let p0 = D.part === 'p0' ? q : D.pts.p0, p1 = D.part === 'p1' ? q : D.pts.p1;
      // Radial, angular and diamond gradients keep their size when the center moves (Alt+Shift not needed).
      if (D.part === 'p0' && D.paint0.type !== 'linear') p1 = [D.pts.p1[0] + q[0] - D.pts.p0[0], D.pts.p1[1] + q[1] - D.pts.p0[1]];
      this.write(L, D.which, this.withEnds(D.paint0, p0, p1));
    } else if (D.part === 'line' || D.part === 'multi') {
      let dx = p.c[0] - D.c0[0], dy = p.c[1] - D.c0[1];
      if (e.shiftKey && D.part === 'line') { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const keys: Set<string> = D.part === 'line' ? new Set(['a', 'b']) : this.picked;
      // The end that lands nearer a target snaps; the rest keep their distance.
      const grab = D.part === 'line' ? ['a', 'b'] : D.grab[0] === 's' ? [] : [D.grab];
      let best: { dx: number; dy: number; d: number } | null = null, ind: any = null;
      for (const k of grab) {
        const w = k === 'a' ? W0 : W1, at = [w[0] + dx, w[1] + dy];
        const c = Snap.point(at, e, { handle: true, what: 'gradient', extra: this.extras(L) }), d = Math.hypot(c[0] - at[0], c[1] - at[1]);
        if (Snap.ind?.hint && (!best || d < best.d)) { best = { dx: c[0] - at[0], dy: c[1] - at[1], d }; ind = Snap.ind; }
      }
      Snap.ind = ind; if (best) { dx += best.dx; dy += best.dy; }
      const p0 = keys.has('a') ? this.loc(L, [W0[0] + dx, W0[1] + dy]) : D.pts.p0, p1 = keys.has('b') ? this.loc(L, [W1[0] + dx, W1[1] + dy]) : D.pts.p1;
      const pt = this.withEnds(D.paint0, p0, p1);
      // Both ends moving carry the stops along; otherwise picked stops slide along the line.
      if (!(keys.has('a') && keys.has('b'))) {
        const vx = W1[0] - W0[0], vy = W1[1] - W0[1], dt = (dx * vx + dy * vy) / (vx * vx + vy * vy || 1);
        pt.stops.forEach((st: any, i: number) => { if (keys.has('s' + i)) st[0] = r3(clamp(D.paint0.stops[i][0] + dt, 0, 1)); });
      }
      this.write(L, D.which, pt);
    } else if (D.part === 'stop') {
      const G = this.geo(L)!;
      let t = this.proj(G, p);
      const dx = G.s1[0] - G.s0[0], dy = G.s1[1] - G.s0[1], len = Math.hypot(dx, dy) || 1;
      const off = Math.abs((p.sx - G.s0[0]) * dy - (p.sy - G.s0[1]) * dx) / len - RAIL;
      const pt = deep(D.paint0); pt.p0 = D.pts.p0; pt.p1 = D.pts.p1;
      Snap.clear();
      // Dragged well away from the line: the stop is removed.
      if (off > 48 && pt.stops.length > 2) { pt.stops.splice(D.i, 1); this.stop = Math.max(0, D.i - 1); this.picked.clear(); this.write(L, D.which, pt); D.removed = true; return; }
      D.removed = false;
      // Stops snap along the line: to the other stops, the quarters, and halfway between two neighbors.
      const st = Snap.settings();
      if (Snap.active(e) && st.stops && st.handles) {
        const others = D.paint0.stops.filter((_: any, j: number) => j !== D.i).map((s: any) => s[0]).sort((a: number, b: number) => a - b);
        const cands = [0, 0.25, 0.5, 0.75, 1].map((v) => ({ v, text: `${v * 100} %` }));
        for (const o of others) cands.push({ v: o, text: 'another stop' });
        const lo = [...others].reverse().find((o) => o <= t), hi = others.find((o) => o >= t);
        if (lo !== undefined && hi !== undefined && hi - lo > 1e-6) cands.push({ v: (lo + hi) / 2, text: 'halfway between stops' });
        let hit: any = null, bd = st.threshold / len;
        for (const c of cands) { const d = Math.abs(c.v - t); if (d <= bd) { bd = d; hit = c; } }
        if (hit) {
          t = hit.v;
          const w = this.world(L, [lerp(D.pts.p0[0], D.pts.p1[0], t), lerp(D.pts.p0[1], D.pts.p1[1], t)]);
          Snap.ind = { lines: [], distances: [], hint: { p: { x: w[0], y: w[1] }, text: `Gradient stop to ${hit.text}` } };
        }
      }
      pt.stops[D.i][0] = r3(t);
      this.write(L, D.which, pt);
    }
  },
  up(_e: any, _p: any, D: any) {
    if (D.part === 'marquee') {
      const r = D.r, G = this.geo(D.L);
      if (r && G?.g) for (const k of this.allKeys(G)) { const q = this.handleAt(G, k); if (q[0] >= r.x && q[0] <= r.x + r.w && q[1] >= r.y && q[1] <= r.y + r.h) this.picked.add(k); }
      const s = [...this.picked].find((k) => k[0] === 's'); if (s) this.stop = Number(s.slice(1));
      this.refreshBar(); View.request(); return;
    }
    if (!D.moved) { View.request(); return; }
    commit(D.part === 'stop' ? (D.removed ? 'Remove gradient stop' : 'Move gradient stop') : 'Gradient');
    Props.build(); this.refreshBar();
  },
  dbl(_e: any, p: any) {
    const L = selLayer(); if (!L) return; const G = this.geo(L), h0 = this.hit(G, p); if (!h0 || !G) return;
    if (h0.part === 'stop' || h0.part === 'p0' || h0.part === 'p1') {
      // An end's color is that of the stop nearest that end.
      const t = h0.part === 'p0' ? 0 : 1;
      const i = h0.part === 'stop' ? h0.i! : G.paint.stops.reduce((b: number, s: any, j: number) => (Math.abs(s[0] - t) < Math.abs(G.paint.stops[b][0] - t) ? j : b), 0);
      this.stop = i; this.pickStopColor(L, G.which, i); return;
    }
    if (h0.part === 'line') {
      const pt = deep(G.paint);
      pt.stops.push([r3(h0.t!), colorAt(pt.stops, h0.t!, pt.smooth)]);
      if (!pt.p0) { pt.p0 = G.g.p0; pt.p1 = G.g.p1; }
      this.stop = pt.stops.length - 1; this.picked = new Set(['s' + this.stop]);
      this.write(L, G.which, pt); commit('Add gradient stop'); Props.build(); this.refreshBar();
    }
  },
  pickStopColor(L: any, which: string, i: number) {
    const paint = evalLayer(L, S.t)[which];
    pickColor(paint.stops[i][1], (c: number[]) => { const pt = deep(evalLayer(L, S.t)[which]); if (!pt.stops[i]) return; pt.stops[i][1] = c; this.write(L, which, pt); }, () => commit('Gradient stop color'));
  },
  /** Run one of the stop actions on the selected layer's gradient. */
  act(a: StopAction) {
    const L = selLayer(), G = L && this.geo(L); if (!G || !isGrad(G.paint)) return toast('Drag across a shape to make a gradient first');
    const r = stopAction(G.paint.stops, this.stop, a);
    const pt = deep(G.paint); pt.stops = r.stops; this.stop = r.sel; this.picked.clear();
    this.write(L, G.which, pt);
    commit({ add: 'Add gradient stop', remove: 'Remove gradient stop', left: 'Move stop left', right: 'Move stop right', distribute: 'Distribute stops', reverse: 'Reverse gradient', harmonize: 'Harmonize stops' }[a]);
    Props.build(); View.request();
  },
  /** Delete removes the picked stops, the arrow keys nudge them 1 % (Shift 10 %). Returns true when used. */
  key(e: KeyboardEvent): boolean {
    const L = selLayer(), G = L && this.geo(L); if (!G || !G.g) return false;
    if (e.key === 'Escape' && this.picked.size) { this.picked.clear(); View.request(); return true; }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const a = arrows[e.key], del = e.key === 'Delete' || e.key === 'Backspace';
    if (!a && !del) return false;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const stops = G.paint.stops, picked = this.picked.size ? [...this.picked] : ['s' + Math.min(this.stop, stops.length - 1)];
    const ids = new Set(picked.filter((k) => k[0] === 's').map((k) => Number(k.slice(1))));
    if (del) {
      if (!this.picked.size) return false;
      const left = stops.filter((_: any, i: number) => !ids.has(i));
      if (!ids.size || left.length < 2) return true;
      const pt = deep(G.paint); pt.stops = deep(left); this.stop = 0; this.picked.clear();
      this.write(L, G.which, pt); commit('Remove gradient stops'); Props.build(); return true;
    }
    if (!this.picked.size) return false;
    const pt = deep(G.paint); if (!pt.p0) { pt.p0 = G.g.p0; pt.p1 = G.g.p1; }
    if (this.picked.has('a') || this.picked.has('b')) {
      // Ends move on the canvas by 1 px (Shift 10 px).
      const k = e.shiftKey ? 10 : 1;
      for (const key of ['a', 'b']) if (this.picked.has(key)) { const n = key === 'a' ? 'p0' : 'p1', w = this.world(L, pt[n]); pt[n] = this.loc(L, [w[0] + a[0] * k, w[1] + a[1] * k]); }
    } else {
      const step = (e.shiftKey ? 0.1 : 0.01) * (a[0] || a[1]);
      for (const i of ids) if (pt.stops[i]) pt.stops[i][0] = r3(clamp(pt.stops[i][0] + step, 0, 1));
    }
    this.write(L, G.which, pt); commit('Nudge gradient'); Props.build(); return true;
  },
  overlay(x: CanvasRenderingContext2D, acc: string) {
    const L = selLayer(); if (!L || selLayers().length > 1) return; const G = this.geo(L);
    // The bar follows the selection and the paint (its type and number of stops).
    ControlBar.refresh();
    if (!G || !G.g) return;
    const { s0, s1 } = G;
    x.save();
    if (G.paint.type !== 'linear') {
      const r = Math.hypot(s1[0] - s0[0], s1[1] - s0[1]); x.save(); x.strokeStyle = 'rgba(255,255,255,.6)'; x.setLineDash([4, 4]); x.beginPath();
      if (G.paint.type === 'diamond') { x.translate(s0[0], s0[1]); x.rotate(Math.atan2(s1[1] - s0[1], s1[0] - s0[0])); x.rect(-r, -r, 2 * r, 2 * r); } else x.arc(s0[0], s0[1], r, 0, 7);
      x.stroke(); x.restore();
    }
    x.lineWidth = 3; x.strokeStyle = 'rgba(0,0,0,.55)'; x.beginPath(); x.moveTo(s0[0], s0[1]); x.lineTo(s1[0], s1[1]); x.stroke();
    x.lineWidth = 1.2; x.strokeStyle = '#fff'; x.beginPath(); x.moveTo(s0[0], s0[1]); x.lineTo(s1[0], s1[1]); x.stroke();
    // End handles: a square at the start, a circle at the end (in the theme color when picked).
    const end = (q: number[], round: boolean, on: boolean) => {
      x.beginPath(); if (round) x.arc(q[0], q[1], 5.5, 0, 7); else x.rect(q[0] - 5, q[1] - 5, 10, 10);
      x.fillStyle = on ? acc : '#fff'; x.fill(); x.lineWidth = 1.5; x.strokeStyle = on ? '#fff' : acc; x.stroke();
    };
    end(s0, false, this.picked.has('a')); end(s1, true, this.picked.has('b'));
    // Stops: squares in their colors on the rail beside the line, with a tick to their spot.
    const order = G.paint.stops.map((_: any, i: number) => i).sort((i: number, j: number) => (i === this.stop ? 1 : j === this.stop ? -1 : 0));
    for (const i of order) {
      const st = G.paint.stops[i], q = this.rail(G, st[0]), on = this.picked.has('s' + i), sel = i === this.stop || on, r = sel ? 6.5 : 5.5;
      x.lineWidth = 1; x.strokeStyle = 'rgba(255,255,255,.8)'; x.beginPath(); x.moveTo(lerp(s0[0], s1[0], st[0]), lerp(s0[1], s1[1], st[0])); x.lineTo(q[0], q[1]); x.stroke();
      x.fillStyle = '#fff'; x.fillRect(q[0] - r, q[1] - r, 2 * r, 2 * r);
      x.fillStyle = css(st[1]); x.fillRect(q[0] - r + 1.5, q[1] - r + 1.5, 2 * r - 3, 2 * r - 3);
      x.lineWidth = sel ? 2 : 1; x.strokeStyle = sel ? acc : 'rgba(0,0,0,.6)'; x.strokeRect(q[0] - r - 0.5, q[1] - r - 0.5, 2 * r + 1, 2 * r + 1);
    }
    const D = View.drag;
    if (D?.tool === 'gradient' && D.part === 'marquee' && D.r) { x.fillStyle = accentA(0.12); x.strokeStyle = acc; x.lineWidth = 1; x.setLineDash([3, 3]); x.fillRect(D.r.x, D.r.y, D.r.w, D.r.h); x.strokeRect(D.r.x + 0.5, D.r.y + 0.5, D.r.w, D.r.h); }
    x.restore();
  },
  /** Rebuild the tool's controls in the control bar (the selection, paint or picked stop changed). */
  refreshBar() { ControlBar.rebuild(); },
  showBar() { ControlBar.rebuild(); },
  barSig() { const L = selLayer(), G = L && this.geo(L); return `${L?.id}:${G?.which}:${G?.paint?.type}:${G?.paint?.stops?.length}:${this.which}:${this.stop}`; },
  /** The control bar: which paint, the kind, and VectorForge's stop buttons. */
  bar(): BarGroups {
    const L = selLayer(), G = L && selLayers().length === 1 ? this.geo(L) : null, grad = !!G && isGrad(G.paint), n = grad ? G!.paint.stops.length : 0;
    if (!G) return [[bar.word('Drag across a shape to set a gradient')]];
    const which = dd([['fill', 'Fill'], ['stroke', 'Stroke']], G.which ?? this.which, (v: any) => { this.which = v; ControlBar.rebuild(); View.request(); }, { title: 'The paint the gradient tool edits', style: 'width:84px' });
    const type = dd([...(grad ? [] : [['', 'Solid']]), ...TYPES], grad ? G.paint.type : '', (v: string) => {
      const L2 = selLayer(), G2 = L2 && this.geo(L2); if (!v || !G2) return;
      const pt = deep(G2.paint);
      if (!isGrad(pt)) { const c = pt.type === 'solid' || pt.type === 'vf' ? pt.color.slice() : [255, 255, 255, 1]; delete pt.vf; delete pt.f; pt.stops = [[0, c], [1, [0, 0, 0, 1]]]; }
      pt.type = v; delete pt.p0; delete pt.p1;
      this.write(L2, G2.which, pt); commit('Gradient type'); Props.build(); ControlBar.rebuild(); View.request();
    }, { title: 'Gradient type', style: 'width:100px' });
    const btn = (ic: string, title: string, a: StopAction, off: boolean) => bar.act(ic, title, () => { this.act(a); ControlBar.rebuild(); }, { disabled: off });
    return [[which, type], [
      btn('plus', 'Add a stop in the widest gap', 'add', !grad),
      btn('minus', 'Remove the picked stop (Del)', 'remove', !grad || n <= 2),
      btn('stopLeft', 'Move the picked stop’s color one place left', 'left', !grad),
      btn('stopRight', 'Move the picked stop’s color one place right', 'right', !grad),
      btn('reverse', 'Reverse the gradient’s direction', 'reverse', !grad),
      btn('distH', 'Distribute: spread the stops evenly along the line', 'distribute', !grad || n < 3),
      btn('harmonize', 'Harmonize: blend the in-between stops’ colors evenly from the first to the last', 'harmonize', !grad || n < 3)],
      [bar.word('Drag across a shape · drag the line to move it', 'Double-click the line to add a stop, a stop for its color · drag a stop away to remove it · Shift+drag picks several handles · Alt: no snapping')]];
  },
  hideBar() { ControlBar.rebuild(); },
};
