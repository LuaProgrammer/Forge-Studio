// Envelope Warp, working like VectorForge's: a 4 × 4 grid of control points (one bicubic Bézier patch) over the
// layer. Drag the grid's corners (their two handles come along; Alt moves a corner alone), its edge handles or inner
// points, or drag anywhere inside the grid to pull the surface there. The bar has the warp styles (Arc, Bulge, Flag,
// Wave…) with a Bend amount and a direction. The warp is live: it is the layer's `warp` property, so it can be
// keyframed like any other; Release removes it and Expand bakes it into the path.
import { setValue } from '../anim/keyframes';
import { commit } from '../core/history';
import { selectLayer, setTool } from '../core/layer-ops';
import { descendantsOf, selectTarget } from '../core/groups';
import { evalLayer } from '../core/model/interp';
import { $, h } from '../core/util';
import { layerWorld, srcBounds } from '../render/geometry';
import { hitLayer } from '../render/hit';
import { BEZ_LEN, bezGrid, bezPack, isBez, warpOn, WARP_TYPES, warpResample } from '../render/warp';
import { S, selLayer, selLayers } from '../state/app-state';
import { dd } from '../ui/components/dropdown-field';
import { makeFloatDraggable } from '../ui/components/float-drag';
import { toast } from '../ui/components/toast';
import { Props } from '../ui/properties/panel';
import { UI } from '../ui/ui';
import { Snap } from '../view/snap';
import { View } from '../view/viewport';
import { B, WARP_STYLES, flatGrid, patchInverse, patchPoint, styleGrid, type WarpGrid, type WarpStyle } from '../vforge/core/geometry/envelope';
import { bakeWarp } from './bake-warp';

/** Corner index → its two neighboring edge handles. */
const CORNER_HANDLES: Record<number, [number, number]> = { 0: [1, 4], 3: [2, 7], 12: [8, 13], 15: [14, 11] };
const isCorner = (k: number) => k in CORNER_HANDLES;
const isInner = (k: number) => k === 5 || k === 6 || k === 9 || k === 10;

