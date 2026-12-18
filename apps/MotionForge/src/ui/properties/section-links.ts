// Properties › Links: make a property follow another one (core/model/links.ts). "Copy as link source" on one property's
// name and "Link to …" on others ties several to one; the settings of each link are here.
import { commit } from '../../core/history';
import { linkLoops, linkable, isNumericProp, type PropLink } from '@forge/motion/core/model/links';
import { P } from '@forge/motion/core/model/project';
import { PD, layerPropNames } from '@forge/motion/core/model/schema';
import { h } from '@forge/motion/core/util';
import { layerById } from '../../state/app-state';
import { View } from '../../view/viewport';
import { dd } from '../components/dropdown-field';
import type { MenuEntry } from '../components/menu';
import { numInput } from '../components/number-input';
import { toast } from '../components/toast';
import { icon } from '../icons';
import { UI } from '../ui';
import { Props } from './panel';

/** The property last copied with "Copy as link source". */
export let linkSource: { layer: string; prop: string } | null = null;
const NO = new Set(['cornerR', 'warp', 'path']);
const linkNames = (L) => layerPropNames(L).filter((n) => !PD[n].hidden && !NO.has(n));

export function setLink(Ls, name: string, src: { layer: string; prop: string }, more: Partial<PropLink> = {}) {
  const T = layerById(src.layer); if (!T) return toast('That layer is gone');
  let n = 0;
  for (const L of Ls) {
    if (L === T && name === src.prop) continue;
    if (!linkable(PD[src.prop].type, PD[name].type)) { toast(`${PD[name].label} can’t follow ${PD[src.prop].label}`); return; }
    if (linkLoops(L, name, T, src.prop)) { toast('That would go round in a circle'); continue; }
    L.links = L.links || {}; L.links[name] = { mul: 1, add: 0, ...(L.links[name] || {}), ...src, ...more }; n++;
  }
  if (n) { commit('Link property'); UI.refreshAll(); View.request(); }
}
export function unlink(Ls, name: string) { for (const L of Ls) if (L.links) { delete L.links[name]; if (!Object.keys(L.links).length) delete L.links; } commit('Remove link'); UI.refreshAll(); View.request(); }

/** The link entries of a property name's right-click menu. */
export function linkMenu(Ls, name: string): MenuEntry[] {
  const L = Ls[0], src = linkSource && layerById(linkSource.layer), has = Ls.some((l) => l.links?.[name]);
  return [{ header: 'Link' }, { label: 'Copy as link source', run: () => { linkSource = { layer: L.id, prop: name }; toast(`Now right-click another property › Link to “${L.name} · ${PD[name].label}”`, 4000); } },
    ...(src && linkSource && !(Ls.length === 1 && src === L && linkSource.prop === name) ? [{ label: `Link to “${src.name} · ${PD[linkSource.prop].label}”`, enabled: () => linkable(PD[linkSource!.prop].type, PD[name].type), run: () => setLink(Ls, name, linkSource!) }] : []),
    ...(has ? [{ label: 'Remove link', run: () => unlink(Ls, name) }] : [])];
}

