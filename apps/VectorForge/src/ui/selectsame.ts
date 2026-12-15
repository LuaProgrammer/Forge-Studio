// Select › Same… (Inkscape's Select Same, as one window): select every object that matches the first selected one
// in the ways ticked (fill, stroke, stroke style, object type, opacity, blend mode, font, the whole style, size, corners,
// path effects, color tag, clone original), searching where the
// "Look in" list says (the current group, all groups, the current layer, the layers of the selection, the whole
// document, what's in view, or top-level objects only). The count updates as you change it; Select picks them.
import type { Editor } from '../core/editor';
import type { Paint, VNode } from '@forge/drawing/model/types';
import type { Store } from '@forge/drawing/model/store';
import { topLevelSelection } from '@forge/drawing/commands';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { h, toast } from './dom';
import { Dropdown } from '@forge/controls/dropdown';
import { PREFS, setPrefs } from './prefs';
import { paintMatches } from './swatch-lib';

export type SameKey = 'fill' | 'stroke' | 'strokeStyle' | 'type' | 'opacity' | 'blend' | 'font'
  | 'style' | 'strokeWidth' | 'size' | 'corners' | 'effects' | 'tag' | 'original';
export type SameScope = 'group' | 'groups' | 'layer' | 'selLayers' | 'document' | 'view' | 'top';
export interface SameSettings { keys: SameKey[]; scope: SameScope; hidden: boolean; locked: boolean; add: boolean }
const DEFAULTS: SameSettings = { keys: ['fill'], scope: 'document', hidden: false, locked: false, add: false };

export const SAME_KEYS: [SameKey, string, string][] = [
  ['fill', 'Fill color', 'The same fill (color, gradient colors, pattern or picture)'],
  ['stroke', 'Stroke color', 'The same stroke paint'],
  ['strokeStyle', 'Stroke style', 'The same stroke width, dashes, caps, joins and alignment'],
  ['type', 'Object type', 'Rectangles, ellipses, stars, polygons, paths, text, groups…'],
  ['opacity', 'Opacity', 'The same opacity'],
  ['blend', 'Blend mode', 'The same blend mode'],
  ['font', 'Font', 'Text in the same font, weight and size'],
  ['style', 'Whole style', 'The same appearance: every fill and stroke with their effects, opacity, blend mode and blur (what Paste Style pastes)'],
  ['strokeWidth', 'Stroke width', 'The same stroke width, whatever its color'],
  ['size', 'Size', 'The same width and height on the canvas'],
  ['corners', 'Corner radius', 'The same corner radii (rectangles, polygons, stars and live path corners)'],
  ['effects', 'Path effects', 'The same path effects, in the same order'],
  ['tag', 'Color tag', 'The same color tag in the Layers panel'],
  ['original', 'Clone original', 'The same original and every clone of it'],
];
export const SAME_SCOPES: [SameScope, string][] = [
  ['group', 'In the current group'], ['groups', 'In all groups'], ['layer', 'In the current layer'], ['selLayers', 'In the layers of the selection'],
  ['document', 'In the whole document'], ['view', 'In what the view shows'], ['top', 'Top-level objects only'],
];

const typeKey = (n: VNode) => (n.type === 'star' ? (n.star ? 'star' : 'polygon') : n.type);
const samePaint = (a: Paint, b: Paint) => (a.type === 'pattern' || a.type === 'image' || a.type === 'mesh' ? JSON.stringify(a) === JSON.stringify(b) : paintMatches(a, b));
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** The corner radii of an object, as one comparable key (null: it has no live corners). */
function cornerKey(n: VNode): string | null {
  if (n.type === 'rect') return `${n.radius.join()}|${n.cornerStyles?.join() ?? n.cornerStyle ?? 'round'}`;
  if (n.type === 'star') return `${n.corner}|${n.cornerStyle ?? 'round'}`;
  if (n.type === 'path') { const r = n.d.flatMap((sp) => sp.nodes.map((a) => a.r ?? 0)); return r.some((v) => v > 0) ? r.join() : null; }
  return null;
}
/** Path effects without their ids (two objects with the same effects have different ids). */
const effectsKey = (n: VNode) => JSON.stringify((n.effects ?? []).map(({ id: _id, ...e }) => e));
/** A clone's original (an original is its own). */
const originalOf = (n: VNode) => (n.type === 'clone' ? n.ref : n.id);

