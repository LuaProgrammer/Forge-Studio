import { EASES, cloneEase } from '@forge/motion/core/easing';
import { evalPropBase, getProp, isAnimated, sortKeys } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { P } from '@forge/motion/core/model/project';
import { layerPropNames } from '@forge/motion/core/model/schema';
import { clamp, deep, uid } from '@forge/motion/core/util';
import { EPS, S, layerById, selLayer, snapT } from '../state/app-state';
import { Prefs } from '../state/prefs';


/* ================= keyframe ops ================= */
export function defaultEase() { const e = EASES[Prefs.defaultEase] || EASES.smooth; return cloneEase(e); }
/** A new keyframe, with the easing new keyframes get (Preferences › Editing). */
const newKey = (t: number, v: any) => ({ id: uid('k'), t, v: deep(v), e: defaultEase(), ...(Prefs.defaultEase === 'flow' ? { flow: true } : {}) });
/** The property that was changed last (by hand or on the canvas): the K key adds a keyframe for it. */
export const Touched: { id: string; name: string } = { id: '', name: '' };
export function setValue(L, name, v, opts: any = {}) {
  if (!opts.quiet) { Touched.id = L.id; Touched.name = name; }
  const p = getProp(L, name);
  if ((p.k && p.k.length) || (S.rec && !opts.static)) {
    const t = snapT(S.t);
    if (!p.k) p.k = [];
    let k = p.k.find(k => Math.abs(k.t - t) < EPS());
    if (k) k.v = deep(v);
    else { if (!p.k.length && p.v !== undefined && Math.abs(t) > EPS() && opts.seedStart) p.k.push(newKey(0, p.v)); p.k.push(newKey(t, v)); sortKeys(p); }
    p.v = deep(v);
  } else p.v = deep(v);
}
/** K: a keyframe at the playhead for the property touched last. Returns what happened for the message. */
export function keyTouched(): 'none' | 'there' | 'added' {
  const L = layerById(Touched.id);
  if (!L || !L.props[Touched.name]) return 'none';
  const p = getProp(L, Touched.name), t = snapT(S.t);
  if (p.k && p.k.some(k => Math.abs(k.t - t) < EPS())) return 'there';
  toggleKeyAt(L, Touched.name, t, S.t);
  return 'added';
}
export function toggleKey(L, name) { toggleKeyAt(L, name, snapT(S.t), S.t); }
export function toggleKeyAt(L, name, t, at = t) {
  const p = getProp(L, name);
  // The property's own value: what a link or a motion helper adds must not be baked in.
  const cur = L.links?.[name] || L.mods?.[name]?.length ? evalPropBase(L, name, at) : evalProp(L, name, at);
  if (!p.k) p.k = [];
  const i = p.k.findIndex(k => Math.abs(k.t - t) < EPS());
  if (i >= 0) { p.k.splice(i, 1); if (!p.k.length) { p.v = deep(cur); delete p.k; } }
  else { p.k.push(newKey(t, cur)); sortKeys(p); }
}
export function clearAnim(L, name) { const p = getProp(L, name); p.v = deep(evalProp(L, name, S.t)); delete p.k; }
export function keyRef(L, name, k) { return L.id + '|' + name + '|' + k.id; }
export function forSelKeys(fn) {
  for (const ref of S.selKeys) {
    const [lid, name, kid] = ref.split('|'), L = layerById(lid); if (!L) continue;
    const p = L.props[name]; if (!p || !p.k) continue; const k = p.k.find(k => k.id === kid); if (k) fn(L, name, k, p);
  }
}
export function selKeysList() { const a: any[] = []; forSelKeys((L, n, k) => a.push({ L, n, k })); return a; }
export function deleteSelKeys() {
  forSelKeys((L, n, k, p) => { const i = p.k.indexOf(k); if (i >= 0) p.k.splice(i, 1); if (!p.k.length) { p.v = deep(k.v); delete p.k; } });
  S.selKeys.clear();
}
export function allKeyTimes(L) { const s = new Set<number>(); for (const n in L.props) { const p = L.props[n]; if (p.k) for (const k of p.k) s.add(Math.round(k.t * 1e6) / 1e6); } return [...s].sort((a, b) => a - b); }
export function animatedProps(L) { return layerPropNames(L).filter(n => isAnimated(L, n)); }
/** What else a keyframe carries: its motion path handles and whether the motion flows through it. */
export const tangents = (k: any) => ({ ...(k.to ? { to: [...k.to] } : {}), ...(k.ti ? { ti: [...k.ti] } : {}), ...(k.flow ? { flow: true } : {}) });
export let keyClip: any = null; export function setKeyClip(v) { keyClip = v; }
export function copyKeys() {
  const list = selKeysList(); if (!list.length) return false;
  const t0 = Math.min(...list.map(o => o.k.t));
  keyClip = list.map(o => ({ n: o.n, dt: o.k.t - t0, v: deep(o.k.v), e: deep(o.k.e), ...tangents(o.k), lid: o.L.id }));
  return true;
}
export function pasteKeys() {
  const L = selLayer(); if (!keyClip || !L) return false;
  const t0 = snapT(S.t); S.selKeys.clear();
  for (const c of keyClip) {
    if (!layerPropNames(L).includes(c.n)) continue;
    const p = getProp(L, c.n); if (!p.k) p.k = [];
    const t = clamp(t0 + c.dt, 0, P.duration);
    p.k = p.k.filter(k => Math.abs(k.t - t) >= EPS());
    const k = { id: uid('k'), t, v: deep(c.v), e: deep(c.e), ...tangents(c) }; p.k.push(k); sortKeys(p); S.selKeys.add(keyRef(L, c.n, k));
  }
  return true;
}