export function secLinks(Ls) {
  const L = Ls[0], kids: any[] = [], names = linkNames(L).filter((n) => Ls.every((l) => l.props[n]) && !L.links?.[n]);
  const add = dd([['', '+ Link…'], ...names.map((n) => [n, PD[n].label])], '', (n) => {
    if (!n) return;
    // Begin with the copied source, else the same property of the nearest other layer.
    const own = new Set(Ls.map((l) => l.id)), other = P.layers.filter((l) => !own.has(l.id)), src = linkSource && layerById(linkSource.layer) && !own.has(linkSource.layer) && linkable(PD[linkSource.prop].type, PD[n].type) ? linkSource : null;
    const T = src ? null : other.find((l) => l.props[n]) || other.find((l) => linkNames(l).some((q) => linkable(PD[q].type, PD[n].type)));
    if (!src && !T) return toast('Add another layer to follow first');
    setLink(Ls, n, src || { layer: T.id, prop: T.props[n] ? n : linkNames(T).find((q) => linkable(PD[q].type, PD[n].type))! });
  }, { style: 'width:120px;height:22px;font-size:11px', title: 'Make a property of this layer follow another property' });
  add.onclick = (e) => e.stopPropagation();
  if (Ls.length === 1) for (const [n, lk] of Object.entries<PropLink>(L.links || {})) {
    if (!PD[n]) continue;
    const T = layerById(lk.layer), put = (o: Partial<PropLink>, label = 'Link') => { Object.assign(lk, o); commit(label); UI.refreshAll(); View.request(); };
    const num = (key: 'mul' | 'add' | 'delay', o: any) => numInput({ value: lk[key] ?? (key === 'mul' ? 1 : 0), width: 52, dec: 2, live: (v) => { (lk as any)[key] = v; UI.live(); }, onChange: (v) => { (lk as any)[key] = v; commit('Link'); UI.live(); }, ...o });
    const eye = h('div', { class: 'ibtn', title: 'On / off', html: icon('eye', 13), style: lk.off ? 'opacity:.35' : '' }), x = h('div', { class: 'ibtn', title: 'Remove', html: icon('x', 11) });
    eye.onclick = () => put({ off: !lk.off }); x.onclick = () => unlink([L], n);
    kids.push(h('div', { class: 'fxhead' }, h('span', { html: icon('link', 12), style: 'color:var(--accent);display:flex' }), h('span', null, PD[n].label), h('span', { style: 'flex:1' }), eye, x));
    const fits = T ? linkNames(T).filter((q) => linkable(PD[q].type, PD[n].type) && !(T === L && q === n)) : [];
    kids.push(Props.prow('Follows', [dd([...(T ? [] : [[lk.layer, '(layer is gone)']]), ...P.layers.filter((l) => linkNames(l).some((q) => linkable(PD[q].type, PD[n].type))).map((l) => [l.id, l === L ? `${l.name} (this layer)` : l.name])], lk.layer, (v) => { const U = layerById(v); if (!U) return; const qs = linkNames(U).filter((q) => linkable(PD[q].type, PD[n].type) && !(U === L && q === n)); const prop = qs.includes(lk.prop) ? lk.prop : qs.includes(n) ? n : qs[0]; if (prop) setLink([L], n, { layer: v, prop }); }, { title: 'The layer to follow' })]),
      Props.prow('Property', [dd(fits.map((q) => [q, PD[q].label]), lk.prop, (v) => setLink([L], n, { layer: lk.layer, prop: v }), { title: 'The property to follow' })]));
    if (isNumericProp(n) && isNumericProp(lk.prop)) {
      const axes: any[] = []; if (PD[lk.prop].type === 'vec2') axes.push(h('span', { class: 'unit' }, 'take'), dd([['', PD[n].type === 'vec2' ? 'X and Y' : 'X'], ...(PD[n].type === 'vec2' ? [['x', 'X']] : []), ['y', 'Y']], lk.from || '', (v) => put({ from: (v || undefined) as any }), { style: 'width:74px', editable: false }));
      if (PD[n].type === 'vec2') axes.push(h('span', { class: 'unit' }, 'for'), dd([['', 'X and Y'], ['x', 'X only'], ['y', 'Y only']], lk.to || '', (v) => put({ to: (v || undefined) as any }), { style: 'width:78px', editable: false }));
      if (axes.length) kids.push(h('div', { class: 'modrow' }, axes));
      kids.push(h('div', { class: 'modrow' }, h('span', { class: 'unit' }, '×'), num('mul', { step: 0.1, title: 'Multiply the value (−1 turns it around)' }), h('span', { class: 'unit' }, '+'), num('add', { title: 'Then add this' }), dd([['set', 'Replace its value'], ['add', 'Add to its value']], lk.mode || 'set', (v) => put({ mode: v as any }), { style: 'width:136px', editable: false, title: 'Replace the property’s own value, or add to it' })));
    }
    kids.push(h('div', { class: 'modrow' }, h('span', { class: 'unit' }, 'Delay'), num('delay', { unit: ' frames', title: 'Follow this many frames later (follow-through)' })));
  } else if (Ls.some((l) => l.links)) kids.push(h('div', { class: 'unit', style: 'padding:2px 0 4px 40px' }, 'Select one layer to change its links.'));
  if (!kids.length) kids.push(h('div', { class: 'unit', style: 'padding:2px 0 4px 40px;line-height:1.45' }, 'Make properties follow each other: right-click a property’s name › Copy as link source, then right-click others › Link to it. Change the one and all of them change.'));
  return Props.section('Links', 'links', kids, h('span', { class: 'act' }, add));
}
