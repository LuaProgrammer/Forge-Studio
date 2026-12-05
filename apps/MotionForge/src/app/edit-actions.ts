import { copyKeys, deleteSelKeys, keyClip, pasteKeys, setKeyClip, setValue } from '../anim/keyframes';
import { runCmd } from './commands';
import { KeyMap } from './keymap';
import { normalizeOrder, withSubtree } from '../core/groups';
import { commit } from '../core/history';
import { duplicateLayer, selectMany } from '../core/layer-ops';
import { evalProp } from '../core/model/motion';
import { P } from '../core/model/project';
import { deep, fmtNum, uid } from '../core/util';
import { Prefs } from '../state/prefs';
import { C } from '../demos/demos';
import { S, layerById, selLayer, selLayers, topSelLayers } from '../state/app-state';
import { NodeBar, deleteSelVerts } from '../tools/node-bar';
import { toast } from '../ui/components/toast';
import { buildOptions } from '../ui/options-bar';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';


export function toggleTransparent() { if (P.bg) { P._lastBg = P.bg; P.bg = null; } else P.bg = P._lastBg || C('#1e1e1e'); commit(P.bg ? 'Solid background' : 'Transparent background'); buildOptions(); UI.statusChips(); View.request(); toast(P.bg ? 'Solid background — exported with your background color' : 'Transparent background — exported with alpha'); }
/* Ctrl+D: duplicate; if the last copies were moved / rotated / scaled, the new copies get the same change again */
export let DupState: any = null;
export function trOf(L) { return { p: evalProp(L, 'position', S.t).slice(), r: evalProp(L, 'rotation', S.t), s: evalProp(L, 'scale', S.t).slice() }; }
export function dupRepeat() {
  const ls = topSelLayers(); if (!ls.length) return;
  const same = DupState && DupState.ids.length === ls.length && ls.every(l => DupState.ids.includes(l.id));
  let delta: any = null;
  if (same) {
    const moved = ls.map(l => { const a = DupState.init[l.id], b = trOf(l); return { dp: [b.p[0] - a.p[0], b.p[1] - a.p[1]], dr: b.r - a.r, ds: [a.s[0] ? b.s[0] / a.s[0] : 1, a.s[1] ? b.s[1] / a.s[1] : 1] }; })[0];
    const changed = Math.hypot(moved.dp[0], moved.dp[1]) > 1e-6 || Math.abs(moved.dr) > 1e-6 || Math.abs(moved.ds[0] - 1) > 1e-6 || Math.abs(moved.ds[1] - 1) > 1e-6;
    delta = changed ? moved : DupState.delta;
  }
  const made = ls.map(L => duplicateLayer(L));
  if (delta) for (const n of made) { const t = trOf(n); setValue(n, 'position', [Math.round((t.p[0] + delta.dp[0]) * 100) / 100, Math.round((t.p[1] + delta.dp[1]) * 100) / 100]); if (Math.abs(delta.dr) > 1e-6) setValue(n, 'rotation', Math.round((t.r + delta.dr) * 100) / 100); if (Math.abs(delta.ds[0] - 1) > 1e-6 || Math.abs(delta.ds[1] - 1) > 1e-6) setValue(n, 'scale', [Math.round(t.s[0] * delta.ds[0] * 100) / 100, Math.round(t.s[1] * delta.ds[1] * 100) / 100]); }
  DupState = { ids: made.map(l => l.id), init: Object.fromEntries(made.map(l => [l.id, trOf(l)])), delta };
  selectMany(made.map(l => l.id), false); commit('Duplicate'); UI.refreshAll();
  if (delta) toast(`Duplicated with the same change (${fmtNum(delta.dp[0], 1)}, ${fmtNum(delta.dp[1], 1)}${Math.abs(delta.dr) > 1e-6 ? ', ' + fmtNum(delta.dr, 1) + '°' : ''})`);
  else if (!same) toast('Duplicated — move / rotate the copy, then press ' + KeyMap.label('layer.dup') + ' again to repeat that step');
}
export function doCopy() { if (S.selKeys.size) { copyKeys(); toast(`Copied ${S.selKeys.size} keyframe${S.selKeys.size > 1 ? 's' : ''}`); return; } const ls = selLayers(); if (ls.length) { Clip.layers = deep(withSubtree(topSelLayers())); setKeyClip(null); toast(ls.length > 1 ? `Copied ${ls.length} layers` : 'Copied layer'); } }
export const Clip = { layers: null };
export function doPaste() {
  if (keyClip && selLayer()) { if (pasteKeys()) { commit('Paste keyframes'); UI.refreshAll(); } return; }
  if (Clip.layers && Clip.layers.length) {
    const map: any = {}, made = deep(Clip.layers).map(n => { const id = uid('L'); map[n.id] = id; n.id = id; for (const k in n.props) if (n.props[k].k) n.props[k].k.forEach(kf => kf.id = uid('k')); return n; });
    for (const n of made) { if (map[n.parent]) n.parent = map[n.parent]; else if (n.parent && !layerById(n.parent)) n.parent = null; if (map[n.matte]) n.matte = map[n.matte]; else if (n.matte && !layerById(n.matte)) n.matte = null; }
    const L0 = selLayer(); const i = L0 ? P.layers.indexOf(L0) : 0; P.layers.splice(Math.max(0, i), 0, ...made); normalizeOrder(); const madeIds = new Set(made.map(n => n.id)); selectMany(made.filter(n => !madeIds.has(n.parent)).map(l => l.id), false); commit('Paste'); UI.refreshAll();
  }
}
export function doDelete() {
  const L = selLayer();
  if (S.mode !== 'animate') return;
  if (S.tool === 'node' && L && L.type === 'path') { if (S.selVerts.size) { deleteSelVerts(L); commit('Delete nodes'); UI.live(); NodeBar.update(); } return; }
  if (S.selKeys.size) { deleteSelKeys(); commit('Delete keyframes'); UI.refreshAll(); return; }
  if (L) runCmd('layer.del');
}
/** Ctrl+X: copy the selected keyframes or layers, then remove them. */
export function doCut() {
  if (S.mode !== 'animate' || S.tool === 'node') return;
  if (!S.selKeys.size && !selLayers().length) return;
  doCopy();
  doDelete();
}
/** Arrow keys: move the selected layers on the canvas by the nudge distance (×10) or by one screen pixel. */
export function nudge(dx: number, dy: number, by: 1 | 10 | 'pixel' = 1) {
  if (S.mode !== 'animate') return;
  const ls = topSelLayers().filter((l) => !l.locked);
  if (!ls.length) return;
  const dist = by === 'pixel' ? 1 / S.zoom : (Prefs.nudge || 2) * by;
  for (const L of ls) {
    const pos = evalProp(L, 'position', S.t), d = View.toParentDelta(L, [dx * dist, dy * dist]);
    setValue(L, 'position', [Math.round((pos[0] + d[0]) * 100) / 100, Math.round((pos[1] + d[1]) * 100) / 100]);
  }
  commit('Nudge');
  UI.live();
}
