import { ControlBar } from '../ui/control-bar';
import { freshLayers } from '@forge/motion/core/refs';
import { ancestorsOf, descendantsOf, effLocked, effVisible, isGroup, normalizeOrder, withSubtree } from '@forge/motion/core/groups';
import { evalLayer, getProp } from '@forge/motion/core/model/interp';
import { P } from '@forge/motion/core/model/project';
import { clamp, deep, uid } from '@forge/motion/core/util';
import { decompose, isAncestor, layerBounds, layerMatrix, layerWorld, parentWorld } from '@forge/motion/render/geometry';
import { S, layerById, selLayer, selLayers } from '../state/app-state';
import { Tools } from '../tools/canvas-tools';
import { enterNodeEdit } from '../tools/node-editor';
import { Pick } from '../tools/pick';
import { Builder } from '../tools/shape-builder';
import { TextEdit } from '../tools/text-edit';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';


/* ================= layer ops ================= */
/** While a path's nodes are being edited, the editor keeps the focus: no other layer can be picked until it is left (Esc / Enter). */
export function nodeFocusHolds(ids: any[]) {
  if (S.tool !== 'node' || !S.nodeEdit || !layerById(S.nodeEdit)) return false;
  if (ids.length === 1 && ids[0] === S.nodeEdit) return false;
  toast('Editing nodes — press Esc or Enter to leave before selecting something else'); return true;
}
/** Every layer that can be picked: shown, and not locked (itself or through its group). */
export const selectableLayers = () => P.layers.filter((l) => effVisible(l) && !effLocked(l));
export function selectLayer(id) {
  if (id && nodeFocusHolds([id])) return;
  const multi = selLayers().length > 1;
  if (S.sel !== id || multi) {
    S.sel = id; S.selSet = new Set(id ? [id] : []); S.selVerts.clear(); if (S.pen && S.pen.lid !== id) View.finishPen();
    if (S.tool === 'node') { const L = layerById(id); if (L && (L.type === 'path' || L.type === 'shape')) S.nodeEdit = id; }
    UI.refreshProps(); UI.refreshTimeline();
  }
  View.request();
}
export function toggleSelect(id) {
  if (nodeFocusHolds([id])) return;
  selLayers(); const set = new Set(S.selSet);
  if (set.has(id)) { set.delete(id); S.sel = set.size ? [...set][set.size - 1] : null; } else { set.add(id); S.sel = id; }
  S.selSet = set; S.selVerts.clear(); UI.refreshProps(); UI.refreshTimeline(); View.request();
}
export function selectMany(ids, add) {
  if (ids.length && nodeFocusHolds(ids)) return;
  selLayers(); const set = add ? new Set(S.selSet) : new Set<any>(); ids.forEach(i => set.add(i));
  S.selSet = set; S.sel = ids.length ? ids[ids.length - 1] : (set.size ? [...set][0] : null); UI.refreshProps(); UI.refreshTimeline(); View.request();
}
export function anchorWorld(L) { const ev = evalLayer(L, S.t), q = layerWorld(L, S.t, ev).transformPoint(new DOMPoint(ev.anchor[0], ev.anchor[1])); return [q.x, q.y]; }
export function addLayer(L, index?: any) { const L0 = selLayer(); let i = index ?? (L0 ? (isGroup(L0) ? P.layers.indexOf(L0) + 1 : P.layers.indexOf(L0)) : 0); P.layers.splice(Math.max(0, i), 0, L); if (index == null && L0 && !L.parent) { const pid = isGroup(L0) ? L0.id : L0.parent; if (pid) setParent(L, pid); } normalizeOrder(); S.sel = L.id; S.selVerts.clear(); UI.refreshAll(); }
export function removeLayer(id) { const L0 = layerById(id); if (L0 && isGroup(L0)) for (const d of descendantsOf(L0)) removeLayer(d.id); P.layers = P.layers.filter(l => l.id !== id); for (const l of P.layers) { if (l.matte === id) l.matte = null; if (l.parent === id) l.parent = null; if (l.follow && l.follow.path === id) delete l.follow; } if (S.sel === id) S.sel = null; if (S.nodeEdit === id) { S.nodeEdit = null; if (S.tool === 'node') S.tool = 'select'; } S.selKeys.clear(); }
export function duplicateLayer(L) { const made = freshLayers(withSubtree([L]), (id) => !!layerById(id)); made[0].name = L.name + ' copy'; P.layers.splice(P.layers.indexOf(L), 0, ...made); normalizeOrder(); S.sel = made[0].id; return made[0]; }
/**
 * Alt+click on an eye: show only this layer; again brings back what was shown before (as in SurfacePaint). The groups it
 * sits in are shown with it, and what is inside it stays as it is.
 */
