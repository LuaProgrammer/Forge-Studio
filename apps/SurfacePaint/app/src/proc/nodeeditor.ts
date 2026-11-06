// The node editor: an area cut out of the viewport (like Blender's editors), below the 3D view with a splitter. It
// edits the material graph of the selected fill layer: every change rebuilds the layer's material (a quick preview
// first, then full size), and each node shows a small picture of what it makes.
//
//   - drag from an output (right) to an input (left) to link; drag a linked input away to unlink it
//   - right-click or Shift+A on the empty area to add a node; drop a link on the empty area to add one linked to it
//   - drag a node by its title; click to select (Shift adds), Delete or X removes, Ctrl+D duplicates
//   - middle-drag or left-drag the empty area to pan, the wheel zooms, Home frames everything
//   - right-click a setting to show it in Properties › Material settings ("expose" it)
import { h, bus } from '../util';
import { icon } from '../ui/icons';
import { slider, colorRow, selectRow, toggleRow, showMenu, btn, iconBtn, MenuItem } from '../ui/widgets';
import { toast } from '../ui/toast';
import { activeLayer, FillLayer } from '../core/state';
import { editLayer } from '../layers/layers';
import { markAll } from '../core/core';
import { makeRT, pass, readRT, RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';
import { api } from '../io/api';
import { loadLibrary } from '../io/library';
import { evaluatePreviews, PROC_DEFS } from './engine';
import { procMaterial, isProc, type ProcSettings } from './procmat';
import { NODE_TYPES, NODE_BY_TYPE, GNode, GraphDoc, NParam, buildGraph, graphId, newNode, starterGraph, graphFromBuiltin, layoutGraph } from './nodes';

const CAT_COLOR: Record<string, string> = { Noise: '#5b6e8c', Pattern: '#6a5b8c', Adjust: '#4f7a6a', Combine: '#8c6a4f', Colour: '#8c7a3c', Surface: '#4f6f8c', Output: '#8c4f5b' };
const PV = 72;

const st = {
  open: false, height: 320, doc: null as GraphDoc | null, L: null as FillLayer | null,
  /** shown, not yet the layer's: a built-in material opened as a graph (the first change makes it the layer's) */
  borrowed: false,
  view: { x: 0, y: 0, z: 1 }, sel: new Set<number>(), hover: false,
};
try { const v = JSON.parse(localStorage.getItem('sp.nodeEditor') || '{}'); st.open = !!v.open; st.height = v.height || 320; } catch { /* */ }
const persist = () => { try { localStorage.setItem('sp.nodeEditor', JSON.stringify({ open: st.open, height: st.height })); } catch { /* */ } };

let pane: HTMLElement, split: HTMLElement, world: HTMLElement, links: SVGSVGElement, canvasEl: HTMLElement, head: HTMLElement, empty: HTMLElement;
const nodeEls = new Map<number, HTMLElement>();
const pvCanvas = new Map<number, HTMLCanvasElement>();

export const nodeEditorOpen = () => st.open;
export function toggleNodeEditor(open = !st.open) {
  st.open = open; persist(); pane.hidden = split.hidden = !open;
  if (open) { syncLayer(true); requestAnimationFrame(() => { if (st.doc && !st.doc.nodes.some((n) => n.x || n.y)) layoutGraph(st.doc); frameAll(); }); }
  window.dispatchEvent(new Event('resize'));
}

/** Put the editor into the centre column, right under the viewport. */
export function mountNodeEditor(center: HTMLElement, viewport: HTMLElement) {
  split = h('div.splitter.h.ne-split', { hidden: !st.open, title: 'Drag to resize the node editor' });
  head = h('div.ne-head');
  links = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); links.classList.add('ne-links');
  world = h('div.ne-world', {}, links as any);
  empty = h('div.ne-empty', { hidden: true });
  canvasEl = h('div.ne-canvas', { tabindex: 0, 'aria-label': 'Node editor' }, world, empty);
  pane = h('section.ne', { hidden: !st.open, style: { height: st.height + 'px' } as any, 'aria-label': 'Node editor' }, head, canvasEl);
  viewport.after(split, pane);
  // splitter: the editor's height
  split.addEventListener('pointerdown', (e) => {
    e.preventDefault(); split.setPointerCapture(e.pointerId); const y0 = e.clientY, h0 = st.height;
    const mv = (ev: PointerEvent) => { st.height = Math.max(140, Math.min(center.clientHeight - 120, h0 - (ev.clientY - y0))); pane.style.height = st.height + 'px'; window.dispatchEvent(new Event('resize')); };
    const up = () => { split.removeEventListener('pointermove', mv); split.removeEventListener('pointerup', up); persist(); };
    split.addEventListener('pointermove', mv); split.addEventListener('pointerup', up);
  });
  wireCanvas();
  for (const ev of ['layers', 'layer-props', 'project', 'history']) bus.on(ev, () => { if (st.open) syncLayer(ev === 'history'); });
  window.addEventListener('keydown', onKey, true);
  if (st.open) syncLayer(true);
}

