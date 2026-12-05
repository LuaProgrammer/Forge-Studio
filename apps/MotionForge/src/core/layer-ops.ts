import { descendantsOf, isGroup, normalizeOrder, withSubtree } from './groups';
import { evalLayer, getProp } from './model/interp';
import { P } from './model/project';
import { clamp, deep, uid } from './util';
import { isAncestor, layerBounds, layerMatrix, layerWorld, parentWorld } from '../render/geometry';
import { S, layerById, selLayer, selLayers } from '../state/app-state';
import { Tools } from '../tools/canvas-tools';
import { NodeBar } from '../tools/node-bar';
import { enterNodeEdit } from '../tools/node-editor';
import { Pick } from '../tools/pick';
import { Builder } from '../tools/shape-builder';
import { TextEdit } from '../tools/text-edit';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';


/* ================= layer ops ================= */
export function selectLayer(id) {
  const multi = selLayers().length > 1;
  if (S.sel !== id || multi) {
    S.sel = id; S.selSet = new Set(id ? [id] : []); S.selVerts.clear(); if (S.pen && S.pen.lid !== id) View.finishPen();
    if (S.tool === 'node') { const L = layerById(id); if (L && L.type === 'path') S.nodeEdit = id; else if (!id) { } }
    UI.refreshProps(); UI.refreshTimeline();
  }
  View.request();
}
export function toggleSelect(id) {
  selLayers(); const set = new Set(S.selSet);
  if (set.has(id)) { set.delete(id); S.sel = set.size ? [...set][set.size - 1] : null; } else { set.add(id); S.sel = id; }
  S.selSet = set; S.selVerts.clear(); UI.refreshProps(); UI.refreshTimeline(); View.request();
}
export function selectMany(ids, add) {
  selLayers(); const set = add ? new Set(S.selSet) : new Set<any>(); ids.forEach(i => set.add(i));
  S.selSet = set; S.sel = ids.length ? ids[ids.length - 1] : (set.size ? [...set][0] : null); UI.refreshProps(); UI.refreshTimeline(); View.request();
}
export function anchorWorld(L) { const ev = evalLayer(L, S.t), q = layerWorld(L, S.t, ev).transformPoint(new DOMPoint(ev.anchor[0], ev.anchor[1])); return [q.x, q.y]; }
export function addLayer(L, index?: any) { const L0 = selLayer(); let i = index ?? (L0 ? (isGroup(L0) ? P.layers.indexOf(L0) + 1 : P.layers.indexOf(L0)) : 0); P.layers.splice(Math.max(0, i), 0, L); if (index == null && L0 && !L.parent) { const pid = isGroup(L0) ? L0.id : L0.parent; if (pid) setParent(L, pid); } normalizeOrder(); S.sel = L.id; S.selVerts.clear(); UI.refreshAll(); }
export function removeLayer(id) { const L0 = layerById(id); if (L0 && isGroup(L0)) for (const d of descendantsOf(L0)) removeLayer(d.id); P.layers = P.layers.filter(l => l.id !== id); for (const l of P.layers) { if (l.matte === id) l.matte = null; if (l.parent === id) l.parent = null; } if (S.sel === id) S.sel = null; if (S.nodeEdit === id) { S.nodeEdit = null; if (S.tool === 'node') { S.tool = 'select'; NodeBar.hide(); } } S.selKeys.clear(); }
export function duplicateLayer(L) { const src = withSubtree([L]), map: any = {}; const made = deep(src).map(n => { const id = uid('L'); map[n.id] = id; n.id = id; for (const k in n.props) if (n.props[k].k) n.props[k].k.forEach(kf => kf.id = uid('k')); return n; }); for (const n of made) { if (map[n.parent]) n.parent = map[n.parent]; if (map[n.matte]) n.matte = map[n.matte]; } made[0].name = L.name + ' copy'; P.layers.splice(P.layers.indexOf(L), 0, ...made); normalizeOrder(); S.sel = made[0].id; return made[0]; }
export function moveLayer(L, d) { const i = P.layers.indexOf(L), j = clamp(i + d, 0, P.layers.length - 1); if (i === j) return false; P.layers.splice(i, 1); P.layers.splice(j, 0, L); return true; }
export function centerAnchor(L) {
  const ev = evalLayer(L, S.t), b = layerBounds(L, ev), na = [b.x + b.w / 2, b.y + b.h / 2];
  const m = layerMatrix(ev), q0 = m.transformPoint(new DOMPoint(ev.anchor[0], ev.anchor[1])), q1 = m.transformPoint(new DOMPoint(na[0], na[1]));
  const dx = q1.x - q0.x, dy = q1.y - q0.y;
  const pa = getProp(L, 'anchor'), pp = getProp(L, 'position');
  const da = [na[0] - ev.anchor[0], na[1] - ev.anchor[1]];
  if (pa.k) pa.k.forEach(k => { k.v = [k.v[0] + da[0], k.v[1] + da[1]]; }); pa.v = [pa.v[0] + da[0], pa.v[1] + da[1]];
  if (pp.k) pp.k.forEach(k => { k.v = [k.v[0] + dx, k.v[1] + dy]; }); pp.v = [pp.v[0] + dx, pp.v[1] + dy];
}
/* parent a layer while keeping it visually in place (at the current time) */
export function setParent(L, pid) {
  if (pid === L.id) return false; const par = pid ? layerById(pid) : null; if (pid && (!par || isAncestor(L, par))) { toast('That would create a loop'); return false; }
  const oldPW = parentWorld(L, S.t), newPW = par ? layerWorld(par, S.t) : new DOMMatrix();
  const conv = newPW.inverse().multiply(oldPW);
  const rot = Math.atan2(conv.b, conv.a) * 180 / Math.PI, sx = Math.hypot(conv.a, conv.b), sy = Math.hypot(conv.c, conv.d);
  const pp = getProp(L, 'position'), pr = getProp(L, 'rotation'), ps = getProp(L, 'scale');
  const mapPos = v => { const q = conv.transformPoint(new DOMPoint(v[0], v[1])); return [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100]; };
  pp.v = mapPos(pp.v); if (pp.k) pp.k.forEach(k => k.v = mapPos(k.v));
  pr.v = Math.round((pr.v + rot) * 100) / 100; if (pr.k) pr.k.forEach(k => k.v = Math.round((k.v + rot) * 100) / 100);
  const ms = v => [Math.round(v[0] * sx * 100) / 100, Math.round(v[1] * sy * 100) / 100]; ps.v = ms(ps.v); if (ps.k) ps.k.forEach(k => k.v = ms(k.v));
  L.parent = pid || null; return true;
}
/** Tab / Shift+Tab: the next or previous layer in the list that can be selected. */
export function selectStep(step: 1 | -1) {
  const list = P.layers.filter((l) => l.visible && !l.locked);
  if (!list.length) return;
  const i = list.findIndex((l) => l.id === S.sel);
  selectLayer(list[i < 0 ? (step > 0 ? 0 : list.length - 1) : (i + step + list.length) % list.length].id);
}
export function setTool(t) {
  if (S.pen && t !== 'pen') View.finishPen();
  if (S.textEdit) TextEdit.finish();
  if (Pick.active) Pick.cancel();
  if (Builder.st && t !== 'builder') Builder.leave();
  if (t === 'gradient') Tools.gradient.showBar(); else Tools.gradient.hideBar();
  if (t === 'warp') Tools.warp.showBar(); else Tools.warp.hideBar();
  if (t === 'envelope') Tools.envelope.showBar(); else Tools.envelope.hideBar();
  if (t === 'pencil') Tools.pencil.showBar(); else Tools.pencil.hideBar();
  if (t === 'builder') { if (S.tool === 'node') { S.nodeEdit = null; NodeBar.hide(); } S.tool = 'builder'; UI.toolbar(); if (!Builder.start()) return; View.request(); return; }
  if (t === 'node') { const L = selLayer(); if (L && (L.type === 'path' || L.type === 'shape')) { enterNodeEdit(L); return; } S.nodeEdit = null; S.tool = 'node'; NodeBar.show(); UI.toolbar(); View.request(); toast('Click a path or shape to edit its nodes'); return; }
  if (S.tool === 'node') { S.nodeEdit = null; S.selVerts.clear(); NodeBar.hide(); }
  S.tool = t; UI.toolbar(); View.request();
}
