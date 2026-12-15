// Material Graph's node library: the Nodes tab (a compact library like Substance Designer's: categories down the
// left, small pictures on the right, search; click or drag a node into the graph) and the quick search (Shift+A,
// Tab: a list at the cursor, type to filter, Enter adds). Each node's picture shows what it does to a cloud noise.
import { h } from '../util';
import { icon } from '../ui/icons';
import { Graph, snapshot } from './engine';
import { pixelsToCanvas } from '../gl/gpu';
import { NODES, GENS, newNode, compileGraph, outKind, type GraphDoc } from './graph';
import { genDefaults } from './stack';
import { nativeCard } from '@forge/controls/dragflow';

/** `ins` / `out`: whether it takes an input and gives an output (a wire dropped on nothing only offers the ones that fit). */
export interface NodeCard { key: string; name: string; cat: string; sub?: string; desc: string; icon: string; ins: boolean; out: boolean }
/** Every node there is: generators one by one, then the rest; the drag / add key is the node type or "gen:<id>". */
export const NODE_CARDS: NodeCard[] = [
  ...NODES.filter((n) => n.cat === 'Inputs').map((n) => ({ key: n.type, name: n.label, cat: 'Inputs', desc: n.desc, icon: n.icon, ins: n.ins.length > 0, out: !!n.out })),
  ...GENS.map((g) => ({ key: 'gen:' + g.id, name: g.name, cat: 'Generators', sub: g.cat, desc: g.desc, icon: 'gen', ins: false, out: true })),
  ...NODES.filter((n) => n.cat === 'Generators' && n.type !== 'gen').map((n) => ({ key: n.type, name: n.label, cat: 'Generators', sub: n.sub || 'Shapes', desc: n.desc, icon: n.icon, ins: n.ins.length > 0, out: true })),
  ...NODES.filter((n) => n.cat !== 'Inputs' && n.cat !== 'Generators').map((n) => ({ key: n.type, name: n.label, cat: n.cat, desc: n.desc, icon: n.icon, ins: n.ins.length > 0, out: !!n.out })),
];
/** Sub-graphs saved from a graph (the card menu's "Save to the Nodes tab"), kept in `sp.graph.subs`; their key is "sub:<name>". */
export interface SavedSub { name: string; graph: GraphDoc }
export const savedSubs = (): SavedSub[] => { try { const v = JSON.parse(localStorage.getItem('sp.graph.subs') || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
export function setSavedSubs(v: SavedSub[]) { try { localStorage.setItem('sp.graph.subs', JSON.stringify(v)); } catch { /* */ } syncSubCards(); window.dispatchEvent(new Event('sp-subs')); }
function syncSubCards() {
  for (let i = NODE_CARDS.length - 1; i >= 0; i--) if (NODE_CARDS[i].key.startsWith('sub:')) NODE_CARDS.splice(i, 1);
  for (const q of savedSubs()) NODE_CARDS.push({ key: 'sub:' + q.name, name: q.name, cat: 'Sub', desc: 'Your sub-graph (right-click to remove it from the list)', icon: 'nodes', ins: q.graph.nodes.some((n) => n.type === 'subin'), out: true });
}
syncSubCards();
export const NODE_MIME = 'application/x-sp-node';
/** The categories down the library's left side (generators split into patterns and noises). */
/** Favorites (starred with a right-click) and the nodes added last, kept in `sp.graph.fav` and `sp.graph.recent`. */
const lsGet = (k: string): string[] => { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
const lsSet = (k: string, v: string[]) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } };
const isFav = (key: string) => lsGet('sp.graph.fav').includes(key);
function toggleFav(key: string) { const f = lsGet('sp.graph.fav'); lsSet('sp.graph.fav', f.includes(key) ? f.filter((x) => x !== key) : [...f, key]); }
function noteUsed(key: string) { lsSet('sp.graph.recent', [key, ...lsGet('sp.graph.recent').filter((x) => x !== key)].slice(0, 8)); }
/** The favorite star beside a node: gray when it is not one, yellow when it is; a click toggles it. */
function starBtn(key: string, after: () => void) {
  const on = isFav(key);
  return h('button.nl-star' + (on ? '.on' : ''), { type: 'button', title: on ? 'Remove from Favorites' : 'Add to Favorites', 'aria-pressed': String(on), html: icon('star', 13),
    onclick: (e: Event) => { e.preventDefault(); e.stopPropagation(); toggleFav(key); after(); }, onpointerdown: (e: Event) => e.stopPropagation(), ondragstart: (e: Event) => e.preventDefault() });
}
const byKeys = (keys: string[]) => keys.map((k) => NODE_CARDS.find((c) => c.key === k)).filter(Boolean) as NodeCard[];
const CATS: { id: string; label: string; icon: string; test: (c: NodeCard) => boolean }[] = [
  { id: 'fav', label: 'Favorites', icon: 'star', test: (c) => isFav(c.key) },
  { id: 'recent', label: 'Recent', icon: 'history', test: (c) => lsGet('sp.graph.recent').includes(c.key) },
  { id: 'all', label: 'All nodes', icon: 'nodes', test: () => true },
  { id: 'Inputs', label: 'Inputs', icon: 'palette', test: (c) => c.cat === 'Inputs' },
  { id: 'Patterns', label: 'Patterns', icon: 'gen', test: (c) => c.cat === 'Generators' && c.sub === 'Patterns' },
  { id: 'Noises', label: 'Noises', icon: 'gen', test: (c) => c.cat === 'Generators' && c.sub === 'Noises' },
  { id: 'Shapes', label: 'Shapes', icon: 'gen', test: (c) => c.cat === 'Generators' && c.sub === 'Shapes' },
  { id: 'Adjust', label: 'Adjustments', icon: 'levels', test: (c) => c.cat === 'Adjust' },
  { id: 'Channels', label: 'Channels', icon: 'palette', test: (c) => c.cat === 'Channels' },
  { id: 'Filters', label: 'Filters', icon: 'filter', test: (c) => c.cat === 'Filters' },
  { id: 'Blend', label: 'Blending', icon: 'paintLayer', test: (c) => c.cat === 'Blend' },
  { id: 'Sims', label: 'Simulations', icon: 'ppBranch', test: (c) => c.cat === 'Sims' },
  { id: 'Splines', label: 'Splines & paths', icon: 'path', test: (c) => c.cat === 'Splines' },
  { id: 'Output', label: 'Output', icon: 'sphere', test: (c) => c.cat === 'Output' },
  { id: 'Sub', label: 'Sub-graphs', icon: 'nodes', test: (c) => c.cat === 'Sub' },
];

// ---------------------------------------------------------------- pictures
const pics = new Map<string, string>();
const PIC = 64;
/** A node's picture: a generator as it comes, a filter on a cloud noise (color ones on a colored noise). */
export function nodePic(key: string): string | null {
  const c = pics.get(key); if (c !== undefined) return c || null;
  let url = '';
  try {
    if (['image', 'output', 'material', 'sub', 'subin', 'subout', 'subpick', 'pick'].includes(key)) { pics.set(key, ''); return null; }
    const d: GraphDoc = { nodes: [], links: [], next: 1 };
    let n;
    if (key.startsWith('gen:')) n = newNode(d, 'gen', 0, 0, { gen: { id: key.slice(4), p: genDefaults(key.slice(4)) } });
    else if (key.startsWith('sub:')) { const q = savedSubs().find((x) => x.name === key.slice(4)); if (!q) { pics.set(key, ''); return null; }
      const src = newNode(d, 'gen', 0, 0, { gen: { id: 'clouds', p: genDefaults('clouds') } }); n = newNode(d, 'sub', 0, 0, { graph: q.graph }); d.links.push({ from: src.id, to: n.id, in: 'in1' }); }
    else {
      const src = newNode(d, 'gen', 0, 0, { gen: { id: 'clouds', p: genDefaults('clouds') } });
      const col = newNode(d, 'gradmap', 0, 0, { stops: [[0, '#1f2c4a'], [0.5, '#b0623a'], [1, '#f0d9a0']] });
      d.links.push({ from: src.id, to: col.id, in: 'a' });
      n = newNode(d, key, 0, 0);
      const def = NODES.find((x) => x.type === key)!;
      // spline inputs get a sample spline (the second one a circle, for bridges)
      const spl = newNode(d, 'splquad', 0, 0, { prevPts: false }), circ = newNode(d, 'splcircle', 0, 0, { rx: 0.2, prevPts: false });
      def.ins.forEach((s, k) => { if (s.kind === 'spline') { if (!s.opt || k === 0) d.links.push({ from: k === 0 ? spl.id : circ.id, to: n.id, in: s.k }); return; }
        if (s.opt && s.k !== 'b' && !(s.k === 'a' && (key === 'formula' || key === 'erosion'))) return; d.links.push({ from: s.kind === 'color' || (key === 'blend' && s.k === 'b') ? col.id : src.id, to: n.id, in: s.k }); });
    }
    const g = new Graph(); const r = compileGraph(d, g, [n.id]); const i = r.nodes.get(n.id);
    if (i != null) { const px = snapshot(g, [{ i, grey: outKind(d, n.id) === 'gray' }], PIC).get(i); if (px) url = pixelsToCanvas(px, PIC, PIC).toDataURL(); }
  } catch { url = ''; }
  pics.set(key, url); return url || null;
}
const picEl = (c: NodeCard) => {
  const f = h('span.nl-pic', { html: icon(c.icon, 18) });
  requestAnimationFrame(() => { const u = nodePic(c.key); if (u) { f.innerHTML = ''; f.append(h('img', { src: u, alt: '', draggable: 'false' })); } });
  return f;
};

// ---------------------------------------------------------------- the Nodes tab
export function createNodeLibrary(add: (key: string) => void) {
  let cat = 'all'; let q = '';
  try { cat = localStorage.getItem('sp.graph.libcat') || 'all'; } catch { /* */ }
  const search = h('input.nl-q', { type: 'search', placeholder: 'Search nodes', 'aria-label': 'Search nodes' }) as HTMLInputElement;
  const cats = h('div.nl-cats', { role: 'listbox', 'aria-label': 'Categories' }); const grid = h('div.nl-grid');
  const el = h('div.nl', {}, h('div.nl-top', {}, h('span', { html: icon('search', 13) }), search), h('div.nl-body', {}, cats, grid));
  window.addEventListener('sp-subs', () => { for (const k of [...pics.keys()]) if (k.startsWith('sub:')) pics.delete(k); if (el.isConnected) draw(); });
  const draw = () => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const C = CATS.find((x) => x.id === cat) || CATS[0];
    let list = NODE_CARDS.filter((c) => (words.length ? words.every((w) => (c.name + ' ' + c.desc + ' ' + c.cat + ' ' + (c.sub || '')).toLowerCase().includes(w)) : C.test(c)));
    if (!words.length && C.id === 'recent') list = byKeys(lsGet('sp.graph.recent'));
    cats.replaceChildren(...CATS.map((x) => h('button.nl-cat' + (!words.length && x.id === cat ? '.on' : ''), { type: 'button', role: 'option', 'aria-selected': String(x.id === cat), html: icon(x.icon, 13) + `<span>${x.label}</span><small>${NODE_CARDS.filter(x.test).length}</small>`,
      onclick: () => { cat = x.id; q = ''; search.value = ''; try { localStorage.setItem('sp.graph.libcat', cat); } catch { /* */ } draw(); } })));
    grid.replaceChildren(...(list.length ? list.map((c) => {
      const b = h('div.nl-it' + (isFav(c.key) ? '.fav' : ''), { role: 'button', tabindex: 0, draggable: 'true', title: `${c.name}\n${c.desc}\nClick to add, or drag it into the graph · the star (or right-click): ${isFav(c.key) ? 'remove from' : 'add to'} Favorites` }, picEl(c), h('span', { text: c.name }), starBtn(c.key, draw));
      b.addEventListener('click', () => { noteUsed(c.key); add(c.key); });
      b.addEventListener('contextmenu', (e) => { e.preventDefault(); if (c.key.startsWith('sub:')) { setSavedSubs(savedSubs().filter((x) => 'sub:' + x.name !== c.key)); return; } toggleFav(c.key); draw(); });
      b.addEventListener('dragstart', (e) => { noteUsed(c.key); e.dataTransfer!.setData(NODE_MIME, c.key); e.dataTransfer!.effectAllowed = 'copy'; nativeCard(e, { title: c.name, picture: b.querySelector('svg, img, canvas')?.cloneNode(true) ?? null, note: 'Drop it in the graph' }); });
      return b;
    }) : [h('div.nl-none', { text: 'No node called “' + q + '”' })]));
  };
  search.addEventListener('input', () => { q = search.value; draw(); });
  search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') (grid.querySelector('.nl-it') as HTMLElement | null)?.click(); });
  draw();
  return { el, focus: () => search.focus() };
}

// ---------------------------------------------------------------- quick search (Shift+A, Tab)
let quick: HTMLElement | null = null;
export function closeQuick() { quick?.remove(); quick = null; }
/** A list of every node at (x, y), by category: type to filter, arrows and Enter (or a click) to add one. `only`
 *  keeps the nodes that fit (a wire from an output: ones that take an input; from an input: ones that give one). */
export function quickSearch(x: number, y: number, pick: (key: string) => void, o: { only?: (c: NodeCard) => boolean; title?: string; favOnly?: boolean } = {}) {
  closeQuick();
  const input = h('input.nq-q', { type: 'search', placeholder: o.favOnly ? 'Favorite nodes…' : 'Add a node…', 'aria-label': 'Add a node' }) as HTMLInputElement;
  const list = h('div.nq-list', { role: 'listbox' });
  const el = h('div.nq', { role: 'dialog', 'aria-label': 'Add a node' }, o.title ? h('div.nq-title', { text: o.title }) : '', h('div.nq-top', {}, h('span', { html: icon('search', 12) }), input), list);
  quick = el; let at = 0; let shown: NodeCard[] = []; let nTop = 0, favN = 0;
  const done = (c?: NodeCard) => { closeQuick(); document.removeEventListener('pointerdown', away, true); if (c) { noteUsed(c.key); pick(c.key); } };
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    // names starting with what is typed first, then the rest that contain it
    shown = NODE_CARDS.filter((c) => (!o.only || o.only(c)) && (!o.favOnly || isFav(c.key)) && words.every((w) => (c.name + ' ' + c.cat + ' ' + (c.sub || '') + ' ' + c.desc).toLowerCase().includes(w)))
      .sort((a, b) => (words.length ? +!a.name.toLowerCase().startsWith(words[0]) - +!b.name.toLowerCase().startsWith(words[0]) : 0));
    at = Math.min(at, Math.max(0, shown.length - 1));
    // by category (a heading where it changes), unless a search puts the best names first
    // with nothing typed: your favorites and the ones used last come first
    if (!words.length) { const top = [...byKeys(lsGet('sp.graph.fav')), ...byKeys(lsGet('sp.graph.recent'))].filter((c, i, a) => a.indexOf(c) === i && shown.includes(c)); shown = [...top, ...shown.filter((c) => !top.includes(c))]; nTop = top.length; favN = byKeys(lsGet('sp.graph.fav')).filter((c) => shown.includes(c)).length; }
    const rows: HTMLElement[] = []; let cat = '';
    shown.forEach((c, i) => {
      const g = c.cat === 'Generators' ? c.sub || c.cat : c.cat;
      if (!words.length && i < nTop) { if (i === 0 && favN) rows.push(h('div.nq-h', { text: 'Favorites' })); if (i === favN) rows.push(h('div.nq-h', { text: 'Recent' })); }
      else if (!words.length && (g !== cat || i === nTop)) { cat = g; rows.push(h('div.nq-h', { text: g })); }
      const r = h('div.nq-it' + (i === at ? '.on' : ''), { role: 'option', title: c.desc + '\nThe star (or right-click): ' + (isFav(c.key) ? 'remove from' : 'add to') + ' Favorites', 'data-i': i }, picEl(c), h('span', { text: c.name }), h('small', {}, h('span', { text: c.sub || c.cat }), starBtn(c.key, () => { draw(); input.focus(); })));
      r.addEventListener('click', () => done(c)); r.addEventListener('contextmenu', (e) => { e.preventDefault(); toggleFav(c.key); draw(); input.focus(); }); r.addEventListener('pointermove', () => { if (at !== i) { at = i; mark(); } }); rows.push(r);
    });
    list.replaceChildren(...rows);
    if (!shown.length) list.append(h('div.nl-none', { text: o.favOnly && !input.value ? 'No favorites yet: click the star beside a node (here, in Shift+A or in the Nodes tab)' : 'No node called “' + input.value + '”' }));
  };
  const mark = () => list.querySelectorAll<HTMLElement>('.nq-it').forEach((x) => x.classList.toggle('on', +x.dataset.i! === at));
  input.addEventListener('input', () => { at = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); done(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, Math.min(shown.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); mark(); list.querySelector<HTMLElement>(`.nq-it[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); if (shown[at]) done(shown[at]); }
  });
  const away = (e: Event) => { if (!el.contains(e.target as Node)) done(); };
  document.body.append(el); draw();
  el.style.left = Math.max(6, Math.min(innerWidth - el.offsetWidth - 6, x)) + 'px'; el.style.top = Math.max(6, Math.min(innerHeight - el.offsetHeight - 6, y)) + 'px';
  setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  input.focus();
}
