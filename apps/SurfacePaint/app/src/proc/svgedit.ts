// An Inkscape-style SVG editor inside Material Graph's 2D view, for the SVG and SVG to Spline nodes. The node's SVG is
// shown live over the tile (exactly as drawn by the browser) and edited in place:
//   S Select (click, Shift+click, box; drag to move, corners scale (Shift: in proportion), sides stretch, just outside a
//     corner turns (Shift: 15° steps)), N Node (drag nodes and their handles, double-click a curve to add a node,
//     Delete removes one; shapes become paths first), R Rectangle, E Ellipse, * Star / polygon, B Pen (click corners,
//     drag smooth points, click the first point to close, Enter / double-click to finish), P Pencil (freehand), T Text.
//   Fill, stroke, stroke width and opacity in the bar along the top; raise / lower, flip, duplicate (Ctrl+D), delete,
//   object to path, and </> opens the code window. Each change is one undo step; the node's picture follows.
import { type Nav2D, fromUV } from '../viewport/nav2d';
import { h } from '../util';
import { ROT_ZONE, ROT_CURSOR, showRotBadge, hideRotBadge } from '../ui/rotbadge';
import { type Spline, type SNode, svgSplines } from './splines';
import { parseSvg, viewBoxOf, parseTransform, shapeToD, SAMPLE_SVG } from './svgdoc';
import type { GNode } from './graph';

export const SVG_EDITABLE = new Set(['svg', 'splsvg']);
export interface SvgHost { el: HTMLElement; nav: () => Nav2D; node: () => GNode | null; begin: () => void; apply: () => void; code: (n: GNode) => void }
/** The node's SVG document text (an older SVG to Spline node only had path data: wrapped into a document). */
export function svgOf(n: { type: string; p: Record<string, any> }): string {
  if (n.p.svg) return n.p.svg;
  if (n.type === 'splsvg' && n.p.d) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><path d="${n.p.d}" fill="none" stroke="#ffffff" stroke-width="2"/></svg>`;
  return SAMPLE_SVG;
}
const NS = 'http://www.w3.org/2000/svg';
type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const inv = (m: M): M => { const d = m[0] * m[3] - m[1] * m[2] || 1e-12; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };
const ap = (m: M, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const I: M = [1, 0, 0, 1, 0, 0];
const T = (x: number, y: number): M => [1, 0, 0, 1, x, y];
const R = (a: number): M => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
const Sc = (x: number, y: number): M => [x, 0, 0, y, 0, 0];
const fmt = (v: number) => +v.toFixed(3);
const mStr = (m: M) => `matrix(${m.map(fmt).join(',')})`;
const isLayer = (e: Element) => e.tagName.toLowerCase() === 'g' && (e.getAttribute('inkscape:groupmode') === 'layer' || e.getAttributeNS('http://www.inkscape.org/namespaces/inkscape', 'groupmode') === 'layer');
const SKIP = new Set(['defs', 'metadata', 'title', 'desc', 'style', 'script']);
const editable = (e: Element) => !SKIP.has(e.tagName.toLowerCase()) && !e.tagName.includes(':');

/** Splines (cubic nodes, local coordinates) → path data (straight pieces written as L). */
export function splinesToD(list: Spline[]): string {
  const out: string[] = [];
  for (const sp of list) {
    const N = sp.n.length; if (!N) continue; out.push(`M${fmt(sp.n[0].x)} ${fmt(sp.n[0].y)}`);
    const seg = sp.closed ? N : N - 1;
    for (let i = 0; i < seg; i++) {
      const a = sp.n[i], b = sp.n[(i + 1) % N];
      const straight = Math.hypot(a.ox - (a.x + (b.x - a.x) / 3), a.oy - (a.y + (b.y - a.y) / 3)) < 1e-3 && Math.hypot(b.ix - (b.x + (a.x - b.x) / 3), b.iy - (b.y + (a.y - b.y) / 3)) < 1e-3;
      const flat = Math.hypot(a.ox - a.x, a.oy - a.y) < 1e-6 && Math.hypot(b.ix - b.x, b.iy - b.y) < 1e-6;
      out.push(straight || flat ? `L${fmt(b.x)} ${fmt(b.y)}` : `C${fmt(a.ox)} ${fmt(a.oy)} ${fmt(b.ix)} ${fmt(b.iy)} ${fmt(b.x)} ${fmt(b.y)}`);
    }
    if (sp.closed) out.push('Z');
  }
  return out.join(' ');
}
const nodeAt = (x: number, y: number): SNode => ({ x, y, h: 1, t: 0.05, ix: x, iy: y, ox: x, oy: y });
function straightHandles(sp: Spline) {
  const N = sp.n.length; const seg = sp.closed ? N : N - 1;
  for (let i = 0; i < seg; i++) { const a = sp.n[i], b = sp.n[(i + 1) % N]; if (a.ox === a.x && a.oy === a.y) { a.ox = a.x + (b.x - a.x) / 3; a.oy = a.y + (b.y - a.y) / 3; } if (b.ix === b.x && b.iy === b.y) { b.ix = b.x + (a.x - b.x) / 3; b.iy = b.y + (a.y - b.y) / 3; } }
}
function starD(cx: number, cy: number, r: number, ang: number, n: number, ratio: number, polygon: boolean, round: number) {
  const pts: { x: number; y: number }[] = []; const k = polygon ? n : n * 2;
  for (let i = 0; i < k; i++) { const a = ang + (i * Math.PI * 2) / k; const rr = polygon || i % 2 === 0 ? r : r * ratio; pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr }); }
  if (round <= 0) return 'M' + pts.map((p) => `${fmt(p.x)} ${fmt(p.y)}`).join(' L') + 'Z';
  // rounded: Catmull-Rom style handles, scaled by `round`
  const N = pts.length; let d = `M${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  for (let i = 0; i < N; i++) { const p0 = pts[(i - 1 + N) % N], p1 = pts[i], p2 = pts[(i + 1) % N], p3 = pts[(i + 2) % N]; const kk = round / 3;
    d += ` C${fmt(p1.x + (p2.x - p0.x) * kk / 2)} ${fmt(p1.y + (p2.y - p0.y) * kk / 2)} ${fmt(p2.x - (p3.x - p1.x) * kk / 2)} ${fmt(p2.y - (p3.y - p1.y) * kk / 2)} ${fmt(p2.x)} ${fmt(p2.y)}`; }
  return d + 'Z';
}
/** Points → a smooth path (Catmull-Rom), after dropping the ones closer than `tol` to the line (Douglas–Peucker). */
function smoothD(pts: { x: number; y: number }[], tol: number) {
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1; const st: [number, number][] = [[0, pts.length - 1]];
  while (st.length) { const [a, b] = st.pop()!; let md = 0, mi = -1; const A = pts[a], B = pts[b]; const L = Math.hypot(B.x - A.x, B.y - A.y) || 1e-9;
    for (let i = a + 1; i < b; i++) { const d = Math.abs((B.x - A.x) * (A.y - pts[i].y) - (A.x - pts[i].x) * (B.y - A.y)) / L; if (d > md) { md = d; mi = i; } }
    if (md > tol && mi > 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); } }
  const P = pts.filter((_, i) => keep[i]); if (P.length < 2) return '';
  let d = `M${fmt(P[0].x)} ${fmt(P[0].y)}`;
  for (let i = 0; i < P.length - 1; i++) { const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
    d += ` C${fmt(p1.x + (p2.x - p0.x) / 6)} ${fmt(p1.y + (p2.y - p0.y) / 6)} ${fmt(p2.x - (p3.x - p1.x) / 6)} ${fmt(p2.y - (p3.y - p1.y) / 6)} ${fmt(p2.x)} ${fmt(p2.y)}`; }
  return d;
}
/** A style property, from the style attribute or the presentation attribute. */
function getSt(e: Element, k: string) { const m = (e.getAttribute('style') || '').match(new RegExp('(?:^|;)\\s*' + k + '\\s*:\\s*([^;]+)')); return (m ? m[1] : e.getAttribute(k) || '').trim(); }
function setSt(e: Element, k: string, v: string | null) {
  const parts = (e.getAttribute('style') || '').split(';').map((s) => s.trim()).filter((s) => s && !s.startsWith(k + ':') && !s.startsWith(k + ' :'));
  if (v != null) parts.push(`${k}:${v}`); if (parts.length) e.setAttribute('style', parts.join(';')); else e.removeAttribute('style');
  e.removeAttribute(k);
}
const toHex = (c: string) => { if (!c || c === 'none') return '#000000'; if (c.startsWith('#')) return c.length === 4 ? '#' + [...c.slice(1)].map((x) => x + x).join('') : c.slice(0, 7);
  const m = c.match(/\d+(\.\d+)?/g); if (m && m.length >= 3) return '#' + m.slice(0, 3).map((x) => Math.round(+x).toString(16).padStart(2, '0')).join(''); return '#000000'; };

