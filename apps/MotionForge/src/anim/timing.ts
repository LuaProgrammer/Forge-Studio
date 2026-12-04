// Layer lifetimes (the draggable bars in the timeline, as in After Effects) and retiming keyframes.
//
// A layer is shown from `L.in` up to (not including) `L.out`, in seconds; unset means the start / end of the
// composition. Dragging a bar moves the layer in time: its keyframes (and everything inside a group) go with it, and
// `L.shift` remembers the move so things driven by the clock (particles, wiggle, spin…) move too.
import { sortKeys } from '../core/model/interp';
import { P } from '../core/model/project';
import { descendantsOf, isGroup } from '../core/groups';
import { clamp } from '../core/util';
import { EPS, S, fr, frames, isSel, selLayers, tf, topSelLayers } from '../state/app-state';
import { keyRef } from './keyframes';

export const lifeIn = (L) => L.in ?? 0;
export const lifeOut = (L) => L.out ?? P.duration;

/** Drop in / out values that just say "the whole composition". */
function tidy(L) {
  if (L.in != null && Math.abs(L.in) < EPS()) delete L.in;
  if (L.out != null && Math.abs(L.out - P.duration) < EPS()) delete L.out;
}

/** The layers a bar drag of `L` acts on: the whole selection when `L` is part of it. */
export function barLayers(L) { return (isSel(L.id) ? topSelLayers() : [L]).filter((l) => !l.locked); }

/** What a drag started from, so every pointer move works from the original times. */
export function lifeSnapshot(Ls, withContent: boolean) {
  const all = withContent ? [...new Set(Ls.flatMap((L) => (isGroup(L) ? [L, ...descendantsOf(L)] : [L])))] : Ls;
  return all.map((L: any) => ({
    L, in: lifeIn(L), out: lifeOut(L), shift: L.shift || 0, top: Ls.includes(L),
    keys: withContent ? Object.values<any>(L.props).flatMap((p) => (p.k ? p.k.map((k) => ({ k, t: k.t })) : [])) : [],
  }));
}
export type LifeSnap = ReturnType<typeof lifeSnapshot>;

/** Move bars (and their keyframes) by whole frames; at least one frame of each dragged bar stays in the composition. */
export function moveLives(snap: LifeSnap, df: number) {
  const F = frames();
  let lo = -Infinity, hi = Infinity;
  for (const s of snap) if (s.top) { lo = Math.max(lo, 1 - fr(s.out)); hi = Math.min(hi, F - 1 - fr(s.in)); }
  df = clamp(df, Math.min(lo, 0), Math.max(hi, 0));
  const dt = tf(df);
  for (const s of snap) {
    s.L.in = tf(fr(s.in) + df); s.L.out = tf(fr(s.out) + df);
    if (s.shift + dt) s.L.shift = s.shift + dt; else delete s.L.shift;
    tidy(s.L);
    for (const k of s.keys) k.k.t = k.t + dt;
  }
  return df;
}

/** Trim the start or end of bars by whole frames. */
export function trimLives(snap: LifeSnap, side: 'in' | 'out', df: number) {
  for (const s of snap) {
    const a = fr(s.in), b = fr(s.out);
    if (side === 'in') s.L.in = tf(clamp(a + df, Math.min(0, a), b - 1));
    else s.L.out = tf(clamp(b + df, a + 1, Math.max(frames(), b)));
    tidy(s.L);
  }
}

/** Menu / key commands on the selected layers, at the playhead. */
export function setLife(what: 'trimIn' | 'trimOut' | 'startHere' | 'endHere' | 'full') {
  const Ls = (what === 'startHere' || what === 'endHere' ? topSelLayers() : selLayers()).filter((l) => !l.locked);
  const f = fr(S.t);
  for (const L of Ls) {
    if (what === 'full') { delete L.in; delete L.out; }
    else if (what === 'trimIn') trimLives(lifeSnapshot([L], false), 'in', f - fr(lifeIn(L)));
    else if (what === 'trimOut') trimLives(lifeSnapshot([L], false), 'out', f + 1 - fr(lifeOut(L)));
    else moveLives(lifeSnapshot([L], true), what === 'startHere' ? f - fr(lifeIn(L)) : f + 1 - fr(lifeOut(L)));
  }
  return Ls.length;
}

/* ───────── retiming keyframes ───────── */

/** Two keys of one property on the same frame: the one that was moved wins. */
export function mergeCollisions(moved: Set<any>) {
  for (const L of P.layers) for (const n in L.props) {
    const p = L.props[n]; if (!p.k) continue;
    sortKeys(p);
    const keep: any[] = [];
    for (const k of p.k) {
      const clash = keep.findIndex((o) => Math.abs(o.t - k.t) < EPS());
      if (clash < 0) keep.push(k); else if (moved.has(k)) keep[clash] = k;
    }
    p.k = keep;
  }
}

/** The keys retiming acts on: the selected ones, else all of the selected layers', else every key there is. */
export function retimeTargets() {
  const out: { L: any; n: string; k: any }[] = [];
  const add = (L, only?: (n: string, k: any) => boolean) => { for (const n in L.props) { const p = L.props[n]; if (p.k) for (const k of p.k) if (!only || only(n, k)) out.push({ L, n, k }); } };
  if (S.selKeys.size) for (const L of P.layers) add(L, (n, k) => S.selKeys.has(keyRef(L, n, k)));
  if (!out.length) {
    const sel = selLayers();
    const Ls = sel.length ? [...new Set(sel.flatMap((L) => [L, ...descendantsOf(L)]))] : P.layers;
    for (const L of Ls) add(L);
  }
  return out;
}

export type Retime = 'even' | 'spread' | 'stretch';
/**
 * `even`: equal gaps between the first and last keyed times. `spread`: equal gaps from the first frame of the
 * composition to its end. `stretch`: from the first frame to the end, keeping the proportions between the gaps.
 * Keys that share a time keep sharing it. Returns how many different times were moved (0: nothing to do).
 */
export function retimeKeys(mode: Retime) {
  const list = retimeTargets();
  const times = [...new Set(list.map((o) => Math.round(o.k.t * 1e5) / 1e5))].sort((a, b) => a - b);
  if (times.length < 2) return 0;
  const n = times.length - 1;
  const from = mode === 'even' ? times[0] : 0, to = mode === 'even' ? times[n] : P.duration;
  const map = new Map(times.map((t, i) => {
    const u = mode === 'stretch' ? (t - times[0]) / (times[n] - times[0]) : i / n;
    // The two ends stay exact (the composition's end need not be a whole frame); the rest land on frames.
    const v = from + (to - from) * u;
    return [t, i === 0 ? from : i === n ? to : tf(fr(v))];
  }));
  const moved = new Set(list.map((o) => o.k));
  for (const o of list) o.k.t = map.get(Math.round(o.k.t * 1e5) / 1e5)!;
  mergeCollisions(moved);
  return times.length;
}
