// Corner radius, always there to edit (as in Illustrator): all corners at once or one by one, round, inverted or
// chamfered, for rectangles, polygons, stars and any path.
import { setValue } from '../../anim/keyframes';
import { commit } from '../../core/history';
import { CORNER_LABELS, CORNER_STYLES, cornerStyleIndex } from '@forge/motion/core/geometry/corners';
import { evalLayer } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { P } from '@forge/motion/core/model/project';
import { deep, h } from '@forge/motion/core/util';
import { roundable } from '@forge/motion/core/geometry/live-shapes';
import { cornerCount, cornerRadius } from '@forge/motion/render/geometry';
import { S } from '../../state/app-state';
import { setCornerRadius } from '../../view/corner-widgets';
import { View } from '../../view/viewport';
import { dd } from '../components/dropdown-field';
import { numInput } from '../components/number-input';
import { UI } from '../ui';
import { Props } from './panel';
import { MIXED, normOn } from './state';

const round1 = (v: number) => Math.round(v * 10) / 10;
/** Radii read in the same units as the other lengths in the panel (0–1 of the width, or pixels). */
const shown = (px: number) => (normOn('radius') ? Math.round((px / P.w) * 1000) / 1000 : round1(px));
const toPx = (u: number) => (normOn('radius') ? u * P.w : u);
const field = (px: number, live: (px: number) => void, o: { width?: number } = {}) => numInput({
  icon: 'roundrect', title: 'Corner radius', prop: 'radius', refUnit: shown, reset: undefined,
  value: shown(px), min: 0, dec: normOn('radius') ? 3 : 1, step: normOn('radius') ? 0.001 : 1, ...o,
  live: (u) => live(toPx(u)), onChange: (u) => { live(toPx(u)); commit('Corner radius'); },
});
/** The properties that round every corner of a parametric shape at once. */
const BASE: Record<string, [string, string][]> = {
  rect: [['radius', 'All corners']], polygon: [['roundness', 'All corners']], star: [['roundness', 'Tips'], ['iroundness', 'Inner']],
};
const RECT_NAMES = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];

/** A node can be rounded when it is a sharp corner: not smooth, and with a neighbor on both sides. */
export function isCornerNode(sub, i: number) {
  const v = sub.p[i], n = sub.p.length;
  if (n < 3 || (!sub.c && (i === 0 || i === n - 1))) return false;
  const li = Math.hypot(v[2], v[3]), lo = Math.hypot(v[4], v[5]);
  if (li < 0.01 || lo < 0.01) return true;
  return Math.abs(v[2] * v[5] - v[3] * v[4]) / (li * lo) > 0.02 || v[2] * v[4] + v[3] * v[5] > 0;
}
const cornerKeys = (subs) => subs.flatMap((s, si) => s.p.map((_, i) => ({ si, i })).filter(({ i }) => isCornerNode(s, i)));

/** The corners a bulk edit of a path reaches: the nodes selected in the Node tool, otherwise all of them. */
function targets(L, subs) {
  const all = cornerKeys(subs);
  if (S.nodeEdit !== L.id || !S.selVerts.size) return all;
  return all.filter(({ si, i }) => S.selVerts.has(si + ':' + i));
}
/** Change the corner nodes of the path at the current time. */
function editCorners(L, pick: { si: number; i: number }[], fn: (v: any[]) => void) {
  const path = deep(evalProp(L, 'path', S.t));
  for (const { si, i } of pick) { const v = path[si]?.p[i]; if (!v) continue; while (v.length < 8) v.push(0); fn(v); }
  setValue(L, 'path', path); UI.live();
}

const baseOf = (kind: string): [string, string][] | undefined => BASE[kind] ?? (roundable(kind) ? [['radius', 'All corners']] : undefined);

export const cornerable = (L) => (L.type === 'shape' && !!baseOf(L.kind)) || (L.type === 'path' && cornerKeys(evalProp(L, 'path', S.t)).length > 0);

export function secCorners(Ls) {
  const L = Ls[0];
  if (!Ls.every((l) => l.type === L.type && l.kind === L.kind) || !cornerable(L)) return null;
  return L.type === 'shape' ? shapeCorners(Ls) : Ls.length === 1 ? pathCorners(L) : null;
}

function grid(items: { name: string; tip: string; get: () => number; set: (v: number) => void }[]) {
  const el = h('div', { class: 'cgrid' });
  for (const it of items) {
    const inp = field(it.get(), it.set);
    inp.querySelector('.nb-lab')?.remove(); inp.classList.add('no-lab');
    el.append(h('label', { title: it.tip }, it.name, inp));
    Props.updaters.push(() => { if (!inp.active) inp.value = String(shown(it.get())); });
  }
  return el;
}