/** Does `n` match the reference `r` in every way in `keys`? `s` measures sizes on the canvas. */
export function sameAs(n: VNode, r: VNode, keys: SameKey[], s?: Store): boolean {
  for (const k of keys) {
    switch (k) {
      case 'fill': if (!samePaint(n.style.fill, r.style.fill)) return false; break;
      case 'stroke': if (!samePaint(n.style.stroke, r.style.stroke)) return false; break;
      case 'strokeStyle': {
        const a = n.style, b = r.style;
        if (!near(a.strokeWidth, b.strokeWidth) || a.lineCap !== b.lineCap || a.lineJoin !== b.lineJoin || a.dash.join() !== b.dash.join() || (a.strokeAlign ?? 'center') !== (b.strokeAlign ?? 'center')) return false;
        break;
      }
      case 'type': if (typeKey(n) !== typeKey(r)) return false; break;
      case 'opacity': if (!near(n.style.opacity, r.style.opacity)) return false; break;
      case 'blend': if (n.style.blendMode !== r.style.blendMode) return false; break;
      case 'font': if (n.type !== 'text' || r.type !== 'text' || n.fontFamily !== r.fontFamily || n.fontWeight !== r.fontWeight || !near(n.fontSize, r.fontSize)) return false; break;
      case 'style': if (JSON.stringify(n.style) !== JSON.stringify(r.style)) return false; break;
      case 'strokeWidth': if (n.style.stroke.type === 'none' || r.style.stroke.type === 'none' || !near(n.style.strokeWidth, r.style.strokeWidth)) return false; break;
      case 'size': {
        if (!s) return false;
        const a = worldBounds(s, n.id), b = worldBounds(s, r.id);
        if (!a || !b || Math.abs(a.w - b.w) > 0.01 || Math.abs(a.h - b.h) > 0.01) return false;
        break;
      }
      case 'corners': { const a = cornerKey(n); if (a === null || a !== cornerKey(r)) return false; break; }
      case 'effects': if (!r.effects?.length || effectsKey(n) !== effectsKey(r)) return false; break;
      case 'tag': if (!r.tag || n.tag !== r.tag) return false; break;
      case 'original': if (originalOf(n) !== originalOf(r)) return false; break;
    }
  }
  return true;
}

/** Every object that matches the first selected one with these settings. */
export function findSame(ed: Editor, st: SameSettings): string[] {
  const s = ed.store, ref = topLevelSelection(s)[0], r = ref ? s.get(ref) : undefined;
  if (!r || !st.keys.length) return [];
  const container = (n: VNode) => n.type === 'layer' || n.type === 'group' || n.type === 'boolean' || n.type === 'radial';
  // Groups are only candidates when the reference is one (type, opacity, blend mode).
  const wantGroups = container(r);
  const inside = (id: string, root: string) => s.ancestors(id).includes(root);
  const parentIs = (id: string, t: string) => s.get(s.get(id)?.parent ?? '')?.type === t;
  let pool = Object.keys(s.doc.nodes).filter((id) => {
    const n = s.get(id)!;
    if (n.type === 'layer') return false;
    if (n.parent === null && !s.doc.root.includes(id)) return false; // symbol masters
    if (parentIs(id, 'boolean') || parentIs(id, 'radial')) return false;
    return wantGroups ? true : !container(n);
  });
  const refLayer = s.layerOf(ref) ?? s.activeLayer;
  switch (st.scope) {
    case 'group': { const g = s.get(r.parent ?? ''); pool = g && g.type !== 'layer' ? pool.filter((id) => inside(id, g.id)) : pool.filter((id) => s.layerOf(id) === refLayer && !s.ancestors(id).some((a) => s.get(a)?.type === 'group')); break; }
    case 'groups': pool = pool.filter((id) => s.ancestors(id).some((a) => s.get(a)?.type === 'group')); break;
    case 'layer': pool = refLayer ? pool.filter((id) => s.layerOf(id) === refLayer) : pool; break;
    case 'selLayers': { const ls = new Set(s.selection.map((id) => s.layerOf(id))); pool = pool.filter((id) => ls.has(s.layerOf(id))); break; }
    case 'view': { const v = ed.viewport.visibleWorld(); pool = pool.filter((id) => { const b = worldBounds(s, id); return !!b && b.x < v.x + v.w && b.x + b.w > v.x && b.y < v.y + v.h && b.y + b.h > v.y; }); break; }
    case 'top': pool = pool.filter((id) => { const p = s.get(id)!.parent; return p === null || s.get(p)?.type === 'layer'; }); break;
    case 'document': break;
  }
  return pool.filter((id) => {
    const n = s.get(id)!;
    if (!st.hidden && !s.isVisible(id)) return false;
    if (!st.locked && s.isLocked(id)) return false;
    return id === ref || sameAs(n, r, st.keys, s);
  });
}