// ---------------------------------------------------------------- which layer, which graph
function layerGraph(L: FillLayer): { doc: GraphDoc | null; borrowed: boolean } {
  const m = L.mat; if (!isProc(m)) return { doc: null, borrowed: false };
  const pr = (m as any).proc as ProcSettings;
  if (pr.graph) return { doc: JSON.parse(JSON.stringify(pr.graph)), borrowed: false };
  return { doc: graphFromBuiltin(pr.id, pr.params), borrowed: true };
}
/** Follow the selected layer (and undo/redo: take the layer's graph again if it changed under us). */
function syncLayer(force = false) {
  const A = activeLayer(); const L = A && A.type === 'fill' ? (A as FillLayer) : null;
  const cur = L ? layerGraph(L) : { doc: null, borrowed: false };
  const changed = L !== st.L || force && (!!cur.doc !== !!st.doc || (cur.doc && st.doc && graphId(cur.doc) !== graphId(st.doc)));
  if (!changed && !(force && !st.doc && cur.doc)) { renderHead(); return; }
  const sameLayer = L === st.L && !!st.doc;
  st.L = L; st.doc = cur.doc; st.borrowed = cur.borrowed;
  if (!sameLayer) st.sel.clear();
  renderAll();
  if (!sameLayer) requestAnimationFrame(() => (st.borrowed ? arrange() : frameAll()));
}

// ---------------------------------------------------------------- header
function renderHead() {
  const L = st.L; const d = st.doc;
  const name = h('input.ne-name', { type: 'text', value: d?.name || '', placeholder: 'Material name', disabled: !d, title: 'The material’s name (used when it is saved to the Library)' }) as HTMLInputElement;
  name.addEventListener('change', () => { if (!st.doc) return; st.doc.name = name.value.trim() || 'Material graph'; change(true); });
  name.addEventListener('keydown', (e) => e.stopPropagation());
  head.replaceChildren(
    h('span.ne-title', {}, h('span', { html: icon('nodes', 14) }), h('b', { text: 'Material graph' })),
    h('span.ne-target', { text: L ? 'on “' + L.name + '”' : 'select a fill layer' }),
    name,
    st.borrowed ? h('span.ne-badge', { text: 'Built-in', title: 'A built-in material shown as a graph: your first change makes it this layer’s own graph (the built-in one stays as it is)' }) : '',
    h('div.grow'),
    btn('New', () => startGraph(starterGraph()), 'small ghost', 'Start a new graph on this layer'),
    btn('From built-in ▾', (e) => builtinMenu(e.currentTarget as HTMLElement), 'small ghost', 'Open one of the built-in procedural materials as a graph, to change it'),
    iconBtn('plus', 'Add a node (Shift+A)', (e) => addMenu(e.clientX, e.clientY)),
    iconBtn('frame', 'Frame all nodes (Home)', () => frameAll()),
    iconBtn('sort', 'Arrange the nodes left to right', () => arrange()),
    btn('Save to Library', () => saveToLibrary(), 'small primary', 'Save this material to your Library (Custom Imports), to use it on other layers and projects'),
    iconBtn('close', 'Close the node editor', () => toggleNodeEditor(false)),
  );
}
function builtinMenu(anchor: HTMLElement) {
  const r = anchor.getBoundingClientRect();
  const groups = [...new Set(PROC_DEFS.map((d) => d.group))];
  const items: MenuItem[] = [];
  for (const g of groups) { items.push({ head: g }); for (const d of PROC_DEFS.filter((x) => x.group === g)) items.push({ label: d.name, run: () => { const doc = graphFromBuiltin(d.id); if (doc) startGraph(doc); } }); }
  showMenu(items, r.left, r.bottom + 2);
}
function startGraph(doc: GraphDoc) {
  const L = st.L; if (!L) { toast('Select a fill layer first', 'bad'); return; }
  st.doc = doc; st.borrowed = false; st.sel.clear();
  apply('material graph'); renderAll(); requestAnimationFrame(arrange);
}

