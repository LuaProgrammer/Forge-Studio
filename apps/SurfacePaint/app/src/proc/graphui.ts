import { BRAND } from '../brand';
// The graph editor of Material Graph. Like Substance Designer: a click selects a node and shows what it makes in the
// 2D view; a double-click opens its settings in Properties. Several nodes can be selected (Shift / Ctrl click, or a
// box dragged on the background), moved together, duplicated, deleted and grouped into frames (Ctrl+G). Middle or
// right drag moves the view, the wheel zooms, Home frames. Blender-style keys: M mutes, H collapses (or the arrow on the title), G grabs (Shift+D copies and grabs), F links the selected cards, Ctrl+X dissolves, Ctrl+C / V copy and paste, L selects linked, Ctrl or Alt + right drag cuts links, Alt + left drag selects the links the line crosses, Ctrl+F finds a node. A dragged wire snaps to the nearest circle in reach. Drag from a card's output dot to an input to link them (into
// nothing: the quick search adds a node there, already linked); drag a linked input away to unlink it. Shift+A or
// Tab opens the quick search; the Nodes tab (nodelib.ts) adds by click or drag. The gear changes the look.
import { h } from '../util';
import { icon } from '../ui/icons';
import { toast } from '../ui/toast';
import { panelSearch, filterFlat } from '../ui/panelsearch';
import { showMenu, iconBtn, slider } from '../ui/widgets';
import type { MenuItem } from '../ui/widgets';
import { Graph, snapshot, timeGraph } from './engine';
import { pixelsToCanvas } from '../gl/gpu';
import { pickSource, canPick, linkKey, type GTie, NODE_BY, newNode, nodeTitle, insOf, subOuts, newSubGraph, SUB_SLOTS, linkInto, makesLoop, outKind, compileGraph, type GraphDoc, type GNode, type GFrame } from './graph';
import { genDefaults } from './stack';
import { quickSearch, closeQuick, NODE_MIME, NODE_CARDS, savedSubs, setSavedSubs } from './nodelib';
import type { GLink } from './graph';

export interface GraphHost {
  doc(): GraphDoc | null; title(): string; seed(): number;
  /** The size the material is built at (for the per-card timing). */
  size?(): number;
  /** Sub-graphs: go into one, the way back up (root first; `go` leaves down to that level), and what feeds the Input nodes of the graph shown. */
  enter?(id: number): void; crumbs?(): { name: string; go: () => void }[]; ext?(g: Graph): Record<string, number | undefined> | undefined;
  /** Which graph this is (the view and selection stay with it through undo, which swaps the document object). */
  key(): string;
  touch(): void; changed(): void;
  /** The node shown in the 2D view (the first one selected), or none. */
  show(id: number | null): void;
  /** The node whose settings are in Properties (a double-click), or none. */
  edit(id: number | null): void; editing(): number | null;
  close(): void; rename(n: GNode): void;
}
/** The size the card pictures are built at (64, 128 or 256: the graph settings), kept in `sp.graph.res`. */
let PIC = (() => { try { const v = +(localStorage.getItem('sp.graph.res') || 128); return v === 64 || v === 256 ? v : 128; } catch { return 128; } })();
/** The grid cards snap to (graph units), and whether they do (the magnet in the graph's bar, kept). */
export const GRID = 20;
let snapOn = (() => { try { return localStorage.getItem('sp.graph.snap') !== '0'; } catch { return true; } })();
/** What Ctrl+C took (shared by every graph editor, so cards can be pasted into another graph). */
let clip: { nodes: GNode[]; links: { from: number; to: number; in: string }[] } | null = null;
const snapTo = (v: number, on: boolean) => (on ? Math.round(v / GRID) * GRID : Math.round(v));
type View = { x: number; y: number; z: number };

// ---------------------------------------------------------------- the look (the gear in the graph's bar)
interface Look { bg: string; grid: string; gridA: number; gridOn: boolean; node: string; title: string; border: string; text: string; sel: string; wire: string; wireC: string; r: number; bw: number; ww: number; /** connector (input circle) size, px; the output is a little bigger */ sock: number; /** Space out: the gap between cards, in % of a card's width */ pad: number; /** frame label size on screen, px: it follows the zoom between these */ fsMin?: number; fsMax?: number }
export const LOOKS: Record<string, Look> = {
  SurfacePaint: { bg: '#2e2f31', grid: '#ffffff', gridA: 0.075, gridOn: true, node: '#232323', title: '#232323', border: '#111111', text: '#f2f2f2', sel: '#4b95ee', wire: '#a8a8a8', wireC: '#d6a04a', r: 6, bw: 1, ww: 2.2, sock: 14, pad: 35 },
  Designer: { bg: '#3b3b3b', grid: '#000000', gridA: 0.22, gridOn: true, node: '#2a2a2a', title: '#8c2a2a', border: '#151515', text: '#ffffff', sel: '#f0f0f0', wire: '#cfcfcf', wireC: '#e8a33c', r: 2, bw: 1, ww: 2, sock: 14, pad: 35 },
  Light: { bg: '#d8d9db', grid: '#000000', gridA: 0.08, gridOn: true, node: '#f5f5f5', title: '#e4e6ea', border: '#9a9da3', text: '#1f1f1f', sel: '#2f80e0', wire: '#6b6e73', wireC: '#c4801c', r: 8, bw: 1, ww: 2.2, sock: 14, pad: 35 },
  Blueprint: { bg: '#123150', grid: '#9fc3ff', gridA: 0.12, gridOn: true, node: '#0d2440', title: '#173b61', border: '#3d6a9c', text: '#e6f0ff', sel: '#ffd166', wire: '#9fc3ff', wireC: '#ffd166', r: 4, bw: 1.5, ww: 2, sock: 14, pad: 35 },
  Flat: { bg: '#262626', grid: '#ffffff', gridA: 0, gridOn: false, node: '#303030', title: '#303030', border: '#303030', text: '#eeeeee', sel: '#4b95ee', wire: '#8a8a8a', wireC: '#d6a04a', r: 12, bw: 0, ww: 3, sock: 14, pad: 35 },
};
// frame label limits (on screen, px): every preset gets the same defaults
for (const L of Object.values(LOOKS)) { L.fsMin ??= 11; L.fsMax ??= 34; }
let look: Look = (() => { try { return { ...LOOKS.SurfacePaint, ...JSON.parse(localStorage.getItem('sp.graph.look') || '{}') }; } catch { return { ...LOOKS.SurfacePaint }; } })();
const rgba = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };

