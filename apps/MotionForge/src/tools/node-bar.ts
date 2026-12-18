import { bar, ControlBar, type BarGroups } from '../ui/control-bar';
import { setValue } from '../anim/keyframes';
import { layerWorld } from '@forge/motion/render/geometry';
import { splitSeg } from '@forge/motion/core/geometry/path';
import { commit } from '../core/history';
import { getProp } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { deep } from '@forge/motion/core/util';
import { S } from '../state/app-state';
import { Nodes, exitNodeEdit } from './node-editor';
import { breakNodes, deleteSegments, joinSelected, joinWithSegment } from './path-ops';
import { UI } from '../ui/ui';


/* The node tool's part of the control bar. */
export const NodeBar = {
  /** Show the node tool's current state in the bar. */
  update() { ControlBar.refresh(); },
  groups(L: any): BarGroups {
    const n = S.selVerts.size;
    const run = (fn: () => void) => () => { fn(); ControlBar.rebuild(); };
    // The middle of the selected nodes, in composition space; X / Y move them together.
    const centre = () => {
      const path = evalProp(L, 'path', S.t), M = layerWorld(L, S.t);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); const v = path[si]?.p[vi]; if (!v) continue; const q = M.transformPoint(new DOMPoint(v[0], v[1])); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
      return Number.isFinite(x0) ? [(x0 + x1) / 2, (y0 + y1) / 2] : [0, 0];
    };
    const moveTo = (axis: 0 | 1, to: number, final: boolean) => {
      const d = to - centre()[axis], inv = layerWorld(L, S.t).inverse();
      const l = new DOMMatrix([inv.a, inv.b, inv.c, inv.d, 0, 0]).transformPoint(new DOMPoint(axis ? 0 : d, axis ? d : 0));
      const path = deep(evalProp(L, 'path', S.t));
      for (const k of S.selVerts) { const [si, vi] = k.split(':').map(Number); const v = path[si]?.p[vi]; if (v) { v[0] = Math.round((v[0] + l.x) * 1000) / 1000; v[1] = Math.round((v[1] + l.y) * 1000) / 1000; } }
      setValue(L, 'path', path); UI.live(); if (final) commit('Move nodes');
    };
    const radius = Nodes.radiusValue(L);
    return [
      [bar.act('nodeInsert', 'Insert nodes between the selected ones (Insert, or double-click a segment)', run(() => Nodes.insertSelected(L)), { disabled: n < 2 }),
        bar.act('nodeDelete', 'Delete the selected nodes (Del)', run(() => { deleteSelVerts(L); commit('Delete nodes'); UI.live(); }), { disabled: !n })],
      [bar.act('nodeJoin', 'Join nodes (Shift+J)', run(() => joinSelected(L)), { disabled: n < 2 }),
        bar.act('nodeBreak', 'Break the path at the nodes (Shift+B)', run(() => breakNodes(L)), { disabled: !n })],
      [bar.act('nodeJoinSeg', 'Join two end nodes with a segment (Alt+J)', run(() => joinWithSegment(L)), { disabled: n !== 2 }),
        bar.act('nodeDelSeg', 'Delete the segment between two nodes (Alt+B)', run(() => deleteSegments(L)), { disabled: n < 2 })],
      [bar.act('nodeCusp', 'Sharp node (Shift+C): it can be rounded', run(() => Nodes.setType(L, 'corner')), { disabled: !n }),
        bar.act('nodeSmooth', 'Smooth node (Shift+S)', run(() => Nodes.setType(L, 'smooth')), { disabled: !n }),
        bar.act('nodeSymmetric', 'Symmetric node (Shift+Y)', run(() => Nodes.setType(L, 'symmetric')), { disabled: !n }),
        bar.act('nodeAuto', 'Auto-smooth (Shift+A)', run(() => Nodes.setType(L, 'auto')), { disabled: !n })],
      [bar.act('segLine', 'Make the segments straight (Shift+L)', run(() => Nodes.segType(L, 'line')), { disabled: n < 2 }),
        bar.act('segCurve', 'Make the segments curved (Shift+U)', run(() => Nodes.segType(L, 'curve')), { disabled: n < 2 })],
      [bar.act('link', 'Close / open the path', run(() => { const c = !evalProp(L, 'path', S.t).every((s: any) => s.c); mapPathValues(L, (v: any[]) => v.map((s) => ({ c, p: s.p }))); commit(c ? 'Close path' : 'Open path'); UI.live(); })),
        bar.act('reverse', 'Reverse direction', run(() => { const len = evalProp(L, 'path', S.t).length; for (let i = 0; i < len; i++) reverseSubAll(L, i); commit('Reverse path'); UI.live(); }))],
      n ? [bar.num({ label: 'X', title: 'X of the selected nodes (their middle)', get: () => centre()[0], set: (v, f) => moveTo(0, v, f) }),
        bar.num({ label: 'Y', title: 'Y of the selected nodes (their middle)', get: () => centre()[1], set: (v, f) => moveTo(1, v, f) })] : [],
      radius == null ? [] : [bar.num({ icon: 'roundrect', title: 'Round the selected corner nodes (or drag the dot inside a corner)', min: 0, width: 72, get: () => Nodes.radiusValue(L) ?? 0, set: (v, f) => Nodes.setRadius(L, v, f) })],
      [bar.btn('Done', 'Done (Enter / Esc)', () => exitNodeEdit(), { primary: true })],
    ];
  },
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