// ---------------------------------------------------------------- changes → the layer's material
let applyT = 0; let pvT = 0;
/** The graph changed: rebuild the layer's material soon (structural changes redraw the nodes now). */
function change(structural = false) {
  if (structural) renderAll(); else drawLinks();
  clearTimeout(applyT); applyT = window.setTimeout(() => apply('edit material graph'), 60);
}
function apply(label: string) {
  const L = st.L, d = st.doc; if (!L || !d) return;
  if (L.type !== 'fill') return;
  const old = isProc(L.mat) ? ((L.mat as any).proc as ProcSettings) : null;
  if (old?.graph && graphId(old.graph) === graphId(d) && (old.graph.name === d.name)) return;   // nothing that changes the material
  const pm = procMaterial({ id: '', graph: JSON.parse(JSON.stringify(d)), params: { seed: d.seed ?? 0 }, res: old?.res || 0 });
  if (!pm) return;
  editLayer(L, label);
  L.mat = pm; L.fillDirty = true; L.thumbDirty = true; st.borrowed = false; markAll();
  bus.emit('layer-props');
  clearTimeout(pvT); pvT = window.setTimeout(drawPreviews, 120);
}

// ---------------------------------------------------------------- previews
let pvRT: RT | null = null;
const shrink = passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(clamp(texture2D(uA, vUv).rgb, 0.0, 1.0), 1.0); }`, { uA: { value: null } });
function drawPreviews() {
  const d = st.doc; if (!d || !st.open) return;
  if (!pvRT) pvRT = makeRT(PV, PV);
  try {
    evaluatePreviews((g) => { const { idx, out } = buildGraph(d, g); const m = new Map<number, number>(); for (const [k, v] of idx) m.set(k, v); if (out?.in.color != null && idx.has(out.in.color)) m.set(out.id, idx.get(out.in.color)!); return m; },
      d.seed ?? 0, PV, (key, rt) => {
        const cv = pvCanvas.get(key as number); if (!cv) return;
        shrink.uniforms.uA.value = rt.texture; pass(shrink, pvRT!); shrink.uniforms.uA.value = null;
        const px = readRT(pvRT!, PV, PV); const ctx = cv.getContext('2d')!; const img = ctx.createImageData(PV, PV);
        for (let y = 0; y < PV; y++) img.data.set(px.subarray((PV - 1 - y) * PV * 4, (PV - y) * PV * 4), y * PV * 4);
        ctx.putImageData(img, 0, 0);
      });
  } catch (e) { console.warn('node previews', e); }
}

// ---------------------------------------------------------------- drawing the nodes
function renderAll() {
  renderHead();
  for (const el of nodeEls.values()) el.remove(); nodeEls.clear(); pvCanvas.clear();
  const d = st.doc;
  empty.hidden = !!d;
  if (!d) {
    empty.replaceChildren(h('div', {}, h('b', { text: st.L ? 'This layer has no material graph' : 'Select a fill layer' }),
      h('p.dim', { text: st.L ? 'Start a new graph, or open a built-in procedural material as a graph to change it. Graphs build at any size, like the built-in materials.' : 'The node editor edits the material of the selected fill layer.' }),
      st.L ? h('div.row', {}, btn('New graph', () => startGraph(starterGraph()), 'primary'), btn('From built-in ▾', (e) => builtinMenu(e.currentTarget as HTMLElement))) : ''));
    drawLinks(); return;
  }
  for (const n of d.nodes) { const el = nodeEl(n); world.appendChild(el); nodeEls.set(n.id, el); }
  applyView(); drawLinks();
  clearTimeout(pvT); pvT = window.setTimeout(drawPreviews, 30);
}
function nodeEl(n: GNode): HTMLElement {
  const t = NODE_BY_TYPE.get(n.type)!;
  const el = h('div.ne-node' + (st.sel.has(n.id) ? '.ne-on' : '') + (n.type === 'output' ? '.out' : ''), { 'data-id': n.id, style: { left: n.x + 'px', top: n.y + 'px' } as any });
  const title = h('div.ne-nh', { style: { background: CAT_COLOR[t.cat] || '#555' } as any, title: t.out ? 'Gives: ' + t.out : '' }, h('span', { text: t.label }));
  if (n.type !== 'output') title.appendChild(h('span.ne-sock.o', { 'data-node': n.id, title: 'Drag to an input to link' + (t.out ? ' (' + t.out + ')' : '') }));
  el.appendChild(title);
  if (t.out) el.appendChild(h('div.ne-sub', { text: t.out }));
  const pv = h('canvas.ne-pv', { width: PV, height: PV }) as HTMLCanvasElement; pvCanvas.set(n.id, pv); el.appendChild(pv);
  for (const s of t.ins) el.appendChild(h('div.ne-in', {}, h('span.ne-sock.i' + (n.in[s.k] != null ? '.on' : ''), { 'data-node': n.id, 'data-k': s.k, title: 'Drag a link here' }), h('span', { text: s.label })));
  const ps = h('div.ne-ps');
  for (const p of t.params) ps.appendChild(paramRow(n, p));
  // settings show on the selected node (keeps big graphs readable); the others say how many there are
  if (t.params.length) el.append(h('div.ne-more', { text: `${t.params.length} setting${t.params.length > 1 ? 's' : ''} · click to edit` + (n.expose?.length ? ` · ${n.expose.length} shown in Properties` : '') }), ps);
  return el;
}
function paramRow(n: GNode, p: NParam): HTMLElement {
  const set = (v: any) => { n.p[p.k] = v; change(); };
  const get = () => n.p[p.k] ?? p.def;
  let row: HTMLElement;
  if (p.kind === 'num' || p.kind === 'int') row = slider({ label: p.label, min: p.min!, max: p.max!, step: p.step, def: p.def, get, set: (v: number) => set(p.kind === 'int' ? Math.round(v) : v), title: p.title });
  else if (p.kind === 'color') row = colorRow(p.label, get, set, { def: p.def });
  else if (p.kind === 'select') row = selectRow(p.label, p.opts!, () => String(get()), (v) => set(+v));
  else if (p.kind === 'bool') row = toggleRow(p.label, () => !!get(), set);
  else if (p.kind === 'stops') row = stopsEditor(n, p);
  else row = h('div');
  if (p.kind !== 'stops') {
    if (n.expose?.includes(p.k)) row.classList.add('ne-exposed');
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault(); e.stopPropagation();
      const on = !!n.expose?.includes(p.k);
      showMenu([{ label: on ? 'Hide from Material settings' : 'Show in Material settings', run: () => { n.expose = on ? (n.expose || []).filter((k) => k !== p.k) : [...(n.expose || []), p.k]; change(true); } },
        { label: 'Reset to default', run: () => { n.p[p.k] = structuredClone(p.def); change(true); } }], e.clientX, e.clientY);
    });
  }
  return row;
}
function stopsEditor(n: GNode, p: NParam): HTMLElement {
  const stops: [number, string][] = n.p[p.k] || (n.p[p.k] = structuredClone(p.def));
  const box = h('div.ne-stops');
  const grad = h('div.ne-grad'); const paint = () => { const s = stops.slice().sort((a, b) => a[0] - b[0]); grad.style.background = `linear-gradient(90deg, ${s.map(([t, c]) => `${c} ${t * 100}%`).join(', ')})`; };
  paint(); box.appendChild(grad);
  stops.forEach((sp, i) => {
    const row = h('div.ne-stop', {},
      colorRow('', () => sp[1], (v) => { sp[1] = v; paint(); change(); }),
      slider({ label: 'At', min: 0, max: 1, step: 0.001, get: () => sp[0], set: (v: number) => { sp[0] = v; paint(); change(); } }),
      stops.length > 2 ? iconBtn('close', 'Remove this colour', () => { stops.splice(i, 1); change(true); }) : '');
    box.appendChild(row);
  });
  if (stops.length < 6) box.appendChild(btn('+ Colour', () => { const s = stops.slice().sort((a, b) => a[0] - b[0]); const a = s[s.length - 2] || s[0], b = s[s.length - 1]; stops.push([(a[0] + b[0]) / 2, b[1]]); change(true); }, 'small ghost'));
  return box;
}

// ---------------------------------------------------------------- links
function sockPos(el: Element): { x: number; y: number } {
  const r = el.getBoundingClientRect(), w = world.getBoundingClientRect();
  return { x: (r.left + r.width / 2 - w.left) / st.view.z, y: (r.top + r.height / 2 - w.top) / st.view.z };
}
const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => { const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5); return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`; };
let dragLink: { from: number; path: SVGPathElement } | null = null;
function drawLinks() {
  const d = st.doc; links.replaceChildren(); if (!d) return;
  for (const n of d.nodes) for (const [k, src] of Object.entries(n.in)) {
    if (src == null) continue;
    const a = world.querySelector(`.ne-sock.o[data-node="${src}"]`), b = world.querySelector(`.ne-sock.i[data-node="${n.id}"][data-k="${k}"]`);
    if (!a || !b) continue;
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', curve(sockPos(a), sockPos(b)));
    if (st.sel.has(n.id) || st.sel.has(src)) p.classList.add('hl');
    links.appendChild(p);
  }
  if (dragLink) links.appendChild(dragLink.path);
}