export const EnvelopeTool = {
  bar: null as HTMLElement | null,
  style: 'custom' as WarpStyle,
  bend: 50,
  vertical: false,
  hot: -1,
  ok: (L: any) => !!L && WARP_TYPES.includes(L.type),
  box(L: any, ev?: any) { return srcBounds(L, ev || evalLayer(L, S.t)); },
  /** The layer's grid in its own coordinates: the warp it has, or a flat one over its box. */
  grid(L: any): WarpGrid {
    const ev = evalLayer(L, S.t), b = this.box(L, ev);
    if (!warpOn(L, ev)) return flatGrid({ x: b.x, y: b.y, w: b.w || 1, h: b.h || 1 });
    return bezGrid(isBez(ev.warp) ? ev.warp : warpResample(b, ev.warp, 'bez'));
  },
  screen(L: any, g: WarpGrid) { const T = View.T(layerWorld(L, S.t)); return g.map((p) => T(p.x, p.y) as number[]); },
  /** Make the layer's warp an envelope (converting a perspective or grid warp it already has). */
  ensure(L: any) {
    const ev = evalLayer(L, S.t), b = this.box(L, ev);
    if (!warpOn(L, ev)) { L.warpOn = true; L.warpMode = 'bez'; L.props.warp = { v: bezPack(this.grid(L)) }; return; }
    const p = L.props.warp;
    if (L.warpMode !== 'bez' || p.v.length !== BEZ_LEN) {
      const conv = (w: number[]) => (isBez(w) ? w : warpResample(b, w, 'bez'));
      p.v = conv(p.v); p.k?.forEach((k: any) => { k.v = conv(k.v); });
      L.warpMode = 'bez';
    }
  },
  write(L: any, g: WarpGrid) { setValue(L, 'warp', bezPack(g.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 })))); },
  hitPoint(L: any, p: any) {
    const c = this.screen(L, this.grid(L));
    // Corners first, then edge handles, then inner points.
    for (const k of [0, 3, 12, 15, 1, 2, 4, 7, 8, 11, 13, 14, 5, 6, 9, 10]) if (Math.hypot(c[k][0] - p.sx, c[k][1] - p.sy) <= 7) return k;
    return -1;
  },
  /** (u, v) on the patch under the pointer, or null off the grid. */
  onGrid(L: any, p: any) {
    const g = this.grid(L), xs = g.map((q) => q.x), ys = g.map((q) => q.y), l = View.toLocal(L, p.c);
    return patchInverse(g, { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, { x: l[0], y: l[1] });
  },
  cursor(p: any) {
    const L = selLayer(); if (!this.ok(L)) return 'default';
    const k = this.hitPoint(L, p);
    if (k !== this.hot) { this.hot = k; View.request(); }
    return k >= 0 ? 'pointer' : this.onGrid(L, p) ? 'move' : 'crosshair';
  },
  down(e: any, p: any) {
    const L = selLayer();
    const k = this.ok(L) ? this.hitPoint(L, p) : -1;
    const uv = this.ok(L) && k < 0 ? this.onGrid(L, p) : null;
    if (k < 0 && !uv) {
      // Off the grid: pick another layer.
      const hit = selectTarget(hitLayer(p.c, S.t, View.hitCtx));
      if (hit && (!L || hit.id !== L.id)) { selectLayer(hit.id); this.showBar(); } else if (!L) toast('Select a shape, path, text, image, 3D model or group to warp');
      return;
    }
    this.ensure(L);
    View.drag = { tool: 'envelope', L, k, uv, g0: this.grid(L), c0: View.toLocal(L, p.c) };
  },
  move(e: any, p: any, D: any) {
    const l = View.toLocal(D.L, p.c);
    let dx = l[0] - D.c0[0], dy = l[1] - D.c0[1];
    D.moved = true;
    const g: WarpGrid = D.g0.map((q: any) => ({ ...q }));
    if (D.k >= 0) {
      // The grabbed point snaps (to the art around, guides and the grid's other points).
      const M = layerWorld(D.L, S.t), world = (q: { x: number; y: number }) => { const w = M.transformPoint(new DOMPoint(q.x, q.y)); return { x: w.x, y: w.y }; };
      const at = world({ x: D.g0[D.k].x + dx, y: D.g0[D.k].y + dy });
      const extra = D.g0.filter((_: any, j: number) => j !== D.k).map((q: any) => ({ p: world(q), text: 'Envelope point' }));
      const c = Snap.point([at.x, at.y], e.altKey && isCorner(D.k) ? {} : e, { handle: true, what: 'handle', skip: new Set([D.L.id, ...descendantsOf(D.L).map((x: any) => x.id)]), extra });
      const q = View.toLocal(D.L, c);
      dx = q[0] - D.g0[D.k].x; dy = q[1] - D.g0[D.k].y;
      // A corner takes its handles along (Alt: alone).
      for (const k of [D.k, ...(isCorner(D.k) && !e.altKey ? CORNER_HANDLES[D.k] : [])]) { g[k].x += dx; g[k].y += dy; }
    } else {
      // Move the surface point under the pointer exactly with it: each control point moves by its weight there,
      // scaled so the weights' squares add up to one (the smallest change that does it).
      const w = Array.from({ length: 16 }, (_, k) => B(k % 4, D.uv.x) * B(Math.floor(k / 4), D.uv.y)), ss = w.reduce((a, b) => a + b * b, 0) || 1;
      for (let k = 0; k < 16; k++) { g[k].x += (dx * w[k]) / ss; g[k].y += (dy * w[k]) / ss; }
    }
    this.write(D.L, g);
    UI.live();
  },
  up(_e: any, _p: any, D: any) {
    Snap.clear();
    if (!D.moved) return;
    commit('Envelope warp'); this.style = 'custom'; Props.build(); this.showBar();
  },
  dbl(_e: any, p: any) {
    const L = selLayer(); if (!this.ok(L)) return;
    const k = this.hitPoint(L, p); if (k < 0) return;
    // Double-click puts a point back where it started.
    this.ensure(L);
    const b = this.box(L), flat = flatGrid({ x: b.x, y: b.y, w: b.w || 1, h: b.h || 1 }), g = this.grid(L);
    g[k] = flat[k]; this.write(L, g); commit('Reset envelope point'); UI.live();
  },
  /** Pick a style: the grid becomes that style over the layer's box. */
  setStyle(style: WarpStyle, bend = this.bend, vertical = this.vertical) {
    this.style = style; this.bend = bend; this.vertical = vertical;
    const L = selLayer();
    if (!this.ok(L)) return toast('Select a layer to warp');
    if (style !== 'custom') {
      this.ensure(L);
      const b = this.box(L);
      this.write(L, styleGrid({ x: b.x, y: b.y, w: b.w || 1, h: b.h || 1 }, style, bend, vertical));
      commit('Envelope warp'); Props.build();
    }
    this.showBar(); View.request();
  },
  reset() {
    const L = selLayer(); if (!this.ok(L) || !L.warpOn) return;
    this.ensure(L);
    const b = this.box(L);
    this.write(L, flatGrid({ x: b.x, y: b.y, w: b.w || 1, h: b.h || 1 })); this.style = 'custom';
    commit('Reset envelope'); UI.refreshAll(); this.showBar();
  },
  release() {
    const L = selLayer(); if (!this.ok(L) || !L.warpOn) return;
    L.warpOn = false; delete L.props.warp; delete L.warpMode; this.style = 'custom';
    commit('Release envelope'); UI.refreshAll(); View.request(); this.showBar();
  },
  overlay(x: CanvasRenderingContext2D, acc: string) {
    const L = selLayer(); if (!this.ok(L) || selLayers().length > 1) return;
    const g = this.grid(L), T = View.T(layerWorld(L, S.t)), at = (u: number, v: number) => { const q = patchPoint(g, u, v); return T(q.x, q.y) as number[]; };
    x.save();
    // The patch's lines at thirds.
    x.beginPath();
    for (let l = 0; l <= 3; l++) {
      const t = l / 3;
      for (let n = 0; n <= 24; n++) { const p = at(n / 24, t); n ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); }
      for (let n = 0; n <= 24; n++) { const p = at(t, n / 24); n ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]); }
    }
    // (A dark edge under them keeps the lines readable on art of the theme color.)
    x.strokeStyle = 'rgba(0,0,0,.35)'; x.lineWidth = 3; x.stroke();
    x.strokeStyle = acc; x.lineWidth = 1; x.stroke();
    const c = this.screen(L, g);
    // Corner handles.
    x.globalAlpha = 0.75; x.strokeStyle = '#fff'; x.setLineDash([3, 3]); x.beginPath();
    for (const k of [0, 3, 12, 15]) for (const hd of CORNER_HANDLES[k]) { x.moveTo(c[k][0], c[k][1]); x.lineTo(c[hd][0], c[hd][1]); }
    x.stroke(); x.setLineDash([]); x.globalAlpha = 1;
    const drag = View.drag?.tool === 'envelope' ? View.drag.k : -1;
    for (let i = 0; i < 16; i++) {
      const [px, py] = c[i], hot = i === this.hot || i === drag;
      x.beginPath();
      if (isCorner(i)) x.rect(px - 4.5, py - 4.5, 9, 9); else x.arc(px, py, isInner(i) ? 3.2 : 3.8, 0, Math.PI * 2);
      x.fillStyle = hot ? acc : isInner(i) ? 'rgba(255,255,255,.7)' : '#fff';
      x.fill(); x.strokeStyle = acc; x.lineWidth = 1; x.stroke();
    }
    x.restore();
  },
  showBar() {
    this.hideBar();
    const style = dd(WARP_STYLES, this.style, (v: WarpStyle) => this.setStyle(v), { style: 'width:110px', title: 'Warp style' });
    const out = h('span', { class: 'unit', style: 'width:40px' }, this.bend + ' %');
    const bend = h('input', { type: 'range', min: -100, max: 100, step: 1, value: this.bend, style: 'width:120px', title: 'Bend' });
    bend.oninput = () => { this.bend = Number(bend.value); out.textContent = this.bend + ' %'; };
    bend.onchange = () => { bend.blur(); if (this.style !== 'custom') this.setStyle(this.style, this.bend); };
    const dir = (v: boolean, label: string) => h('button', { class: 'btn sm' + (this.vertical === v ? ' on' : ''), title: `Bend ${label.toLowerCase()}ly`, onclick: () => { this.vertical = v; if (this.style !== 'custom') this.setStyle(this.style, this.bend, v); else this.showBar(); } }, label);
    const L = selLayer(), on = this.ok(L) && L.warpOn;
    this.bar = h('div', { id: 'envbar', class: 'floatbar' },
      h('span', { class: 'nlab grip', title: 'Drag corners, handles or inner points, or inside the grid · Alt: a corner alone · double-click a point to reset it · keyframe the warp like any value' }, '⋮⋮ Envelope'),
      style, h('span', { class: 'unit' }, 'Bend'), bend, out, dir(false, 'Horizontal'), dir(true, 'Vertical'), h('span', { class: 'nsep' }),
      h('button', { class: 'btn sm', disabled: !on, title: 'Back to a flat grid', onclick: () => this.reset() }, 'Reset'),
      h('button', { class: 'btn sm', disabled: !on, title: 'Remove the warp: the layer goes back to its own shape', onclick: () => this.release() }, 'Release'),
      h('button', { class: 'btn sm', disabled: !on, title: 'Bake the warp into a plain path (shapes and paths, current frame)', onclick: () => { bakeWarp(selLayer()); this.showBar(); } }, 'Expand'),
      h('button', { class: 'btn sm primary', onclick: () => setTool('select') }, 'Done'));
    $('#viewport').append(this.bar); makeFloatDraggable(this.bar, 'envBarPos');
  },
  hideBar() { if (this.bar) this.bar.remove(); this.bar = null; },
};
