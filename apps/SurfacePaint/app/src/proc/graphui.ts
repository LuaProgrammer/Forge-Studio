// The graph editor of Material Lab (Material Graph mode). Laid out like Substance Sampler more than Designer: the
// nodes are cards with a big picture of what each makes, joined by wires; the selected node's settings are in the
// Properties panel on the side, not on the node. Left drag on the background or middle / right drag moves the view,
// the wheel zooms, F frames. Drag from a card's output dot to an input to link them (into nothing: add a node there,
// already linked); drag a linked input away to unlink it. Tab, a double-click or + adds a node.
import { h } from '../util';
import { icon } from '../ui/icons';
import { showMenu, iconBtn } from '../ui/widgets';
import { Graph, snapshot } from './engine';
import { pixelsToCanvas } from '../gl/gpu';
import { NODES, NODE_BY, GENS, newNode, nodeTitle, linkInto, makesLoop, outKind, compileGraph, type GraphDoc, type GNode } from './graph';
import { genDefaults } from './stack';

export interface GraphHost {
  doc(): GraphDoc | null; title(): string; seed(): number;
  touch(): void; changed(): void;
  sel(): number | null; select(id: number | null): void;
  /** A picker of cards (Material Lab's): pick(id) */
  picker(title: string, anchor: HTMLElement, cards: { id: string; name: string; cat?: string; title?: string; img: () => string | null; icon?: string }[], pick: (id: string) => void): void;
  genPic(id: string): string; close(): void; rename(n: GNode): void;
}
const PIC = 128;   // the size the pictures are built at
/** The grid cards snap to (graph units), and whether they do (the magnet in the graph's bar, kept). */
export const GRID = 20;
let snapOn = (() => { try { return localStorage.getItem('sp.graph.snap') !== '0'; } catch { return true; } })();
const snapTo = (v: number, on: boolean) => (on ? Math.round(v / GRID) * GRID : Math.round(v));
type View = { x: number; y: number; z: number };

