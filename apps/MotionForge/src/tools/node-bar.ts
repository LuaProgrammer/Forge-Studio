import { splitSeg } from '../core/geometry/path';
import { commit } from '../core/history';
import { getProp } from '../core/model/interp';
import { evalProp } from '../core/model/motion';
import { $, deep, fmtNum, h } from '../core/util';
import { S } from '../state/app-state';
import { Nodes, exitNodeEdit } from './node-editor';
import { breakNodes, deleteSegments, joinSelected, joinWithSegment } from './path-ops';
import { makeFloatDraggable } from '../ui/components/float-drag';
import { numInput } from '../ui/components/number-input';
import { UI } from '../ui/ui';
import { icon } from '../ui/icons';


/* floating node toolbar */
export const NodeBar = {
  el: null, rad: null,
  show() {
    this.hide();
    const b = (ic, t, fn) => { const e = h('button', { class: 'nbtn', title: t, html: ic }); e.onclick = fn; return e; };
    const L = () => Nodes.layer();
    const g = name => icon(name, 18);
    this.rad = numInput({ value: 0, min: 0, width: 50, live: v => { const l = L(); if (l) Nodes.setRadius(l, v, false); }, onChange: v => { const l = L(); if (l) Nodes.setRadius(l, v, true); } });
    this.el = h('div', { id: 'nodebar' },
      h('span', { class: 'nlab grip', title: 'Drag to move this bar · double-click to reset' }, '⋮⋮ Nodes'),
      b(g('nodeInsert'), 'Insert nodes between the selected ones (Insert, or double-click a segment)', () => L() && Nodes.insertSelected(L())),
      b(g('nodeDelete'), 'Delete selected nodes (Del)', () => { const l = L(); if (l && S.selVerts.size) { deleteSelVerts(l); commit('Delete nodes'); UI.live(); this.update(); } }),
      h('span', { class: 'nsep' }),
      b(g('nodeJoin'), 'Join nodes (Shift+J)', () => { const l = L(); if (l) { joinSelected(l); this.update(); } }),
      b(g('nodeBreak'), 'Break path at the nodes (Shift+B)', () => { const l = L(); if (l) { breakNodes(l); this.update(); } }),
      b(g('nodeJoinSeg'), 'Join two end nodes with a segment (Alt+J)', () => { const l = L(); if (l) { joinWithSegment(l); this.update(); } }),
      b(g('nodeDelSeg'), 'Delete the segment between two nodes (Alt+B)', () => { const l = L(); if (l) { deleteSegments(l); this.update(); } }),
      h('span', { class: 'nsep' }),
      b(g('nodeCusp'), 'Sharp node (Shift+C) — can be rounded', () => L() && Nodes.setType(L(), 'corner')),
      b(g('nodeSmooth'), 'Smooth node (Shift+S)', () => L() && Nodes.setType(L(), 'smooth')),
      b(g('nodeSymmetric'), 'Symmetric node (Shift+Y)', () => L() && Nodes.setType(L(), 'symmetric')),
      b(g('nodeAuto'), 'Auto-smooth (Shift+A)', () => L() && Nodes.setType(L(), 'auto')),
      h('span', { class: 'nsep' }),
      b(g('segLine'), 'Make segments straight (Shift+L)', () => L() && Nodes.segType(L(), 'line')),
      b(g('segCurve'), 'Make segments curved (Shift+U)', () => L() && Nodes.segType(L(), 'curve')),
      h('span', { class: 'nsep' }),
      b(g('link'), 'Close / open the path', () => { const l = L(); if (!l) return; const cur = evalProp(l, 'path', S.t); const c = !cur.every(s => s.c); mapPathValues(l, v => v.map(s => ({ c, p: s.p }))); commit(c ? 'Close path' : 'Open path'); UI.live(); }),
      b(g('reverse'), 'Reverse direction', () => { const l = L(); if (!l) return; const n = evalProp(l, 'path', S.t).length; for (let i = 0; i < n; i++) reverseSubAll(l, i); commit('Reverse path'); UI.live(); }),
      h('span', { class: 'nsep' }),
      h('span', { class: 'nlab', title: 'Round the selected corner nodes (or drag the pink handle on the canvas)' }, 'Radius'), this.rad,
      h('span', { class: 'nsep' }),
      h('button', { class: 'btn sm primary', onclick: () => exitNodeEdit(), title: 'Done (Enter / Esc)' }, 'Done')
    );
    $('#viewport').append(this.el); this.el.classList.add('floatbar'); makeFloatDraggable(this.el, 'nodeBarPos'); this.update();
  },
  hide() { if (this.el) this.el.remove(); this.el = null; },
  update() { if (!this.el) return; const L = Nodes.layer(); const r = L ? Nodes.radiusValue(L) : null; this.rad.disabled = r == null; if (document.activeElement !== this.rad) this.rad.value = r == null ? '' : fmtNum(r, 1); },
};
/* structure edits on path applied to every keyframe so vertex counts stay matched */
export function mapPathValues(L, fn) { const p = getProp(L, 'path'); p.v = fn(deep(p.v)); if (p.k) for (const k of p.k) k.v = fn(deep(k.v)); }
export function insertVertexAll(L, si, i, t) { mapPathValues(L, v => { if (v[si] && v[si].p.length > i) v[si] = splitSeg(v[si], i, t); return v; }); S.selVerts.clear(); S.selVerts.add(si + ':' + (i + 1)); }
export function reverseSubAll(L, si) { mapPathValues(L, v => { const s = v[si]; if (s) s.p = s.p.reverse().map(w => { const o = [w[0], w[1], w[4], w[5], w[2], w[3]]; if (w[6]) o[6] = w[6]; if (w[7]) o[7] = w[7]; return o; }); return v; }); }
export function deleteSelVerts(L) {
  const bySub: any = {}; for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); (bySub[si] = bySub[si] || []).push(vi); }
  mapPathValues(L, v => { for (const si in bySub) { const s = v[si]; if (!s) continue; bySub[si].sort((a, b) => b - a).forEach(vi => s.p.splice(vi, 1)); } return v.filter(s => s.p.length >= 2); });
  S.selVerts.clear();
}