const settings = (): SameSettings => ({ ...DEFAULTS, ...(PREFS.selectSame ?? {}) });

/** Run with the saved settings (the menu's quick items set only the criteria). */
export function selectSame(ed: Editor, keys?: SameKey[]) {
  const st = { ...settings(), ...(keys ? { keys } : {}) };
  const ids = findSame(ed, st);
  if (!ids.length) return 0;
  ed.store.setSelection(st.add ? [...new Set([...ed.store.selection, ...ids])] : ids);
  ed.status(`Selected ${ids.length} object${ids.length === 1 ? '' : 's'}`);
  return ids.length;
}

/** Select Same as a panel (Window › Select Same): dock it anywhere; it follows the selection and stays open. */
export function selectSamePanel(ed: Editor): HTMLElement {
  const st = settings();
  const save = () => { setPrefs({ selectSame: { ...st } }); count(); };
  const out = h('span', { class: 'hint ss-count' });
  const count = () => {
    // Only while the panel is on screen (it can be docked away or folded).
    if (!body.isConnected || !body.offsetParent) return;
    if (!topLevelSelection(ed.store).length) { out.textContent = 'Select an object: the others are matched against it'; return; }
    const n = findSame(ed, st).length;
    out.textContent = st.keys.length ? `${n} object${n === 1 ? '' : 's'} match` : 'Tick at least one thing to match';
  };
  const check = (label: string, title: string, get: () => boolean, set: (v: boolean) => void) => {
    const cb = h('input', { type: 'checkbox' }); cb.checked = get();
    cb.onchange = () => { set(cb.checked); save(); };
    return h('label', { class: 'check', title }, cb, h('span', {}, label));
  };
  const keys = h('div', { class: 'ss-keys' }, ...SAME_KEYS.map(([k, l, t]) => check(l, t, () => st.keys.includes(k), (v) => { st.keys = v ? [...st.keys, k] : st.keys.filter((x) => x !== k); })));
  const scope = new Dropdown({ options: SAME_SCOPES.map(([value, label]) => ({ value, label })), value: st.scope, editable: false, cls: 'ss-scope', title: 'Where to look', onChange: (v) => { st.scope = v as SameScope; save(); } });
  const run = () => { if (!topLevelSelection(ed.store).length) { toast('Select an object first: the others are matched against it.'); return; } const n = selectSame(ed, undefined); if (!n) toast('Nothing matches'); count(); };
  const body = h('div', { class: 'panel-body form ss ss-panel' },
    h('div', { class: 'ss-h' }, 'Match the first selected object by'), keys,
    h('div', { class: 'prow' }, h('label', {}, 'Look in'), scope.el),
    h('div', { class: 'ss-opts' },
      check('Include hidden objects', 'Hidden objects can be selected too', () => st.hidden, (v) => { st.hidden = v; }),
      check('Include locked objects', 'Locked objects can be selected too', () => st.locked, (v) => { st.locked = v; }),
      check('Add to the selection', 'Keep what is selected now and add the matches', () => st.add, (v) => { st.add = v; })),
    h('div', { class: 'row end' }, out, h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: run }, 'Select')));
  ed.store.on('selection', count);
  ed.store.onFrame('change', count);
  new IntersectionObserver(() => count()).observe(body);
  return body;
}