function shapeCorners(Ls) {
  const L = Ls[0];
  const rows: any[] = baseOf(L.kind)!.map(([n, label]) => Props.row(Ls, n, label));
  const styles = new Set(Ls.flatMap((l) => l.cornerStyles?.length ? l.cornerStyles : [l.cornerStyle || 'round'])), mixed = styles.size > 1;
  rows.push(Props.prow('Style', [dd([...(mixed ? [[MIXED, '— mixed —']] : []), ...CORNER_STYLES.map((s, i) => [s, CORNER_LABELS[i]])], mixed ? MIXED : [...styles][0], (v) => {
    if (v === MIXED) return;
    for (const l of Ls) { delete l.cornerStyles; if (v === 'round') delete l.cornerStyle; else l.cornerStyle = v; }
    commit('Corner style'); View.request();
  }, {})]));
  if (Ls.length === 1) {
    const n = cornerCount(L, evalLayer(L, S.t));
    if (n <= 40) {
      rows.push(grid(Array.from({ length: n }, (_, i) => ({
        name: L.kind === 'rect' ? RECT_NAMES[i] : L.kind === 'star' ? `${i % 2 ? 'Inner' : 'Tip'} ${Math.floor(i / 2) + 1}` : `Corner ${i + 1}`,
        tip: 'This corner’s radius', get: () => cornerRadius(L, evalLayer(L, S.t), i), set: (v: number) => { setCornerRadius(L, i, v, false); UI.live(); },
      }))));
    }
    const reset = h('button', { class: 'btn sm', onclick: () => { setValue(L, 'cornerR', []); commit('Reset corners'); UI.refreshAll(); View.request(); } }, 'Make all equal');
    const kd = Props.kd(L, 'cornerR');
    const foot = h('div', { class: 'prow' }, kd, h('div', { class: 'pl', title: 'Keyframes the corners one by one' }, 'Individual'), h('div', { class: 'pv' }, reset));
    Props.updaters.push(() => { reset.disabled = !(evalProp(L, 'cornerR', S.t) || []).length; });
    rows.push(foot);
  }
  return Props.section('Corners', 'corners', rows);
}

function pathCorners(L) {
  const subs = () => evalProp(L, 'path', S.t);
  const info = h('div', { class: 'pl' }, 'All corners');
  const first = () => { const p = targets(L, subs())[0]; return p ? subs()[p.si].p[p.i] : null; };
  const set = (r: number) => editCorners(L, targets(L, subs()), (v) => { v[6] = Math.max(0, r); });
  const bulk = field(first()?.[6] || 0, set, { width: 60 });
  const style = dd(CORNER_STYLES.map((s, i) => [s, CORNER_LABELS[i]]), CORNER_STYLES[Math.round(first()?.[7] || 0)] || 'round', (name) => {
    editCorners(L, targets(L, subs()), (v) => { v[7] = cornerStyleIndex(name); });
    commit('Corner style');
  }, {});
  Props.updaters.push(() => {
    const t = targets(L, subs()), some = S.nodeEdit === L.id && S.selVerts.size > 0;
    info.textContent = some ? `Selected (${t.length})` : 'All corners';
    const values = new Set(t.map(({ si, i }) => round1(subs()[si].p[i][6] || 0)));
    if (!bulk.active) { bulk.value = values.size === 1 ? String(shown([...values][0] as number)) : ''; bulk.placeholder = values.size > 1 ? '—' : ''; }
  });
  const rows: any[] = [h('div', { class: 'prow' }, Props.kd(L, 'path'), info, h('div', { class: 'pv' }, bulk)), Props.prow('Style', [style])];
  const keys = cornerKeys(subs());
  if (keys.length <= 24) {
    rows.push(grid(keys.map(({ si, i }, k) => ({
      name: `Corner ${k + 1}`, tip: `Node ${i + 1}${subs().length > 1 ? ` of shape ${si + 1}` : ''}`,
      get: () => subs()[si]?.p[i]?.[6] || 0, set: (r: number) => editCorners(L, [{ si, i }], (v) => { v[6] = Math.max(0, r); }),
    }))));
  } else rows.push(h('div', { class: 'unit', style: 'padding:4px 0 0 40px;line-height:1.4' }, `${keys.length} corners — select nodes with the Node tool (N) to round some of them.`));
  return Props.section('Corners', 'corners', rows);
}