type Pt = { x: number; y: number };
/** Whether segments a–b and c–e cross. */
function segCross(a: Pt, b: Pt, c: Pt, e: Pt) {
  const o = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x); return o(a, b, c) * o(a, b, e) < 0 && o(c, e, a) * o(c, e, b) < 0;
}
/** Whether any part of a polyline is inside the box (a point in it, or a segment crossing its edges). */
function wireInBox(pts: Pt[], x: number, y: number, w: number, h: number) {
  const inside = (p: Pt) => p.x > x && p.x < x + w && p.y > y && p.y < y + h; if (pts.some(inside)) return true;
  const c = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
  for (let i = 1; i < pts.length; i++) for (let j = 0; j < 4; j++) if (segCross(pts[i - 1], pts[i], c[j], c[(j + 1) % 4])) return true;
  return false;
}
export function createGraphView(host: GraphHost) {
  const views = new Map<string, View>();
  const sels = new Map<string, Set<number>>();
  const layer = h('div.gx-layer'); const frameLayer = h('div.gx-frames');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('class', 'gx-wires');
  const temp = document.createElementNS('http://www.w3.org/2000/svg', 'path'); temp.setAttribute('class', 'gx-wire temp');
  // zip ties sit over the wires, under the cards
  const tieLayer = h('div.gx-ties');
  layer.append(frameLayer, svg, tieLayer);
  const head = h('div.gx-head');
  const box = h('div.gx-box', { hidden: true });
  // the Cable manage pop-up over a selection whose wires could be bundled
  const cableBtn = h('button.gx-cable', { type: 'button', hidden: true, html: icon('zip', 14) + '<span>Cable manage</span>', title: 'Bundle the selection’s wires with zip ties (they run through one clip, neatly side by side)', onclick: (e: Event) => { e.stopPropagation(); cableManage(); } });
  const stage = h('div.gx-stage', { tabindex: 0, 'aria-label': 'Graph: click a node to see it in the 2D view, double-click for its settings; Shift+A adds a node' }, layer, box, cableBtn);
  const el = h('div.ml-gx', {}, head, stage);
  const cards = new Map<number, HTMLElement>();
  let lastPointer = { x: 0, y: 0 }; let frameSel: number | null = null; let cutArm: false | 'cut' | 'select' = false;
  /** How near (screen pixels) a dragged wire has to come to a circle to snap to it. */
  const SNAP_PX = 34;
  const view = () => { const k = host.key(); let v = views.get(k); if (!v) { v = { x: 60, y: 80, z: 1 }; views.set(k, v); } return v; };
  /** The selected wires (link keys), per graph like the node selection; gone links drop out. */
  const wsels = new Map<string, Set<string>>();
  const wsel = () => { const d = host.doc()!; const k = host.key(); let s = wsels.get(k); if (!s) { s = new Set(); wsels.set(k, s); } const live = new Set(d.links.map(linkKey)); for (const x of [...s]) if (!live.has(x)) s.delete(x); return s; };
  const selLinks = () => { const d = host.doc()!; const s = wsel(); return d.links.filter((l) => s.has(linkKey(l))); };
  const sel = () => { const d = host.doc()!; const k = host.key(); let s = sels.get(k); if (!s) { s = new Set(); sels.set(k, s); } for (const id of [...s]) if (!d.nodes.some((n) => n.id === id)) s.delete(id); return s; };
  const first = () => { const s = sel(); return s.size ? [...s][0] : null; };
  // the grid moves and scales with the view: minor lines every GRID, major every 5
  /** Zoomed out further than this, the cards are plain boxes and the pictures are not built (like Designer, to stay quick). */
  const FAR = 0.2; let wasFar = false;
  const applyView = () => { const v = view(); const far = v.z < FAR; stage.style.setProperty('--gx-fz', String(Math.min(30, Math.max(1, 1 / v.z)))); stage.style.setProperty('--gx-iz', String(1 / v.z)); stage.style.setProperty('--gx-fs', Math.min(look.fsMax ?? 34, Math.max(look.fsMin ?? 11, 17 * v.z)) / v.z + 'px'); if (far !== wasFar) { wasFar = far; stage.classList.toggle('gx-far', far); if (!far) refreshPics(); } layer.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`; stage.style.setProperty('--gx-g', GRID * v.z + 'px'); stage.style.setProperty('--gx-G', GRID * 5 * v.z + 'px'); stage.style.setProperty('--gx-x', v.x + 'px'); stage.style.setProperty('--gx-y', v.y + 'px'); };
  /** Stage pixels → graph units. */
  const toG = (cx: number, cy: number) => { const r = stage.getBoundingClientRect(); const v = view(); return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z }; };
  function applyLook() {
    const L = look; const s = el.style;
    s.setProperty('--gx-bg', L.bg); s.setProperty('--gx-gl', rgba(L.grid, L.gridOn ? L.gridA : 0)); s.setProperty('--gx-gm', rgba(L.grid, L.gridOn ? L.gridA * 0.4 : 0));
    s.setProperty('--gx-node', L.node); s.setProperty('--gx-title', L.title); s.setProperty('--gx-border', L.border); s.setProperty('--gx-text', L.text); s.setProperty('--gx-sel', L.sel);
    s.setProperty('--gx-wire', L.wire); s.setProperty('--gx-wirec', L.wireC); s.setProperty('--gx-r', L.r + 'px'); s.setProperty('--gx-bw', L.bw + 'px'); s.setProperty('--gx-ww', String(L.ww)); s.setProperty('--gx-sock', (L.sock || 14) + 'px');
  }
  applyLook();

  // ---------------------------------------------------------------- cards and frames
  function card(n: GNode): HTMLElement {
    const d = host.doc()!; const def = NODE_BY.get(n.type)!; const s = sel();
    if (n.type === 'reroute') {
      const l = linkInto(d, n.id, 'a'); const ok = outKind(d, n.id);
      const r = h('div.gx-node.gx-reroute' + (s.has(n.id) ? '.on' : '') + (first() === n.id ? '.first' : ''), { 'data-id': n.id, title: 'Reroute: drag to move it · right-click: dissolve it' },
        h('div.gx-in' + (l ? '.on' : ''), { 'data-k': 'a' }, h('span.gx-sock.gx-isock.' + (l ? ok : 'any'))), h('span.gx-out.gx-sock.' + ok));
      r.style.left = n.x + 'px'; r.style.top = n.y + 'px'; return r;
    }
    const ins = insOf(n).map((x) => {
      const l = linkInto(d, n.id, x.k);
      return h('div.gx-in' + (l ? '.on' : '') + (x.opt ? '.opt' : ''), { 'data-k': x.k },
        h('span.gx-sock.gx-isock.' + (x.kind === 'any' ? (l ? outKind(d, l.from) : 'any') : x.kind), { title: x.label + (x.opt ? ' (optional)' : '') + (l ? ': drag away to unlink, right-click to disconnect' : ': drag out to add a node that feeds it, or drop a wire here') }), h('span.gx-inl', { text: x.label }));
    });
    const pic = h('canvas.gx-pic', { width: PIC, height: PIC }) as HTMLCanvasElement;
    const ok = outKind(d, n.id);
    const out = def.out ? h('span.gx-out.gx-sock.' + ok, { title: 'Drag to an input to link it (into nothing: add a node it feeds) · right-click: disconnect everything it feeds' }) : null;
    const outLab = def.out ? h('span.gx-outl', { text: ok === 'color' ? 'Color' : 'Gray' }) : null;
    const c = h('div.gx-node' + (s.has(n.id) ? '.on' : '') + (first() === n.id ? '.first' : '') + (host.editing() === n.id ? '.ed' : '') + (n.type === 'output' ? '.gx-output' : '') + (n.mute && def.ins.length ? '.mute' : '') + (n.hide ? '.collapsed' : ''), { 'data-id': n.id },
      h('div.gx-title', {}, h('span.gx-fold', { html: icon(n.hide ? 'chevron' : 'chevronDown', 11), title: n.hide ? 'Expand (H)' : 'Collapse (H)' }), h('span', { html: icon(def.icon, 14) }), h('b', { text: nodeTitle(n) }), n.type === 'sub' ? h('button.gx-open', { type: 'button', title: 'Open the sub-graph (Ctrl+Enter)', html: icon('chevron', 11), onpointerdown: (e: Event) => e.stopPropagation(), onclick: (e: Event) => { e.stopPropagation(); host.enter?.(n.id); } }) : null, host.editing() === n.id ? h('span.gx-edmark', { html: icon('settings', 12), title: 'Its settings are in Properties' }) : ''),
      h('div.gx-body', {}, ins.length ? h('div.gx-ins', {}, ...ins) : null, h('div.gx-picw', {}, pic, out, outLab)));
    c.style.left = n.x + 'px'; c.style.top = n.y + 'px';
    return c;
  }
  // ---- frames: free boxes; members are the cards (and smaller frames) whose center is inside
  const cardSize = (id: number) => { const c = cards.get(id); return { w: c?.offsetWidth || 150, h: c?.offsetHeight || 190 }; };
  const nodeCenter = (n: GNode) => { const z = cardSize(n.id); return { x: n.x + z.w / 2, y: n.y + z.h / 2 }; };
  const inFrame = (f: GFrame, p: Pt) => p.x >= f.x! && p.x <= f.x! + f.w! && p.y >= f.y! && p.y <= f.y! + f.h!;
  const area = (f: GFrame) => f.w! * f.h!;
  /** What a frame holds now: card ids, and the frames nested in it (smaller, center inside: so inner ones drag along). */
  function members(f: GFrame) {
    const d = host.doc()!; fitOld();
    return { nodes: d.nodes.filter((n) => inFrame(f, nodeCenter(n))).map((n) => n.id),
      frames: (d.frames || []).filter((g) => g !== f && area(g) < area(f) && inFrame(f, { x: g.x! + g.w! / 2, y: g.y! + g.h! / 2 })) };
  }
  /** The box round some cards (and frames), with room for the drag strip on top. */
  function boxAround(ids: number[], frs: GFrame[] = []) {
    const d = host.doc()!; let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of ids) { const n = d.nodes.find((q) => q.id === id); if (!n) continue; const z = cardSize(id); x0 = Math.min(x0, n.x); y0 = Math.min(y0, n.y); x1 = Math.max(x1, n.x + z.w); y1 = Math.max(y1, n.y + z.h); }
    for (const g of frs) { x0 = Math.min(x0, g.x!); y0 = Math.min(y0, g.y!); x1 = Math.max(x1, g.x! + g.w!); y1 = Math.max(y1, g.y! + g.h!); }
    if (!isFinite(x0)) return null;
    const pad = 24, top = 44; return { x: Math.round(x0 - pad), y: Math.round(y0 - top), w: Math.round(x1 - x0 + pad * 2), h: Math.round(y1 - y0 + pad + top) };
  }
  /** Frames saved before they had their own box: fitted once round the nodes they listed. */
  function fitOld() {
    const d = host.doc(); if (!d) return;
    for (const f of d.frames || []) if (f.w == null || f.x == null) { const b = boxAround(f.nodes || []) || { x: 0, y: 0, w: 300, h: 200 }; Object.assign(f, b); delete f.nodes; }
  }
  const FR_EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
  function frames() {
    const d = host.doc(); if (!d) return; fitOld();
    // bigger frames first, so a frame inside another is drawn (and picked) on top of it
    const list = [...(d.frames || [])].sort((a, b) => area(b) - area(a));
    frameLayer.replaceChildren(...list.map((f) => {
      // Designer's frames: the box, its name sitting on top of it, a 14 px drag strip along its top and resize edges
      const fh = h('div.gx-fh', { title: 'Drag to move the group · double-click to rename · right-click for more' }, h('b', { text: f.name }));
      const strip = h('div.gx-fdrag', { title: 'Drag to move the frame and everything inside it' });
      const fr = h('div.gx-frame' + (frameSel === f.id ? '.on' : ''), { 'data-fid': f.id }, strip, fh, ...FR_EDGES.map((k) => h('div.gx-frs.' + k, { 'data-d': k })));
      Object.assign(fr.style, { left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: f.h + 'px' }); fr.style.setProperty('--fc', f.color);
      return fr;
    }));
  }
  /** Drag a frame's edge or corner: what ends up inside it belongs to it. */
  function resizeFrame(e: PointerEvent, f: GFrame, dir: string) {
    stage.setPointerCapture(e.pointerId); const x0 = e.clientX, y0 = e.clientY; const r0 = { x: f.x!, y: f.y!, w: f.w!, h: f.h! }; let moved = false; const MIN_W = 80, MIN_H = 60;
    const mv = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / view().z, dy = (ev.clientY - y0) / view().z; if (!moved && Math.abs(dx) + Math.abs(dy) < 2) return;
      if (!moved) { moved = true; host.touch(); }
      const sn = snapOn !== (ev.ctrlKey || ev.metaKey); let { x, y, w, h: hh } = r0;
      if (dir.includes('e')) w = Math.max(MIN_W, snapTo(r0.x + r0.w + dx, sn) - r0.x);
      if (dir.includes('s')) hh = Math.max(MIN_H, snapTo(r0.y + r0.h + dy, sn) - r0.y);
      if (dir.includes('w')) { const nx = Math.min(snapTo(r0.x + dx, sn), r0.x + r0.w - MIN_W); w = r0.x + r0.w - nx; x = nx; }
      if (dir.includes('n')) { const ny = Math.min(snapTo(r0.y + dy, sn), r0.y + r0.h - MIN_H); hh = r0.y + r0.h - ny; y = ny; }
      Object.assign(f, { x, y, w, h: hh }); frames();
    };
    const up = () => { stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); if (moved) host.changed(); };
    stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up);
  }
  function render() {
    const d = host.doc(); if (!d) return;
    const cr = host.crumbs?.() || [];
    head.replaceChildren(h('span.gx-crumb', { html: icon('nodes', 14) }),
      ...(cr.length > 1 ? cr.flatMap((c, i) => (i === cr.length - 1 ? [h('b', { text: c.name })] : [h('button.gx-up', { type: 'button', text: c.name, title: 'Back up to ' + c.name, onclick: c.go }), h('span.gx-sep', { text: '›' })])) : [h('b', { text: host.title() })]),
      h('span.dim', { text: dimText() }), h('div.grow'),
      h('button.ib.gx-snap' + (snapOn ? '.on' : ''), { type: 'button', 'aria-pressed': String(snapOn), title: 'Snap the cards to the grid (hold Ctrl while dragging for the opposite)', html: icon('magnet', 15), onclick: () => { snapOn = !snapOn; try { localStorage.setItem('sp.graph.snap', snapOn ? '1' : '0'); } catch { /* */ } render(); } }),
      h('button.ib.gx-timeb' + (timing ? '.on' : ''), { type: 'button', 'aria-pressed': String(timing), title: 'Timing: show how long each card takes to build at the material’s size (up to 2K). Cards well above the graph’s average are tinted: amber from 1.75×, red from 3×', html: icon('timer', 15), onclick: () => { timing = !timing; try { localStorage.setItem('sp.graph.timing', timing ? '1' : '0'); } catch { /* */ } render(); } }),
      h('button.ib.gx-lookb', { type: 'button', title: 'Graph settings: colors, grid, corners, connectors and wires', html: icon('settings', 15), onclick: (e: MouseEvent) => lookMenu(e.currentTarget as HTMLElement) }),
      iconBtn('addnode', 'Add a node (Shift+A)', (e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); addAt(r.left - 240, r.bottom + 4, null); }), iconBtn('frame', 'Frame the graph (Home) · the selected cards (numpad .)', () => frame()),
      (() => { const b = iconBtn('close', 'Back to the tile', () => host.close()); b.classList.add('gx-close'); return b; })());
    for (const c of cards.values()) c.remove(); cards.clear();
    for (const n of d.nodes) { const c = card(n); cards.set(n.id, c); layer.append(c); }
    applyView(); frames(); requestAnimationFrame(() => { frames(); wires(); }); refreshPics(); showTimes();
  }
  /** Mark the selection on the cards (without drawing them again). */
  function markSel() {
    const s = sel(); const f = first();
    for (const [id, c] of cards) { c.classList.toggle('on', s.has(id)); c.classList.toggle('first', id === f); }
    frameLayer.querySelectorAll('.gx-frame').forEach((x) => x.classList.toggle('on', +(x as HTMLElement).dataset.fid! === frameSel));
    const dim = head.querySelector('.dim'); if (dim) dim.textContent = dimText();
    wires(); host.show(f);
  }
  function select(ids: number[], add = false) { const s = sel(); if (!add) { s.clear(); wsel().clear(); } for (const id of ids) s.add(id); frameSel = null; markSel(); }
  /** Where a socket is, in graph units. */
  function sockPos(elm: Element) { const r = elm.getBoundingClientRect(); return toG(r.left + r.width / 2, r.top + r.height / 2); }
  const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => { const dx = Math.max(40, Math.abs(b.x - a.x) * 0.5); return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`; };
  // ---- zip ties: where each tied wire passes (side by side through its tie, in the order of their ends)
  const TIE_GAP = 6;
  function tieSpots(d: GraphDoc) {
    const at = new Map<string, { x: number; y: number }>(); const shown: { t: GTie; n: number; y0: number }[] = []; const live = new Map(d.links.map((l) => [linkKey(l), l]));
    const taken = new Set<string>();
    for (const t of d.ties || []) {
      const ls = t.links.filter((k) => live.has(k) && !taken.has(k)).map((k) => live.get(k)!).filter((l) => cards.has(l.from) && cards.has(l.to)); if (ls.length < 2) continue;
      // in the order their ends come, so the bundle does not cross itself
      const mid = (l: GLink) => { const a = cards.get(l.from)!.querySelector('.gx-out'), b = cards.get(l.to)!.querySelector(`.gx-in[data-k="${l.in}"] .gx-sock`); return a && b ? sockPos(a).y + sockPos(b).y : 0; };
      ls.sort((p, q) => mid(p) - mid(q));
      const y0 = t.y - ((ls.length - 1) * TIE_GAP) / 2;
      ls.forEach((l, i) => { const k = linkKey(l); taken.add(k); at.set(k, { x: t.x, y: y0 + i * TIE_GAP }); });
      shown.push({ t, n: ls.length, y0 });
    }
    return { at, shown };
  }
  let spots: ReturnType<typeof tieSpots> | null = null;
  /** A link's wire as an SVG path: one curve, or two through its zip tie. */
  function wirePath(l: GLink, p: { x: number; y: number }, q: { x: number; y: number }) {
    const t = spots?.at.get(linkKey(l)); if (!t) return curve(p, q);
    const second = curve(t, q); return curve(p, t) + ' ' + second.slice(second.indexOf('C'));
  }
  function wires() {
    const d = host.doc(); if (!d) return; const paths: string[] = []; const s = sel();
    spots = tieSpots(d); const ws = wsel();
    for (const l of d.links) {
      const a = cards.get(l.from)?.querySelector('.gx-out'), b = cards.get(l.to)?.querySelector(`.gx-in[data-k="${l.in}"] .gx-sock`); if (!a || !b) continue;
      paths.push(`<path data-k="${linkKey(l)}" class="gx-wire ${outKind(d, l.from)}${s.has(l.from) || s.has(l.to) ? ' hi' : ''}${ws.has(linkKey(l)) ? ' sel' : ''}${hotWire === l ? ' ins' : ''}${hovWire === l ? ' hov' : ''}" d="${wirePath(l, sockPos(a), sockPos(b))}"/>`);
    }
    svg.innerHTML = paths.join(''); svg.append(temp);
    // the clips
    tieLayer.replaceChildren(...spots.shown.map(({ t, n, y0 }) => { const el = h('div.gx-tie', { 'data-tid': t.id, title: 'Zip tie: drag to move it · double-click or right-click to cut it' }); Object.assign(el.style, { left: t.x - 7 + 'px', top: y0 - 7 + 'px', height: (n - 1) * TIE_GAP + 14 + 'px' }); return el; }));
    placeCable();
  }
  /** Every card's picture as bytes (for the Levels histogram): node id → pixels, PIC × PIC RGBA. */
  const picPx = new Map<number, Uint8Array>();
  /** Draw every card's picture (one small build of the whole graph). */
  let picT = 0;
  // throttled, not debounced: pictures keep following a drag (a spline point, a slider) instead of waiting for it to stop
  function refreshPics() { if (!picT) picT = window.setTimeout(() => { picT = 0; drawPics(); }, 40); if (timing) { clearTimeout(timeT); timeT = window.setTimeout(runTiming, 450); } }
  function drawPics() {
    if (wasFar) return;   // too far out to see them: built again when you zoom in
    const d = host.doc(); if (!d || !el.isConnected || !el.offsetParent) return;
    const g = new Graph(); g.seed = host.seed() * 17.31;
    const ids = d.nodes.filter((n) => NODE_BY.get(n.type)?.out && n.type !== 'reroute').map((n) => n.id);
    let built: ReturnType<typeof compileGraph>;
    try { built = compileGraph(d, g, ids, host.ext?.(g)); } catch { return; }
    const items = ids.map((id) => ({ i: built.nodes.get(id)!, grey: outKind(d, id) === 'gray' })).filter((x) => x.i != null);
    // the output card shows the base color (or the height when there is none)
    const o = d.nodes.find((n) => n.type === 'output'); const oi = o ? built.out.color ?? built.out.height : undefined;
    if (oi != null) items.push({ i: oi, grey: built.out.color == null });
    if (!items.length) return;
    let px: Map<number, Uint8Array>;
    const t0 = performance.now(); try { px = snapshot(g, items, PIC); } catch { return; }
    buildMs = Math.round(performance.now() - t0); const dim = head.querySelector('.dim'); if (dim) dim.textContent = dimText();
    const put = (id: number, i: number | undefined) => {
      const cv = cards.get(id)?.querySelector('canvas.gx-pic') as HTMLCanvasElement | null; const p = i != null ? px.get(i) : undefined; if (!cv) return;
      if (p) picPx.set(id, p); else picPx.delete(id);
      const ctx = cv.getContext('2d')!; ctx.clearRect(0, 0, PIC, PIC); if (p) ctx.drawImage(pixelsToCanvas(p, PIC, PIC), 0, 0);
    };
    for (const id of ids) put(id, built.nodes.get(id));
    if (o) put(o.id, oi);
    window.dispatchEvent(new Event('sp-graph-pics'));
  }
  // ---- timing: how long each card takes to build (its own passes, at the material's size), on the card, slow ones tinted
  let timing = (() => { try { return localStorage.getItem('sp.graph.timing') === '1'; } catch { return false; } })();
  let timeT = 0; const times = new Map<number, number>(); let timeTotal = 0, timeN = 0;
  const fmtMs = (ms: number) => (ms >= 100 ? Math.round(ms) + ' ms' : ms >= 10 ? ms.toFixed(1) + ' ms' : ms.toFixed(2) + ' ms');
  function runTiming() {
    const d = host.doc(); if (!timing || !d || !el.isConnected || !el.offsetParent) return;
    const g = new Graph(); g.seed = host.seed() * 17.31; const ids = d.nodes.map((n) => n.id);
    let built: ReturnType<typeof compileGraph>; let t: number[];
    timeN = Math.min(2048, host.size?.() || 1024);
    let pre = 0;
    try { const ext = host.ext?.(g); pre = g.nodes.length; built = compileGraph(d, g, ids, ext); t = timeGraph(g, timeN); } catch { return; }
    void pre;
    times.clear(); timeTotal = 0;
    for (const [id, [a, b]] of built.own) { let s = 0; for (let i = a; i < b; i++) s += t[i] || 0; times.set(id, s); timeTotal += s; }
    showTimes();
  }
  function showTimes() {
    stage.classList.toggle('gx-timing', timing);
    for (const [id, c] of cards) {
      let b = c.querySelector('.gx-ms') as HTMLElement | null; const ms = times.get(id);
      if (!timing || ms == null) { b?.remove(); c.classList.remove('slow', 'slower'); continue; }
      if (!b) { b = h('span.gx-ms'); c.append(b); }
      const share = timeTotal > 0 ? ms / timeTotal : 0;
      b.textContent = fmtMs(ms); b.title = `${fmtMs(ms)} of ${fmtMs(timeTotal)} (${Math.round(share * 100)} %) at ${timeN} × ${timeN}`;
      // slow: well above what a card of this graph takes on average (1.75× amber, 3× red)
      const avg = timeTotal / Math.max(1, times.size); const rel = avg > 0 ? ms / avg : 0;
      c.classList.toggle('slower', rel >= 3 && ms >= 1); c.classList.toggle('slow', rel >= 1.75 && rel < 3 && ms >= 1);
    }
    const dim = head.querySelector('.dim'); if (dim) dim.textContent = dimText();
  }
  function frame(onlySel = false) {
    const d = host.doc(); if (!d || !d.nodes.length) return; const r = stage.getBoundingClientRect(); if (!r.width) return;
    const use = onlySel && sel().size ? d.nodes.filter((n) => sel().has(n.id)) : d.nodes;
    const xs = use.map((n) => n.x), ys = use.map((n) => n.y);
    const x0 = Math.min(...xs) - 30, y0 = Math.min(...ys) - 60, x1 = Math.max(...xs) + 200, y1 = Math.max(...ys) + 260;
    const v = view(); v.z = Math.max(0.03, Math.min(1.25, Math.min(r.width / (x1 - x0), r.height / (y1 - y0))));
    v.x = (r.width - (x1 - x0) * v.z) / 2 - x0 * v.z; v.y = (r.height - (y1 - y0) * v.z) / 2 - y0 * v.z; applyView(); requestAnimationFrame(wires);
  }

  // ---------------------------------------------------------------- adding, linking, removing, grouping
  /** Add a node by its key (a node type, or "gen:<id>") at `at` (graph units; the middle of the view when not given). */
  function addKey(key: string, at?: { x: number; y: number } | null, from?: number, into?: { to: number; k: string }, onWire?: GLink | null) {
    const d = host.doc(); if (!d) return;
    if (key === 'output' && d.nodes.some((n) => n.type === 'output')) { select([d.nodes.find((n) => n.type === 'output')!.id]); return; }
    const p = at || (() => { const r = stage.getBoundingClientRect(); return toG(r.left + r.width / 2 - 75, r.top + r.height / 2 - 100); })();
    host.touch();
    const x = snapTo(p.x, snapOn), y = snapTo(p.y, snapOn);
    const saved = key.startsWith('sub:') ? savedSubs().find((q) => q.name === key.slice(4)) : null;
    const n = key.startsWith('gen:') ? newNode(d, 'gen', x, y, { gen: { id: key.slice(4), p: genDefaults(key.slice(4)) } })
      : saved ? Object.assign(newNode(d, 'sub', x, y, { graph: JSON.parse(JSON.stringify(saved.graph)) }), { name: saved.name })
      : key === 'sub' ? newNode(d, 'sub', x, y, { graph: newSubGraph() })
      : key === 'subin' ? newNode(d, 'subin', x, y, { k: SUB_SLOTS.find((k) => !d.nodes.some((q) => q.type === 'subin' && q.p.k === k)) || 'in8' })
      : newNode(d, key, x, y);
    if (from != null) { const firstIn = insOf(n)[0]; if (firstIn) link(from, n.id, firstIn.k, false); }
    if (into && NODE_BY.get(n.type)!.out) { link(n.id, into.to, into.k, false); n.x = snapTo(n.x - 190, snapOn); }
    sel().clear(); sel().add(n.id); render();
    if (onWire !== undefined) { const L = onWire ?? wireAt(at); if (L) insertOnWire(n.id, L); }
    host.changed(); host.edit(n.id); render(); host.show(n.id);
  }
  /** The quick search at a screen point; what is picked lands there: fed by `from`, or feeding `into` (only the nodes
   *  that fit are offered), or spliced into the wire `onWire`. */
  function addAt(cx: number, cy: number, from: number | null, into?: { to: number; k: string }, onWire?: GLink) {
    const at = toG(cx + 10, cy - 10);
    const o = from != null ? { only: (c: any) => c.ins, title: 'Nodes that take an input' } : into ? { only: (c: any) => c.out, title: 'Nodes that give an output' } : onWire ? { only: (c: any) => c.ins && c.out, title: 'Put a node into this link' } : {};
    quickSearch(cx, cy, (key) => addKey(key, onWire ? toG(cx - 70, cy - 60) : at, from ?? undefined, into, onWire), o);
  }
  // ---------------------------------------------------------------- wires: finding one, putting a node into one (like Blender)
  /** The points of a link's wire (graph units), or null when its cards are not drawn. */
  function wirePts(l: GLink) {
    const a = cards.get(l.from)?.querySelector('.gx-out'), b = cards.get(l.to)?.querySelector(`.gx-in[data-k="${l.in}"] .gx-sock`); if (!a || !b) return null;
    const p = sockPos(a), q = sockPos(b); const pts: { x: number; y: number }[] = [];
    const seg = (p: { x: number; y: number }, q: { x: number; y: number }, n: number) => { const dx = Math.max(40, Math.abs(q.x - p.x) * 0.5); for (let i = pts.length ? 1 : 0; i <= n; i++) { const t = i / n, u = 1 - t; pts.push({ x: u * u * u * p.x + 3 * u * u * t * (p.x + dx) + 3 * u * t * t * (q.x - dx) + t * t * t * q.x, y: u * u * u * p.y + 3 * u * u * t * p.y + 3 * u * t * t * q.y + t * t * t * q.y }); } };
    const t = spots?.at.get(linkKey(l)); if (t) { seg(p, t, 20); seg(t, q, 20); } else seg(p, q, 32);
    return pts;
  }
  /** The link whose wire passes under a point (graph units), within a few pixels. */
  function wireAt(g: { x: number; y: number } | null | undefined, skip?: number): GLink | null {
    const d = host.doc(); if (!d || !g) return null; const tol = 8 / view().z; let best: GLink | null = null, bd = tol;
    for (const l of d.links) { if (skip != null && (l.from === skip || l.to === skip)) continue; const pts = wirePts(l); if (!pts) continue;
      for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; const vx = b.x - a.x, vy = b.y - a.y; const t = Math.max(0, Math.min(1, ((g.x - a.x) * vx + (g.y - a.y) * vy) / Math.max(1e-6, vx * vx + vy * vy))); const dd = Math.hypot(g.x - a.x - vx * t, g.y - a.y - vy * t); if (dd < bd) { bd = dd; best = l; } } }
    return best;
  }
  /** Put node `id` into a link: its feeder into the node's first input that fits, the node into where the link went;
   *  the cards after it move along to make room (like Blender's auto-offset). */
  function insertOnWire(id: number, L: GLink) {
    const d = host.doc()!; const n = d.nodes.find((x) => x.id === id); const def = n && NODE_BY.get(n.type); if (!n || !def || !def.out || !def.ins.length) return false;
    if (makesLoop(d, L.from, id) || makesLoop(d, id, L.to)) return false;
    const kind = outKind(d, L.from); const k = (insOf(n).find((x) => !linkInto(d, id, x.k) && (x.kind === 'any' || x.kind === kind)) || insOf(n).find((x) => !linkInto(d, id, x.k)) || def.ins[0]).k;
    d.links = d.links.filter((x) => x !== L); d.links.push({ from: L.from, to: id, in: k }, { from: id, to: L.to, in: L.in });
    // room: the card it now feeds (and everything after that) moves right when the new card overlaps it
    const w = (cards.get(id)?.offsetWidth || 150) + 50; const to = d.nodes.find((x) => x.id === L.to)!; const need = n.x + w - to.x;
    if (need > 0) { const shift = snapTo(need, snapOn) || need; const seen = new Set<number>(); const st = [to.id]; while (st.length) { const x = st.pop()!; if (seen.has(x)) continue; seen.add(x); for (const l of d.links) if (l.from === x) st.push(l.to); } for (const x of seen) { const q = d.nodes.find((y) => y.id === x); if (q) q.x += shift; } }
    return true;
  }

  // ---------------------------------------------------------------- Blender-style editing: mute, hide, dissolve, copy, grab, connect, cut
  const movable = () => { const d = host.doc()!; return [...sel()].map((id) => d.nodes.find((n) => n.id === id)!).filter((n) => n && n.type !== 'output'); };
  /** M: bypass the selected cards (their first linked input goes straight through); again: back. */
  function toggleMute() {
    const d = host.doc()!; const ns = movable().filter((n) => NODE_BY.get(n.type)!.ins.length && n.type !== 'reroute'); if (!ns.length) return;
    const on = !ns.every((n) => n.mute); host.touch(); for (const n of ns) { if (on) n.mute = true; else delete n.mute; } host.changed(); render();
  }
  /** H (or the arrow on a card's title): collapse the cards to their title bar, with only their linked circles, like
   *  Blender; again: expand. `ids`: these cards instead of the selection. */
  function toggleHide(ids?: number[]) {
    const d = host.doc()!; const ns = (ids ? ids.map((id) => d.nodes.find((n) => n.id === id)!).filter(Boolean) : [...sel()].map((id) => d.nodes.find((n) => n.id === id)!).filter(Boolean)).filter((n) => n.type !== 'reroute'); if (!ns.length) return;
    const on = !ns.every((n) => n.hide); host.touch(); for (const n of ns) { if (on) n.hide = true; else delete n.hide; } host.changed(); render();
  }
  /** Ctrl+X: take the selected cards out and join what fed them to what they fed (like Blender's dissolve). */
  function dissolve(ids?: number[]) {
    const d = host.doc()!; const list = ids || movable().map((n) => n.id); if (!list.length) return; host.touch();
    for (const id of list) {
      const n = d.nodes.find((x) => x.id === id); const def = n && NODE_BY.get(n.type); if (!n || !def || n.type === 'output') continue;
      const src = def.ins.map((x) => linkInto(d, id, x.k)).find(Boolean);
      d.links = d.links.filter((l) => l.to !== id).map((l) => (l.from === id && src ? { ...l, from: src.from } : l)).filter((l) => l.from !== id);
      d.nodes = d.nodes.filter((x) => x.id !== id);
    }
    sel().clear(); if (list.includes(host.editing()!)) host.edit(null); host.changed(); render(); host.show(null);
  }
  /** Ctrl+C / Ctrl+V: the selected cards and the links among them, kept while the app runs (so also between graphs). */
  function copy() {
    const d = host.doc()!; const ns = movable(); if (!ns.length) return false; const ids = new Set(ns.map((n) => n.id));
    clip = { nodes: JSON.parse(JSON.stringify(ns)), links: d.links.filter((l) => ids.has(l.from) && ids.has(l.to)).map((l) => ({ ...l })) }; return true;
  }
  function paste() {
    const d = host.doc(); if (!d || !clip) return; host.touch();
    const g = toG(lastPointer.x, lastPointer.y); const x0 = Math.min(...clip.nodes.map((n) => n.x)), y0 = Math.min(...clip.nodes.map((n) => n.y)); const map = new Map<number, number>();
    for (const n of clip.nodes) { const c = newNode(d, n.type, g.x + n.x - x0, g.y + n.y - y0, JSON.parse(JSON.stringify(n.p))); if (n.name) c.name = n.name; if (n.mute) c.mute = true; if (n.hide) c.hide = true; map.set(n.id, c.id); }
    for (const l of clip.links) d.links.push({ from: map.get(l.from)!, to: map.get(l.to)!, in: l.in });
    sel().clear(); for (const id of map.values()) sel().add(id); host.changed(); render();
  }
  /** G (or Shift+D, which copies first): the selected cards follow the pointer until a click puts them down (Esc or a right click: back). */
  /** The graph's size in the header: nodes, how many are selected, and how long the last picture build took. */
  let buildMs = 0;
  const dimText = () => `${host.doc()?.nodes.length ?? 0} nodes` + (sel().size > 1 ? ` · ${sel().size} selected` : '') + (buildMs ? ` · ${buildMs} ms` : '') + (timing && timeTotal ? ` · whole graph ${fmtMs(timeTotal)} at ${timeN >= 1024 ? timeN / 1024 + 'K' : timeN}` : '');
  let grabEnd: ((ok: boolean) => void) | null = null;
  function grab() {
    if (grabEnd) return;
    const d = host.doc()!; const ns = movable(); if (!ns.length) return; const start = ns.map((n) => ({ n, x: n.x, y: n.y })); const ids = ns.map((n) => n.id);
    const lone = ids.length === 1 && canInsert(ids[0]);
    const p0 = { ...lastPointer }; stage.classList.add('grabbing'); host.touch();
    const put = (dx: number, dy: number, sn: boolean) => {
      const lead = start[0]; const nx = snapTo(lead.x + dx, sn) - lead.x, ny = snapTo(lead.y + dy, sn) - lead.y;
      for (const q of start) { q.n.x = Math.round(q.x + nx); q.n.y = Math.round(q.y + ny); const c = cards.get(q.n.id); if (c) { c.style.left = q.n.x + 'px'; c.style.top = q.n.y + 'px'; } }
    };
    const mv = (ev: PointerEvent) => { lastPointer = { x: ev.clientX, y: ev.clientY }; put((ev.clientX - p0.x) / view().z, (ev.clientY - p0.y) / view().z, snapOn !== (ev.ctrlKey || ev.metaKey)); hotWire = lone ? wireAt(toG(ev.clientX, ev.clientY), ids[0]) : null; frames(); wires(); };
    const end = (ok: boolean) => {
      stage.removeEventListener('pointermove', mv, true); stage.removeEventListener('pointerdown', dn, true); grabEnd = null; stage.classList.remove('grabbing');
      const L = hotWire; hotWire = null;
      if (!ok) { put(0, 0, false); frames(); wires(); return; }
      if (L && insertOnWire(ids[0], L)) { host.changed(); render(); return; }
      host.changed(); wires();
    };
    const dn = (ev: PointerEvent) => { ev.preventDefault(); ev.stopImmediatePropagation(); (stage as any)._panned = ev.button === 2; end(ev.button === 0); };
    grabEnd = end;
    stage.addEventListener('pointermove', mv, true); stage.addEventListener('pointerdown', dn, true);
  }
  /** F: link the selected cards one to the next from left to right, into the first free input that fits (like Blender's Make Links). */
  function connect() {
    const d = host.doc()!; const ns = [...sel()].map((id) => d.nodes.find((n) => n.id === id)!).filter(Boolean).sort((a, b) => a.x - b.x); if (ns.length < 2) return;
    let made = 0; host.touch();
    for (let i = 1; i < ns.length; i++) {
      const a = ns[i - 1], b = ns[i]; const da = NODE_BY.get(a.type)!, db = NODE_BY.get(b.type)!; if (!da.out || !db.ins.length) continue;
      const kind = outKind(d, a.id); const k = (db.ins.find((x) => !linkInto(d, b.id, x.k) && (x.kind === 'any' || x.kind === kind)) || db.ins.find((x) => !linkInto(d, b.id, x.k)) || db.ins[0]).k;
      if (link(a.id, b.id, k, false)) made++;
    }
    if (made) { host.changed(); render(); }
  }
  /** L: also select the cards that feed the selected ones; Shift+L: the cards they feed. Ctrl+I: the other way round. */
  function selectLinked(down: boolean) {
    const d = host.doc()!; const s = sel(); const add = new Set<number>();
    for (const l of d.links) { if (down ? s.has(l.from) : s.has(l.to)) add.add(down ? l.to : l.from); }
    select([...add], true);
  }
  function addReroute(L: GLink, at: { x: number; y: number }) {
    const d = host.doc()!; host.touch(); const r = newNode(d, 'reroute', at.x - 12, at.y - 12);
    d.links = d.links.filter((x) => x !== L); d.links.push({ from: L.from, to: r.id, in: 'a' }, { from: r.id, to: L.to, in: L.in });
    select([r.id]); host.changed(); render();
  }
  /** Alt or Ctrl + right drag (or Cut links in the menu, then a left drag): draw a line; every link it crosses is cut.
   *  Alt + left drag draws the same line but selects the links it crosses instead (Shift / Ctrl: adds them). */
  function cutLinks(e: PointerEvent, mode: 'cut' | 'select' = 'cut') {
    const d = host.doc()!; stage.setPointerCapture(e.pointerId); const pts = [toG(e.clientX, e.clientY)]; let moved = false;
    const cls = 'gx-wire temp ' + (mode === 'cut' ? 'cut' : 'pick');
    const mv = (ev: PointerEvent) => { const q = toG(ev.clientX, ev.clientY); const l = pts[pts.length - 1]; if (Math.hypot(q.x - l.x, q.y - l.y) > 3) { pts.push(q); moved = true; temp.setAttribute('class', cls); temp.setAttribute('d', 'M' + pts.map((p) => p.x + ',' + p.y).join(' L')); } };
    const up = () => {
      stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); temp.setAttribute('d', ''); temp.setAttribute('class', 'gx-wire temp'); (stage as any)._panned = true;
      if (!moved) { (stage as any)._panned = false; return; }
      const hit = d.links.filter((l) => { const w = wirePts(l); if (!w) return false; for (let i = 1; i < w.length; i++) for (let j = 1; j < pts.length; j++) if (segCross(w[i - 1], w[i], pts[j - 1], pts[j])) return true; return false; });
      if (mode === 'select') {
        const w = wsel(); if (!(e.shiftKey || e.ctrlKey || e.metaKey)) { w.clear(); sel().clear(); frameSel = null; }
        for (const l of hit) w.add(linkKey(l)); markSel(); return;
      }
      if (hit.length) { host.touch(); d.links = d.links.filter((l) => !hit.includes(l)); host.changed(); render(); }
    };
    stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up);
  }
  function link(from: number, to: number, k: string, record = true) {
    const d = host.doc()!; if (makesLoop(d, from, to)) return false;
    if (record) host.touch();
    d.links = d.links.filter((l) => !(l.to === to && l.in === k)); d.links.push({ from, to, in: k }); return true;
  }
  function removeSelected() {
    const d = host.doc()!;
    if (frameSel != null && !sel().size) { host.touch(); d.frames = (d.frames || []).filter((f) => f.id !== frameSel); frameSel = null; host.changed(); render(); return; }
    const ids = [...sel()].filter((id) => d.nodes.find((n) => n.id === id)?.type !== 'output'); const w = wsel(); if (!ids.length && !w.size) return;
    host.touch(); d.nodes = d.nodes.filter((x) => !ids.includes(x.id)); d.links = d.links.filter((l) => !ids.includes(l.from) && !ids.includes(l.to) && !w.has(linkKey(l))); w.clear();
    sel().clear(); if (ids.includes(host.editing()!)) host.edit(null); host.changed(); render(); host.show(null);
  }
  /** Copies of the selected nodes, linked among themselves as they were, and to the same nodes outside. */
  /** Space out (right-click): pushes the selected cards (or every card) apart until none overlaps another, with a gap
   *  of the look's Padding (a share of a card's width) all round, so the wires between them show. Each overlap is
   *  undone the short way (sideways or up / down), so the layout keeps its shape; cards not selected stay put. */
  function spaceOut(ids?: number[] | null, record = true) {
    const d = host.doc(); if (!d) return 0;
    const move = new Set(ids && ids.length > 1 ? ids : d.nodes.map((n) => n.id));
    const R = d.nodes.map((n) => { const c = cards.get(n.id); return { n, x: n.x, y: n.y, w: c?.offsetWidth || 150, h: c?.offsetHeight || 190, m: move.has(n.id) }; });
    const W = R.reduce((t, r) => t + r.w, 0) / Math.max(1, R.length); const gap = ((look.pad ?? 35) / 100) * W;
    let moved = false;
    // a negative gap draws the cards closer: the selection is first shrunk toward its middle (keeping its shape) until
    // its closest pair overlaps by that much; the push below then sorts out any pair that overlaps more
    if (gap < 0) {
      const M = R.filter((r) => r.m); let need = 0;
      for (let i = 0; i < M.length; i++) for (let j = i + 1; j < M.length; j++) {
        const a = M[i], b = M[j]; const dx = Math.abs(a.x + a.w / 2 - b.x - b.w / 2), dy = Math.abs(a.y + a.h / 2 - b.y - b.h / 2);
        const sx = dx > 1e-3 ? ((a.w + b.w) / 2 + gap) / dx : Infinity, sy = dy > 1e-3 ? ((a.h + b.h) / 2 + gap) / dy : Infinity;
        need = Math.max(need, Math.min(sx, sy));
      }
      if (M.length > 1 && need > 0 && need < 0.999) {
        const cx = M.reduce((t, r) => t + r.x + r.w / 2, 0) / M.length, cy = M.reduce((t, r) => t + r.y + r.h / 2, 0) / M.length;
        for (const r of M) { r.x = cx + (r.x + r.w / 2 - cx) * need - r.w / 2; r.y = cy + (r.y + r.h / 2 - cy) * need - r.h / 2; }
        moved = true;
      }
    }
    for (let it = 0; it < 400; it++) {
      let any = false;
      for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
        const a = R[i], b = R[j]; if (!a.m && !b.m) continue;
        const ox = Math.min(a.x + a.w + gap - b.x, b.x + b.w + gap - a.x), oy = Math.min(a.y + a.h + gap - b.y, b.y + b.h + gap - a.y);
        if (ox <= 0.5 || oy <= 0.5) continue;
        any = true;
        // the shorter way out; the side each goes to follows their centers (the later card goes right / down on a tie)
        const horiz = ox < oy; const ca = horiz ? a.x + a.w / 2 : a.y + a.h / 2, cb = horiz ? b.x + b.w / 2 : b.y + b.h / 2;
        const dir = cb > ca || (cb === ca && j > i) ? 1 : -1; const amt = (horiz ? ox : oy) + 0.5;
        const ka = a.m ? (b.m ? 0.5 : 1) : 0, kb = b.m ? (a.m ? 0.5 : 1) : 0;
        if (horiz) { a.x -= dir * amt * ka; b.x += dir * amt * kb; } else { a.y -= dir * amt * ka; b.y += dir * amt * kb; }
      }
      if (!any) break; moved = true;
    }
    if (!moved) return 0;
    if (record) host.touch();
    let n = 0; for (const r of R) { const x = Math.round(r.x), y = Math.round(r.y); if (x !== r.n.x || y !== r.n.y) { r.n.x = x; r.n.y = y; n++; } }
    if (record) host.changed(); render(); return n;
  }
  function duplicateSelected() {
    const d = host.doc()!; const ids = [...sel()].filter((id) => d.nodes.find((n) => n.id === id)?.type !== 'output'); if (!ids.length) return;
    host.touch(); const map = new Map<number, number>();
    for (const id of ids) { const n = d.nodes.find((x) => x.id === id)!; const c = newNode(d, n.type, n.x + 40, n.y + 40, JSON.parse(JSON.stringify(n.p))); if (n.name) c.name = n.name + ' copy'; map.set(id, c.id); }
    for (const l of d.links.filter((x) => map.has(x.to))) d.links.push({ from: map.get(l.from) ?? l.from, to: map.get(l.to)!, in: l.in });
    sel().clear(); for (const id of map.values()) sel().add(id); host.changed(); render();
  }
  const FRAME_COLOURS = ['#4b95ee', '#62c283', '#f2b24c', '#e2584d', '#b67be6', '#8a8a8a'];
  /** Ctrl+G: a new frame round the selected cards (and the selected frame), wherever they are: in other frames or not. */
  function group() {
    const d = host.doc()!; fitOld(); const ids = [...sel()]; const fs = frameSel != null ? (d.frames || []).filter((f) => f.id === frameSel) : [];
    const b = boxAround(ids, fs); if (!b) return;
    host.touch(); d.frames = d.frames || [];
    const f: GFrame = { id: d.next++, name: 'Group', color: FRAME_COLOURS[d.frames.length % FRAME_COLOURS.length], ...b }; d.frames.push(f);
    frameSel = f.id; host.changed(); render();
  }
  // ---- sub-graphs
  /** Ctrl+Alt+G: the selected cards become one Sub-graph node. What fed them from outside becomes its inputs; what
   *  they fed outside comes from the node (the first result) and from Sub-graph result nodes (the others). */
  function collapseSub() {
    const d = host.doc()!; const S = new Set([...sel()].filter((id) => { const n = d.nodes.find((x) => x.id === id); return n && n.type !== 'output' && n.type !== 'subin' && n.type !== 'subout'; }));
    if (!S.size) return;
    // an Other output card reads its card's settings: the two go into the sub-graph together
    if (d.nodes.some((n) => { if (n.type !== 'pick') return false; const q = pickSource(d, n); return !!q && S.has(n.id) !== S.has(q.src.id); })) { toast('An Other output card and the card it reads belong together: select both, or neither.', 'bad'); return; }
    const inL = d.links.filter((l) => S.has(l.to) && !S.has(l.from)), outL = d.links.filter((l) => S.has(l.from) && !S.has(l.to));
    const srcs = [...new Set(inL.map((l) => l.from))];
    if (srcs.length > SUB_SLOTS.length) { toast(`A sub-graph takes up to ${SUB_SLOTS.length} inputs; this selection is fed by ${srcs.length} nodes.`, 'bad'); return; }
    // a card outside that sits between two selected ones would be fed by the sub-graph and feed it: a loop
    const down = new Set<number>(); const walk = (id: number) => { for (const l of d.links) if (l.from === id && !S.has(l.to) && !down.has(l.to)) { down.add(l.to); walk(l.to); } }; S.forEach(walk);
    if (srcs.some((x) => down.has(x))) { toast('A card between the selected ones is not selected: add it to the selection (it would be fed by the sub-graph and feed it).', 'bad'); return; }
    host.touch();
    const ns = d.nodes.filter((n) => S.has(n.id)); const x0 = Math.min(...ns.map((n) => n.x)), y0 = Math.min(...ns.map((n) => n.y)), x1 = Math.max(...ns.map((n) => n.x)), y1 = Math.max(...ns.map((n) => n.y));
    const sg: GraphDoc = { nodes: ns.map((n) => ({ ...n, x: n.x - x0 + 260, y: n.y - y0 })), links: d.links.filter((l) => S.has(l.from) && S.has(l.to)), next: d.next };
    // inputs: one per outside node feeding the selection, in the order they sit (top to bottom)
    const yOf = (id: number) => d.nodes.find((n) => n.id === id)?.y ?? 0; srcs.sort((a, b) => yOf(a) - yOf(b));
    const slot = new Map<number, string>();
    srcs.forEach((src, i) => { const k = SUB_SLOTS[i]; slot.set(src, k); const sn = d.nodes.find((n) => n.id === src)!;
      const a = newNode(sg, 'subin', 0, i * 220, { k, kind: outKind(d, src), label: nodeTitle(sn) });
      for (const l of inL.filter((q) => q.from === src)) sg.links.push({ from: a.id, to: l.to, in: l.in }); });
    // results: one per card feeding something outside (or the last card when nothing is)
    let outs = [...new Set(outL.map((l) => l.from))]; outs.sort((a, b) => yOf(a) - yOf(b));
    if (!outs.length) { const fed = new Set(sg.links.map((l) => l.from)); const last = ns.filter((n) => NODE_BY.get(n.type)?.out && !fed.has(n.id)).sort((a, b) => b.x - a.x)[0]; if (last) outs = [last.id]; }
    const outIdx = new Map<number, number>();
    outs.forEach((src, i) => { const sn = ns.find((n) => n.id === src)!; const o = newNode(sg, 'subout', x1 - x0 + 560, i * 220, { label: nodeTitle(sn) }); sg.links.push({ from: src, to: o.id, in: 'a' }); outIdx.set(src, i); });
    // subOuts() orders results top to bottom: the same order as here
    d.nodes = d.nodes.filter((n) => !S.has(n.id)); d.links = d.links.filter((l) => !S.has(l.from) && !S.has(l.to));
    const sub = newNode(d, 'sub', Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2), { graph: sg }); sub.name = 'Sub-graph';
    for (const [src, k] of slot) d.links.push({ from: src, to: sub.id, in: k });
    const picks = new Map<number, number>();
    for (const l of outL) {
      const i = outIdx.get(l.from)!;
      if (i === 0) { d.links.push({ from: sub.id, to: l.to, in: l.in }); continue; }
      let p = picks.get(i); if (p == null) { const pn = newNode(d, 'subpick', sub.x + 200, sub.y + i * 120, { out: i }); pn.hide = true; d.links.push({ from: sub.id, to: pn.id, in: 'a' }); p = pn.id; picks.set(i, p); }
      d.links.push({ from: p, to: l.to, in: l.in });
    }
    if (d.ties) d.ties = d.ties.filter((t) => t.links.every((k) => d.links.some((l) => linkKey(l) === k)));
    sel().clear(); sel().add(sub.id); wsel().clear(); host.changed(); render(); host.edit(sub.id);
  }
  /** Put a sub-graph's cards back into this graph, linked as they were. */
  function expandSub(id: number) {
    const d = host.doc()!; const n = d.nodes.find((x) => x.id === id); const sg = n?.p.graph as GraphDoc | undefined; if (!n || !sg) return;
    host.touch(); const map = new Map<number, number>(); const inner = sg.nodes.filter((q) => q.type !== 'subin' && q.type !== 'subout');
    const ix = Math.min(...inner.map((q) => q.x), Infinity), iy = Math.min(...inner.map((q) => q.y), Infinity);
    for (const q of inner) { const c = newNode(d, q.type, n.x + q.x - (isFinite(ix) ? ix : 0), n.y + q.y - (isFinite(iy) ? iy : 0), JSON.parse(JSON.stringify(q.p))); if (q.name) c.name = q.name; if (q.mute) c.mute = true; if (q.hide) c.hide = true; map.set(q.id, c.id); }
    const typeOf = (i: number) => sg.nodes.find((q) => q.id === i)?.type;
    // what an inner node id stands for outside: itself, or (an Input) what is linked into that slot
    const outer = (i: number): number | undefined => { if (typeOf(i) === 'subin') { const k = sg.nodes.find((q) => q.id === i)!.p.k; return linkInto(d, id, k)?.from; } return map.get(i); };
    for (const l of sg.links) { if (typeOf(l.to) === 'subout') continue; const f = outer(l.from), t = map.get(l.to); if (f != null && t != null) d.links.push({ from: f, to: t, in: l.in }); }
    const outs = subOuts(sg); const resultOf = (i: number) => { const o = outs[i] || outs[0]; const l = o && linkInto(sg, o.id, 'a'); return l ? outer(l.from) : undefined; };
    const picks = d.nodes.filter((q) => q.type === 'subpick' && linkInto(d, q.id, 'a')?.from === id);
    for (const l of [...d.links]) {
      if (l.from === id && !picks.some((p) => p.id === l.to)) { const f = resultOf(n.p.out || 0); if (f != null) d.links.push({ from: f, to: l.to, in: l.in }); }
      const pk = picks.find((p) => p.id === l.from); if (pk) { const f = resultOf(pk.p.out || 0); if (f != null) d.links.push({ from: f, to: l.to, in: l.in }); }
    }
    const gone = new Set([id, ...picks.map((p) => p.id)]);
    d.nodes = d.nodes.filter((q) => !gone.has(q.id)); d.links = d.links.filter((l) => !gone.has(l.from) && !gone.has(l.to));
    sel().clear(); for (const v of map.values()) sel().add(v); host.changed(); render();
  }
  /** Keep a sub-graph for other materials: it shows in the Nodes tab under Sub-graphs. */
  function saveSub(n: GNode) {
    const name = (n.name || 'Sub-graph').trim(); const all = savedSubs().filter((q) => q.name !== name);
    all.push({ name, graph: JSON.parse(JSON.stringify(n.p.graph)) }); setSavedSubs(all);
    toast(`Saved “${name}” to the Nodes tab (Sub-graphs)`, 'ok');
  }
  /** Ctrl+Shift+G: remove the selected frame, or the innermost frame round each selected card (the cards stay). */
  function ungroup(fid?: number) {
    const d = host.doc()!; fitOld(); const all = d.frames || []; const drop = new Set<GFrame>();
    const id = fid ?? (sel().size ? null : frameSel);
    if (id != null) all.filter((f) => f.id === id).forEach((f) => drop.add(f));
    else for (const n of d.nodes.filter((q) => sel().has(q.id))) { const c = nodeCenter(n); const inner = all.filter((f) => inFrame(f, c)).sort((a, b) => area(a) - area(b))[0]; if (inner) drop.add(inner); }
    if (!drop.size) return;
    host.touch(); d.frames = all.filter((f) => !drop.has(f)); frameSel = null; host.changed(); render();
  }
  function renameFrame(f: GFrame) {
    const b = frameLayer.querySelector(`.gx-frame[data-fid="${f.id}"] .gx-fh b`) as HTMLElement | null; if (!b) return;
    b.contentEditable = 'true'; b.focus(); document.getSelection()?.selectAllChildren(b);
    const done = (keep: boolean) => { b.contentEditable = 'false'; const v = (b.textContent || '').trim(); if (keep && v && v !== f.name) { host.touch(); f.name = v; host.changed(); } render(); };
    b.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); b.blur(); } if (e.key === 'Escape') { b.textContent = f.name; b.blur(); } });
    b.addEventListener('blur', () => done(true), { once: true });
  }

  // ---------------------------------------------------------------- the look menu (the gear)
  function lookMenu(anchor: HTMLElement) {
    document.querySelector('.gx-lookpop')?.remove();
    const set = (k: keyof Look, v: any) => { (look as any)[k] = v; try { localStorage.setItem('sp.graph.look', JSON.stringify(look)); } catch { /* */ } applyLook(); };
    const color = (k: keyof Look, label: string) => { const i = h('input', { type: 'color', value: look[k] as string }) as HTMLInputElement; i.addEventListener('input', () => set(k, i.value)); return h('label.gl-row', {}, h('span', { text: label }), i); };
    // the app's own sliders (drag, Shift for fine steps, type a value, reset to the preset's value)
    const range = (k: keyof Look, label: string, min: number, max: number, step: number, unit = '') => slider({
      label, min, max, step, get: () => look[k] as number, set: (v: number) => { set(k, v); if (k === 'fsMin' && v > (look.fsMax ?? 34)) set('fsMax', v); if (k === 'fsMax' && v < (look.fsMin ?? 11)) set('fsMin', v); applyView(); requestAnimationFrame(() => { frames(); wires(); }); },
      def: (LOOKS.SurfacePaint as any)[k], fmt: (v: number) => (step >= 1 ? String(Math.round(v)) : v.toFixed(step >= 0.1 ? 1 : 2)) + unit,
    });
    const presets = h('div.gl-pre', {}, ...Object.keys(LOOKS).map((n) => {
      const L = LOOKS[n]; const shown = n === 'SurfacePaint' ? BRAND.name : n; const b = h('button.gl-preb', { type: 'button', title: shown, onclick: () => { look = { ...LOOKS[n] }; try { localStorage.setItem('sp.graph.look', JSON.stringify(look)); } catch { /* */ } applyLook(); pop.remove(); lookMenu(anchor); render(); } },
        h('span.gl-sw', {}, h('i'), h('i')), h('span', { text: shown }));
      const sw = b.querySelector('.gl-sw') as HTMLElement; sw.style.background = L.bg; (sw.children[0] as HTMLElement).style.cssText = `background:${L.node};border:1px solid ${L.border};border-radius:${Math.min(L.r, 4)}px`; (sw.children[1] as HTMLElement).style.background = L.title;
      return b;
    }));
    const gridOn = h('input', { type: 'checkbox', checked: look.gridOn ? '' : undefined }) as HTMLInputElement; gridOn.addEventListener('change', () => set('gridOn', gridOn.checked));
    const resSel = h('select', {}, ...[64, 128, 256].map((v) => h('option', { value: String(v), text: v + ' px', selected: v === PIC ? '' : undefined }))) as HTMLSelectElement;
    resSel.addEventListener('change', () => { PIC = +resSel.value; try { localStorage.setItem('sp.graph.res', String(PIC)); } catch { /* */ } render(); });
    const body = h('div.gl-body', {}, presets,
      h('div.gl-sub', { text: 'Background' }), color('bg', 'Color'), h('label.gl-row', {}, h('span', { text: 'Grid' }), gridOn), color('grid', 'Grid lines'), range('gridA', 'Grid strength', 0, 0.5, 0.01),
      h('div.gl-sub', { text: 'Nodes' }), color('node', 'Body'), color('title', 'Title bar'), color('border', 'Border'), color('text', 'Text'), color('sel', 'Selected'),
      range('r', 'Corner roundness', 0, 16, 1, ' px'), range('bw', 'Border thickness', 0, 4, 0.5, ' px'),
      h('div.gl-sub', { text: 'Connectors' }), range('sock', 'Dot size', 8, 24, 1, ' px'),
      h('div.gl-sub', { text: 'Spacing' }), range('pad', 'Space out gap', -60, 150, 1, ' %'),
      h('div.gl-sub', { text: 'Frames' }), range('fsMin', 'Label size: smallest', 6, 40, 1, ' px'), range('fsMax', 'Label size: largest', 8, 96, 1, ' px'),
      h('div.gl-sub', { text: 'Pictures' }), h('label.gl-row', { title: 'How sharp the pictures on the cards are: smaller is quicker for big graphs' }, h('span', { text: 'Detail' }), resSel),
      h('div.gl-sub', { text: 'Wires' }), color('wire', 'Gray values'), color('wireC', 'Colors'), range('ww', 'Thickness', 1, 5, 0.1, ' px'));
    // a search box over the settings
    const box = panelSearch('Search graph settings', (q) => filterFlat(body, q.trim().toLowerCase(), '.gl-sub'));
    const pop = h('div.gx-lookpop', { role: 'dialog', 'aria-label': 'Graph settings' },
      h('div.gl-h', {}, h('b', { text: 'Graph settings' }), iconBtn('close', 'Close', () => pop.remove())), box.el, body);
    document.body.append(pop); setTimeout(() => (box.el.querySelector('input') as HTMLInputElement)?.focus(), 0);
    // Esc closes it (an Esc with text in the search clears that first)
    pop.addEventListener('keydown', (e) => { const t = e.target as HTMLInputElement; if (e.key !== 'Escape' || (t.matches?.('input[type=search]') && t.value)) return; e.preventDefault(); e.stopPropagation(); pop.remove(); stage.focus({ preventScroll: true }); }, true); const r = anchor.getBoundingClientRect();
    pop.style.top = r.bottom + 6 + 'px'; pop.style.left = Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.right - pop.offsetWidth)) + 'px';
    const away = (e: Event) => { if (!pop.contains(e.target as Node) && e.target !== anchor) { pop.remove(); document.removeEventListener('pointerdown', away, true); } };
    setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  }

  // ---------------------------------------------------------------- pointer
  stage.addEventListener('pointermove', (e) => {
    lastPointer = { x: e.clientX, y: e.clientY };
    // hovering a wire (not while dragging, not over a card): it gets thicker and lights up
    if (hovRaf) return; const x = e.clientX, y = e.clientY, b = e.buttons;   // once a frame: finding the wire walks every link
    hovRaf = requestAnimationFrame(() => {
      hovRaf = 0; let L: GLink | null = null;
      if (!b) { const t = document.elementFromPoint(x, y) as HTMLElement | null; if (t && stage.contains(t) && !t.closest('.gx-node, .gx-fh, .gx-fdrag, .gx-frs')) L = wireAt(toG(x, y)); }
      if (L !== hovWire) { hovWire = L; stage.classList.toggle('onwire', !!L); wires(); }
    });
  });
  let hovRaf = 0;
  stage.addEventListener('pointerleave', () => { if (hovWire) { hovWire = null; stage.classList.remove('onwire'); wires(); } });
  stage.addEventListener('pointerdown', (e) => {
    const d = host.doc(); if (!d) return; stage.focus({ preventScroll: true }); closeQuick(); closeFind(); (stage as any)._panned = false;
    const t = e.target as HTMLElement; const nodeEl = t.closest('.gx-node') as HTMLElement | null; const id = nodeEl ? +nodeEl.dataset.id! : null;
    if (t.closest('.gx-cable')) return;   // the Cable manage pop-up is a button of its own
    // middle or right drag: move the view
    if (e.button === 2 && (e.ctrlKey || e.metaKey || e.altKey)) { e.preventDefault(); cutLinks(e); return; }
    if (e.button === 0 && e.altKey && !cutArm) { e.preventDefault(); cutLinks(e, 'select'); return; }
    if (e.button === 0 && cutArm) { e.preventDefault(); const m = cutArm; armCut(false); cutLinks(e, m); return; }
    if (e.button === 1 || e.button === 2) {
      e.preventDefault(); stage.setPointerCapture(e.pointerId); let x0 = e.clientX, y0 = e.clientY; let moved = false; stage.classList.add('panning');
      const mv = (ev: PointerEvent) => { const v = view(); v.x += ev.clientX - x0; v.y += ev.clientY - y0; if (ev.clientX !== x0 || ev.clientY !== y0) moved = true; x0 = ev.clientX; y0 = ev.clientY; applyView(); };
      const up = () => { stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); stage.classList.remove('panning'); (stage as any)._panned = moved; };
      stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up); return;
    }
    if (e.button !== 0) return;
    // a zip tie: drag it to move the bundle
    const tieEl = t.closest('.gx-tie') as HTMLElement | null;
    if (tieEl) {
      e.preventDefault(); e.stopPropagation(); stage.setPointerCapture(e.pointerId); const tt = (d.ties || []).find((x) => x.id === +tieEl.dataset.tid!); if (!tt) return;
      const g0 = toG(e.clientX, e.clientY), x0 = tt.x, y0 = tt.y; let moved = false;
      const mv = (ev: PointerEvent) => { const g = toG(ev.clientX, ev.clientY); if (!moved) { moved = true; host.touch(); } tt.x = Math.round(x0 + g.x - g0.x); tt.y = Math.round(y0 + g.y - g0.y); wires(); };
      const up = () => { stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); if (moved) host.changed(); };
      stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up); return;
    }
    // the arrow on a card's title: collapse or expand that card
    if (t.closest('.gx-fold') && id != null) { e.preventDefault(); e.stopPropagation(); toggleHide([id]); return; }
    // a wire from an output circle, pulled off a linked input's circle, or out of a free input's circle backwards
    const outDot = t.closest('.gx-out'); const inSock = t.closest('.gx-isock'); const inRow = inSock ? (inSock.closest('.gx-in') as HTMLElement) : null;
    if (inRow && !inRow.classList.contains('on')) { backWire(e, id!, inRow.dataset.k!, inSock!); return; }
    if (outDot || (inRow && inRow.classList.contains('on'))) {
      e.preventDefault(); e.stopPropagation(); stage.setPointerCapture(e.pointerId);
      let from = id!; let pulled: { to: number; k: string } | null = null;
      if (!outDot && inRow) { const l = linkInto(d, id!, inRow.dataset.k!)!; from = l.from; pulled = { to: id!, k: l.in }; host.touch(); d.links = d.links.filter((x) => x !== l); wires(); }
      const a = sockPos(cards.get(from)!.querySelector('.gx-out')!); temp.setAttribute('class', 'gx-wire temp ' + outKind(d, from));
      const overIn = (ev: PointerEvent) => (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest('.gx-in') as HTMLElement | null;
      // the input it would go into: the one under the pointer, or (like Blender) the nearest free circle in reach
      const target = (ev: PointerEvent) => {
        const ok = (row: HTMLElement | null) => { const c = row?.closest('.gx-node') as HTMLElement | null; return !!c && +c.dataset.id! !== from && !makesLoop(d, from, +c.dataset.id!); };
        const o = overIn(ev); if (o && ok(o)) return o;
        const s = nearSock(ev, '.gx-in .gx-isock', (x) => ok(x.closest('.gx-in'))); return s ? (s.closest('.gx-in') as HTMLElement) : null;
      };
      const pan = autoPan((ev) => mv(ev));
      const mv = (ev: PointerEvent) => {
        pan.move(ev);
        stage.querySelectorAll('.gx-in.drop').forEach((x) => x.classList.remove('drop'));
        const over = target(ev); if (over) over.classList.add('drop');
        temp.setAttribute('d', curve(a, over ? sockPos(over.querySelector('.gx-isock')!) : toG(ev.clientX, ev.clientY)));
      };
      const up = (ev: PointerEvent) => {
        pan.stop(); stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); temp.setAttribute('d', '');
        stage.querySelectorAll('.gx-in.drop').forEach((x) => x.classList.remove('drop'));
        const over = target(ev);
        if (over) {
          const oid = +(over.closest('.gx-node') as HTMLElement).dataset.id!; const ok = over.dataset.k!; const old = d.links.find((l) => l.to === oid && l.in === ok);
          if (link(from, oid, ok, !pulled)) {
            // a link pulled onto an input that had one: that one takes the place the pulled link left (they swap)
            if (pulled && old && !(oid === pulled.to && ok === pulled.k)) link(old.from, pulled.to, pulled.k, false);
            host.changed(); render(); return;
          }
        }
        if (pulled) { host.changed(); render(); return; }   // dropped off: unlinked
        // into nothing: the quick search, and what is picked comes linked
        const s = stage.getBoundingClientRect();
        if (ev.clientX > s.left && ev.clientX < s.right && ev.clientY > s.top && ev.clientY < s.bottom) addAt(ev.clientX, ev.clientY, from);
      };
      stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up); return;
    }
    // a frame's resize edge, or its drag strip / name: the frame moves with every card and frame inside it
    const frs = t.closest('.gx-frs') as HTMLElement | null;
    const fh = t.closest('.gx-fh, .gx-fdrag') as HTMLElement | null;
    if ((frs || fh) && e.button === 0) {
      e.preventDefault(); const fid = +(t.closest('.gx-frame') as HTMLElement).dataset.fid!; const f = (d.frames || []).find((x) => x.id === fid); if (!f) return;
      sel().clear(); wsel().clear(); frameSel = fid; markSel();
      if (frs) { resizeFrame(e, f, frs.dataset.d!); return; }
      const m = members(f); const inner = new Set<GFrame>(m.frames);
      // a nested frame's cards come along even when a resize left them hanging over its edge
      for (const g of m.frames) for (const id of members(g).nodes) if (!m.nodes.includes(id)) m.nodes.push(id);
      drag(e, m.nodes, [f, ...inner]); return;
    }
    // a card: select it (Shift / Ctrl: add or take away), drag to move every selected card
    if (nodeEl) {
      e.preventDefault(); const s = sel();
      if (e.shiftKey || e.ctrlKey || e.metaKey) { if (s.has(id!)) s.delete(id!); else s.add(id!); frameSel = null; markSel(); if (!s.has(id!)) return; }
      else if (!s.has(id!)) select([id!]);
      drag(e, [...s]); return;
    }
    // a wire: click selects it (Shift / Ctrl: add or take away); selected wires can be deleted, swapped (X) or zip-tied
    const onWire = wireAt(toG(e.clientX, e.clientY));
    if (onWire) {
      e.preventDefault(); const k = linkKey(onWire); const add = e.shiftKey || e.ctrlKey || e.metaKey; const w = wsel();
      if (!add) { sel().clear(); w.clear(); frameSel = null; }
      if (add && w.has(k)) w.delete(k); else w.add(k);
      markSel(); return;
    }
    // the background: a box selects the cards it touches and any wire with a part inside it (Shift / Ctrl: adds them); a click clears the selection
    e.preventDefault(); stage.setPointerCapture(e.pointerId);
    const r = stage.getBoundingClientRect(); const x0 = e.clientX, y0 = e.clientY; const add = e.shiftKey || e.ctrlKey || e.metaKey; const keep = add ? new Set(sel()) : new Set<number>(); const keepW = add ? new Set(wsel()) : new Set<string>();
    const v0 = view(); const wireBox = d.links.map((l) => { const pts = wirePts(l); if (!pts) return null; return { k: linkKey(l), pts: pts.map((m) => ({ x: r.left + v0.x + m.x * v0.z, y: r.top + v0.y + m.y * v0.z })) }; }).filter(Boolean) as { k: string; pts: { x: number; y: number }[] }[];
    const mv = (ev: PointerEvent) => {
      const bx = Math.min(x0, ev.clientX), by = Math.min(y0, ev.clientY), bw = Math.abs(ev.clientX - x0), bh = Math.abs(ev.clientY - y0);
      if (bw + bh < 4) return; box.hidden = false; Object.assign(box.style, { left: bx - r.left + 'px', top: by - r.top + 'px', width: bw + 'px', height: bh + 'px' });
      const s = sel(); s.clear(); for (const k of keep) s.add(k);
      for (const [cid, c] of cards) { const q = c.getBoundingClientRect(); if (q.right > bx && q.left < bx + bw && q.bottom > by && q.top < by + bh) s.add(cid); }
      const w = wsel(); w.clear(); for (const k of keepW) w.add(k); for (const m of wireBox) if (wireInBox(m.pts, bx, by, bw, bh)) w.add(m.k);
      frameSel = null; markSel();
    };
    const up = (ev: PointerEvent) => {
      stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up);
      if (box.hidden && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 4 && !add) { select([]); }
      box.hidden = true;
    };
    stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up);
  });
  /** The circle matching `q` nearest the pointer, within reach (Blender's link snapping), that `ok` accepts. */
  function nearSock(ev: PointerEvent, q: string, ok: (x: HTMLElement) => boolean): HTMLElement | null {
    let best: HTMLElement | null = null; let bd = SNAP_PX;
    stage.querySelectorAll<HTMLElement>(q).forEach((x) => {
      const r = x.getBoundingClientRect(); if (!r.width || !x.offsetParent) return;
      const dd = Math.hypot(r.left + r.width / 2 - ev.clientX, r.top + r.height / 2 - ev.clientY); if (dd < bd && ok(x)) { bd = dd; best = x; }
    });
    return best;
  }
  /** While a wire or cards are dragged near (or past) the graph's edge, the view scrolls that way (like Blender), so
   *  a far card can be reached without zooming out. `onPan(ev, dx, dy)` runs after each step with the last pointer
   *  event and the screen pixels the view moved. */
  function autoPan(onPan: (ev: PointerEvent, dx: number, dy: number) => void) {
    let last: PointerEvent | null = null; let raf = 0; const E = 40, MAX = 16;
    const f = (p: number, a: number, b: number) => (p < a + E ? -Math.min(1.6, (a + E - p) / (E * 1.5)) : p > b - E ? Math.min(1.6, (p - (b - E)) / (E * 1.5)) : 0);
    const tick = () => {
      raf = requestAnimationFrame(tick); if (!last) return; const r = stage.getBoundingClientRect();
      const fx = f(last.clientX, r.left, r.right), fy = f(last.clientY, r.top, r.bottom); if (!fx && !fy) return;
      const v = view(); const dx = fx * MAX, dy = fy * MAX; v.x -= dx; v.y -= dy; applyView(); wires(); onPan(last, dx, dy);
    };
    raf = requestAnimationFrame(tick);
    return { move: (ev: PointerEvent) => { last = ev; }, stop: () => cancelAnimationFrame(raf) };
  }
  // ---- Cable manage: zip-tie the wires that run together
  /** Where ties would go for these cards: wires converging on one card get a tie just before it, one output feeding
   *  several cards a tie just after it (each wire in one tie). */
  function planTies(ids: Set<number>) {
    const d = host.doc()!; const out: { x: number; y: number; links: string[] }[] = []; const used = new Set<GLink>();
    const ends = (l: GLink) => { const a = cards.get(l.from)?.querySelector('.gx-out'), b = cards.get(l.to)?.querySelector(`.gx-in[data-k="${l.in}"] .gx-sock`); return a && b ? { a: sockPos(a), b: sockPos(b) } : null; };
    const cand = d.links.filter((l) => (ids.has(l.from) || ids.has(l.to)) && ends(l));
    const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
    for (const to of new Set(cand.map((l) => l.to))) {
      const ls = cand.filter((l) => l.to === to && !used.has(l)); if (new Set(ls.map((l) => l.from)).size < 2) continue;
      const e = ls.map(ends) as { a: { x: number; y: number }; b: { x: number; y: number } }[]; const left = Math.min(...e.map((x) => x.b.x)), src = mean(e.map((x) => x.a.x));
      if (left - src < 50) continue;
      out.push({ x: left - Math.max(24, (left - src) * 0.35), y: mean(e.map((x) => x.b.y)), links: ls.map(linkKey) }); ls.forEach((l) => used.add(l));
    }
    for (const from of new Set(cand.map((l) => l.from))) {
      const ls = cand.filter((l) => l.from === from && !used.has(l)); if (ls.length < 2) continue;
      const e = ls.map(ends) as { a: { x: number; y: number }; b: { x: number; y: number } }[]; const right = e[0].a.x, dst = mean(e.map((x) => x.b.x));
      if (dst - right < 50) continue;
      out.push({ x: right + Math.max(24, (dst - right) * 0.35), y: e[0].a.y * 0.7 + mean(e.map((x) => x.b.y)) * 0.3, links: ls.map(linkKey) }); ls.forEach((l) => used.add(l));
    }
    return out;
  }
  /** A tie for the selected wires (two or more): one clip where their middles are, on average. */
  function planSelected(): { x: number; y: number; links: string[] }[] {
    const ls = selLinks(); if (ls.length < 2) return [];
    const ms = ls.map((l) => { const p = wirePts(l); return p ? p[Math.floor(p.length / 2)] : null; }).filter(Boolean) as { x: number; y: number }[]; if (!ms.length) return [];
    return [{ x: ms.reduce((a, m) => a + m.x, 0) / ms.length, y: ms.reduce((a, m) => a + m.y, 0) / ms.length, links: ls.map(linkKey) }];
  }
  /** X: swap the selected wires. Two (or more) wires trade where they come from (rotating); one wire moves to the other
   *  input of its card (and the wire there, if any, comes to its place), like flipping a Blend's two inputs. */
  function swapLinks() {
    const d = host.doc(); if (!d) return false; const ls = selLinks(); if (!ls.length) return false;
    const rekey = new Map<string, string>(); const w = wsel();
    if (ls.length === 1) {
      const L = ls[0]; const def = NODE_BY.get(d.nodes.find((n) => n.id === L.to)?.type || ''); const others = (def?.ins || []).filter((x) => x.k !== L.in);
      if (!others.length) { toast('That input is its card’s only one: select two wires to swap them'); return true; }
      // the next input along (a Blend's background ↔ foreground)
      const i = (def!.ins.findIndex((x) => x.k === L.in) + 1) % def!.ins.length; const to = def!.ins[i].k; const there = d.links.find((l) => l.to === L.to && l.in === to);
      host.touch(); const k0 = linkKey(L), was = L.in; L.in = to; rekey.set(k0, linkKey(L)); if (there) { const k1 = linkKey(there); there.in = was; rekey.set(k1, linkKey(there)); }
    } else {
      const froms = ls.map((l) => l.from); const next = ls.map((_, i) => froms[(i + 1) % froms.length]);
      if (ls.some((l, i) => makesLoop(d, next[i], l.to))) { toast('Swapping those would make a loop'); return true; }
      host.touch(); ls.forEach((l, i) => { const k0 = linkKey(l); l.from = next[i]; rekey.set(k0, linkKey(l)); });
    }
    // the selection and any zip ties follow the wires
    w.clear(); for (const k of rekey.values()) w.add(k);
    for (const t of d.ties || []) t.links = t.links.map((k) => rekey.get(k) ?? k);
    host.changed(); render(); return true;
  }
  /** Bundle the selection's wires with zip ties (the pop-up over the selection, or the menu): the selected wires
   *  together in one tie, or the wires of the selected cards where they converge or fan out. */
  function cableManage() {
    const d = host.doc(); if (!d) return; const ids = new Set(sel().size ? sel() : d.nodes.map((n) => n.id)); const plan = wsel().size >= 2 ? planSelected() : planTies(ids);
    if (!plan.length) { toast('No wires to bundle here: zip ties gather two or more long wires that leave one card or come into one'); return; }
    host.touch(); const keys = new Set(plan.flatMap((p) => p.links));
    d.ties = (d.ties || []).map((t) => ({ ...t, links: t.links.filter((k) => !keys.has(k)) })).filter((t) => t.links.length >= 2);
    let id = Math.max(0, ...d.ties.map((t) => t.id)) + 1;
    for (const p of plan) d.ties.push({ id: id++, x: Math.round(p.x), y: Math.round(p.y), links: p.links });
    host.changed(); wires(); toast(`${plan.length} zip tie${plan.length > 1 ? 's' : ''}: drag one to move it, double-click to cut it`, 'ok');
  }
  /** Cut zip ties: one, the ones on the selection's wires, or all. */
  function cutTies(which: 'sel' | 'all' | number) {
    const d = host.doc(); if (!d?.ties?.length) return; const s = sel();
    const hit = (t: GTie) => (typeof which === 'number' ? t.id === which : which === 'all' ? true : t.links.some((k) => { const m = /^(\d+)>(\d+)\./.exec(k); return !!m && (s.has(+m[1]) || s.has(+m[2])); }));
    const keep = d.ties.filter((t) => !hit(t)); if (keep.length === d.ties.length) return;
    host.touch(); d.ties = keep; if (!keep.length) delete d.ties; host.changed(); wires();
  }
  /** The Cable manage pop-up: over the selection (two or more cards) when it has wires to bundle. */
  function placeCable() {
    const s = sel(); const st = stage.getBoundingClientRect(); let x0 = Infinity, y0 = Infinity, x1 = -Infinity;
    if (wsel().size >= 2 && !grabEnd) {
      // selected wires: over the middle of them
      const v = view(); for (const l of selLinks()) { const p = wirePts(l); if (!p) continue; for (const q of p) { const x = st.left + v.x + q.x * v.z, y = st.top + v.y + q.y * v.z; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); } }
    } else {
      if (s.size < 2 || grabEnd) { cableBtn.hidden = true; return; }
      const plan = planTies(s); if (!plan.length) { cableBtn.hidden = true; return; }
      for (const id of s) { const c = cards.get(id); if (!c) continue; const r = c.getBoundingClientRect(); x0 = Math.min(x0, r.left); x1 = Math.max(x1, r.right); y0 = Math.min(y0, r.top); }
    }
    if (!isFinite(x0)) { cableBtn.hidden = true; return; }
    cableBtn.hidden = false; cableBtn.style.left = Math.max(6, Math.min(st.width - 140, (x0 + x1) / 2 - st.left - 60)) + 'px'; cableBtn.style.top = Math.max(6, y0 - st.top - 36) + 'px';
  }
  /** Cut links from the menu: the next left drag draws the cutting line (Esc: never mind). */
  function armCut(on: boolean, mode: 'cut' | 'select' = 'cut') { cutArm = on ? mode : false; stage.classList.toggle('cutarm', on); }
  // ---------------------------------------------------------------- find a node: a list of the graph's cards; the view glides to the one picked
  let findEl: HTMLElement | null = null; let flyRaf = 0;
  function closeFind() { findEl?.remove(); findEl = null; }
  function findNode(cx: number, cy: number) {
    const d = host.doc(); if (!d) return; closeQuick(); closeFind();
    const input = h('input.nq-q', { type: 'search', placeholder: 'Find a node…', 'aria-label': 'Find a node' }) as HTMLInputElement;
    const list = h('div.nq-list', { role: 'listbox' });
    const el = h('div.nq.gx-find', { role: 'dialog', 'aria-label': 'Find a node' }, h('div.nq-title', { text: 'Find a node' }), h('div.nq-top', {}, h('span', { html: icon('search', 12) }), input), list);
    findEl = el; let at = 0; let shown: GNode[] = [];
    const away = (e: Event) => { if (!el.contains(e.target as Node)) done(); };
    const done = (n?: GNode) => { document.removeEventListener('pointerdown', away, true); closeFind(); if (n) flyTo(n.id); };
    const typeName = (n: GNode) => { const c = NODE_CARDS.find((x) => x.key === (n.type === 'gen' ? 'gen:' + n.p.gen?.id : n.type)); return c?.name || NODE_BY.get(n.type)?.label || n.type; };
    const draw = () => {
      const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      shown = d.nodes.filter((n) => words.every((w) => (nodeTitle(n) + ' ' + typeName(n)).toLowerCase().includes(w))).sort((a, b) => a.y - b.y || a.x - b.x);
      at = Math.min(at, Math.max(0, shown.length - 1));
      list.replaceChildren(...shown.map((n, i) => {
        const r = h('button.nq-it' + (i === at ? '.on' : ''), { type: 'button', role: 'option', 'data-i': i }, h('span.gx-find-ic', { html: icon(NODE_BY.get(n.type)?.icon || 'nodes', 14) }), h('span', { text: nodeTitle(n) }), h('small', { text: (typeName(n) !== nodeTitle(n) ? typeName(n) : '') + (n.mute ? ' · muted' : '') }));
        r.addEventListener('click', () => done(n)); r.addEventListener('pointermove', () => { if (at !== i) { at = i; mark(); } }); return r;
      }));
      if (!shown.length) list.append(h('div.nl-none', { text: 'No node called “' + input.value + '”' }));
    };
    const mark = () => list.querySelectorAll<HTMLElement>('.nq-it').forEach((x) => x.classList.toggle('on', +x.dataset.i! === at));
    input.addEventListener('input', () => { at = 0; draw(); });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); done(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, Math.min(shown.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1))); mark(); list.querySelector<HTMLElement>(`.nq-it[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown[at]) done(shown[at]); }
    });
    document.body.append(el); draw();
    el.style.left = Math.max(6, Math.min(innerWidth - el.offsetWidth - 6, cx)) + 'px'; el.style.top = Math.max(6, Math.min(innerHeight - el.offsetHeight - 6, cy)) + 'px';
    setTimeout(() => document.addEventListener('pointerdown', away, true), 0); input.focus();
  }
  /** Glide the view to a card (not a jump): its middle comes to the middle of the graph, zoomed in enough to read it. */
  function flyTo(id: number) {
    const d = host.doc()!; const n = d.nodes.find((q) => q.id === id); if (!n) return; const c = cards.get(id);
    const r = stage.getBoundingClientRect(); const v = view(); const w = c?.offsetWidth || 150, hh = c?.offsetHeight || 190;
    const z0 = v.z, z1 = Math.min(1.25, Math.max(v.z, 0.8));
    const c0 = { x: (r.width / 2 - v.x) / z0, y: (r.height / 2 - v.y) / z0 }, c1 = { x: n.x + w / 2, y: n.y + hh / 2 };
    const dist = Math.hypot((c1.x - c0.x) * z0, (c1.y - c0.y) * z0); const T = Math.min(900, 320 + dist * 0.35); const t0 = performance.now();
    select([id]); cancelAnimationFrame(flyRaf);
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / T); const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const z = Math.exp(Math.log(z0) + (Math.log(z1) - Math.log(z0)) * e); const cx = c0.x + (c1.x - c0.x) * e, cy = c0.y + (c1.y - c0.y) * e;
      const vv = view(); vv.z = z; vv.x = r.width / 2 - cx * z; vv.y = r.height / 2 - cy * z; applyView(); wires();
      if (k < 1) flyRaf = requestAnimationFrame(step);
      else { const cc = cards.get(id); if (cc) { cc.classList.remove('found'); void cc.offsetWidth; cc.classList.add('found'); setTimeout(() => cc.classList.remove('found'), 900); } }
    };
    flyRaf = requestAnimationFrame(step);
  }
  /** Move these cards with the pointer (snapping to the grid; Ctrl does the opposite of the magnet). */
  /** A wire out of a free input, backwards: drop it on a card's output to link that card in, or on nothing to add a
   *  node that feeds it (only nodes with an output are offered). */
  function backWire(e: PointerEvent, to: number, k: string, sock: Element) {
    e.preventDefault(); e.stopPropagation(); stage.setPointerCapture(e.pointerId); const d = host.doc()!;
    const b = sockPos(sock); temp.setAttribute('class', 'gx-wire temp');
    const okOut = (id: number) => id !== to && !!NODE_BY.get(d.nodes.find((n) => n.id === id)?.type || '')?.out && !makesLoop(d, id, to);
    // the card under the pointer, or the nearest output circle in reach
    const overOut = (ev: PointerEvent) => {
      const t = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null; const c = t?.closest('.gx-node') as HTMLElement | null; const id = c ? +c.dataset.id! : null;
      if (id != null && okOut(id)) return id;
      const s = nearSock(ev, '.gx-out', (x) => okOut(+(x.closest('.gx-node') as HTMLElement).dataset.id!)); return s ? +(s.closest('.gx-node') as HTMLElement).dataset.id! : null;
    };
    const pan = autoPan((ev) => mv(ev));
    const mv = (ev: PointerEvent) => {
      pan.move(ev); const o0 = overOut(ev); const oc = o0 != null ? cards.get(o0)?.querySelector('.gx-out') : null;
      const p = oc ? sockPos(oc) : toG(ev.clientX, ev.clientY); const dx = Math.max(40, Math.abs(b.x - p.x) * 0.5); temp.setAttribute('d', `M${p.x},${p.y} C${p.x + dx},${p.y} ${b.x - dx},${b.y} ${b.x},${b.y}`);
      stage.querySelectorAll('.gx-node.drop').forEach((x) => x.classList.remove('drop')); if (o0 != null) cards.get(o0)?.classList.add('drop');
    };
    const up = (ev: PointerEvent) => {
      pan.stop(); stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up); temp.setAttribute('d', ''); stage.querySelectorAll('.gx-node.drop').forEach((x) => x.classList.remove('drop'));
      const o = overOut(ev); if (o != null) { if (link(o, to, k)) { host.changed(); render(); } return; }
      const s = stage.getBoundingClientRect(); if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return;
      if (ev.clientX > s.left && ev.clientX < s.right && ev.clientY > s.top && ev.clientY < s.bottom) addAt(ev.clientX, ev.clientY, null, { to, k });
    };
    stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up);
  }
  let hotWire: GLink | null = null, hovWire: GLink | null = null;
  /** Whether a card can go into a wire it is dragged over: it gives an output nothing uses yet, and takes a free input. */
  function canInsert(id: number) {
    const d = host.doc()!; const n = d.nodes.find((x) => x.id === id); const df = n && NODE_BY.get(n.type);
    if (!n || !df?.out || !df.ins.length || n.type === 'output') return false;
    if (d.links.some((l) => l.from === id)) return false;
    return df.ins.some((x) => !d.links.some((l) => l.to === id && l.in === x.k));
  }
  function drag(e: PointerEvent, ids: number[], frs: GFrame[] = []) {
    const d = host.doc()!; stage.setPointerCapture(e.pointerId);
    const fstart = frs.map((f) => ({ f, x: f.x!, y: f.y! }));
    // one card with no links can go into a wire it is dropped on
    // (like Blender: a card whose output is free and that has a free input, even if other inputs are linked)
    const lone = !frs.length && ids.length === 1 && canInsert(ids[0]);
    const ns = ids.map((id) => d.nodes.find((x) => x.id === id)!).filter(Boolean); const start = ns.map((n) => ({ n, x: n.x, y: n.y }));
    const x0 = e.clientX, y0 = e.clientY; let moved = false; let px = 0, py = 0;
    const pan = autoPan((ev, ddx, ddy) => { if (!moved) return; px += ddx; py += ddy; mv(ev); });
    const mv = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0 + px) / view().z, dy = (ev.clientY - y0 + py) / view().z; if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
      if (!moved) { moved = true; host.touch(); }
      pan.move(ev);
      const sn = snapOn !== (ev.ctrlKey || ev.metaKey);
      // the first card snaps; the others keep where they were from it
      // a dragged frame leads (its corner snaps); otherwise the first card
      const lead = fstart[0] || start[0]; const nx = snapTo(lead.x + dx, sn) - lead.x, ny = snapTo(lead.y + dy, sn) - lead.y;
      for (const s of start) { s.n.x = Math.round(s.x + nx); s.n.y = Math.round(s.y + ny); const c = cards.get(s.n.id); if (c) { c.style.left = s.n.x + 'px'; c.style.top = s.n.y + 'px'; } }
      for (const q of fstart) { q.f.x = Math.round(q.x + nx); q.f.y = Math.round(q.y + ny); }
      hotWire = lone ? wireAt(toG(ev.clientX, ev.clientY), ids[0]) : null;
      frames(); wires();
    };
    const up = () => {
      pan.stop(); stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up);
      const L = hotWire; hotWire = null;
      if (moved && L && insertOnWire(ids[0], L)) { host.changed(); render(); return; }
      if (moved) { host.changed(); wires(); }
    };
    stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up);
  }
  stage.addEventListener('wheel', (e) => {
    e.preventDefault(); const v = view(); const r = stage.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
    const z = Math.max(0.03, Math.min(2, v.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    v.x = mx - ((mx - v.x) * z) / v.z; v.y = my - ((my - v.y) * z) / v.z; v.z = z; applyView(); requestAnimationFrame(wires);
  }, { passive: false });
  // a double-click: a card's settings into Properties; a group's name to edit; the background: add a node there
  stage.addEventListener('dblclick', (e) => {
    // what is under the pointer (a drag holds the pointer on the stage, so the event's target is the stage)
    const t = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null) || (e.target as HTMLElement); const nodeEl = t.closest('.gx-node') as HTMLElement | null;
    if (t.closest('.gx-fold')) return;
    const tie = t.closest('.gx-tie') as HTMLElement | null; if (tie) { cutTies(+tie.dataset.tid!); return; }
    if (nodeEl) { const id = +nodeEl.dataset.id!; host.edit(id); render(); return; }
    const fh = t.closest('.gx-fh'); if (fh) { const f = host.doc()!.frames?.find((x) => x.id === +(fh.closest('.gx-frame') as HTMLElement).dataset.fid!); if (f) renameFrame(f); return; }
    const L = wireAt(toG(e.clientX, e.clientY)); if (L) { addAt(e.clientX, e.clientY, null, undefined, L); return; }
    addAt(e.clientX, e.clientY, null);
  });
  // nodes dragged in from the Nodes tab
  stage.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes(NODE_MIME)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  // dropped on a wire, it goes into it (when it takes an input and gives an output)
  stage.addEventListener('drop', (e) => {
    const k = e.dataTransfer?.getData(NODE_MIME); if (!k) return; e.preventDefault(); e.stopPropagation();
    const c = NODE_CARDS.find((x) => x.key === k); const L = c?.ins && c.out ? wireAt(toG(e.clientX, e.clientY)) : null;
    addKey(k, toG(e.clientX - 40, e.clientY - 20), undefined, undefined, L ?? undefined);
  });
  stage.addEventListener('contextmenu', (e) => {
    e.preventDefault(); if ((stage as any)._panned) { (stage as any)._panned = false; return; }
    // what is under the pointer (a right press holds the pointer on the stage for panning)
    const t = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null) || (e.target as HTMLElement); const nodeEl = t.closest('.gx-node') as HTMLElement | null; const d = host.doc()!;
    const tie = t.closest('.gx-tie') as HTMLElement | null;
    if (tie) { showMenu(own([{ label: 'Cut this zip tie', icon: 'close', run: () => cutTies(+tie.dataset.tid!) }, { label: 'Cut every zip tie', run: () => cutTies('all') }]), e.clientX, e.clientY); return; }
    // a circle: disconnect it (an input from its feeder; an output from everything it feeds)
    const sock = t.closest('.gx-sock');
    if (sock && nodeEl) {
      const id = +nodeEl.dataset.id!; const k = (sock.closest('.gx-in') as HTMLElement | null)?.dataset.k;
      const before = d.links.length; const keep = d.links.filter((l) => (k ? !(l.to === id && l.in === k) : l.from !== id));
      if (keep.length !== before) { host.touch(); d.links = keep; host.changed(); render(); }
      return;
    }
    const fh = t.closest('.gx-frame') as HTMLElement | null;
    if (!nodeEl && fh) {
      const f = d.frames?.find((x) => x.id === +fh.dataset.fid!); if (!f) return;
      showMenu([{ label: 'Rename', run: () => renameFrame(f) }, { label: 'Color', sub: () => FRAME_COLOURS.map((c) => ({ label: c, swatch: c, checked: f.color === c, run: () => { host.touch(); f.color = c; host.changed(); render(); } })) },
        { label: 'Select its nodes', run: () => select(members(f).nodes) }, { label: 'Group selected', key: 'Ctrl G', run: group, disabled: !sel().size }, { sep: true }, { label: 'Ungroup', key: 'Ctrl Shift G', run: () => ungroup(f.id) }], e.clientX, e.clientY); return;
    }
    if (!nodeEl) {
      const g0 = toG(e.clientX, e.clientY); const L = wireAt(g0);
      if (L) { showMenu([{ label: 'Add a reroute', icon: 'dot', run: () => addReroute(L, g0) }, { label: 'Add a node here…', run: () => addAt(e.clientX, e.clientY, null, undefined, L) }, { sep: true },
        { label: 'Cut the link', run: () => { host.touch(); d.links = d.links.filter((x) => x !== L); host.changed(); render(); } }], e.clientX, e.clientY); return; }
    }
    if (!nodeEl) { showMenu(own(graphMenu(e.clientX, e.clientY)), e.clientX, e.clientY); return; }
    const id = +nodeEl.dataset.id!; const n = d.nodes.find((x) => x.id === id)!; if (!sel().has(id)) select([id]);
    const many = sel().size > 1;
    const hasIns = !!NODE_BY.get(n.type)!.ins.length && n.type !== 'output' && n.type !== 'reroute';
    showMenu(own([{ label: 'Settings', run: () => { host.edit(id); render(); } }, { label: 'Rename', run: () => host.rename(n) },
      { label: n.mute ? 'Unmute (use it again)' : 'Mute (bypass it)', key: 'M', run: toggleMute, disabled: !hasIns }, { label: n.hide ? 'Expand' : 'Collapse', key: 'H', run: () => toggleHide(), disabled: n.type === 'reroute' },
      { label: 'Copy', key: 'Ctrl C', run: () => { copy(); }, disabled: n.type === 'output' && !many }, { label: 'Dissolve (delete, keep the links)', key: 'Ctrl X', run: () => dissolve(), disabled: n.type === 'output' && !many },
      { label: many ? 'Duplicate them' : 'Duplicate', key: 'Ctrl D', run: duplicateSelected, disabled: n.type === 'output' && !many },
      { label: 'Grab (move with the pointer)', key: 'G', run: grab, disabled: n.type === 'output' && !many }, { label: 'Link them left to right', key: 'F', run: connect, disabled: !many },
      { label: 'Select what feeds it', key: 'L', run: () => selectLinked(false) }, { label: 'Select what it feeds', key: 'Shift L', run: () => selectLinked(true) },
      { label: 'Find a node…', icon: 'search', key: 'Ctrl F', run: () => findNode(e.clientX, e.clientY) },
      { label: many ? 'Space them out' : 'Space out every node', run: () => spaceOut(many ? [...sel()] : null) },
      { label: 'Group selected', key: 'Ctrl G', run: group }, { label: 'Ungroup', key: 'Ctrl Shift G', run: () => ungroup(), disabled: !(d.frames || []).length },
      { sep: true },
      ...(n.type === 'sub' && !many ? [{ label: 'Open the sub-graph', key: 'Ctrl Enter', run: () => host.enter?.(id) }, { label: 'Expand it back into nodes', run: () => expandSub(id) },
        { label: 'Save to the Nodes tab…', run: () => saveSub(n) }] as MenuItem[] : []),
      { label: 'Add another output of it', run: () => { host.touch(); const k = newNode(d, 'pick', n.x + 240, n.y + 300); d.links.push({ from: n.type === 'pick' ? pickSource(d, n)!.src.id : id, to: k.id, in: 'a' }); sel().clear(); sel().add(k.id); host.changed(); host.edit(k.id); render(); }, disabled: !canPick(d, n) },
      { label: many ? 'Collapse them into a sub-graph' : 'Collapse into a sub-graph', key: 'Ctrl Alt G', run: collapseSub, disabled: n.type === 'output' && !many },
      { label: 'Unlink its inputs', run: () => { host.touch(); d.links = d.links.filter((l) => l.to !== id); host.changed(); render(); } },
      { sep: true }, { label: many ? 'Delete them' : 'Delete', key: 'Delete', run: removeSelected, disabled: n.type === 'output' && !many }]), e.clientX, e.clientY);
  });
  /** The graph's keys are its own (G here is not the painter's tool key), so menus show them as written. */
  const own = (items: MenuItem[]): MenuItem[] => items.map((it) => ({ ...it, cmd: it.key ? 'graph-own' : it.cmd, sub: it.sub ? () => own(it.sub!()) : undefined }));
  /** The graph's right-click menu (on the background): every general command with its key, like Blender's. */
  function graphMenu(cx: number, cy: number): MenuItem[] {
    const d = host.doc()!; const s = sel(); const has = s.size > 0; const only = movable().length > 0; const many = s.size > 1;
    const all = [...s].map((id) => d.nodes.find((n) => n.id === id)!).filter(Boolean);
    return [{ head: 'Graph' },
      { label: 'Add a node…', icon: 'addnode', key: 'Shift A', run: () => addAt(cx, cy, null) },
      { label: 'Find a node…', icon: 'search', key: 'Ctrl F', run: () => findNode(cx, cy) },
      { label: 'Paste', key: 'Ctrl V', run: () => paste(), disabled: !clip },
      { sep: true },
      { label: 'Cut links', key: 'Alt Right drag', run: () => armCut(true) },
      { label: 'Select links', key: 'Alt Left drag', run: () => armCut(true, 'select') },
      { label: 'Select', sub: () => [
        { label: 'All', key: 'Ctrl A', run: () => select(d.nodes.map((n) => n.id)) },
        { label: 'None', key: 'Esc', run: () => select([]), disabled: !has },
        { label: 'Invert', key: 'Ctrl I', run: () => select(d.nodes.map((n) => n.id).filter((id) => !s.has(id))) },
        { label: 'What feeds the selection', key: 'L', run: () => selectLinked(false), disabled: !has },
        { label: 'What the selection feeds', key: 'Shift L', run: () => selectLinked(true), disabled: !has }] },
      { label: 'View', sub: () => [
        { label: 'Frame the graph', key: 'Home', run: () => frame() },
        { label: 'Frame the selection', key: 'Num .', run: () => frame(true), disabled: !has }] },
      { sep: true },
      { label: 'Mute (bypass)', key: 'M', run: toggleMute, disabled: !only },
      { label: all.length && all.every((n) => n.hide) ? 'Expand' : 'Collapse', key: 'H', run: () => toggleHide(), disabled: !has },
      { label: 'Grab', key: 'G', run: grab, disabled: !only },
      { label: 'Link left to right', key: 'F', run: connect, disabled: !many },
      { label: 'Copy', key: 'Ctrl C', run: () => { copy(); }, disabled: !only },
      { label: 'Duplicate', key: 'Ctrl D', run: duplicateSelected, disabled: !only },
      { label: 'Dissolve', key: 'Ctrl X', run: () => dissolve(), disabled: !only },
      { label: has && s.size > 1 ? 'Space out the selection' : 'Space out every node', run: () => spaceOut(has ? [...s] : null) },
      { label: 'Group selected', key: 'Ctrl G', run: group, disabled: !has && frameSel == null },
      { label: 'Ungroup', key: 'Ctrl Shift G', run: () => ungroup(), disabled: !(d.frames || []).length },
      { label: has ? 'Cable manage the selection' : 'Cable manage every wire', icon: 'zip', run: cableManage, disabled: !planTies(new Set(has ? s : d.nodes.map((n) => n.id))).length },
      { label: has ? 'Cut the selection’s zip ties' : 'Cut every zip tie', run: () => cutTies(has ? 'sel' : 'all'), disabled: !(d.ties || []).length },
      { sep: true },
      { label: 'Delete', key: 'Delete', run: removeSelected, disabled: !only }];
  }
  /** F2 (like Blender): rename the selected card. False when nothing is selected. */
  function renameSelected() { const id = first(); const n = id != null ? host.doc()?.nodes.find((x) => x.id === id) : null; if (!n || n.type === 'reroute') return false; host.rename(n); return true; }
  /** Keys while the pointer is over the graph (or it has the focus). */
  function onKey(e: KeyboardEvent): boolean {
    if (!el.isConnected || !el.offsetParent) return false;
    if (grabEnd) { if (e.key === 'Escape') grabEnd(false); return true; }   // while grabbing, keys do nothing else
    const over = stage.matches(':hover') || stage.contains(document.activeElement); if (!over) return false;
    const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey; const d = host.doc()!;
    if ((k === 'a' && e.shiftKey && !mod) || (k === 'tab' && !mod)) { addAt(lastPointer.x, lastPointer.y, null); return true; }
    if (k === 'a' && mod) { select(d.nodes.map((n) => n.id)); return true; }
    if (k === 'home') { frame(); return true; }
    if ((k === '.' || e.code === 'NumpadDecimal') && !mod) { frame(true); return true; }
    if (k === 'f' && mod && !e.shiftKey) { findNode(lastPointer.x, lastPointer.y); return true; }
    if (k === 'f' && !mod) { connect(); return true; }
    if (k === 'f2' && !mod) { renameSelected(); return true; }
    if (k === 'm' && !mod) { toggleMute(); return true; }
    if (k === 'h' && !mod) { toggleHide(); return true; }
    if (k === 'g' && !mod) { grab(); return true; }
    if (k === 'l' && !mod) { selectLinked(e.shiftKey); return true; }
    if (k === 'i' && mod) { const all = d.nodes.map((n) => n.id).filter((id) => !sel().has(id)); select(all); return true; }
    if (k === 'x' && mod) { dissolve(); return true; }
    if (k === 'x' && !mod && !e.shiftKey) { if (!swapLinks()) toast('Select wires to swap first (click a wire; Shift+click adds one)'); return true; }
    if (k === 'q' && !mod) { closeQuick(); quickSearch(lastPointer.x, lastPointer.y, (key) => addKey(key, toG(lastPointer.x - 70, lastPointer.y - 20)), { favOnly: true, title: 'Favorite nodes' }); return true; }
    if (k === 'c' && mod) { copy(); return true; }
    if (k === 'v' && mod) { paste(); return true; }
    if (k === 'd' && e.shiftKey && !mod) { duplicateSelected(); grab(); return true; }
    if (k === 'escape') { if (cutArm) armCut(false); else select([]); return true; }
    if (k === 'delete' || k === 'backspace') { removeSelected(); return true; }
    if (mod && k === 'd') { duplicateSelected(); return true; }
    if (mod && e.altKey && k === 'g') { collapseSub(); return true; }
    if (mod && k === 'enter') { const id = first(); const n = id != null ? host.doc()?.nodes.find((x) => x.id === id) : null; if (n?.type === 'sub') { host.enter?.(n.id); return true; } }
    if (mod && k === 'g') { if (e.shiftKey) ungroup(); else group(); return true; }
    if (k === 'enter' && first() != null) { host.edit(first()); render(); return true; }
    return false;
  }
  return { el, render, refreshPics, frame, onKey, renameSelected, wires, addKey, spaceOut, selected: () => [...sel()], selectedLinks: () => [...wsel()], select: (ids: number[]) => select(ids), pixels: (id: number) => ({ px: picPx.get(id) || null, size: PIC }) };
}
