// The graph editor (After Effects'): the selected layers' animated numbers as curves over time, in the timeline's place.
//  • Value: the property itself (X red, Y green). Speed: how fast it changes, per second.
//  • drag a keyframe to change its time and value (Shift: one direction only), drag its handles to shape the motion,
//    drag a box to select, the wheel moves the curves up and down and Alt + wheel zooms them, double-click a curve to add a keyframe, double-click a keyframe for the easing window.
// A handle is the same thing as the easing curve's: the easing of the part after the keyframe on its left.
import { bakeFlow } from '../../anim/flow';
import { animatedProps, forSelKeys, keyRef, toggleKeyAt } from '../../anim/keyframes';
import { cloneEase, isGraph } from '@forge/motion/core/easing';
import { commit } from '../../core/history';
import { evalPropBase, flowHandles, sortKeys } from '@forge/motion/core/model/interp';
import { P } from '@forge/motion/core/model/project';
import { PD } from '@forge/motion/core/model/schema';
import { clamp, fmtNum } from '@forge/motion/core/util';
import { EPS, S, fr, selLayers, snapT, tf } from '../../state/app-state';
import { Prefs, savePrefs } from '../../state/prefs';
import { keyMoveRange, mergeCollisions } from '../../anim/timing';
import { Menu } from '../components/menu';
import { EaseUI } from '../easing/ease-panel';
import { accentA, cssVar } from '../theme';
import { UI } from '../ui';
import { dragTip } from './drag-tip';
import { drawKey, keyShape } from './key-look';
import { Timeline } from './timeline';

interface Line { L: any; n: string; i: number; color: string; label: string; keys: any[] }
const XY = ['#ff7a70', '#7fdc7f'], SOLO = ['#6db8ff', '#ffc45e', '#c59bff', '#5fe0d0', '#ff9ad5', '#d8d86a'];
/** Room kept clear above and below the curves, and how near an edge a drag makes the graph follow. */
const PAD_Y = 14, EDGE = 26;