export function createGraphView(host: GraphHost) {
  const views = new WeakMap<GraphDoc, View>();
  const layer = h('div.gx-layer'); const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'gx-wires');
  const temp = document.createElementNS('http://www.w3.org/2000/svg', 'path'); temp.setAttribute('class', 'gx-wire temp');
  layer.append(svg);
  const head = h('div.gx-head');
  const stage = h('div.gx-stage', { tabindex: 0, 'aria-label': 'Graph: drag from an output dot to an input to link, Tab adds a node, Delete removes the selected one, F frames' }, layer);
  const el = h('div.ml-gx', {}, head, stage);
  const cards = new Map<number, HTMLElement>();
  let lastPointer = { x: 0, y: 0 };
  const view = () => { const d = host.doc()!; let v = views.get(d); if (!v) { v = { x: 60, y: 80, z: 1 }; views.set(d, v); } return v; };
  // the grid moves and scales with the view: minor lines every GRID, major every 5
  const applyView = () => { const v = view(); layer.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`; stage.style.setProperty('--gx-g', GRID * v.z + 'px'); stage.style.setProperty('--gx-G', GRID * 5 * v.z + 'px'); stage.style.setProperty('--gx-x', v.x + 'px'); stage.style.setProperty('--gx-y', v.y + 'px'); };
  /** Stage pixels → graph units. */
  const toG = (cx: number, cy: number) => { const r = stage.getBoundingClientRect(); const v = view(); return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z }; };

  // ---------------------------------------------------------------- cards
  function card(n: GNode): HTMLElement {
    const d = host.doc()!; const def = NODE_BY.get(n.type)!;
    const ins = def.ins.map((s) => {
      const l = linkInto(d, n.id, s.k);
      return h('div.gx-in' + (l ? '.on' : '') + (s.opt ? '.opt' : ''), { 'data-k': s.k, title: s.label + (s.opt ? ' (optional)' : '') + (l ? ': drag away to unlink' : ': drop a wire here') },
        h('span.gx-sock.' + (s.kind === 'any' ? (l ? outKind(d, l.from) : 'any') : s.kind)), h('span', { text: s.label }));
    });
    const pic = h('canvas.gx-pic', { width: PIC, height: PIC }) as HTMLCanvasElement;
    const out = def.out ? h('span.gx-out.gx-sock.' + outKind(d, n.id), { title: 'Drag to an input to link it' }) : null;
    const c = h('div.gx-node' + (host.sel() === n.id ? '.on' : '') + (n.type === 'output' ? '.gx-output' : ''), { 'data-id': n.id },
      h('div.gx-title', {}, h('span', { html: icon(def.icon, 14) }), h('b', { text: nodeTitle(n) })),
      h('div.gx-body', {}, ins.length ? h('div.gx-ins', {}, ...ins) : null, h('div.gx-picw', {}, pic, out)));
    c.style.left = n.x + 'px'; c.style.top = n.y + 'px';
    return c;
  }
  function render() {
    const d = host.doc(); if (!d) return;
    head.replaceChildren(h('span.gx-crumb', { html: icon('nodes', 14) }), h('b', { text: host.title() }), h('span.dim', { text: `${d.nodes.length} nodes` }), h('div.grow'),
      h('button.ib.gx-snap' + (snapOn ? '.on' : ''), { type: 'button', 'aria-pressed': String(snapOn), title: 'Snap the cards to the grid (hold Ctrl while dragging for the opposite)', html: icon('magnet', 15), onclick: () => { snapOn = !snapOn; try { localStorage.setItem('sp.graph.snap', snapOn ? '1' : '0'); } catch { /* */ } render(); } }),
      iconBtn('plus', 'Add a node (Tab)', (e) => addAt(e.currentTarget as HTMLElement, null)), iconBtn('frame', 'Frame the graph (F)', frame), (() => { const b = iconBtn('close', 'Back to the tile', () => host.close()); b.classList.add('gx-close'); return b; })());
    for (const c of cards.values()) c.remove(); cards.clear();
    for (const n of d.nodes) { const c = card(n); cards.set(n.id, c); layer.append(c); }
    applyView(); requestAnimationFrame(wires); refreshPics();
  }
  /** Where a socket is, in graph units. */
  function sockPos(elm: Element) { const r = elm.getBoundingClientRect(); return toG(r.left + r.width / 2, r.top + r.height / 2); }
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => { const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5); return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`; };
  function wires() {
    const d = host.doc(); if (!d) return; const paths: string[] = [];
    for (const l of d.links) {
      const a = cards.get(l.from)?.querySelector('.gx-out'), b = cards.get(l.to)?.querySelector(`.gx-in[data-k="${l.in}"] .gx-sock`); if (!a || !b) continue;
      paths.push(`<path class="gx-wire ${outKind(d, l.from)}${host.sel() === l.from || host.sel() === l.to ? ' hi' : ''}" d="${curve(sockPos(a), sockPos(b))}"/>`);
    }
    svg.innerHTML = paths.join(''); svg.append(temp);
  }
  /** Draw every card's picture (one small build of the whole graph). */
  let picT = 0;
  function refreshPics() { clearTimeout(picT); picT = window.setTimeout(drawPics, 30); }
  function drawPics() {
    const d = host.doc(); if (!d || !el.isConnected || !el.offsetParent) return;
    const g = new Graph(); g.seed = host.seed() * 17.31;
    const ids = d.nodes.filter((n) => NODE_BY.get(n.type)?.out).map((n) => n.id);
    let built: ReturnType<typeof compileGraph>;
    try { built = compileGraph(d, g, ids); } catch { return; }
    const items = ids.map((id) => ({ i: built.nodes.get(id)!, grey: outKind(d, id) === 'gray' })).filter((x) => x.i != null);
    // the output card shows the base colour (or the height when there is none)
    const o = d.nodes.find((n) => n.type === 'output'); const oi = o ? built.out.color ?? built.out.height : undefined;
    if (oi != null) items.push({ i: oi, grey: built.out.color == null });
    if (!items.length) return;
    let px: Map<number, Uint8Array>;
    try { px = snapshot(g, items, PIC); } catch { return; }
    const put = (id: number, i: number | undefined) => {
      const cv = cards.get(id)?.querySelector('canvas.gx-pic') as HTMLCanvasElement | null; const p = i != null ? px.get(i) : undefined; if (!cv) return;
      const ctx = cv.getContext('2d')!; ctx.clearRect(0, 0, PIC, PIC); if (p) ctx.drawImage(pixelsToCanvas(p, PIC, PIC), 0, 0);
    };
    for (const id of ids) put(id, built.nodes.get(id));
    if (o) put(o.id, oi);
  }
  function frame() {
    const d = host.doc(); if (!d || !d.nodes.length) return; const r = stage.getBoundingClientRect(); if (!r.width) return;
    const xs = d.nodes.map((n) => n.x), ys = d.nodes.map((n) => n.y);
    const x0 = Math.min(...xs) - 30, y0 = Math.min(...ys) - 30, x1 = Math.max(...xs) + 200, y1 = Math.max(...ys) + 260;
    const v = view(); v.z = Math.max(0.3, Math.min(1.25, Math.min(r.width / (x1 - x0), r.height / (y1 - y0))));
    v.x = (r.width - (x1 - x0) * v.z) / 2 - x0 * v.z; v.y = (r.height - (y1 - y0) * v.z) / 2 - y0 * v.z; applyView(); requestAnimationFrame(wires);
  }

  // ---------------------------------------------------------------- adding, linking, removing
  /** The Add panel: every node, generators with their pictures. `from`: link this node's output into the new one. */
  function addAt(anchor: HTMLElement, at: { x: number; y: number } | null, from?: number) {
    const cardsList = [
      ...NODES.filter((n) => n.type !== 'gen' && n.type !== 'output').map((n) => ({ id: n.type, name: n.label, cat: n.cat, title: n.desc, img: () => null, icon: n.icon })),
      ...GENS.map((gd) => ({ id: 'gen:' + gd.id, name: gd.name, cat: 'Generators · ' + gd.cat, title: gd.desc, img: () => host.genPic(gd.id) })),
      ...(host.doc()!.nodes.some((n) => n.type === 'output') ? [] : [{ id: 'output', name: 'Material output', cat: 'Output', title: 'The channels the graph makes', img: () => null, icon: 'sphere' }]),
    ];
    const p = at || (() => { const r = stage.getBoundingClientRect(); return toG(r.left + r.width / 2 - 80, r.top + r.height / 2 - 100); })();
    host.picker('Add a node', anchor, cardsList, (id) => {
      const d = host.doc()!; host.touch();
      const x = snapTo(p.x, snapOn), y = snapTo(p.y, snapOn);
      const n = id.startsWith('gen:') ? newNode(d, 'gen', x, y, { gen: { id: id.slice(4), p: genDefaults(id.slice(4)) } }) : newNode(d, id, x, y);
      if (from != null) { const first = NODE_BY.get(n.type)!.ins[0]; if (first) link(from, n.id, first.k, false); }
      host.select(n.id); host.changed(); render();
    });
  }
  function link(from: number, to: number, k: string, record = true) {
    const d = host.doc()!; if (makesLoop(d, from, to)) return false;
    if (record) host.touch();
    d.links = d.links.filter((l) => !(l.to === to && l.in === k)); d.links.push({ from, to, in: k }); return true;
  }
  function removeNode(id: number) {
    const d = host.doc()!; const n = d.nodes.find((x) => x.id === id); if (!n) return;
    host.touch(); d.nodes = d.nodes.filter((x) => x.id !== id); d.links = d.links.filter((l) => l.from !== id && l.to !== id);
    host.select(null); host.changed(); render();
  }
  function duplicateNode(id: number) {
    const d = host.doc()!; const n = d.nodes.find((x) => x.id === id); if (!n || n.type === 'output') return;
    host.touch(); const c = newNode(d, n.type, n.x + 30, n.y + 30, JSON.parse(JSON.stringify(n.p))); if (n.name) c.name = n.name + ' copy';
    // its inputs stay linked to the same nodes
    for (const l of d.links.filter((x) => x.to === id)) d.links.push({ from: l.from, to: c.id, in: l.in });
    host.select(c.id); host.changed(); render();
  }

  // ---------------------------------------------------------------- pointer
  stage.addEventListener('pointermove', (e) => { lastPointer = { x: e.clientX, y: e.clientY }; });
  stage.addEventListener('pointerdown', (e) => {
    const d = host.doc(); if (!d) return; stage.focus({ preventScroll: true });
    const t = e.target as HTMLElement; const nodeEl = t.closest('.gx-node') as HTMLElement | null; const id = nodeEl ? +nodeEl.dataset.id! : null;
    // a wire from an output dot, or pulled off a linked input
    const outDot = t.closest('.gx-out'); const inRow = t.closest('.gx-in') as HTMLElement | null;
    if (e.button === 0 && (outDot || (inRow && inRow.classList.contains('on')))) {
      e.preventDefault(); e.stopPropagation(); stage.setPointerCapture(e.pointerId);
      let from = id!; let pulled: { to: number; k: string } | null = null;
      if (!outDot && inRow) { const l = linkInto(d, id!, inRow.dataset.k!)!; from = l.from; pulled = { to: id!, k: l.in }; host.touch(); d.links = d.links.filter((x) => x !== l); wires(); }
      const a = sockPos(cards.get(from)!.querySelector('.gx-out')!); temp.setAttribute('class', 'gx-wire temp ' + outKind(d, from));
      const mv = (ev: PointerEvent) => {
        temp.setAttribute('d', curve(a, toG(ev.clientX, ev.clientY)));
        stage.querySelectorAll('.gx-in.drop').forEach((x) => x.classList.remove('drop'));
        const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('.gx-in') as HTMLElement | null;
        const oid = over ? +(over.closest('.gx-node') as HTMLElement).dataset.id! : null;
        if (over && oid != null && !makesLoop(d, from, oid)) over.classList.add('drop');
      };
      const up = (ev: PointerEvent) => {
        stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); temp.setAttribute('d', '');
        stage.querySelectorAll('.gx-in.drop').forEach((x) => x.classList.remove('drop'));
        const over = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('.gx-in') as HTMLElement | null;
        if (over) { const oid = +(over.closest('.gx-node') as HTMLElement).dataset.id!; if (link(from, oid, over.dataset.k!, !pulled)) { host.changed(); render(); return; } }
        if (pulled) { host.changed(); render(); return; }   // dropped off: unlinked
        // into nothing: add a node there, linked
        const s = stage.getBoundingClientRect();
        if (ev.clientX > s.left && ev.clientX < s.right && ev.clientY > s.top && ev.clientY < s.bottom) addAt(stage, toG(ev.clientX, ev.clientY - 20), from);
      };
      stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up); return;
    }
    // a card: select it, drag to move it
    if (nodeEl && e.button === 0) {
      e.preventDefault(); stage.setPointerCapture(e.pointerId);
      if (host.sel() !== id) { host.select(id); stage.querySelectorAll('.gx-node.on').forEach((x) => x.classList.remove('on')); nodeEl.classList.add('on'); wires(); }
      const n = d.nodes.find((x) => x.id === id)!; const x0 = e.clientX, y0 = e.clientY, nx = n.x, ny = n.y; let moved = false;
      const mv = (ev: PointerEvent) => {
        const dx = (ev.clientX - x0) / view().z, dy = (ev.clientY - y0) / view().z; if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
        if (!moved) { moved = true; host.touch(); }
        const sn = snapOn !== (ev.ctrlKey || ev.metaKey);
        n.x = snapTo(nx + dx, sn); n.y = snapTo(ny + dy, sn); nodeEl.style.left = n.x + 'px'; nodeEl.style.top = n.y + 'px'; wires();
      };
      const up = () => { stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); };
      stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up); return;
    }
    // the background: deselect on a click, any drag moves the view
    e.preventDefault(); stage.setPointerCapture(e.pointerId); let x0 = e.clientX, y0 = e.clientY, moved = false; stage.classList.add('panning');
    const mv = (ev: PointerEvent) => { const v = view(); v.x += ev.clientX - x0; v.y += ev.clientY - y0; if (Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) > 0) moved = true; x0 = ev.clientX; y0 = ev.clientY; applyView(); };
    const up = () => { stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); stage.classList.remove('panning'); if (!moved && e.button === 0 && host.sel() != null) { host.select(null); render(); } };
    stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up);
  });
  stage.addEventListener('wheel', (e) => {
    e.preventDefault(); const v = view(); const r = stage.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
    const z = Math.max(0.25, Math.min(2, v.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    v.x = mx - ((mx - v.x) * z) / v.z; v.y = my - ((my - v.y) * z) / v.z; v.z = z; applyView(); requestAnimationFrame(wires);
  }, { passive: false });
  stage.addEventListener('dblclick', (e) => { if ((e.target as HTMLElement).closest('.gx-node')) return; addAt(stage, toG(e.clientX - 80, e.clientY - 40)); });
  stage.addEventListener('contextmenu', (e) => {
    e.preventDefault(); const nodeEl = (e.target as HTMLElement).closest('.gx-node') as HTMLElement | null;
    if (!nodeEl) { showMenu([{ label: 'Add a node…', key: 'Tab', run: () => addAt(stage, toG(e.clientX, e.clientY)) }, { label: 'Frame the graph', key: 'F', run: frame }], e.clientX, e.clientY); return; }
    const id = +nodeEl.dataset.id!; const d = host.doc()!; const n = d.nodes.find((x) => x.id === id)!; host.select(id); render();
    showMenu([{ label: 'Rename', run: () => host.rename(n) }, { label: 'Duplicate', key: 'Ctrl D', run: () => duplicateNode(id), disabled: n.type === 'output' },
      { label: 'Unlink its inputs', run: () => { host.touch(); d.links = d.links.filter((l) => l.to !== id); host.changed(); render(); } },
      { sep: true }, { label: 'Delete', key: 'Delete', run: () => removeNode(id), disabled: n.type === 'output' }], e.clientX, e.clientY);
  });
  /** Keys while the pointer is over the graph (or it has the focus). */
  function onKey(e: KeyboardEvent): boolean {
    if (!el.isConnected || !el.offsetParent) return false;
    const over = stage.matches(':hover') || stage.contains(document.activeElement); if (!over) return false;
    const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey; const s = host.sel(); const n = s != null ? host.doc()!.nodes.find((x) => x.id === s) : null;
    if (k === 'tab' && !mod) { addAt(stage, toG(lastPointer.x - 80, lastPointer.y - 40)); return true; }
    if (k === 'f' && !mod) { frame(); return true; }
    if ((k === 'delete' || k === 'backspace') && n && n.type !== 'output') { removeNode(n.id); return true; }
    if (mod && k === 'd' && n) { duplicateNode(n.id); return true; }
    return false;
  }
  return { el, render, refreshPics, frame, onKey, wires };
}