type Tool = 'select' | 'node' | 'rect' | 'ellipse' | 'star' | 'pen' | 'pencil' | 'text';
const TOOLS: [Tool, string, string, string][] = [
  ['select', 'S', '⬉', 'Select and transform (S)'], ['node', 'N', '◇', 'Edit nodes and handles (N)'], ['rect', 'R', '▭', 'Rectangle (R)'], ['ellipse', 'E', '◯', 'Ellipse (E)'],
  ['star', '*', '☆', 'Star and polygon (*)'], ['pen', 'B', '✒', 'Pen: Bézier curves (B)'], ['pencil', 'P', '✎', 'Pencil: freehand (P)'], ['text', 'T', 'A', 'Text (T)']];

export function createSvgEditor(host: SvgHost) {
  // layers inside the 2D view: a catcher for empty clicks, the live SVG, the handles (screen space), the bars
  const catcher = h('div.se-catch') as HTMLElement;
  const live = document.createElementNS(NS, 'svg') as SVGSVGElement; live.classList.add('se-live');
  const ui = document.createElementNS(NS, 'svg') as SVGSVGElement; ui.classList.add('se-ui');
  const tools = h('div.se-tools') as HTMLElement; const bar = h('div.se-bar') as HTMLElement;
  host.el.append(catcher, live, ui, tools, bar);
  for (const x of [catcher, tools, bar]) x.addEventListener('pointerdown', (e) => { if (x !== catcher) e.stopPropagation(); });

  let node: GNode | null = null, text = '', tool: Tool = 'select';
  let root: SVGSVGElement | null = null; let rootAttrs: Record<string, string | null> = {};
  let sel: Element[] = []; let nodeSel = new Set<string>();   // node tool: "spline:index"
  let box: [number, number, number, number] = [0, 0, 100, 100];
  const opt = { rx: 0, corners: 5, ratio: 0.5, polygon: false, round: 0, fontSize: 32, font: 'sans-serif', fill: '#ffffff', stroke: '#000000', fillOn: true, strokeOn: true, width: 4 };
  let D: M = I;   // document → screen (relative to the 2D view)

  // ---------------------------------------------------------------- the document
  function load(n: GNode) {
    node = n; text = svgOf(n); sel = []; nodeSel.clear();
    const doc = parseSvg(text); live.replaceChildren();
    if (!doc) { root = null; return; }
    root = document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
    box = viewBoxOf(doc);
    rootAttrs = {}; for (const k of ['width', 'height', 'viewBox', 'preserveAspectRatio', 'style', 'x', 'y']) rootAttrs[k] = root.getAttribute(k);
    // the live copy is drawn by our own <svg>: its children move in
    live.setAttribute('viewBox', box.join(' ')); live.setAttribute('preserveAspectRatio', 'none');
    while (root.firstChild) live.appendChild(root.firstChild);
  }
  /** Write the live document back into the node (one undo step: `host.begin()` was called before the change). */
  function commit() {
    if (!node || !root) return;
    const out = root.cloneNode(false) as Element; for (const c of Array.from(live.childNodes)) if (!(c as Element).classList?.contains('se-tmp')) out.appendChild(c.cloneNode(true));
    for (const [k, v] of Object.entries(rootAttrs)) { if (v == null) out.removeAttribute(k); else out.setAttribute(k, v); }
    if (!out.getAttribute('viewBox')) out.setAttribute('viewBox', box.join(' '));
    text = new XMLSerializer().serializeToString(out); node.p.svg = text; host.apply();
  }
  const layer = (): Element => Array.from(live.children).reverse().find((c) => isLayer(c)) || live;
  /** The matrix from an element's own coordinates to the document's (its transforms and its ancestors'). */
  const ctm = (e: Element | null): M => { let m: M = I; for (let x: Element | null = e; x && x !== live; x = x.parentElement) m = mul(parseTransform(x.getAttribute('transform')), m); return m; };
  const parentM = (e: Element) => ctm((e.parentElement as Element | null) === live ? null : e.parentElement);
  const toDoc = (cx: number, cy: number) => { const r = host.el.getBoundingClientRect(); return ap(inv(D), cx - r.left, cy - r.top); };
  const scr = (x: number, y: number) => ap(D, x, y);
  /** The selection's box in document coordinates (from the browser's own bounding boxes). */
  function bbox(list = sel) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const e of list) { let b: DOMRect; try { b = (e as SVGGraphicsElement).getBBox(); } catch { continue; } const m = ctm(e);
      for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) { const p = ap(m, x, y); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); } }
    return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
  }
  /** Apply a document-space transform to an element (kept in its own transform attribute). */
  function xformEl(e: Element, m: M, base: M) { const P = parentM(e); e.setAttribute('transform', mStr(mul(mul(inv(P), mul(m, P)), base))); }
  const pickTop = (t: EventTarget | null): Element | null => {
    let e = t as Element | null; if (!e || !live.contains(e) || e === live) return null;
    while (e.parentElement && (e.parentElement as Element) !== live && !isLayer(e.parentElement)) e = e.parentElement;
    return editable(e) && !isLayer(e) ? e : null;
  };

  // ---------------------------------------------------------------- placement over the tile
  function place() {
    const r = host.el.getBoundingClientRect(); const nav = host.nav();
    const [vx, vy, vw, vh] = box; const s = 1 / Math.max(vw, vh); const ox = (1 - vw * s) / 2, oy = (1 - vh * s) / 2;
    const S = (X: number, Y: number) => { const q = fromUV(nav, r, ox + (X - vx) * s, 1 - (oy + (Y - vy) * s)); return { x: q.x - r.left, y: q.y - r.top }; };
    const p0 = S(0, 0), px = S(1, 0), py = S(0, 1); D = [px.x - p0.x, px.y - p0.y, py.x - p0.x, py.y - p0.y, p0.x, p0.y];
    const L = mul(D, T(vx, vy));
    live.style.width = vw + 'px'; live.style.height = vh + 'px'; live.style.transform = `matrix(${L.join(',')})`;
  }

  // ---------------------------------------------------------------- the bars
  const btn = (label: string, title: string, fn: () => void, cls = '') => h('button.se-b' + cls, { type: 'button', text: label, title, onclick: fn }) as HTMLButtonElement;
  function renderTools() {
    tools.replaceChildren(...TOOLS.map(([t, , g, title]) => { const b = btn(g, title, () => setTool(t), t === tool ? '.on' : ''); return b; }),
      h('div.se-sep'), btn('</>', 'Edit the SVG code', () => node && host.code(node)));
  }
  function swatch(label: string, on: boolean, color: string, setOn: (v: boolean) => void, setC: (c: string) => void) {
    const ci = h('input', { type: 'color', value: color, title: label + ' color' }) as HTMLInputElement;
    ci.addEventListener('input', () => setC(ci.value)); ci.addEventListener('change', () => setC(ci.value));
    const cb = h('input', { type: 'checkbox', checked: on, title: on ? label + ' on' : 'No ' + label.toLowerCase() }) as HTMLInputElement; cb.addEventListener('change', () => setOn(cb.checked));
    return h('label.se-sw', {}, cb, h('span', { text: label }), ci);
  }
  function styleFromSel() {
    const e = sel[0]; if (!e) return;
    const f = getSt(e, 'fill') || getComputedStyle(e).fill, s = getSt(e, 'stroke') || getComputedStyle(e).stroke;
    opt.fillOn = f !== 'none'; if (opt.fillOn) opt.fill = toHex(f); opt.strokeOn = !!s && s !== 'none'; if (opt.strokeOn) opt.stroke = toHex(s);
    const w = parseFloat(getSt(e, 'stroke-width') || getComputedStyle(e).strokeWidth); if (w > 0) opt.width = w;
  }
  const changeSel = (fn: (e: Element) => void) => { if (!sel.length) return; host.begin(); sel.forEach(fn); commit(); draw(); };
  function renderBar() {
    const op = sel[0] ? parseFloat(getSt(sel[0], 'opacity') || '1') : 1;
    const num = (label: string, v: number, min: number, max: number, step: number, set: (v: number) => void, title = '') => { const i = h('input.se-num', { type: 'number', value: String(+v.toFixed(3)), min, max, step, title }) as HTMLInputElement;
      i.addEventListener('change', () => { const x = parseFloat(i.value); if (Number.isFinite(x)) set(x); }); i.addEventListener('keydown', (e) => e.stopPropagation()); return h('label.se-nl', {}, h('span', { text: label }), i); };
    const kids: (HTMLElement | null)[] = [
      swatch('Fill', opt.fillOn, opt.fill, (v) => { opt.fillOn = v; changeSel((e) => setSt(e, 'fill', v ? opt.fill : 'none')); renderBar(); }, (c) => { opt.fill = c; opt.fillOn = true; changeSel((e) => setSt(e, 'fill', c)); }),
      swatch('Stroke', opt.strokeOn, opt.stroke, (v) => { opt.strokeOn = v; changeSel((e) => setSt(e, 'stroke', v ? opt.stroke : 'none')); renderBar(); }, (c) => { opt.stroke = c; opt.strokeOn = true; changeSel((e) => setSt(e, 'stroke', c)); }),
      num('W', opt.width, 0, 1000, 0.5, (v) => { opt.width = v; changeSel((e) => setSt(e, 'stroke-width', String(v))); }, 'Stroke width'),
      num('Opacity', op * 100, 0, 100, 5, (v) => changeSel((e) => setSt(e, 'opacity', String(Math.max(0, Math.min(1, v / 100))))), 'Opacity %'),
    ];
    if (tool === 'rect') kids.push(num('Rounded', opt.rx, 0, 500, 1, (v) => { opt.rx = v; changeSel((e) => { if (e.tagName === 'rect') { e.setAttribute('rx', String(v)); e.setAttribute('ry', String(v)); } }); }));
    if (tool === 'star') { kids.push(num('Corners', opt.corners, 3, 64, 1, (v) => (opt.corners = Math.round(v))), num('Spoke', opt.ratio, 0.05, 1, 0.05, (v) => (opt.ratio = v), 'Inner radius / outer radius'), num('Rounded', opt.round, 0, 1, 0.1, (v) => (opt.round = v)));
      const pc = h('input', { type: 'checkbox', checked: opt.polygon }) as HTMLInputElement; pc.addEventListener('change', () => (opt.polygon = pc.checked)); kids.push(h('label.se-nl', {}, pc, h('span', { text: 'Polygon' }))); }
    if (tool === 'text') { kids.push(num('Size', opt.fontSize, 2, 1000, 1, (v) => { opt.fontSize = v; changeSel((e) => { if (e.tagName === 'text') setSt(e, 'font-size', v + 'px'); }); }));
      const fs = h('select.se-sel', {}, ...['sans-serif', 'serif', 'monospace', 'Arial', 'Arial Black', 'Georgia', 'Impact', 'Times New Roman', 'Courier New', 'Verdana', 'Segoe UI', 'cursive'].map((f) => h('option', { value: f, text: f, selected: f === opt.font }))) as HTMLSelectElement;
      fs.addEventListener('change', () => { opt.font = fs.value; changeSel((e) => { if (e.tagName === 'text') setSt(e, 'font-family', fs.value); }); }); kids.push(fs); }
    kids.push(h('span.se-gap'),
      btn('⤒', 'Raise to top (Home)', () => order('top')), btn('↑', 'Raise (Page Up)', () => order('up')), btn('↓', 'Lower (Page Down)', () => order('down')), btn('⤓', 'Lower to bottom (End)', () => order('bottom')),
      btn('⇆', 'Flip horizontally (H)', () => flip(true)), btn('⇅', 'Flip vertically (V)', () => flip(false)), btn('⧉', 'Duplicate (Ctrl+D)', duplicate), btn('⌁', 'Object to path (Shift+Ctrl+C)', toPath), btn('✕', 'Delete (Delete)', del));
    bar.replaceChildren(...(kids.filter(Boolean) as HTMLElement[]), h('span.se-info', { text: sel.length ? `${sel.length} selected · ${sel[0].tagName}` : tool === 'pen' ? 'Click: corner · drag: curve · click the first point: close · Enter: finish' : tool === 'node' ? 'Drag nodes and handles · double-click a curve: add · Delete: remove' : '' }));
  }
  function setTool(t: Tool) { finishPen(false); tool = t; if (t !== 'select' && t !== 'node') { /* keep the selection for styling */ } nodeSel.clear(); renderTools(); renderBar(); draw(); host.el.dataset.seTool = t; }

  // ---------------------------------------------------------------- actions
  function order(k: 'top' | 'up' | 'down' | 'bottom') { if (!sel.length) return; host.begin(); for (const e of k === 'down' || k === 'top' ? sel : [...sel].reverse()) { const p = e.parentElement!;
    if (k === 'top') p.appendChild(e); else if (k === 'bottom') p.insertBefore(e, p.firstElementChild); else if (k === 'up') { let n = e.nextElementSibling; while (n && !editable(n)) n = n.nextElementSibling; if (n) p.insertBefore(n, e); } else { let n = e.previousElementSibling; while (n && !editable(n)) n = n.previousElementSibling; if (n) p.insertBefore(e, n); } }
    commit(); draw(); }
  function flip(hz: boolean) { const b = bbox(); if (!b) return; const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; changeSel((e) => xformEl(e, mul(T(cx, cy), mul(Sc(hz ? -1 : 1, hz ? 1 : -1), T(-cx, -cy))), parseTransform(e.getAttribute('transform')))); }
  function duplicate() { if (!sel.length) return; host.begin(); sel = sel.map((e) => { const c = e.cloneNode(true) as Element; c.removeAttribute('id'); e.after(c); xformEl(c, T(box[2] * 0.02, box[3] * 0.02), parseTransform(c.getAttribute('transform'))); return c; }); commit(); draw(); }
  function del() { if (!sel.length) return; host.begin(); sel.forEach((e) => e.remove()); sel = []; commit(); draw(); }
  /** Shapes and text-free elements become paths (their transform baked into the path data). */
  function toPath(list = sel) {
    let changed = false; const out: Element[] = [];
    for (const e of list) { const tag = e.tagName.toLowerCase(); if (tag === 'path' || tag === 'g' || tag === 'text') { out.push(e); continue; } const d = shapeToD(e); if (!d) { out.push(e); continue; }
      if (!changed) host.begin(); changed = true; const p = document.createElementNS(NS, 'path');
      for (const a of Array.from(e.attributes)) if (!['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'points'].includes(a.name)) p.setAttribute(a.name, a.value);
      p.setAttribute('d', d); e.replaceWith(p); out.push(p); }
    if (changed) { sel = out; commit(); }
    return out;
  }

  // ---------------------------------------------------------------- handles
  const S = (tag: string, a: Record<string, any>) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); return e; };
  let pathEdit: { el: Element; sps: Spline[]; m: M } | null = null;
  function draw() {
    const n = host.node();
    const on = !!n; for (const x of [catcher, live, ui, tools, bar] as HTMLElement[] | any[]) (x as HTMLElement).style.display = on ? '' : 'none';
    host.el.classList.toggle('se-on', on);
    if (!n) { node = null; return; }
    if (n !== node || svgOf(n) !== text) { load(n); renderTools(); renderBar(); }
    place(); ui.replaceChildren();
    if (!root) { ui.append(Object.assign(S('text', { x: 20, y: 60, class: 'se-err' }), { textContent: 'This SVG can’t be read: open </> to fix it' })); return; }
    // the document's page
    const pg = [scr(box[0], box[1]), scr(box[0] + box[2], box[1]), scr(box[0] + box[2], box[1] + box[3]), scr(box[0], box[1] + box[3])];
    ui.append(S('polygon', { class: 'se-page', points: pg.map((p) => p.x + ',' + p.y).join(' ') }));
    if (tool === 'node') return drawNodes();
    if (!sel.length || tool !== 'select') { for (const e of sel) outline(e); return; }
    for (const e of sel) outline(e);
    const b = bbox(); if (!b) return;
    const c = [scr(b.x0, b.y0), scr(b.x1, b.y0), scr(b.x1, b.y1), scr(b.x0, b.y1)];
    ui.append(S('polygon', { class: 'se-box', points: c.map((p) => p.x + ',' + p.y).join(' ') }));
    c.forEach((p, i) => { const z = S('circle', { class: 'se-rot', cx: p.x, cy: p.y, r: ROT_ZONE, 'data-h': 'r' + i }); (z as SVGElement).style.cursor = ROT_CURSOR; ui.append(z); });
    const sides = [0, 1, 2, 3].map((i) => ({ x: (c[i].x + c[(i + 1) % 4].x) / 2, y: (c[i].y + c[(i + 1) % 4].y) / 2 }));
    sides.forEach((p, i) => ui.append(S('rect', { class: 'se-h side', x: p.x - 4, y: p.y - 4, width: 8, height: 8, 'data-h': 's' + i })));
    c.forEach((p, i) => ui.append(S('rect', { class: 'se-h', x: p.x - 5, y: p.y - 5, width: 10, height: 10, 'data-h': 'c' + i })));
  }
  function outline(e: Element) { let b: DOMRect; try { b = (e as SVGGraphicsElement).getBBox(); } catch { return; } const m = mul(D, ctm(e));
    const c = [ap(m, b.x, b.y), ap(m, b.x + b.width, b.y), ap(m, b.x + b.width, b.y + b.height), ap(m, b.x, b.y + b.height)]; ui.append(S('polygon', { class: 'se-sel', points: c.map((p) => p.x + ',' + p.y).join(' ') })); }
  function drawNodes() {
    const e = sel.find((x) => x.tagName === 'path'); if (!e) { pathEdit = null; return; }
    const sps = svgSplines(e.getAttribute('d') || '', { fit: false, margin: 0, flipY: false }); const m = mul(D, ctm(e)); pathEdit = { el: e, sps, m };
    sps.forEach((sp, si) => {
      // the curve itself (for double-click insert)
      let dd = ''; const N = sp.n.length; const seg = sp.closed ? N : N - 1; const p0 = ap(m, sp.n[0].x, sp.n[0].y); dd = `M${p0.x} ${p0.y}`;
      for (let i = 0; i < seg; i++) { const a = sp.n[i], b = sp.n[(i + 1) % N]; const c1 = ap(m, a.ox, a.oy), c2 = ap(m, b.ix, b.iy), q = ap(m, b.x, b.y); dd += ` C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}`; }
      ui.append(S('path', { class: 'se-curve', d: dd, 'data-curve': si }));
      sp.n.forEach((a, i) => {
        const k = si + ':' + i; const p = ap(m, a.x, a.y);
        if (nodeSel.has(k)) for (const [hx, hy, w] of [[a.ix, a.iy, 'i'], [a.ox, a.oy, 'o']] as const) { const q = ap(m, hx, hy); if (Math.hypot(q.x - p.x, q.y - p.y) < 0.5) continue; ui.append(S('line', { class: 'se-hl', x1: p.x, y1: p.y, x2: q.x, y2: q.y }), S('circle', { class: 'se-hd', cx: q.x, cy: q.y, r: 4, 'data-hd': k + ':' + w })); }
        ui.append(S('rect', { class: 'se-node' + (nodeSel.has(k) ? ' on' : ''), x: p.x - 4.5, y: p.y - 4.5, width: 9, height: 9, transform: `rotate(45 ${p.x} ${p.y})`, 'data-nd': k }));
      });
    });
  }
  const writePath = () => { if (!pathEdit) return; pathEdit.el.setAttribute('d', splinesToD(pathEdit.sps)); };

  // ---------------------------------------------------------------- pointer: drags in screen space, mapped to the document
  function drag(e: PointerEvent, move: (dx: number, dy: number, ev: PointerEvent, q: { x: number; y: number }) => void, end?: (moved: boolean) => void) {
    const t = e.currentTarget as Element || host.el; try { (t as any).setPointerCapture?.(e.pointerId); } catch { /* */ }
    const q0 = toDoc(e.clientX, e.clientY); let moved = false;
    const mv = (ev: PointerEvent) => { const q = toDoc(ev.clientX, ev.clientY); if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return; moved = true; move(q.x - q0.x, q.y - q0.y, ev, q); };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); end?.(moved); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  }
  ui.addEventListener('pointerdown', (e) => {
    const t = e.target as Element; if (e.button !== 0) return;
    const hh = t.getAttribute('data-h'), nd = t.getAttribute('data-nd'), hd = t.getAttribute('data-hd'), cv = t.getAttribute('data-curve');
    if (hh) { e.preventDefault(); e.stopPropagation(); return boxDrag(e, hh); }
    if (nd && pathEdit) { e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) { nodeSel.has(nd) ? nodeSel.delete(nd) : nodeSel.add(nd); draw(); return; }
      if (!nodeSel.has(nd)) { nodeSel = new Set([nd]); draw(); }
      const P = pathEdit; const keys = [...nodeSel]; const start = keys.map((k) => { const [si, i] = k.split(':').map(Number); return { ...P.sps[si].n[i] }; }); host.begin();
      const lm = inv(ctm(P.el));
      drag(e, (dx, dy) => { const d0 = ap(lm, 0, 0), d1 = ap(lm, dx, dy); const lx = d1.x - d0.x, ly = d1.y - d0.y;
        keys.forEach((k, j) => { const [si, i] = k.split(':').map(Number); const a = P.sps[si].n[i], s0 = start[j]; Object.assign(a, { x: s0.x + lx, y: s0.y + ly, ix: s0.ix + lx, iy: s0.iy + ly, ox: s0.ox + lx, oy: s0.oy + ly }); });
        writePath(); draw(); }, (moved) => { if (moved) commit(); });
      return; }
    if (hd && pathEdit) { e.preventDefault(); e.stopPropagation(); const [si, i, w] = hd.split(':'); const P = pathEdit; const a = P.sps[+si].n[+i]; host.begin(); const lm = inv(ctm(P.el));
      drag(e, (_dx, _dy, ev, q) => { const l = ap(lm, q.x, q.y); if (w === 'i') { a.ix = l.x; a.iy = l.y; if (!ev.altKey) { const L = Math.hypot(a.ox - a.x, a.oy - a.y), d = Math.hypot(l.x - a.x, l.y - a.y) || 1; a.ox = a.x - (l.x - a.x) / d * L; a.oy = a.y - (l.y - a.y) / d * L; } }
        else { a.ox = l.x; a.oy = l.y; if (!ev.altKey) { const L = Math.hypot(a.ix - a.x, a.iy - a.y), d = Math.hypot(l.x - a.x, l.y - a.y) || 1; a.ix = a.x - (l.x - a.x) / d * L; a.iy = a.y - (l.y - a.y) / d * L; } }
        writePath(); draw(); }, (m) => { if (m) commit(); });
      return; }
    if (cv != null) { e.stopPropagation(); }
  });
  ui.addEventListener('dblclick', (e) => {
    const cv = (e.target as Element).getAttribute('data-curve'); if (cv == null || !pathEdit) return;
    // insert a node on the nearest place of that subpath
    const P = pathEdit; const sp = P.sps[+cv]; const r = host.el.getBoundingClientRect(); const mx = e.clientX - r.left, my = e.clientY - r.top;
    const N = sp.n.length; const seg = sp.closed ? N : N - 1; let best = { d: Infinity, i: 0, t: 0 };
    for (let i = 0; i < seg; i++) { const a = sp.n[i], b = sp.n[(i + 1) % N]; for (let k = 1; k < 40; k++) { const t = k / 40, u = 1 - t;
      const x = u * u * u * a.x + 3 * u * u * t * a.ox + 3 * u * t * t * b.ix + t * t * t * b.x, y = u * u * u * a.y + 3 * u * u * t * a.oy + 3 * u * t * t * b.iy + t * t * t * b.y; const p = ap(P.m, x, y); const d = Math.hypot(p.x - mx, p.y - my); if (d < best.d) best = { d, i, t }; } }
    host.begin(); const a = sp.n[best.i], b = sp.n[(best.i + 1) % N]; const t = best.t; const L = (p: number, q: number) => p + (q - p) * t;
    const p01x = L(a.x, a.ox), p01y = L(a.y, a.oy), p12x = L(a.ox, b.ix), p12y = L(a.oy, b.iy), p23x = L(b.ix, b.x), p23y = L(b.iy, b.y);
    const q0x = p01x + (p12x - p01x) * t, q0y = p01y + (p12y - p01y) * t, q1x = p12x + (p23x - p12x) * t, q1y = p12y + (p23y - p12y) * t; const mxx = q0x + (q1x - q0x) * t, myy = q0y + (q1y - q0y) * t;
    a.ox = p01x; a.oy = p01y; b.ix = p23x; b.iy = p23y; sp.n.splice(best.i + 1, 0, { x: mxx, y: myy, h: 1, t: 0.05, ix: q0x, iy: q0y, ox: q1x, oy: q1y });
    nodeSel = new Set([cv + ':' + (best.i + 1)]); writePath(); commit(); draw();
  });
  function boxDrag(e: PointerEvent, hh: string) {
    const b = bbox(); if (!b) return; host.begin(); const base = sel.map((x) => parseTransform(x.getAttribute('transform')));
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; const corners = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
    const c0 = scr(cx, cy); const r = host.el.getBoundingClientRect(); const a0 = Math.atan2(e.clientY - r.top - c0.y, e.clientX - r.left - c0.x);
    drag(e, (_dx, _dy, ev, q) => {
      let m: M;
      if (hh[0] === 'r') { let a = Math.atan2(ev.clientY - r.top - c0.y, ev.clientX - r.left - c0.x) - a0; const det = D[0] * D[3] - D[1] * D[2]; if (det < 0) a = -a; let deg = (a * 180) / Math.PI; if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
        m = mul(T(cx, cy), mul(R((deg * Math.PI) / 180), T(-cx, -cy))); showRotBadge(ev.clientX, ev.clientY, deg); }
      else {
        const i = +hh[1]; const side = hh[0] === 's';
        // the opposite corner / side stays put
        let ax: number, ay: number, sx = 1, sy = 1;
        if (!side) { const o = corners[(i + 2) % 4]; ax = o[0]; ay = o[1]; const c = corners[i]; sx = (q.x - ax) / ((c[0] - ax) || 1e-9); sy = (q.y - ay) / ((c[1] - ay) || 1e-9); if (ev.shiftKey) { const k = Math.max(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx) * k; sy = Math.sign(sy) * k; } }
        else { const vert = i === 0 || i === 2; if (vert) { ay = i === 0 ? b.y1 : b.y0; ax = cx; sy = (q.y - ay) / (((i === 0 ? b.y0 : b.y1) - ay) || 1e-9); } else { ax = i === 1 ? b.x0 : b.x1; ay = cy; sx = (q.x - ax) / (((i === 1 ? b.x1 : b.x0) - ax) || 1e-9); } }
        m = mul(T(ax, ay), mul(Sc(sx || 1e-3, sy || 1e-3), T(-ax, -ay)));
      }
      sel.forEach((x, k) => xformEl(x, m, base[k])); draw();
    }, (moved) => { hideRotBadge(); if (moved) commit(); });
  }
  // the live drawing and the catcher: selection, moves and the drawing tools
  let pen: { el: SVGPathElement; sp: Spline; drag: boolean } | null = null;
  function finishPen(keep = true) {
    if (!pen) return; const p = pen; pen = null; p.el.classList.remove('se-tmp');
    if (!keep || p.sp.n.length < 2) { p.el.remove(); draw(); return; }
    straightHandles(p.sp); p.el.setAttribute('d', splinesToD([p.sp])); sel = [p.el]; commit(); draw(); renderBar();
  }
  const style = (e: Element) => { setSt(e, 'fill', opt.fillOn ? opt.fill : 'none'); setSt(e, 'stroke', opt.strokeOn ? opt.stroke : 'none'); setSt(e, 'stroke-width', String(opt.width)); };
  const addEl = (tag: string, a: Record<string, any>) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); const L = layer(); L.appendChild(e); return e; };
  const local = (q: { x: number; y: number }) => ap(inv(ctm(layer() === live ? null : layer())), q.x, q.y);
  function down(e: PointerEvent) {
    if (e.button !== 0 || e.altKey || !root) return;   // other buttons pan / zoom the view as before
    e.preventDefault(); e.stopPropagation();
    const q = toDoc(e.clientX, e.clientY); const hit = pickTop(e.target);
    if (tool === 'select' || tool === 'node') {
      if (tool === 'node' && hit && (hit.tagName !== 'path') && hit.tagName !== 'g' && hit.tagName !== 'text') { sel = toPath([hit]); nodeSel.clear(); draw(); renderBar(); return; }
      if (hit) {
        if (e.shiftKey) sel = sel.includes(hit) ? sel.filter((x) => x !== hit) : [...sel, hit]; else if (!sel.includes(hit)) sel = [hit];
        nodeSel.clear(); styleFromSel(); renderBar(); draw();
        if (tool === 'select') { const base = sel.map((x) => parseTransform(x.getAttribute('transform'))); let began = false;
          drag(e, (dx, dy, ev) => { if (!began) { host.begin(); began = true; } let mx = dx, my = dy; if (ev.ctrlKey) { if (Math.abs(dx) > Math.abs(dy)) my = 0; else mx = 0; } sel.forEach((x, k) => xformEl(x, T(mx, my), base[k])); draw(); }, (m) => { if (m) commit(); }); }
        return;
      }
      // empty: rubber band
      const r0 = host.el.getBoundingClientRect(); const band = S('rect', { class: 'se-band' }); ui.append(band); const s0 = { x: e.clientX - r0.left, y: e.clientY - r0.top };
      drag(e, (_dx, _dy, ev) => { const x = ev.clientX - r0.left, y = ev.clientY - r0.top; band.setAttribute('x', String(Math.min(x, s0.x))); band.setAttribute('y', String(Math.min(y, s0.y))); band.setAttribute('width', String(Math.abs(x - s0.x))); band.setAttribute('height', String(Math.abs(y - s0.y))); },
        (moved) => { const bb = band.getBoundingClientRect(); band.remove();
          if (!moved) { sel = []; nodeSel.clear(); renderBar(); draw(); return; }
          const items = Array.from(live.querySelectorAll('*')).filter((x) => editable(x) && !isLayer(x) && ((x.parentElement as Element | null) === live || isLayer(x.parentElement!)));
          const inside = items.filter((x) => { const r = x.getBoundingClientRect(); return r.width + r.height > 0 && r.left >= bb.left && r.right <= bb.right && r.top >= bb.top && r.bottom <= bb.bottom; });
          sel = e.shiftKey ? [...new Set([...sel, ...inside])] : inside; styleFromSel(); renderBar(); draw(); });
      return;
    }
    if (tool === 'rect' || tool === 'ellipse' || tool === 'star') {
      host.begin(); const l0 = local(q);
      const el = tool === 'rect' ? addEl('rect', { x: l0.x, y: l0.y, width: 0, height: 0, rx: opt.rx || 0, ry: opt.rx || 0 }) : tool === 'ellipse' ? addEl('ellipse', { cx: l0.x, cy: l0.y, rx: 0, ry: 0 }) : addEl('path', { d: '' });
      style(el);
      drag(e, (_dx, _dy, ev, qq) => { const l = local(qq); let w = l.x - l0.x, hh = l.y - l0.y;
        if (ev.ctrlKey && tool !== 'star') { const k = Math.max(Math.abs(w), Math.abs(hh)); w = Math.sign(w || 1) * k; hh = Math.sign(hh || 1) * k; }
        if (tool === 'rect') { el.setAttribute('x', String(fmt(Math.min(l0.x, l0.x + w)))); el.setAttribute('y', String(fmt(Math.min(l0.y, l0.y + hh)))); el.setAttribute('width', String(fmt(Math.abs(w)))); el.setAttribute('height', String(fmt(Math.abs(hh)))); }
        else if (tool === 'ellipse') { el.setAttribute('cx', String(fmt(l0.x + w / 2))); el.setAttribute('cy', String(fmt(l0.y + hh / 2))); el.setAttribute('rx', String(fmt(Math.abs(w) / 2))); el.setAttribute('ry', String(fmt(Math.abs(hh) / 2))); }
        else { let a = Math.atan2(hh, w); if (ev.ctrlKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12); el.setAttribute('d', starD(l0.x, l0.y, Math.hypot(w, hh), a, opt.corners, opt.ratio, opt.polygon, opt.round)); }
        draw(); }, (moved) => { if (!moved) { el.remove(); draw(); return; } sel = [el]; commit(); draw(); renderBar(); });
      return;
    }
    if (tool === 'pencil') {
      host.begin(); const pts = [local(q)]; const el = addEl('path', { d: '' }) as SVGPathElement; style(el); if (!opt.strokeOn) setSt(el, 'stroke', opt.fill); setSt(el, 'fill', 'none');
      const tol = 1.5 / Math.hypot(D[0], D[1]);
      drag(e, (_dx, _dy, _ev, qq) => { pts.push(local(qq)); el.setAttribute('d', 'M' + pts.map((p) => `${fmt(p.x)} ${fmt(p.y)}`).join(' L')); },
        (moved) => { if (!moved || pts.length < 2) { el.remove(); draw(); return; } el.setAttribute('d', smoothD(pts, tol)); sel = [el]; commit(); draw(); renderBar(); });
      return;
    }
    if (tool === 'pen') {
      const l = local(q);
      if (!pen) { host.begin(); const el = addEl('path', { d: '' }) as SVGPathElement; el.classList.add('se-tmp'); style(el); pen = { el, sp: { closed: false, n: [] }, drag: false }; }
      const P = pen; const f = P.sp.n[0];
      if (f && P.sp.n.length > 2) { const fs = scr(...(Object.values(ap(ctm(layer() === live ? null : layer()), f.x, f.y)) as [number, number])); const r = host.el.getBoundingClientRect(); if (Math.hypot(fs.x - (e.clientX - r.left), fs.y - (e.clientY - r.top)) < 8) { P.sp.closed = true; finishPen(); return; } }
      const a = nodeAt(l.x, l.y); P.sp.n.push(a);
      const upd = () => { const tmp: Spline = { closed: false, n: P.sp.n.map((x) => ({ ...x })) }; straightHandles(tmp); P.el.setAttribute('d', splinesToD([tmp])); draw(); };
      upd();
      drag(e, (_dx, _dy, _ev, qq) => { const k = local(qq); a.ox = k.x; a.oy = k.y; a.ix = 2 * a.x - k.x; a.iy = 2 * a.y - k.y; upd(); });
      return;
    }
    if (tool === 'text') {
      const t0 = sel.find((x) => x.tagName === 'text' && x === hit);
      const r = host.el.getBoundingClientRect(); const inp = h('input.se-text', { type: 'text', value: t0 ? t0.textContent || '' : '', placeholder: 'Type, Enter to place' }) as HTMLInputElement;
      inp.style.left = e.clientX - r.left + 'px'; inp.style.top = e.clientY - r.top - 14 + 'px'; host.el.append(inp); setTimeout(() => inp.focus(), 0);
      const l = local(q); let done = false;
      const fin = (ok: boolean) => { if (done) return; done = true; const v = inp.value; inp.remove(); if (!ok || !v.trim()) return; host.begin();
        const el = t0 || addEl('text', { x: fmt(l.x), y: fmt(l.y) }); if (!t0) { setSt(el, 'font-size', opt.fontSize + 'px'); setSt(el, 'font-family', opt.font); setSt(el, 'fill', opt.fillOn ? opt.fill : '#ffffff'); if (opt.strokeOn && opt.width) { setSt(el, 'stroke', opt.stroke); setSt(el, 'stroke-width', String(Math.min(opt.width, opt.fontSize / 10))); } }
        el.textContent = v; sel = [el]; commit(); draw(); renderBar(); };
      inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') fin(true); if (ev.key === 'Escape') fin(false); }); inp.addEventListener('blur', () => fin(true));
    }
  }
  catcher.addEventListener('pointerdown', down); live.addEventListener('pointerdown', down);
  live.addEventListener('dblclick', (e) => { if (tool === 'pen') { finishPen(); return; } const hit = pickTop(e.target); if (tool === 'select' && hit) { if (hit.tagName === 'text') { setTool('text'); } else { setTool('node'); sel = toPath([hit]); draw(); } } });
  catcher.addEventListener('dblclick', () => { if (tool === 'pen') finishPen(); });
  window.addEventListener('keydown', (e) => {
    if (!node || !host.node() || !document.querySelector('.ml-2d:hover') || (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')) return;
    const k = e.key; let used = true;
    if (e.ctrlKey || e.metaKey) { if (k === 'd' || k === 'D') duplicate(); else if (k === 'a' || k === 'A') { sel = Array.from(layer().children).filter((x) => editable(x) && !isLayer(x)); draw(); renderBar(); } else if ((k === 'c' || k === 'C') && e.shiftKey) toPath(); else used = false; }
    else if (k === 'Delete' || k === 'Backspace') { if (tool === 'node' && pathEdit && nodeSel.size) { host.begin(); const byS = new Map<number, number[]>(); for (const s of nodeSel) { const [si, i] = s.split(':').map(Number); (byS.get(si) || byS.set(si, []).get(si)!).push(i); }
        for (const [si, is] of byS) { const sp = pathEdit.sps[si]; is.sort((a, b) => b - a).forEach((i) => sp.n.splice(i, 1)); } pathEdit.sps = pathEdit.sps.filter((s) => s.n.length > 1); nodeSel.clear(); writePath(); commit(); draw(); } else del(); }
    else if (k === 'Enter' && pen) finishPen();
    else if (k === 'Escape') { if (pen) finishPen(false); else { sel = []; nodeSel.clear(); draw(); renderBar(); } }
    else if (k === 'PageUp') order('up'); else if (k === 'PageDown') order('down'); else if (k === 'Home') order('top'); else if (k === 'End') order('bottom');
    else if (k === 'h' || k === 'H') flip(true); else if (k === 'v' || k === 'V') flip(false);
    else { const t = TOOLS.find(([, key]) => key.toLowerCase() === k.toLowerCase()); if (t) setTool(t[0]); else used = false; }
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  host.el.dataset.seTool = tool;
  return { draw, get tool() { return tool; }, setTool, select: (els: Element[]) => { sel = els; draw(); renderBar(); }, live: () => live, commit };
}
