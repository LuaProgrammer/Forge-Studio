import { setValue } from '../anim/keyframes';
import { Keys } from '../app/keymap';
import { css, lerpColor } from '../core/color';
import { V, segPoint } from '../core/geometry/path';
import { descendantsOf, effAlive, selectTarget } from '../core/groups';
import { commit } from '../core/history';
import { addLayer, selectLayer, setTool } from '../core/layer-ops';
import { evalLayer, isAnimated } from '../core/model/interp';
import { evalProp } from '../core/model/motion';
import { P, newLayer, setStatic } from '../core/model/project';
import { $, clamp, deep, fmtNum, h, lerp } from '../core/util';
import { NONE, solid } from '../demos/demos';
import { centerPath } from '../io/svg-import';
import { gradPoints, layerBounds, layerMatrix, layerWorld, parentWorld, shapeNodes, shapeToPath, srcBounds } from '../render/geometry';
import { hitLayer, hitTestLayer } from '../render/hit';
import { WARP_TYPES, warpGradOn, warpGridN, warpMap, warpOn, warpRect, warpResample, warpUV, warpUnmap } from '../render/warp';
import { EPS, S, selLayer, selLayers } from '../state/app-state';
import { Prefs, savePrefs } from '../state/prefs';
import { simplifyClosedJS } from '../vforge/core/geometry/boolean';
import { fitRing } from '../vforge/core/geometry/fit';
import { bakeWarp } from './bake-warp';
import { Fit } from './curve-fit';
import { GradientTool } from './gradient-tool';
import { EnvelopeTool } from './envelope-tool';
import { insertVertexAll } from './node-bar';
import { cutAtNode } from './path-ops';
import { Builder } from './shape-builder';
import { pickColor } from '../ui/components/color-popup';
import { dd } from '../ui/components/dropdown-field';
import { makeFloatDraggable } from '../ui/components/float-drag';
import { toast } from '../ui/components/toast';
import { Props } from '../ui/properties/panel';
import { UI } from '../ui/ui';
import { Snap } from '../view/snap';
import { View, shiftAxis } from '../view/viewport';
import { drawKey, keyLook } from '../ui/timeline/key-look';


/** The pencil's Smoothness setting, 0–100 %. */
export const pencilSmooth = () => Prefs.pencilSmoothness ?? 50;
function rdpOpen(pts: { x: number; y: number }[], tol: number): { x: number; y: number }[] {
  if (pts.length < 3) return pts;
  return Fit.rdp(pts.map((p) => [p.x, p.y]), tol).map(([x, y]) => ({ x, y }));
}