/** Columns by depth (nodes.ts), then each column stacked by the nodes' real heights. */
function arrange() {
  const d = st.doc; if (!d) return;
  layoutGraph(d); const cols = new Map<number, GNode[]>();
  for (const n of d.nodes) { if (!cols.has(n.x)) cols.set(n.x, []); cols.get(n.x)!.push(n); }
  for (const ns of cols.values()) { let y = 40; for (const n of ns) { n.y = y; const el = nodeEls.get(n.id); y += (el ? el.offsetHeight : 160) + 26; } }
  for (const n of d.nodes) { const el = nodeEls.get(n.id); if (el) { el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; } }
  // the output in the middle of its column's height
  drawLinks(); frameAll();
}

// ---------------------------------------------------------------- view
function applyView() { world.style.transform = `translate(${st.view.x}px, ${st.view.y}px) scale(${st.view.z})`; canvasEl.style.setProperty('--ne-z', String(st.view.z)); }
function frameAll() {
  const d = st.doc; if (!d || !d.nodes.length || !canvasEl.clientWidth) return;
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const n of d.nodes) { const el = nodeEls.get(n.id); const w = el?.offsetWidth || 220, hh = el?.offsetHeight || 200; x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + w); y1 = Math.max(y1, n.y + hh); }
  const W = canvasEl.clientWidth, H = canvasEl.clientHeight; const z = Math.max(0.3, Math.min(1, Math.min((W - 80) / (x1 - x0), (H - 60) / (y1 - y0))));
  st.view = { z, x: (W - (x1 - x0) * z) / 2 - x0 * z, y: (H - (y1 - y0) * z) / 2 - y0 * z };
  applyView(); drawLinks();
}
const toWorld = (cx: number, cy: number) => { const r = canvasEl.getBoundingClientRect(); return { x: (cx - r.left - st.view.x) / st.view.z, y: (cy - r.top - st.view.y) / st.view.z }; };

