import * as booleans from '../engine/boolean';
import { Keys } from '../app/keymap';
import { css } from '../core/color';
import { flatten } from '../core/geometry/path';
import { commit } from '../core/history';
import { removeLayer, selectMany, setTool } from '../core/layer-ops';
import { evalLayer } from '../core/model/interp';
import { copyPaints } from '../core/model/paints';
import { P, newLayer, setStatic } from '../core/model/project';
import { $, clamp, deep, h, uid } from '../core/util';
import { centerPath } from '../io/svg-import';
import { layerShape, layerWorld } from '../render/geometry';
import { S, layerById, selLayers } from '../state/app-state';
import { Fit } from './curve-fit';
import { makeFloatDraggable } from '../ui/components/float-drag';
import { toast } from '../ui/components/toast';
import { cssVar } from '../ui/theme';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';


/* ================= shape builder (Inkscape style, isolates the selection) ================= */
export const Builder = {
  st: null, bar: null,
  regionOf(L) {
    const ev = evalLayer(L, S.t), M = layerWorld(L, S.t, ev), subs = layerShape(L, ev) || [];
    let reg: any = null;
    for (const f of flatten(subs.filter(s => s.c))) {
      const ring = f.pts.map(q => { const w = M.transformPoint(new DOMPoint(q[0], q[1])); return [w.x, w.y]; }); if (ring.length < 3) continue;
      const poly = [[ring]]; reg = reg ? booleans.xor(reg, poly) : poly;
    }
    return reg;
  },
  area(mp) { let a = 0; for (const poly of mp) poly.forEach((ring, ri) => { let s = 0; for (let i = 0, n = ring.length; i < n; i++) { const p = ring[i], q = ring[(i + 1) % n]; s += p[0] * q[1] - q[0] * p[1]; } a += (ri ? -1 : 1) * Math.abs(s / 2); }); return a; },
  start() {
    const Ls = selLayers().filter(l => l.type === 'path' || l.type === 'shape');
    if (Ls.length < 2) { toast('Select 2 or more shapes / paths first (Shift+click), then use the Shape builder'); setTool('select'); return false; }
    let frags: any[] = [];
    try {
      const order = [...Ls].sort((a, b) => P.layers.indexOf(b) - P.layers.indexOf(a)); // bottom first
      for (const L of order) {
        const R = this.regionOf(L); if (!R || !R.length) continue;
        const next: any[] = [];
        for (const f of frags) { const i = booleans.intersection(f.mp, R), d = booleans.difference(f.mp, R); if (i.length) next.push({ mp: i, src: [...f.src, L.id] }); if (d.length) next.push({ mp: d, src: f.src }); }
        const rest = frags.length ? booleans.difference(R, ...frags.map(f => f.mp)) : R; if (rest.length) next.push({ mp: rest, src: [L.id] });
        frags = next;
      }
    } catch (e) { console.error(e); toast('Could not split these shapes'); setTool('select'); return false; }
    const pieces: any[] = [];
    for (const f of frags) for (const poly of f.mp) { const mp = [poly]; if (this.area(mp) > 0.4) pieces.push({ mp, src: f.src, gid: 0, del: false }); }
    this.st = { ids: Ls.map(l => l.id), pieces, gid: 0 };
    this.showBar(); View.request(); return true;
  },
  fragAt(c) { const B = this.st; if (!B) return null; const x = View.hitCtx; for (let i = B.pieces.length - 1; i >= 0; i--) { const f = B.pieces[i]; if (x.isPointInPath(this.path2d(f), c[0], c[1], 'evenodd')) return f; } return null; },
  path2d(f) { if (f._p) return f._p; const P2 = new Path2D(); for (const poly of f.mp) for (const ring of poly) { ring.forEach((q, i) => i ? P2.lineTo(q[0], q[1]) : P2.moveTo(q[0], q[1])); P2.closePath(); } return f._p = P2; },
  mark(f, D) { if (D.hit.has(f)) return; D.hit.add(f); if (D.mode === 'del') { f.del = true; f.gid = 0; } else { f.del = false; f.gid = D.gid; } },
  colorOf(f) { const top = f.src.map(layerById).filter(Boolean).sort((a, b) => P.layers.indexOf(a) - P.layers.indexOf(b))[0]; const ev = top ? evalLayer(top, S.t) : null; const p = ev && ev.fill; return { top, css: p && p.type === 'solid' ? css(p.color) : p && p.stops ? css(p.stops[0][1]) : '#888' }; },
  draw(x) {
    const B = this.st; if (!B) return; const d = View.dpr;
    x.save(); x.fillStyle = cssVar('paste'); x.globalAlpha = 0.86; x.fillRect(0, 0, View.vw, View.vh); x.globalAlpha = 1;
    x.setTransform(d * S.zoom, 0, 0, d * S.zoom, d * S.panX, d * S.panY);
    const hov = View.mouse ? this.fragAt(View.mouse.c) : null, colors = ['#3ddc97', '#4cc9f0', '#ffcc33', '#ff7ad9', '#a98bff', '#ff9a4d'];
    for (const f of B.pieces) {
      const P2 = this.path2d(f);
      if (f.del) { x.fillStyle = 'rgba(229,72,77,.18)'; x.fill(P2, 'evenodd'); }
      else { x.fillStyle = this.colorOf(f).css; x.fill(P2, 'evenodd'); if (f.gid) { x.fillStyle = colors[f.gid % colors.length]; x.globalAlpha = 0.45; x.fill(P2, 'evenodd'); x.globalAlpha = 1; } }
      x.lineWidth = 1 / S.zoom; x.strokeStyle = f.del ? '#e5484d' : 'rgba(255,255,255,.85)'; x.setLineDash(f.del ? [3 / S.zoom, 3 / S.zoom] : []); x.stroke(P2);
      if (f === hov) { x.fillStyle = Keys.alt ? 'rgba(229,72,77,.35)' : 'rgba(255,255,255,.28)'; x.fill(P2, 'evenodd'); }
    }
    x.restore(); x.setTransform(d, 0, 0, d, 0, 0);
  },
  apply() {
    const B = this.st; if (!B) return; const groups = new Map(); let lone = 0;
    for (const f of B.pieces) { if (f.del) continue; const key = f.gid ? 'g' + f.gid : 'p' + (lone++); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(f); }
    const originals = B.ids.map(layerById).filter(Boolean), topIdx = Math.min(...originals.map(l => P.layers.indexOf(l)));
    const made: any[] = [];
    for (const [, fs] of groups) {
      let mp = fs[0].mp; try { if (fs.length > 1) mp = (booleans.union as any)(...fs.map(f => f.mp)); } catch (e) { }
      const subs: any[] = []; for (const poly of mp) for (const ring of poly) { const pts = ring.slice(0, -1); const sub = Fit.ring(pts, 0.35, 35); if (sub) subs.push(sub); }
      if (!subs.length) continue;
      const { top } = this.colorOf(fs[0]);
      const L = newLayer('path', { name: (top ? top.name : 'Shape') + ' piece' });
      const c = centerPath(subs); setStatic(L, 'path', subs); setStatic(L, 'position', [Math.round(c[0] * 100) / 100, Math.round(c[1] * 100) / 100]);
      if (top) {
        // The piece takes the top shape's look as it is at this moment: every fill, stroke and stroke setting.
        const ev = evalLayer(top, S.t); copyPaints(top, L, () => uid('k'));
        for (const n of Object.keys(L.props)) if (/^(fill|stroke|strokeWidth|dashOffset)\d*$/.test(n)) setStatic(L, n, deep(ev[n]));
        for (const n of Object.keys(L.props)) delete L.props[n].k;
        setStatic(L, 'opacity', ev.opacity);
      }
      made.push(L);
    }
    for (const o of originals) removeLayer(o.id);
    P.layers.splice(clamp(topIdx, 0, P.layers.length), 0, ...made);
    this.end(); S.tool = 'select';
    if (made.length) selectMany(made.map(l => l.id), false);
    commit('Shape builder'); UI.refreshAll(); toast(`Shape builder: ${made.length} shape${made.length === 1 ? '' : 's'}`);
  },
  end() { this.st = null; if (this.bar) this.bar.remove(); this.bar = null; View.request(); },
  cancel() { this.end(); setTool('select'); },
  showBar() {
    if (this.bar) this.bar.remove();
    this.bar = h('div', { id: 'builderbar', class: 'floatbar' }, h('span', { class: 'nlab grip', title: 'Drag to move' }, 'Shape builder'), h('span', { class: 'unit' }, 'Drag over pieces to merge · Alt+drag to delete · Enter applies'), h('span', { class: 'nsep' }), h('button', { class: 'btn sm', onclick: () => this.cancel() }, 'Cancel'), h('button', { class: 'btn sm primary', onclick: () => this.apply() }, 'Apply'));
    $('#viewport').append(this.bar); makeFloatDraggable(this.bar, 'builderBarPos');
  },
};
