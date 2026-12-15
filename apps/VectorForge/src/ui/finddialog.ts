// Edit › Find / Replace… (Inkscape, Ctrl+F): search names, text, IDs, colors and fonts; in the whole document, the
// current layer or the selection; Find selects every match, Replace changes them (one undo step).
import { remapRuns } from '@forge/drawing/geometry/richtext';
import { paintColors } from '@forge/drawing/renderer/paint';
import type { Editor } from '../core/editor';
import type { Paint, VNode } from '@forge/drawing/model/types';
import { h, toast } from './dom';

type Field = 'name' | 'text' | 'id' | 'color' | 'font';
const FIELDS: [Field, string][] = [['name', 'Name'], ['text', 'Text'], ['id', 'ID'], ['color', 'Colors'], ['font', 'Font']];
const TYPES: [string, string][] = [['', 'Any type'], ['path', 'Paths'], ['shape', 'Shapes'], ['text', 'Text'], ['group', 'Groups'], ['image', 'Images'], ['clone', 'Clones']];
const st = { find: '', replace: '', scope: 'all' as 'all' | 'layer' | 'selection', fields: new Set<Field>(['name', 'text']), type: '', exact: false, cased: false, hidden: false, locked: false };

const colorsOf = (p: Paint): string[] => paintColors(p);