// ---------------------------------------------------------------- adding and removing
function addMenu(cx: number, cy: number, linkFrom: number | null = null) {
  if (!st.doc) { if (st.L) startGraph(starterGraph()); return; }
  const at = toWorld(cx, cy); const items: MenuItem[] = [];
  for (const cat of ['Noise', 'Pattern', 'Adjust', 'Combine', 'Colour', 'Surface', 'Output']) {
    const ts = NODE_TYPES.filter((t) => t.cat === cat && (t.type !== 'output' || !st.doc!.nodes.some((n) => n.type === 'output')));
    if (!ts.length) continue; items.push({ head: cat });
    for (const t of ts) items.push({ label: t.label, run: () => {
      const n = newNode(st.doc!, t.type, at.x, at.y);
      if (linkFrom != null && t.ins.length) n.in[t.ins[0].k] = linkFrom;
      st.sel = new Set([n.id]); change(true);
    } });
  }
  showMenu(items, cx, cy);
}
function deleteSelected() {
  const d = st.doc; if (!d || !st.sel.size) return;
  const gone = new Set([...st.sel].filter((id) => d.nodes.find((n) => n.id === id)?.type !== 'output'));
  if (!gone.size) return;
  d.nodes = d.nodes.filter((n) => !gone.has(n.id));
  for (const n of d.nodes) for (const k in n.in) if (n.in[k] != null && gone.has(n.in[k]!)) n.in[k] = null;
  st.sel.clear(); change(true);
}
function duplicateSelected() {
  const d = st.doc; if (!d || !st.sel.size) return;
  const map = new Map<number, number>(); const made: GNode[] = [];
  for (const id of st.sel) { const n = d.nodes.find((x) => x.id === id); if (!n || n.type === 'output') continue; const c = newNode(d, n.type, n.x + 30, n.y + 30); c.p = structuredClone(n.p); c.in = { ...n.in }; map.set(id, c.id); made.push(c); }
  for (const c of made) for (const k in c.in) if (c.in[k] != null && map.has(c.in[k]!)) c.in[k] = map.get(c.in[k]!)!;
  st.sel = new Set(made.map((c) => c.id)); change(true);
}