let soloed: { id: string; was: Map<string, boolean> } | null = null;
export function soloLayer(L) {
  const keep = new Set([L.id, ...ancestorsOf(L).map((a) => a.id)]), inside = new Set(descendantsOf(L).map((d) => d.id));
  const others = P.layers.filter((l) => !inside.has(l.id)), only = others.every((l) => l.visible === keep.has(l.id));
  if (only) {
    const was = soloed?.id === L.id ? soloed.was : null; soloed = null;
    // Without a record (an old project) everything comes back except the mask sources, which are meant to be hidden.
    for (const l of others) l.visible = was?.get(l.id) ?? !P.layers.some((x) => x.matte === l.id);
    return false;
  }
  // Going from one solo layer to another keeps the first record.
  const was = soloed && layerById(soloed.id) && P.layers.filter((l) => l.visible && !l.parent).length === 1 ? soloed.was : new Map<string, boolean>(P.layers.map((l) => [l.id, l.visible]));
  soloed = { id: L.id, was };
  for (const l of others) l.visible = keep.has(l.id);
  return true;
}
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
  const pp = getProp(L, 'position'), pr = getProp(L, 'rotation'), ps = getProp(L, 'scale'), pk = getProp(L, 'skew');
  // Not turned, scaled or skewed over time: exactly the same place and shape, also out of a skewed or mirrored group.
  const still = !pr.k && !ps.k && !pk.k ? decompose(conv.multiply(layerMatrix(evalLayer(L, S.t))), evalLayer(L, S.t).anchor, { rotation: pr.v + rot, scale: ps.v }) : null;
  const mapPos = v => { const q = conv.transformPoint(new DOMPoint(v[0], v[1])); return [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100]; };
  pp.v = mapPos(pp.v); if (pp.k) pp.k.forEach(k => k.v = mapPos(k.v));
  pr.v = Math.round((pr.v + rot) * 100) / 100; if (pr.k) pr.k.forEach(k => k.v = Math.round((k.v + rot) * 100) / 100);
  const ms = v => [Math.round(v[0] * sx * 100) / 100, Math.round(v[1] * sy * 100) / 100]; ps.v = ms(ps.v); if (ps.k) ps.k.forEach(k => k.v = ms(k.v));
  if (still) { const r2 = v => Math.round(v * 100) / 100; pr.v = r2(still.rotation); ps.v = still.scale.map(r2); pk.v = r2(still.skew); }
  L.parent = pid || null; return true;
}
/** Tab / Shift+Tab: the next or previous layer in the list that can be selected. */
export function selectStep(step: 1 | -1) {
  const list = selectableLayers();
  if (!list.length) return;
  const i = list.findIndex((l) => l.id === S.sel);
  selectLayer(list[i < 0 ? (step > 0 ? 0 : list.length - 1) : (i + step + list.length) % list.length].id);
}
export function setTool(t) {
  if (S.pen && t !== 'pen') View.finishPen();
  if (S.textEdit) TextEdit.finish();
  if (Pick.active) Pick.cancel();
  if (Builder.st && t !== 'builder') Builder.leave();
  ControlBar.rebuild();
  if (t === 'builder') { if (S.tool === 'node') S.nodeEdit = null; S.tool = 'builder'; UI.toolbar(); if (!Builder.start()) return; View.request(); return; }
  if (t === 'node') { const L = selLayer(); if (L && (L.type === 'path' || L.type === 'shape')) { enterNodeEdit(L); return; } S.nodeEdit = null; S.tool = 'node'; UI.toolbar(); View.request(); toast('Click a path or shape to edit its nodes'); return; }
  if (S.tool === 'node') { S.nodeEdit = null; S.selVerts.clear(); }
  S.tool = t; UI.toolbar(); View.request();
}