/** Find / Replace as a panel (Edit › Find / Replace, Ctrl+F): dock it anywhere. `focus()` puts the cursor in Find. */
export function findPanel(ed: Editor): { el: HTMLElement; focus: () => void } {
  const s = ed.store;
  const norm = (v: string) => (st.cased ? v : v.toLowerCase());
  const matches = (v: string | undefined) => { if (!v || !st.find) return false; const a = norm(v), q = norm(st.find); return st.exact ? a === q : a.includes(q); };
  const typeOk = (n: VNode) => !st.type || (st.type === 'shape' ? ['rect', 'ellipse', 'star', 'boolean', 'offset', 'radial'].includes(n.type) : st.type === 'group' ? n.type === 'group' : n.type === st.type);
  const hit = (n: VNode) => {
    if (n.type === 'layer' || !typeOk(n)) return false;
    if (!st.hidden && !n.visible) return false;
    if (!st.locked && n.locked) return false;
    return (st.fields.has('name') && matches(n.name)) || (st.fields.has('id') && matches(n.id)) || (st.fields.has('text') && n.type === 'text' && matches(n.text))
      || (st.fields.has('font') && n.type === 'text' && matches(n.fontFamily)) || (st.fields.has('color') && [...colorsOf(n.style.fill), ...colorsOf(n.style.stroke)].some((c) => matches(c)));
  };
  const pool = () => {
    if (st.scope === 'selection') return s.selection.flatMap((id) => [id, ...s.descendants(id)]);
    if (st.scope === 'layer' && s.activeLayer) return s.descendants(s.activeLayer);
    return Object.keys(s.doc.nodes);
  };
  const found = () => [...new Set(pool())].filter((id) => { const n = s.get(id); return !!n && hit(n); });
  const count = h('span', { class: 'hint' });
  const refresh = () => {
    if (!body.isConnected || !body.offsetParent) return; const n = st.find ? found().length : 0; count.textContent = st.find ? `${n} match${n === 1 ? '' : 'es'}` : ''; };
  const text = (k: 'find' | 'replace', ph: string) => {
    const i = h('input', { type: 'text', value: st[k], placeholder: ph, spellcheck: 'false' });
    i.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') doFind(); };
    i.oninput = () => { st[k] = i.value; refresh(); };
    return i;
  };
  const check = (label: string, get: () => boolean, set: (v: boolean) => void) => { const i = h('input', { type: 'checkbox' }); i.checked = get(); i.onchange = () => { set(i.checked); refresh(); }; return h('label', { class: 'check' }, i, h('span', {}, label)); };
  const scope = h('div', { class: 'seg' });
  const paintScope = () => scope.replaceChildren(...([['all', 'All'], ['layer', 'Current layer'], ['selection', 'Selection']] as const).map(([k, l]) => h('button', { class: `btn small${st.scope === k ? ' active' : ''}`, onclick: () => { st.scope = k; paintScope(); refresh(); } }, l)));
  paintScope();
  const type = h('select', {}, ...TYPES.map(([v, l]) => h('option', { value: v }, l)));
  type.value = st.type;
  type.onchange = () => { st.type = type.value; refresh(); };
  const doFind = () => {
    const ids = found().filter((id) => !s.get(id)?.locked);
    s.scope = null;
    s.setSelection(ids);
    toast(ids.length ? `Selected ${ids.length} object${ids.length === 1 ? '' : 's'}` : 'Nothing found');
  };
  const swap = (v: string) => {
    if (st.exact) return st.replace;
    const re = new RegExp(st.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), st.cased ? 'g' : 'gi');
    return v.replace(re, st.replace);
  };
  const doReplace = () => {
    let n = 0;
    for (const id of found()) {
      const node = s.get(id)!;
      const patch: Record<string, unknown> = {};
      if (st.fields.has('name') && matches(node.name)) patch.name = swap(node.name);
      if (node.type === 'text' && st.fields.has('text') && matches(node.text)) { patch.text = swap(node.text); patch.runs = remapRuns(node.text, patch.text as string, node.runs); }
      if (node.type === 'text' && st.fields.has('font') && matches(node.fontFamily)) patch.fontFamily = swap(node.fontFamily);
      if (st.fields.has('color') && /^#[0-9a-f]{6}$/i.test(st.replace)) {
        const fix = (p: Paint): Paint => p.type === 'solid' ? (matches(p.color) ? { ...p, color: st.replace } : p) : p.type === 'linear' || p.type === 'radial' ? { ...p, stops: p.stops.map((x) => (matches(x.color) ? { ...x, color: st.replace } : x)) } : p;
        const style = { ...node.style, fill: fix(node.style.fill), stroke: fix(node.style.stroke) };
        if (JSON.stringify(style) !== JSON.stringify(node.style)) patch.style = style;
      }
      if (Object.keys(patch).length) { s.update(id, patch as Partial<VNode>); n++; }
    }
    if (n) { s.emit('structure'); s.commit('Replace'); }
    toast(n ? `Replaced in ${n} object${n === 1 ? '' : 's'}` : 'Nothing to replace');
    refresh();
  };
  const find = text('find', 'Find…');
  const body: HTMLElement = h('div', { class: 'panel-body fd form fd-panel' },
    find, text('replace', 'Replace with… (colors: #rrggbb)'),
    h('div', { class: 'fd-row' }, h('span', { class: 'fd-l' }, 'Search'), scope),
    h('div', { class: 'fd-row' }, h('span', { class: 'fd-l' }, 'Look in'), h('div', { class: 'fd-checks' }, ...FIELDS.map(([k, l]) => check(l, () => st.fields.has(k), (v) => { if (v) st.fields.add(k); else st.fields.delete(k); })))),
    h('div', { class: 'fd-row' }, h('span', { class: 'fd-l' }, 'Type'), type),
    h('div', { class: 'fd-checks' }, check('Exact match', () => st.exact, (v) => { st.exact = v; }), check('Match case', () => st.cased, (v) => { st.cased = v; }), check('Include hidden', () => st.hidden, (v) => { st.hidden = v; }), check('Include locked', () => st.locked, (v) => { st.locked = v; })),
    h('div', { class: 'row' }, count, h('span', { style: { flex: '1' } }), h('button', { class: 'btn', onclick: doReplace }, 'Replace all'), h('button', { class: 'btn primary', onclick: doFind }, 'Find')));
  s.onFrame('change', refresh);
  s.on('selection', refresh);
  new IntersectionObserver(() => refresh()).observe(body);
  return { el: body, focus: () => { find.focus(); find.select(); } };
}