// ---------------------------------------------------------------- pointer and keys
function wireCanvas() {
  canvasEl.addEventListener('pointerenter', () => (st.hover = true));
  canvasEl.addEventListener('pointerleave', () => (st.hover = false));
  canvasEl.addEventListener('wheel', (e) => {
    if ((e.target as HTMLElement).closest('.ne-ps') && !e.ctrlKey) return;   // let long settings scroll? (nodes do not scroll: zoom)
    e.preventDefault();
    const r = canvasEl.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
    const z = Math.max(0.15, Math.min(2.5, st.view.z * Math.exp(-e.deltaY * 0.0015)));
    st.view.x = mx - (mx - st.view.x) * (z / st.view.z); st.view.y = my - (my - st.view.y) * (z / st.view.z); st.view.z = z;
    applyView(); drawLinks();
  }, { passive: false });
  canvasEl.addEventListener('contextmenu', (e) => { if ((e.target as HTMLElement).closest('.ne-node')) return; e.preventDefault(); addMenu(e.clientX, e.clientY); });
  canvasEl.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement; canvasEl.focus({ preventScroll: true });
    if (!st.doc) return;
    // a socket: start (or pick up) a link
    const sock = t.closest('.ne-sock') as HTMLElement | null;
    if (sock && e.button === 0) { e.preventDefault(); e.stopPropagation(); startLink(e, sock); return; }
    const nodeEl = t.closest('.ne-node') as HTMLElement | null;
    if (nodeEl && e.button === 0) {
      const id = +nodeEl.dataset.id!;
      if (e.shiftKey) { if (st.sel.has(id)) st.sel.delete(id); else st.sel.add(id); } else if (!st.sel.has(id)) st.sel = new Set([id]);
      for (const [nid, el] of nodeEls) el.classList.toggle('ne-on', st.sel.has(nid));
      requestAnimationFrame(drawLinks);
      // only the title moves the node (the settings inside it take their own drags)
      if (!t.closest('.ne-nh')) return;
      e.preventDefault(); moveNodes(e); return;
    }
    if (e.button === 0 || e.button === 1) {
      e.preventDefault(); if (!e.shiftKey && e.button === 0) { st.sel.clear(); for (const el of nodeEls.values()) el.classList.remove('ne-on'); drawLinks(); }
      pan(e);
    }
  });
}
function moveNodes(e: PointerEvent) {
  const d = st.doc!; const ids = [...st.sel]; const start = ids.map((id) => { const n = d.nodes.find((x) => x.id === id)!; return { n, x: n.x, y: n.y }; });
  const x0 = e.clientX, y0 = e.clientY; let moved = false;
  const mv = (ev: PointerEvent) => {
    const dx = (ev.clientX - x0) / st.view.z, dy = (ev.clientY - y0) / st.view.z; if (Math.abs(dx) + Math.abs(dy) > 2) moved = true;
    for (const s of start) { s.n.x = Math.round(s.x + dx); s.n.y = Math.round(s.y + dy); const el = nodeEls.get(s.n.id); if (el) { el.style.left = s.n.x + 'px'; el.style.top = s.n.y + 'px'; } }
    drawLinks();
  };
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (moved && st.L && !st.borrowed) { const pr = (st.L.mat as any)?.proc as ProcSettings | undefined; if (pr?.graph) pr.graph = JSON.parse(JSON.stringify(st.doc)); } };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}
function pan(e: PointerEvent) {
  const x0 = e.clientX - st.view.x, y0 = e.clientY - st.view.y;
  const mv = (ev: PointerEvent) => { st.view.x = ev.clientX - x0; st.view.y = ev.clientY - y0; applyView(); };
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}
function startLink(e: PointerEvent, sock: HTMLElement) {
  const d = st.doc!; let from: number;
  if (sock.classList.contains('o')) from = +sock.dataset.node!;
  else {
    // an input: pick up its link (to move it elsewhere or drop it)
    const n = d.nodes.find((x) => x.id === +sock.dataset.node!)!; const k = sock.dataset.k!;
    if (n.in[k] == null) return;
    from = n.in[k]!; n.in[k] = null; sock.classList.remove('on'); change();
  }
  const a = sockPos(world.querySelector(`.ne-sock.o[data-node="${from}"]`)!);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path'); path.classList.add('drag');
  dragLink = { from, path };
  const mv = (ev: PointerEvent) => { const b = toWorld(ev.clientX, ev.clientY); path.setAttribute('d', curve(a, b)); };
  mv(e); drawLinks();
  const up = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
    dragLink = null;
    const over = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null;
    const tgt = over?.closest('.ne-sock.i') as HTMLElement | null || (over?.closest('.ne-in')?.querySelector('.ne-sock.i') as HTMLElement | null);
    if (tgt && +tgt.dataset.node! !== from) { const n = d.nodes.find((x) => x.id === +tgt.dataset.node!)!; n.in[tgt.dataset.k!] = from; change(true); return; }
    if (!over?.closest('.ne-node') && canvasEl.contains(over)) { drawLinks(); addMenu(ev.clientX, ev.clientY, from); return; }
    drawLinks();
  };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}