/* ================= extra canvas tools ================= */
export const Tools = {
  /* ---- anchor point (Y) ---- */
  anchor: {
    cursor: () => 'crosshair',
    pts(L) { const ev = evalLayer(L, S.t), b = layerBounds(L, ev), M = layerWorld(L, S.t, ev); const out: any[] = []; for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) { const q = M.transformPoint(new DOMPoint(b.x + b.w * fx, b.y + b.h * fy)); out.push([q.x, q.y]); } return out; },
    down(e, p) {
      let L = selLayer(); const hit = hitLayer(p.c, S.t, View.hitCtx);
      if (!L || (hit && hit.id !== L.id && !hitTestLayer(L, p.c, S.t, View.hitCtx))) { if (hit) { selectLayer(hit.id); L = hit; } }
      if (!L) return toast('Select a layer first');
      View.drag = { tool: 'anchor', L, ev0: deep(evalLayer(L, S.t)), M0: layerWorld(L, S.t), props0: deep({ a: L.props.anchor, p: L.props.position }), tip: () => { const a = evalProp(L, 'anchor', S.t); return `Anchor ${fmtNum(a[0], 1)}, ${fmtNum(a[1], 1)}`; } };
      this.move(e, p, View.drag);
    },
    move(e, p, D) {
      const L = D.L; let c = p.c;
      if (Snap.active(e)) { let best: any = null, bd = 9 / S.zoom; for (const q of this.pts(L)) { const d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (d < bd) { bd = d; best = q; } } if (best && Snap.settings().pivot) { c = best; Snap.ind = { lines: [], distances: [], hint: { p: { x: best[0], y: best[1] }, text: 'Rotation center to box point' } }; } else c = Snap.point(c, e, { exclude: new Set([L.id + ':anchor']), what: 'pivot' }); }
      const q = D.M0.inverse().transformPoint(new DOMPoint(c[0], c[1])), da = [q.x - D.ev0.anchor[0], q.y - D.ev0.anchor[1]];
      const lm = layerMatrix(D.ev0), lin = new DOMMatrix([lm.a, lm.b, lm.c, lm.d, 0, 0]).transformPoint(new DOMPoint(da[0], da[1]));
      L.props.anchor = deep(D.props0.a); L.props.position = deep(D.props0.p);
      const pa = L.props.anchor, pp = L.props.position, r2 = v => Math.round(v * 100) / 100;
      pa.v = [r2(pa.v[0] + da[0]), r2(pa.v[1] + da[1])]; if (pa.k) pa.k.forEach(k => k.v = [r2(k.v[0] + da[0]), r2(k.v[1] + da[1])]);
      pp.v = [r2(pp.v[0] + lin.x), r2(pp.v[1] + lin.y)]; if (pp.k) pp.k.forEach(k => k.v = [r2(k.v[0] + lin.x), r2(k.v[1] + lin.y)]);
      UI.live();
    },
    up() { commit('Move anchor'); },
    overlay(x, acc) { const L = selLayer(); if (!L || selLayers().length > 1) return; for (const q of this.pts(L)) { const s = View.c2s(q[0], q[1]); x.fillStyle = '#fff'; x.strokeStyle = acc; x.beginPath(); x.arc(s[0], s[1], 3, 0, 7); x.fill(); x.stroke(); } },
  },
  /* ---- zoom (Z) ---- */
  zoom: {
    cursor: () => Keys.alt ? 'zoom-out' : 'zoom-in',
    down(e, p) { View.drag = { tool: 'zoom', x0: p.sx, y0: p.sy, alt: e.altKey, r: null }; },
    move(e, p, D) { D.r = { x: Math.min(D.x0, p.sx), y: Math.min(D.y0, p.sy), w: Math.abs(p.sx - D.x0), h: Math.abs(p.sy - D.y0) }; View.request(); },
    up(e, p, D) {
      const r = D.r;
      if (r && r.w > 6 && r.h > 6) { const a = View.s2c(r.x, r.y), b = View.s2c(r.x + r.w, r.y + r.h), z = View.zoomClamp(Math.min(View.vw / (b[0] - a[0]), View.vh / (b[1] - a[1])) * 0.92); S.zoom = z; S.panX = View.vw / 2 - (a[0] + b[0]) / 2 * z; S.panY = View.vh / 2 - (a[1] + b[1]) / 2 * z; View.request(); UI.status(); }
      else { const f = D.alt || e.altKey ? 1 / 1.6 : 1.6; View.zoomAt(View.zoomClamp(S.zoom * f), p.sx, p.sy); }
    },
    overlay(x, acc) { const D = View.drag; if (D && D.tool === 'zoom' && D.r) { x.strokeStyle = acc; x.setLineDash([4, 3]); x.strokeRect(D.r.x + .5, D.r.y + .5, D.r.w, D.r.h); x.setLineDash([]); } },
  },
  /* ---- pencil (P): VectorForge's ---- */
  pencil: {
    cursor: () => 'crosshair', bar: null as HTMLElement | null,
    down(e, p) { View.drag = { tool: 'pencil', pts: [p.c], spts: [[p.sx, p.sy]] }; },
    move(e, p, D) { const l = D.spts[D.spts.length - 1]; if (Math.hypot(p.sx - l[0], p.sy - l[1]) < 2) return; D.pts.push(p.c); D.spts.push([p.sx, p.sy]); View.request(); },
    up(e, p, D) {
      const pts = D.pts.map(([x, y]) => ({ x, y }));
      if (pts.length < 2) return;
      const f = D.spts[0], l = D.spts[D.spts.length - 1], closed = pts.length > 8 && Math.hypot(f[0] - l[0], f[1] - l[1]) < 12;
      if (closed) pts.pop();
      // Smoothness 0–100 → fitting error 0.5–8 screen px.
      const err = (0.5 + (pencilSmooth() / 100) * 7.5) / S.zoom;
      const simplified = closed ? simplifyClosedJS(pts, err / 3) : rdpOpen(pts, err / 3);
      const sp = fitRing(simplified, closed, err, 60);
      if (sp.nodes.length < 2) return;
      const L = newLayer('path', { name: 'Pencil ' + (P.layers.filter(l => l.name.startsWith('Pencil')).length + 1) });
      const subs = [{ c: sp.closed, p: sp.nodes.map(n => V(n.x, n.y, n.ix - n.x, n.iy - n.y, n.ox - n.x, n.oy - n.y)) }], c = centerPath(subs);
      setStatic(L, 'path', subs); setStatic(L, 'position', [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100]);
      setStatic(L, 'fill', solid('#7b61ff')); setStatic(L, 'stroke', solid('#ffffff')); setStatic(L, 'strokeWidth', 3);
      addLayer(L); commit('Pencil');
    },
    overlay(x, acc) {
      const D = View.drag; if (!D || D.tool !== 'pencil') return;
      x.save(); x.strokeStyle = acc; x.lineWidth = 1.5; x.beginPath(); D.spts.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1])); x.stroke();
      // Letting go here closes the shape: the start lights up.
      const a = D.spts[0], b = D.spts[D.spts.length - 1], closes = D.spts.length > 8 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 12;
      x.beginPath(); x.arc(a[0], a[1], closes ? 6 : 3.5, 0, Math.PI * 2); x.fillStyle = closes ? '#ff4f5e' : acc; x.fill();
      if (closes) { x.strokeStyle = '#fff'; x.lineWidth = 1; x.stroke(); }
      x.restore();
    },
    showBar() {
      this.hideBar();
      const out = h('span', { class: 'unit', style: 'width:36px' }, pencilSmooth() + ' %');
      const range = h('input', { type: 'range', min: 0, max: 100, step: 1, value: pencilSmooth(), style: 'width:140px' });
      range.oninput = () => { Prefs.pencilSmoothness = Number(range.value); out.textContent = range.value + ' %'; };
      range.onchange = () => { savePrefs(); range.blur(); };
      this.bar = h('div', { id: 'pencilbar', class: 'floatbar' }, h('span', { class: 'nlab grip', title: 'Drag to move' }, '⋮⋮ Pencil'), h('span', { class: 'unit' }, 'Smoothness'), range, out);
      $('#viewport').append(this.bar); makeFloatDraggable(this.bar, 'pencilBarPos');
    },
    hideBar() { if (this.bar) this.bar.remove(); this.bar = null; },
  },
  /* ---- line / arrow (\) ---- */
  line: {
    cursor: () => 'crosshair',
    down(e, p) { const c = e.altKey ? p.c : Snap.point(p.c, e); View.drag = { tool: 'line', a: c, b: c, tip: () => { const D = View.drag; return `${fmtNum(Math.hypot(D.b[0] - D.a[0], D.b[1] - D.a[1]), 0)} px · ${fmtNum(Math.atan2(D.b[1] - D.a[1], D.b[0] - D.a[0]) * 180 / Math.PI, 0)}°`; } }; },
    move(e, p, D) {
      // As in VectorForge: Shift holds 45°, Ctrl 15°, Alt skips snapping.
      let b = e.altKey ? p.c : Snap.point(p.c, e, { from: D.a });
      const step = e.ctrlKey || e.metaKey ? Math.PI / 12 : e.shiftKey ? Math.PI / 4 : 0;
      if (step) { const dx = b[0] - D.a[0], dy = b[1] - D.a[1], l = Math.hypot(dx, dy), an = Math.round(Math.atan2(dy, dx) / step) * step; b = [D.a[0] + Math.cos(an) * l, D.a[1] + Math.sin(an) * l]; }
      D.b = b; View.request();
    },
    up(e, p, D) {
      if (Math.hypot(D.b[0] - D.a[0], D.b[1] - D.a[1]) * S.zoom < 4) return;
      const L = newLayer('path', { name: 'Line ' + (P.layers.filter(l => l.name.startsWith('Line')).length + 1), cap: 'round' });
      const subs = [{ c: false, p: [V(D.a[0], D.a[1]), V(D.b[0], D.b[1])] }], c = centerPath(subs);
      setStatic(L, 'path', subs); setStatic(L, 'position', [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100]);
      setStatic(L, 'fill', deep(NONE)); setStatic(L, 'stroke', solid('#ffffff')); setStatic(L, 'strokeWidth', 4);
      addLayer(L); commit('Line');
    },
    overlay(x, acc) { const D = View.drag; if (!D || D.tool !== 'line') return; const a = View.c2s(D.a[0], D.a[1]), b = View.c2s(D.b[0], D.b[1]); x.strokeStyle = acc; x.lineWidth = 2; x.beginPath(); x.moveTo(a[0], a[1]); x.lineTo(b[0], b[1]); x.stroke(); x.lineWidth = 1; },
  },
  /* ---- scissors (C) ---- */
  scissors: {
    hover: null,
    find(p) {
      for (const L of P.layers) {
        if (!L.visible || L.locked || !effAlive(L, S.t) || (L.type !== 'path' && L.type !== 'shape')) continue;
        const ev = evalLayer(L, S.t), M = layerWorld(L, S.t, ev), T = View.T(M), subs = L.type === 'path' ? ev.path : shapeNodes(L, ev);
        for (let si = 0; si < subs.length; si++) { const sp = subs[si].p; for (let vi = 0; vi < sp.length; vi++) { const s = T(sp[vi][0], sp[vi][1]); if (Math.hypot(s[0] - p.sx, s[1] - p.sy) < 7) return { L, si, vi, node: true, s }; } }
        let best: any = null;
        subs.forEach((sub, si) => { const q = sub.p, n = q.length; for (let i = 0; i < (sub.c ? n : n - 1); i++) for (let k = 1; k < 40; k++) { const t = k / 40, pt = segPoint(q[i], q[(i + 1) % n], t), s = T(pt[0], pt[1]), d = Math.hypot(s[0] - p.sx, s[1] - p.sy); if (d < 6 && (!best || d < best.d)) best = { L, si, i, t, d, s }; } });
        if (best) return best;
      }
      return null;
    },
    cursor(p) { const h0 = this.find(p); if ((h0 && h0.s) !== (this.hover && this.hover.s)) { this.hover = h0; View.request(); } return h0 ? 'crosshair' : 'default'; },
    down(e, p) {
      const f = this.find(p); if (!f) return;
      if (f.L.type === 'shape') { shapeToPath(f.L); toast('Converted to a path so it can be cut'); }
      if (f.node) cutAtNode(f.L, f.si, f.vi); else { insertVertexAll(f.L, f.si, f.i, f.t); cutAtNode(f.L, f.si, f.i + 1); }
      selectLayer(f.L.id); commit('Cut path'); UI.refreshAll(); this.hover = null;
    },
    overlay(x) { const h0 = this.hover; if (!h0) return; x.strokeStyle = '#ff4fa3'; x.lineWidth = 2; x.beginPath(); x.moveTo(h0.s[0] - 6, h0.s[1] - 6); x.lineTo(h0.s[0] + 6, h0.s[1] + 6); x.moveTo(h0.s[0] + 6, h0.s[1] - 6); x.lineTo(h0.s[0] - 6, h0.s[1] + 6); x.stroke(); x.lineWidth = 1; },
  },
  /* ---- motion path (Shift+G) ---- */
  motion: {
    layer() { const L = selLayer(); return L && isAnimated(L, 'position') ? L : null; },
    cursor(p) { const L = this.layer(); return L && this.hit(L, p) ? 'pointer' : 'default'; },
    items(L) {
      const out: any[] = [];
      for (const k of L.props.position.k) { const PM = parentWorld(L, k.t), T = (v) => { const q = PM.transformPoint(new DOMPoint(v[0], v[1])); return View.c2s(q.x, q.y); }; out.push({ k, s: T(k.v), to: k.to ? T([k.v[0] + k.to[0], k.v[1] + k.to[1]]) : null, ti: k.ti ? T([k.v[0] + k.ti[0], k.v[1] + k.ti[1]]) : null, PM }); }
      return out;
    },
    hit(L, p) {
      for (const it of this.items(L)) { for (const part of ['to', 'ti']) if (it[part] && Math.hypot(it[part][0] - p.sx, it[part][1] - p.sy) < 6) return { it, part }; if (Math.hypot(it.s[0] - p.sx, it.s[1] - p.sy) < Math.max(7, 4.5 * keyLook().size + 2)) return { it, part: 'key' }; }
      return null;
    },
    down(e, p) {
      const L = this.layer();
      if (!L) { const hit = hitLayer(p.c, S.t, View.hitCtx); if (hit) { selectLayer(hit.id); if (!isAnimated(hit, 'position')) toast('This layer’s Position has no keyframes yet'); } return; }
      const h0 = this.hit(L, p); if (!h0) { const hit = hitLayer(p.c, S.t, View.hitCtx); if (hit && hit.id !== L.id) selectLayer(hit.id); return; }
      if (h0.part === 'key' && e.altKey) { this.toggle(L, h0.it.k); return; }
      View.drag = { tool: 'motion', L, h: h0, inv: h0.it.PM.inverse(), k0: deep(h0.it.k) };
    },
    move(e, p, D) {
      const k = D.h.it.k, q = D.inv.transformPoint(new DOMPoint(p.c[0], p.c[1])), loc = [q.x, q.y];
      if (D.h.part === 'key') { k.v = [Math.round(loc[0] * 100) / 100, Math.round(loc[1] * 100) / 100]; }
      else {
        const tan = [loc[0] - k.v[0], loc[1] - k.v[1]], other = D.h.part === 'to' ? 'ti' : 'to';
        k[D.h.part] = tan; if (!e.altKey) { const ol = D.k0[other] ? Math.hypot(...D.k0[other]) : Math.hypot(...tan), l = Math.hypot(...tan) || 1; k[other] = [-tan[0] / l * ol, -tan[1] / l * ol]; }
      }
      UI.live();
    },
    up() { commit('Edit motion path'); },
    dbl(e, p) { const L = this.layer(); if (!L) return; const h0 = this.hit(L, p); if (h0 && h0.part === 'key') this.toggle(L, h0.it.k); },
    toggle(L, k) {
      const ks = L.props.position.k, i = ks.indexOf(k);
      if (k.to || k.ti) { delete k.to; delete k.ti; }
      else { const a = ks[i - 1], b = ks[i + 1]; const pa = a ? a.v : k.v, pb = b ? b.v : k.v; const d = [(pb[0] - pa[0]) / 6, (pb[1] - pa[1]) / 6]; if (b) k.to = d; if (a) k.ti = [-d[0], -d[1]]; if (!a && !b) return; }
      commit('Motion path node'); UI.live();
    },
    overlay(x, acc) {
      const L = this.layer(); if (!L) return;
      for (const it of this.items(L)) {
        for (const part of ['to', 'ti']) if (it[part]) { x.strokeStyle = acc; x.beginPath(); x.moveTo(it.s[0], it.s[1]); x.lineTo(it[part][0], it[part][1]); x.stroke(); x.fillStyle = '#fff'; x.beginPath(); x.arc(it[part][0], it[part][1], 3.5, 0, 7); x.fill(); x.stroke(); }
        // The keyframe at the playhead shows in the selected color.
        drawKey(x, it.s[0], it.s[1], 4.5, 'square', Math.abs(it.k.t - S.t) < EPS());
      }
    },
  },
  /* ---- perspective warp / envelope (W) ---- */
  warp: {
    bar: null,
    ok: L => L && WARP_TYPES.includes(L.type),
    box(L, ev) { return srcBounds(L, ev || evalLayer(L, S.t)); },
    pts(L) { const ev = evalLayer(L, S.t); return warpOn(L, ev) ? ev.warp.slice() : warpRect(this.box(L, ev), this.n(L)); },
    n(L) { const ev = evalLayer(L, S.t); return warpOn(L, ev) ? warpGridN(ev.warp) : (L.warpMode === 'env4' ? 4 : L.warpMode === 'env3' ? 3 : 2); },
    scr(L) { const T = View.T(layerWorld(L, S.t)), w = this.pts(L), o: any[] = []; for (let i = 0; i < Math.floor(w.length / 2); i++) o.push(T(w[i * 2], w[i * 2 + 1])); return o; },
    hit(L, p) {
      const c = this.scr(L), n = this.n(L);
      for (let i = 0; i < c.length; i++) if (Math.hypot(c[i][0] - p.sx, c[i][1] - p.sy) < 9) return { part: 'pt', i };
      const outline = n === 2 ? c : [...[...Array(n).keys()].map(i => c[i]), ...[...Array(n).keys()].map(j => c[j * n + n - 1]).slice(1), ...[...Array(n).keys()].reverse().map(i => c[(n - 1) * n + i]).slice(1), ...[...Array(n).keys()].reverse().map(j => c[j * n]).slice(1, -1)];
      if (n === 2) for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if (Math.hypot(m[0] - p.sx, m[1] - p.sy) < 8) return { part: 'edge', i }; }
      let w = false; for (let i = 0, k = outline.length - 1; i < outline.length; k = i++) { const [xi, yi] = outline[i], [xj, yj] = outline[k]; if ((yi > p.sy) !== (yj > p.sy) && p.sx < (xj - xi) * (p.sy - yi) / (yj - yi) + xi) w = !w; }
      return w ? { part: 'body' } : null;
    },
    cursor(p) { const L = selLayer(); if (!this.ok(L)) return 'default'; const h0 = this.hit(L, p); return !h0 ? 'default' : h0.part === 'pt' ? 'crosshair' : 'move'; },
    ensure(L) { const ev = evalLayer(L, S.t); if (!warpOn(L, ev)) { L.warpOn = true; L.props.warp = { v: warpRect(this.box(L, ev), this.n(L)) }; } },
    setMode(L, mode) {
      const n = mode === 'env4' ? 4 : mode === 'env3' ? 3 : 2, ev = evalLayer(L, S.t); L.warpMode = mode;
      if (warpOn(L, ev)) { const b = this.box(L, ev), conv = w => warpResample(b, w, n), p = L.props.warp; p.v = conv(p.v.length >= 8 ? p.v : warpRect(b, 2)); if (p.k) p.k.forEach(k => k.v = conv(k.v)); }
      commit('Warp mode'); View.request(); Props.build();
    },
    down(e, p) {
      let L = selLayer(); const hitL = selectTarget(hitLayer(p.c, S.t, View.hitCtx));
      const h0 = this.ok(L) ? this.hit(L, p) : null;
      if (!h0 && hitL && (!L || hitL.id !== L.id)) { selectLayer(hitL.id); this.showBar(); return; }
      if (!L) return toast('Select a shape, path, text, image or group to warp');
      if (!this.ok(L)) return toast('Particles can’t be warped');
      if (L.warpOn && L.warpMode === 'bez') return toast('This layer has an Envelope warp: edit it with the Envelope tool, or pick another mode in the bar to convert it', 3500);
      if (!h0) return;
      this.ensure(L);
      View.drag = { tool: 'warp', L, part: h0.part, i: h0.i, w0: this.pts(L), n: this.n(L), c0: View.toLocal(L, p.c) };
    },
    move(e, p, D) {
      const w = D.w0.slice(); D.moved = true;
      if (D.part === 'pt') { const lock = shiftAxis(D, e, p); let c = Snap.point(p.c, e, { skip: new Set([D.L.id, ...descendantsOf(D.L).map(l => l.id)]) }), l = View.toLocal(D.L, c); if (lock === 'x') l[1] = D.w0[D.i * 2 + 1]; else if (lock === 'y') l[0] = D.w0[D.i * 2]; w[D.i * 2] = l[0]; w[D.i * 2 + 1] = l[1]; }
      else { const l = View.toLocal(D.L, p.c); let dx = l[0] - D.c0[0], dy = l[1] - D.c0[1]; const ax = shiftAxis(D, e, p); if (ax === 'x') dy = 0; else if (ax === 'y') dx = 0; const idx = D.part === 'edge' ? [D.i, (D.i + 1) % 4] : [...Array(w.length / 2).keys()]; for (const i of idx) { w[i * 2] += dx; w[i * 2 + 1] += dy; } }
      setValue(D.L, 'warp', w.map(v => Math.round(v * 100) / 100)); UI.live();
    },
    up(e, p, D) { if (D.moved) { commit(D.n > 2 ? 'Envelope' : 'Perspective warp'); Props.build(); } },
    dbl(e, p) { const L = selLayer(); if (!this.ok(L)) return; const h0 = this.hit(L, p); if (h0 && h0.part === 'pt') { const r = warpRect(this.box(L), this.n(L)), w = this.pts(L); w[h0.i * 2] = r[h0.i * 2]; w[h0.i * 2 + 1] = r[h0.i * 2 + 1]; setValue(L, 'warp', w); commit('Reset handle'); } },
    overlay(x, acc) {
      const L = selLayer(); if (!this.ok(L) || selLayers().length > 1) return;
      const ev = evalLayer(L, S.t), b = this.box(L, ev), w = this.pts(L), n = this.n(L), T = View.T(layerWorld(L, S.t, ev)), H = warpUV(w), m = (u, v) => { const q = H(u, v); return T(q[0], q[1]); };
      const line = (f, steps = 24) => { x.beginPath(); for (let s = 0; s <= steps; s++) { const q = f(s / steps); s ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1]); } x.stroke(); };
      x.save(); x.lineWidth = 1;
      // faint original box
      const R = warpRect(b, 2), Rs = [0, 1, 2, 3].map(i => T(R[i * 2], R[i * 2 + 1])); x.strokeStyle = 'rgba(255,255,255,.16)'; x.beginPath(); Rs.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1])); x.closePath(); x.stroke();
      // mesh preview
      x.strokeStyle = 'rgba(255,255,255,.35)'; x.setLineDash([3, 4]); const div = n === 2 ? 4 : (n - 1) * 2;
      for (let k = 1; k < div; k++) { if (n > 2 && k % 2 === 0) continue; line(t => m(k / div, t)); line(t => m(t, k / div)); }
      x.setLineDash([]); x.strokeStyle = acc; x.lineWidth = 1.5;
      for (let k = 0; k < n; k++) { if (n > 2 || k === 0 || k === n - 1) { line(t => m(k / (n - 1), t)); line(t => m(t, k / (n - 1))); } }
      const c = this.scr(L);
      if (n === 2) for (let i = 0; i < 4; i++) { const a = c[i], bb = c[(i + 1) % 4]; x.fillStyle = '#fff'; x.strokeStyle = acc; x.lineWidth = 1.5; x.beginPath(); x.arc((a[0] + bb[0]) / 2, (a[1] + bb[1]) / 2, 3.5, 0, 7); x.fill(); x.stroke(); }
      const names = ['TL', 'TR', 'BR', 'BL'];
      if (L.warpOn && L.warpMode === 'bez') { x.restore(); return; }
      c.forEach((q, i) => { const corner = n === 2 || [0, n - 1, n * n - 1, n * (n - 1)].includes(i); x.fillStyle = corner ? acc : '#fff'; x.strokeStyle = corner ? '#fff' : acc; x.lineWidth = 2; const r = corner ? 6 : 5; x.fillRect(q[0] - r, q[1] - r, r * 2, r * 2); x.strokeRect(q[0] - r, q[1] - r, r * 2, r * 2); if (n === 2) { x.fillStyle = '#fff'; x.font = '600 9px system-ui'; x.fillText(names[i], q[0] + 9, q[1] - 7); } });
      x.restore();
    },
    showBar() {
      this.hideBar(); const L = selLayer();
      const bez = L && L.warpOn && L.warpMode === 'bez';
      const mode = dd([['persp', 'Perspective (4 corners)'], ['env3', 'Envelope 3 × 3'], ['env4', 'Envelope 4 × 4'], ...(bez ? [['bez', 'Envelope (Bézier)']] : [])], bez ? 'bez' : L && this.ok(L) ? (this.n(L) === 4 ? 'env4' : this.n(L) === 3 ? 'env3' : 'persp') : 'persp', v => { const L2 = selLayer(); if (this.ok(L2) && v !== 'bez') { this.setMode(L2, v); this.showBar(); } }, { style: 'width:170px', title: 'Perspective keeps straight lines straight. Envelope bends the layer through a grid of handles (barrels, flags, curved screens).' });
      const reset = h('button', { class: 'btn sm', onclick: () => { const L2 = selLayer(); if (!this.ok(L2)) return; L2.warpOn = false; delete L2.props.warp; commit('Remove warp'); UI.refreshAll(); View.request(); } }, 'Reset');
      const bake = h('button', { class: 'btn sm', title: 'Turn the warped result into a plain path (current frame) — handy for editing nodes afterwards', onclick: () => bakeWarp(selLayer()) }, 'Bake into path');
      const done = h('button', { class: 'btn sm primary', onclick: () => setTool('select') }, 'Done');
      this.bar = h('div', { id: 'warpbar', class: 'floatbar' }, h('span', { class: 'nlab grip', title: 'Drag to move' }, '⋮⋮ Warp'), mode, reset, bake, done, h('span', { class: 'unit' }, 'drag handles (they snap) · Shift locks an axis · drag inside to slide · double-click a handle to reset it'));
      $('#viewport').append(this.bar); makeFloatDraggable(this.bar, 'warpBarPos');
    },
    hideBar() { if (this.bar) this.bar.remove(); this.bar = null; },
  },
  /* ---- envelope warp: tools/envelope-tool.ts ---- */
  envelope: EnvelopeTool,
  /* ---- gradient (G): tools/gradient-tool.ts ---- */
  gradient: GradientTool,
  /* ---- shape builder (X) ---- */
  builder: {
    cursor: () => 'crosshair',
    down(e, p) { if (!Builder.st) return; Builder.down(e, p); View.drag = { tool: 'builder' }; },
    move(e, p) { Builder.move(e, p, true); },
    up() { Builder.up(); },
    overlay(x) { Builder.draw(x); },
  },
};