export const Graph = {
  on: false,
  get speed() { return Prefs.graphSpeed === true; },
  view: null as null | [number, number], hover: '', legend: [] as [number, number, number, string][],
  hidden: new Set<string>(), drag: null as any,
  toggle() { this.on = !this.on; this.view = null; this.held = false; Timeline.bar(); Timeline.draw(); },
  setSpeed(v: boolean) { Prefs.graphSpeed = v; savePrefs(); this.view = null; this.held = false; Timeline.bar(); Timeline.draw(); },
  /** The curves: the properties with selected keyframes, else every animated number of the selected layers. */
  lines(): Line[] {
    const Ls = selLayers(), out: Line[] = [], picked = new Set<string>(); let c = 0;
    if (!this.drag) { forSelKeys((L, n) => picked.add(L.id + '|' + n)); this.picked = picked; }
    const only = [...this.picked].some((k) => { const [id, n] = k.split('|'); return Ls.some((l) => l.id === id) && ['num', 'vec2'].includes(PD[n]?.type); });
    for (const L of Ls) for (const n of animatedProps(L)) {
      const d = PD[n]; if (!d || (d.type !== 'num' && d.type !== 'vec2') || d.hidden || (only && !this.picked.has(L.id + '|' + n))) continue;
      const name = (Ls.length > 1 ? L.name + ' · ' : '') + d.label, keys = L.props[n].k;
      if (d.type === 'num') out.push({ L, n, i: 0, color: SOLO[c++ % SOLO.length], label: name, keys });
      else if (this.speed) out.push({ L, n, i: -1, color: SOLO[c++ % SOLO.length], label: name, keys });
      else for (const i of [0, 1]) out.push({ L, n, i, color: XY[i], label: name + (i ? ' Y' : ' X'), keys });
    }
    return out;
  },
  picked: new Set<string>(),
  key(l: Line) { return `${l.L.id}|${l.n}|${l.i}`; },
  val(l: Line, v: any) { return l.i < 0 ? 0 : PD[l.n].type === 'num' ? v : v[l.i]; },
  /** What a curve shows at time t. */
  at(l: Line, t: number) {
    const v = evalPropBase(l.L, l.n, t);
    if (!this.speed) return this.val(l, v);
    const e = Math.min(0.002, 0.1 / P.fps), a = evalPropBase(l.L, l.n, t - e), b = evalPropBase(l.L, l.n, t + e);
    return PD[l.n].type === 'num' ? (b - a) / (2 * e) : Math.hypot(b[0] - a[0], b[1] - a[1]) / (2 * e);
  },
  refit() { this.held = false; Timeline.draw(); },
  top() { return Timeline.RULER; },
  Y(v: number) { const [lo, hi] = this.view!, h = Timeline.H - this.top() - PAD_Y * 2; return this.top() + PAD_Y + h - ((v - lo) / (hi - lo)) * h; },
  iY(y: number) { const [lo, hi] = this.view!, h = Timeline.H - this.top() - PAD_Y * 2; return lo + ((this.top() + PAD_Y + h - y) / h) * (hi - lo); },
  /** The lowest and highest value of the shown curves, with their keyframes and the selected ones' handles. */
  extent(ls = this.lines()): [number, number] {
    let lo = Infinity, hi = -Infinity; const N = 160;
    for (const l of ls) if (!this.hidden.has(this.key(l))) {
      for (let k = 0; k <= N; k++) { const v = this.at(l, (P.duration * k) / N); lo = Math.min(lo, v); hi = Math.max(hi, v); }
      for (const k of l.keys) { const v = this.speed ? this.at(l, k.t + EPS() * 0.2) : this.val(l, k.v); lo = Math.min(lo, v); hi = Math.max(hi, v); }
      l.keys.forEach((k, i) => { if (S.selKeys.has(keyRef(l.L, l.n, k))) for (const h of [this.handles(l, i)[0], i ? this.handles(l, i - 1)[1] : null]) if (h) { lo = Math.min(lo, h.v); hi = Math.max(hi, h.v); } });
    }
    if (!isFinite(lo)) { lo = 0; hi = 1; }
    if (hi - lo < 1e-6) { const m = Math.max(1, Math.abs(hi) * 0.1); lo -= m; hi += m; }
    return [lo, hi];
  },
  /** Fit the shown curves top to bottom, with room around them so no curve, key or handle touches an edge. */
  fit(ls = this.lines()) { const [lo, hi] = this.extent(ls), pad = (hi - lo) * 0.16; this.view = [lo - pad, hi + pad]; },
  /** Move the view up or down by a distance in pixels. */
  pan(px: number) { if (!this.view) return; const [lo, hi] = this.view, d = (px / Math.max(20, Timeline.H - this.top() - PAD_Y * 2)) * (hi - lo); this.held = true; this.view = [lo + d, hi + d]; Timeline.draw(); },
  zoomY(k: number, my = (Timeline.H + this.top()) / 2) { if (!this.view) return; const v = this.iY(my), [lo, hi] = this.view; this.held = true; this.view = [v - (v - lo) * k, v + (hi - v) * k]; Timeline.draw(); },
  /** The scroll bar's view of the graph: everything there is, and the part that shows (top to bottom). */
  scrollState() {
    if (!this.view) return { pos: 0, len: 1, total: 1 };
    const [lo, hi] = this.view, [a, b] = this.extent(), pad = (b - a) * 0.16, top = Math.max(hi, b + pad), bot = Math.min(lo, a - pad);
    return { pos: top - hi, len: hi - lo, total: top - bot };
  },
  scrollBy(d: number) { if (!this.view) return; this.held = true; this.view = [this.view[0] - d, this.view[1] - d]; Timeline.draw(); },
  /**
   * While something is dragged near the top or bottom edge, the graph follows: it slides that way, and the farther
   * past the edge the pointer is, the faster. The drag's own reference point slides along.
   */
  follow: 0, lastMove: null as any,
  edge(e: PointerEvent, mx: number, my: number) {
    this.lastMove = { e, mx, my };
    const top = this.top() + EDGE, bot = Timeline.H - EDGE, over = my < top ? my - top : my > bot ? my - bot : 0;
    if (!over || !this.drag || this.drag.type === 'box') { cancelAnimationFrame(this.follow); this.follow = 0; return; }
    if (this.follow) return;
    const step = () => {
      this.follow = 0; const m = this.lastMove; if (!this.drag || !m) return;
      const o = m.my < this.top() + EDGE ? m.my - this.top() - EDGE : m.my > Timeline.H - EDGE ? m.my - Timeline.H + EDGE : 0; if (!o) return;
      const px = -Math.sign(o) * Math.min(9, 1 + Math.abs(o) * 0.1), [lo, hi] = this.view!, d = (px / Math.max(20, Timeline.H - this.top() - PAD_Y * 2)) * (hi - lo);
      this.view = [lo + d, hi + d]; if (this.drag.y0 != null) this.drag.y0 += px;
      this.held = true; this.move(m.e, m.mx, m.my, true);
      this.follow = requestAnimationFrame(step);
    };
    this.follow = requestAnimationFrame(step);
  },
  /** The two handles of the part between keys k and k + 1, on the value graph. */
  handles(l: Line, k: number): { i: 0 | 1; t: number; v: number }[] {
    const a = l.keys[k], b = l.keys[k + 1]; if (!b || a.e === 'hold' || isGraph(a.e)) return [];
    const dt = b.t - a.t, va = this.val(l, a.v), dv = this.val(l, b.v) - va;
    const ease = flowHandles(PD[l.n].type, l.n, l.keys, k, Math.max(0, l.i)) ?? a.e;
    if (this.speed) {
      const size = PD[l.n].type === 'num' ? dv : Math.hypot(b.v[0] - a.v[0], b.v[1] - a.v[1]), [x1, y1, x2, y2] = ease, sp = size / dt;
      return [{ i: 0, t: a.t + x1 * dt, v: x1 > 0.001 ? (y1 / x1) * sp : 0 }, { i: 1, t: a.t + x2 * dt, v: x2 < 0.999 ? ((1 - y2) / (1 - x2)) * sp : 0 }];
    }
    return [{ i: 0, t: a.t + ease[0] * dt, v: va + ease[1] * dv }, { i: 1, t: a.t + ease[2] * dt, v: va + ease[3] * dv }];
  },
  keyY(l: Line, k: number) { const key = l.keys[k]; if (!this.speed) return this.val(l, key.v); const h = this.handles(l, k)[0] ?? this.handles(l, k - 1)[1]; return k < l.keys.length - 1 && h ? h.v : k > 0 ? this.handles(l, k - 1)[1]?.v ?? 0 : 0; },
  draw(x: CanvasRenderingContext2D, W: number, H: number) {
    const ls = this.lines(), sig = ls.map((l) => this.key(l)).join(); if (sig !== this.sig) { this.sig = sig; this.held = false; }
    if (!this.view || (!this.drag && !this.held)) this.fit(ls);
    const top = this.top(), line = cssVar('line'), dim = cssVar('dim');
    x.save(); x.beginPath(); x.rect(0, top, W, H - top); x.clip();
    x.fillStyle = cssVar('bg'); x.fillRect(0, top, W, H - top);
    if (!ls.length) { x.fillStyle = dim; x.font = '12px system-ui'; x.textAlign = 'center'; x.fillText(selLayers().length ? 'Nothing to graph: animate a number (position, scale, rotation…) of this layer' : 'Select a layer to see its animation as curves', W / 2, (H + top) / 2); x.textAlign = 'left'; x.restore(); this.legend = []; return; }
    // Value lines at round steps.
    const [lo, hi] = this.view!, raw = (hi - lo) / Math.max(2, (H - top) / 34), mag = Math.pow(10, Math.floor(Math.log10(raw))), step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
    x.font = '10px system-ui'; x.textBaseline = 'middle';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = Math.round(this.Y(v)) + 0.5; x.fillStyle = line; x.globalAlpha = Math.abs(v) < step / 2 ? 1 : 0.45; x.fillRect(0, y - 0.5, W, 1); x.globalAlpha = 1; x.fillStyle = dim; x.fillText(fmtNum(v, step < 1 ? 2 : 0), 4, y - 7); }
    const endX = Timeline.tx(P.duration); if (endX < W) { x.fillStyle = 'rgba(0,0,0,.22)'; x.fillRect(endX, top, W - endX, H - top); }
    for (const l of ls) {
      if (this.hidden.has(this.key(l))) continue;
      // A point every two pixels, and one on each side of every keyframe so corners and holds stay sharp.
      const ts: number[] = []; for (let X = 0; X <= W; X += 2) { const t = Timeline.xToF(X) / P.fps; if (t >= 0 && t <= P.duration) ts.push(t); }
      for (const k of l.keys) ts.push(k.t - 1e-6, k.t + 1e-6); ts.sort((a, b) => a - b);
      x.strokeStyle = l.color; x.lineWidth = 1.6; x.beginPath(); ts.forEach((t, i) => { const X = Timeline.tx(t), Yv = this.Y(this.at(l, t)); i ? x.lineTo(X, Yv) : x.moveTo(X, Yv); }); x.stroke();
      l.keys.forEach((k, i) => {
        if (!S.selKeys.has(keyRef(l.L, l.n, k))) return;
        const from = (kk: number, hh) => { const X0 = Timeline.tx(l.keys[kk].t), Y0 = this.Y(this.speed ? hh.v : this.val(l, l.keys[kk].v)), X1 = Timeline.tx(hh.t), Y1 = this.Y(hh.v); x.strokeStyle = l.color; x.globalAlpha = 0.7; x.lineWidth = 1; x.beginPath(); x.moveTo(X0, Y0); x.lineTo(X1, Y1); x.stroke(); x.globalAlpha = 1; x.fillStyle = l.color; x.beginPath(); x.arc(X1, Y1, 3.5, 0, 7); x.fill(); };
        const out = this.handles(l, i)[0], inn = i ? this.handles(l, i - 1)[1] : null; if (out) from(i, out); if (inn) from(i, inn);
      });
      l.keys.forEach((k, i) => drawKey(x, Timeline.tx(k.t), this.Y(this.keyY(l, i)), this.hover === keyRef(l.L, l.n, k) ? 6.5 : 5, keyShape(k), S.selKeys.has(keyRef(l.L, l.n, k))));
    }
    if (this.drag?.type === 'box' && this.drag.r) { const r = this.drag.r; x.fillStyle = accentA(0.15); x.strokeStyle = cssVar('accent'); x.lineWidth = 1; x.fillRect(r.x, r.y, r.w, r.h); x.strokeRect(r.x + 0.5, r.y + 0.5, r.w, r.h); }
    // The names, on the right; click one to hide or show its curve.
    this.legend = []; x.textAlign = 'left'; x.font = '11px system-ui'; let y = top + 12;
    for (const l of ls) { if (y > H - 8) break; const off = this.hidden.has(this.key(l)), w = Math.ceil(x.measureText(l.label).width), X = W - w - 10; x.fillStyle = cssVar('bg'); x.globalAlpha = 0.8; x.fillRect(X - 16, y - 8, w + 24, 16); x.globalAlpha = off ? 0.35 : 1; x.fillStyle = l.color; x.fillRect(X - 11, y - 3, 7, 7); x.fillText(l.label, X, y + 0.5); x.globalAlpha = 1; this.legend.push([X - 16, y - 8, W, this.key(l)]); y += 16; }
    x.restore();
  },
  /** The view was zoomed by hand: keep it until other curves show. */
  held: false, sig: '',
  hit(mx: number, my: number): { kind: 'key' | 'handle'; l: Line; k: number; i?: 0 | 1 } | null {
    let best: any = null, bd = 10;
    for (const l of this.lines()) {
      if (this.hidden.has(this.key(l))) continue;
      l.keys.forEach((k, i) => {
        const d = Math.hypot(Timeline.tx(k.t) - mx, this.Y(this.keyY(l, i)) - my); if (d < bd) { bd = d; best = { kind: 'key', l, k: i }; }
        if (S.selKeys.has(keyRef(l.L, l.n, k))) for (const [seg, side] of [[i, 0], [i - 1, 1]] as const) { const h = seg >= 0 && this.handles(l, seg)[side]; if (h) { const q = Math.hypot(Timeline.tx(h.t) - mx, this.Y(h.v) - my) + 1; if (q < bd) { bd = q; best = { kind: 'handle', l, k: seg, i: side }; } } }
      });
    }
    return best;
  },
  /** The curve under the pointer. */
  curveAt(mx: number, my: number) { let best: Line | null = null, bd = 7; const t = Timeline.xToF(mx) / P.fps; for (const l of this.lines()) { if (this.hidden.has(this.key(l))) continue; const d = Math.abs(this.Y(this.at(l, t)) - my); if (d < bd) { bd = d; best = l; } } return best; },
  down(e: PointerEvent, mx: number, my: number) {
    const tag = this.legend.find(([x, y]) => mx >= x && my >= y && my < y + 16);
    if (tag) { if (e.altKey) { const all = this.lines().map((l) => this.key(l)), only = all.every((k) => this.hidden.has(k) === (k !== tag[3])); this.hidden = new Set(only ? [] : all.filter((k) => k !== tag[3])); } else if (!this.hidden.delete(tag[3])) this.hidden.add(tag[3]); Timeline.draw(); return; }
    const h = this.hit(mx, my);
    if (h?.kind === 'handle') { this.drag = { type: 'handle', l: h.l, k: h.l.keys[h.k], next: h.l.keys[h.k + 1], i: h.i, moved: false }; return; }
    if (h) {
      const key = h.l.keys[h.k], ref = keyRef(h.l.L, h.l.n, key), add = e.shiftKey || e.ctrlKey || e.metaKey;
      if (add && S.selKeys.has(ref)) S.selKeys.delete(ref); else { if (!add && !S.selKeys.has(ref)) S.selKeys.clear(); S.selKeys.add(ref); }
      const orig: any[] = []; forSelKeys((L, n, k) => orig.push({ L, n, k, t: k.t, v: JSON.parse(JSON.stringify(k.v)) }));
      this.drag = { type: 'key', l: h.l, key, x0: mx, y0: my, orig, moved: false }; EaseUI.refresh(); Timeline.draw(); return;
    }
    if (!e.shiftKey) S.selKeys.clear();
    this.drag = { type: 'box', x0: mx, y0: my, r: null, base: new Set(S.selKeys) }; EaseUI.refresh(); Timeline.draw();
  },
  move(e: PointerEvent, mx: number, my: number, again = false) {
    const D = this.drag;
    if (D && !again) this.edge(e, mx, my);
    // What is dragged stays in view: past an edge it waits there while the graph slides.
    if (D && D.type !== 'box' && D.type !== 'pan') my = clamp(my, this.top() + 8, Timeline.H - 8);
    if (D?.type === 'pan') { this.pan(my - D.y0); S.tlScroll = clamp(S.tlScroll - (mx - D.x0), 0, Timeline.maxScroll()); D.x0 = mx; D.y0 = my; Timeline.draw(); return; }
    if (!D) {
      const h = this.hit(mx, my), id = h?.kind === 'key' ? keyRef(h.l.L, h.l.n, h.l.keys[h.k]) : '';
      Timeline.c.style.cursor = h ? 'grab' : this.legend.some(([x, y]) => mx >= x && my >= y && my < y + 16) ? 'pointer' : 'default';
      if (h?.kind === 'key') dragTip(e, `Frame ${fr(h.l.keys[h.k].t)} · ${h.l.label} ${fmtNum(this.keyY(h.l, h.k), 2)}${this.speed ? ' /s' : ''}`); else if (this.hover) dragTip(null);
      if (id !== this.hover) { this.hover = id; Timeline.draw(); } return;
    }
    if (D.type === 'box') {
      const r = D.r = { x: Math.min(D.x0, mx), y: Math.min(D.y0, my), w: Math.abs(mx - D.x0), h: Math.abs(my - D.y0) }; S.selKeys = new Set(D.base);
      for (const l of this.lines()) if (!this.hidden.has(this.key(l))) l.keys.forEach((k, i) => { const X = Timeline.tx(k.t), Yv = this.Y(this.keyY(l, i)); if (X >= r.x && X <= r.x + r.w && Yv >= r.y && Yv <= r.y + r.h) S.selKeys.add(keyRef(l.L, l.n, k)); });
      Timeline.draw(); return;
    }
    if (D.type === 'handle') {
      // Shaping a key the motion flows through: its handles become ordinary ones first.
      if (!D.moved) { const ks = D.l.keys, i = ks.indexOf(D.i ? D.next : D.k); if (ks[i]?.flow) bakeFlow(D.l.n, D.l.L.props[D.l.n], i); }
      const a = D.k, b = D.next, dt = b.t - a.t, t = clamp(Timeline.xToF(mx) / P.fps, a.t, b.t), n = cloneEase(a.e); D.moved = true;
      let u = clamp((t - a.t) / dt, 0, 1);
      if (this.speed) {
        const size = PD[D.l.n].type === 'num' ? b.v - a.v : Math.hypot(b.v[0] - a.v[0], b.v[1] - a.v[1]), sp = size / dt, v = e.shiftKey ? 0 : this.iY(my), k = Math.abs(sp) > 1e-9 ? v / sp : 0;
        u = D.i ? Math.min(0.99, u) : Math.max(0.01, u);
        if (D.i) { n[2] = u; n[3] = clamp(1 - k * (1 - u), -1, 2); } else { n[0] = u; n[1] = clamp(k * u, -1, 2); }
      } else {
        const va = this.val(D.l, a.v), dv = this.val(D.l, b.v) - va, w = e.shiftKey ? (D.i ? 1 : 0) : Math.abs(dv) > 1e-9 ? clamp((this.iY(my) - va) / dv, -1, 2) : n[D.i * 2 + 1];
        n[D.i * 2] = u; n[D.i * 2 + 1] = w;
      }
      a.e = n.map((v) => Math.round(v * 1000) / 1000); UI.live(); return;
    }
    let dx = mx - D.x0, dy = my - D.y0; if (!D.moved && Math.hypot(dx, dy) < 3) return; D.moved = true;
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    const [lo, hi] = keyMoveRange(D.orig.map((o) => o.t)), dt = clamp(tf(Math.round(dx / Timeline.ppf())), lo, hi), dv = this.speed ? 0 : this.iY(D.y0 + dy) - this.iY(D.y0);
    const base = D.orig.find((o) => o.k === D.key) ?? D.orig[0];
    for (const o of D.orig) {
      o.k.t = dt ? snapT(o.t + dt) : o.t;
      const d = PD[o.n]; if (d.type !== 'num' && d.type !== 'vec2') continue;
      const put = (v: number) => { let w = Math.round((v + dv) * 100) / 100; if (d.min != null) w = Math.max(d.min, w); if (d.max != null) w = Math.min(d.max, w); return d.int ? Math.round(w) : w; };
      // Up and down moves only the axis whose curve was taken, of properties of the same kind.
      if (dv && o.n === D.l.n) o.k.v = d.type === 'num' ? put(o.v) : o.v.map((v, i) => (i === D.l.i ? put(v) : v)); else if (!dv) o.k.v = Array.isArray(o.v) ? [...o.v] : o.v;
      o.L.props[o.n].v = o.L.props[o.n].k[0].v;
    }
    for (const o of D.orig) sortKeys(o.L.props[o.n]);
    dragTip(e, `Frame ${fr(base.k.t)}${this.speed ? '' : ` · ${fmtNum(this.val(D.l, base.k.v), 2)}`}`);
    UI.live();
  },
  up() {
    const D = this.drag; this.drag = null; cancelAnimationFrame(this.follow); this.follow = 0; dragTip(null); if (!D) return;
    if (D.type === 'handle' && D.moved) commit('Easing');
    if (D.type === 'key' && D.moved) { mergeCollisions(new Set(D.orig.map((o) => o.k))); commit('Move keyframes'); }
    UI.live();
  },
  dbl(e: MouseEvent, mx: number, my: number) {
    const h = this.hit(mx, my); if (h?.kind === 'key') { EaseUI.openPopover(e.clientX, e.clientY - 6); return; }
    const l = this.curveAt(mx, my); if (!l) return;
    toggleKeyAt(l.L, l.n, snapT(Timeline.xToF(mx) / P.fps)); commit('Keyframe'); UI.refreshAll();
  },
  wheel(e: WheelEvent, my: number) {
    // The wheel moves the curves up and down; with Alt it zooms them, around the pointer.
    const px = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    if (e.altKey) this.zoomY(Math.exp(px * 0.0025), my); else this.pan(-px * 0.6);
  },
  menu(e: MouseEvent) {
    Menu.context([{ header: 'Graph' }, { label: 'Value graph', checked: () => !this.speed, run: () => this.setSpeed(false) }, { label: 'Speed graph', checked: () => this.speed, run: () => this.setSpeed(true) }, '-',
      { label: 'Fit the curves', run: () => this.refit() }, { label: 'Zoom in on values', run: () => this.zoomY(0.7) }, { label: 'Zoom out of values', run: () => this.zoomY(1 / 0.7) }, { label: 'Show every curve', enabled: () => this.hidden.size > 0, run: () => { this.hidden.clear(); Timeline.draw(); } }, '-', 'anim.smooth', 'anim.flow', 'anim.linear', 'anim.hold', '-', 'edit.copy', 'edit.paste', 'edit.delete', '-', 'anim.graph'] as any, e);
  },
};