function onKey(e: KeyboardEvent) {
  if (!st.open || !st.hover) return;
  const t = e.target as HTMLElement; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  const k = e.key.toLowerCase(); let done = true;
  if ((k === 'delete' || k === 'x' || k === 'backspace') && !e.ctrlKey) deleteSelected();
  else if (k === 'a' && e.shiftKey) { const r = canvasEl.getBoundingClientRect(); addMenu(lastPt.x || r.left + r.width / 2, lastPt.y || r.top + r.height / 2); }
  else if (k === 'd' && e.ctrlKey) duplicateSelected();
  else if (k === 'home' || (k === 'f' && !e.ctrlKey)) frameAll();
  else if (k === 'a' && e.ctrlKey && st.doc) { st.sel = new Set(st.doc.nodes.map((n) => n.id)); for (const el of nodeEls.values()) el.classList.add('ne-on'); drawLinks(); }
  else done = false;
  if (done) { e.preventDefault(); e.stopPropagation(); }
}
const lastPt = { x: 0, y: 0 };
window.addEventListener('pointermove', (e) => { lastPt.x = e.clientX; lastPt.y = e.clientY; }, { passive: true });

// ---------------------------------------------------------------- saving
async function saveToLibrary() {
  const d = st.doc; if (!d) return;
  const name = (d.name || 'Material graph').trim();
  try {
    await api.saveSmart(name, { kind: 'smart-material', version: 1, name, description: 'Material graph made in the node editor', graphMaterial: true, graph: d, layers: [] });
    toast(`Saved “${name}” to your Library (Custom Imports)`, 'ok');
    await loadLibrary(true);
  } catch (err: any) { toast('Could not save: ' + err.message, 'bad'); }
}

/** For Properties: open the editor on this layer's material. */
export function editInNodeEditor() { toggleNodeEditor(true); syncLayer(true); }
/** Bring a node to the middle of the editor at full size and select it. */
export function focusNode(id: number) {
  const n = st.doc?.nodes.find((x) => x.id === id); if (!n) return;
  st.view = { z: 1, x: canvasEl.clientWidth / 2 - n.x - 107, y: 30 - n.y };
  st.sel = new Set([id]); for (const [nid, el] of nodeEls) el.classList.toggle('ne-on', nid === id);
  applyView(); requestAnimationFrame(drawLinks);
}
/** For tests. */
export const nodeEditorState = () => st;
