// The SVG editor: a floating window (like the code window) for the SVG and SVG to Spline nodes, with Inkscape and
// Illustrator style tools. Its own view (wheel zoom, middle / Space drag pan), its own undo; Apply writes the drawing
// into the node (one undo step in the graph), Done applies and closes, Cancel drops the changes.
//   Tools: S select, N nodes (with live corners), R rectangle, E ellipse, * star / polygon, I spiral, B pen (Bézier),
//   P pencil, C calligraphy, T text, A spray, D dropper, M shape builder.
//   Panels: Fill and stroke (flat / linear / radial, dashes, caps, joins, opacity, blur, blend), Corners, Path
//   (booleans, division, combine, outline stroke, offset, simplify, roughen…), Align and distribute, Repeat (radial,
//   grid, mirror, wrap copies for seamless tiles, jitter), Objects (show / lock / rename / order).
import { h } from '../util';
import { ROT_ZONE, ROT_CURSOR, showRotBadge, hideRotBadge } from '../ui/rotbadge';
import { bgSwatches, BG2D_LIST } from '../ui/bg2d';
import type { Bg2D } from '../core/state';
import { codeWindow } from '../ui/codewin';
import { type Spline, type SNode, svgSplines } from './splines';
import { parseSvg, viewBoxOf, parseTransform, shapeToD, SAMPLE_SVG, prettySvg } from './svgdoc';
import { type MPoly, type Ring, type Poly, elementSplines, splinePts, fillArea, polysToD, union, inter, diff, xor, planarRegions, inPoly, strokeArea, dashes, offsetArea, simplifyPts, smoothPathD, roughPts, roundCorners, cornerInfo, maxRadius, mpArea } from './svgops';

export const SVG_EDITABLE = new Set(['svg', 'splsvg']);
/** The node's SVG document text (an older SVG to Spline node only had path data: wrapped into a document). */
export function svgOf(n: { type: string; p: Record<string, any> }): string {
  if (n.p.svg) return n.p.svg;
  if (n.type === 'splsvg' && n.p.d) return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><path d="${n.p.d}" fill="none" stroke="#ffffff" stroke-width="2"/></svg>`;
  return SAMPLE_SVG;
}
const NS = 'http://www.w3.org/2000/svg';
type M = [number, number, number, number, number, number];
type P2 = { x: number; y: number };
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const inv = (m: M): M => { const d = m[0] * m[3] - m[1] * m[2] || 1e-12; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };
const ap = (m: M, x: number, y: number): P2 => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const I: M = [1, 0, 0, 1, 0, 0];
const T = (x: number, y: number): M => [1, 0, 0, 1, x, y];
const R = (a: number): M => [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0];
const Sc = (x: number, y: number): M => [x, 0, 0, y, 0, 0];
const about = (cx: number, cy: number, m: M) => mul(T(cx, cy), mul(m, T(-cx, -cy)));
const fmt = (v: number) => +v.toFixed(3);
const mStr = (m: M) => `matrix(${m.map(fmt).join(',')})`;
const det = (m: M) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
const isLayer = (e: Element) => e.tagName.toLowerCase() === 'g' && (e.getAttribute('inkscape:groupmode') === 'layer' || e.getAttributeNS('http://www.inkscape.org/namespaces/inkscape', 'groupmode') === 'layer');
const SKIP = new Set(['defs', 'metadata', 'title', 'desc', 'style', 'script', 'lineargradient', 'radialgradient', 'filter', 'clippath', 'mask', 'pattern', 'symbol', 'marker']);
const editable = (e: Element) => !SKIP.has(e.tagName.toLowerCase()) && !e.tagName.includes(':') && !e.classList.contains('sve-tmp');
const locked = (e: Element) => { for (let x: Element | null = e; x && x.tagName.toLowerCase() !== 'svg'; x = x.parentElement) if (x.hasAttribute('data-sp-lock')) return true; return false; };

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
const mapSpl = (sps: Spline[], m: M): Spline[] => sps.map((s) => ({ closed: s.closed, n: s.n.map((a) => { const p = ap(m, a.x, a.y), i = ap(m, a.ix, a.iy), o = ap(m, a.ox, a.oy); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) }));
function starPts(cx: number, cy: number, r: number, ang: number, n: number, ratio: number, polygon: boolean, rnd: number, seed: number) {
  let s = seed; const rand = () => ((s = (s * 9301 + 49297) % 233280) / 233280 - 0.5) * 2;
  const pts: [number, number][] = []; const k = polygon ? n : n * 2;
  for (let i = 0; i < k; i++) { const a = ang + (i * Math.PI * 2) / k + rand() * rnd * 0.3; const rr = (polygon || i % 2 === 0 ? r : r * ratio) * (1 + rand() * rnd * 0.4); pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
  return pts;
}
function starD(cx: number, cy: number, r: number, ang: number, o: { corners: number; ratio: number; polygon: boolean; round: number; rnd: number; seed: number }) {
  const pts = starPts(cx, cy, r, ang, o.corners, o.ratio, o.polygon, o.rnd, o.seed);
  if (o.round <= 0) return 'M' + pts.map((p) => `${fmt(p[0])} ${fmt(p[1])}`).join(' L') + 'Z';
  const N = pts.length; let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 0; i < N; i++) { const p0 = pts[(i - 1 + N) % N], p1 = pts[i], p2 = pts[(i + 1) % N], p3 = pts[(i + 2) % N]; const kk = o.round / 3;
    d += ` C${fmt(p1[0] + ((p2[0] - p0[0]) * kk) / 2)} ${fmt(p1[1] + ((p2[1] - p0[1]) * kk) / 2)} ${fmt(p2[0] - ((p3[0] - p1[0]) * kk) / 2)} ${fmt(p2[1] - ((p3[1] - p1[1]) * kk) / 2)} ${fmt(p2[0])} ${fmt(p2[1])}`; }
  return d + 'Z';
}
function spiralD(cx: number, cy: number, r: number, ang: number, turns: number, div: number, inner: number) {
  const pts: Ring = []; const K = Math.max(12, Math.round(turns * 48));
  for (let i = 0; i <= K; i++) { const t = i / K; const rr = r * (inner + (1 - inner) * Math.pow(t, div)); const a = ang + t * turns * Math.PI * 2; pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]); }
  return smoothPathD(pts, false, 3);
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
const STYLE_KEYS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'mix-blend-mode', 'filter'];
const copyStyle = (from: Element, to: Element) => { for (const a of ['style', 'class', ...STYLE_KEYS]) { const v = from.getAttribute(a); if (v != null) to.setAttribute(a, v); } };

// ---------------------------------------------------------------- tools
type Tool = 'select' | 'node' | 'rect' | 'ellipse' | 'star' | 'spiral' | 'pen' | 'pencil' | 'calli' | 'text' | 'spray' | 'dropper' | 'builder';
const ICON: Record<Tool, string> = {
  select: 'M5 2l11 9-5 1 3 6-2 1-3-6-4 4z', node: 'M3 16C6 4 14 4 17 16M2 15h3v3H2zM15 15h3v3h-3zM9 3h2v2H9z', rect: 'M3 5h14v10H3z', ellipse: 'M10 4a7 6 0 1 0 0.01 0z',
  star: 'M10 2l2.4 5 5.6.6-4.2 3.8 1.2 5.6L10 14.2 5 17l1.2-5.6L2 7.6 7.6 7z', spiral: 'M10 10m0-1a1 1 0 1 1-1 1 3 3 0 0 1 3-3 4 4 0 0 1 4 4 6 6 0 0 1-6 6 7 7 0 0 1-7-7',
  pen: 'M3 17l2-6 7-7 4 4-7 7zM12 4l4 4M5 11l4 4', pencil: 'M3 17l1-4 9-9 3 3-9 9zM12 5l3 3', calli: 'M3 15c3-6 6-1 8-6s4-5 6-4M2 17c3 0 4-2 5-4',
  text: 'M4 4h12M10 4v13M7 17h6', spray: 'M4 12h6v6H4zM6 12V9h2v3M13 5h1M15 8h1M12 9h1M16 4h1M14 11h1', dropper: 'M13 3l4 4-2 2-1-1-7 7H5v-2l7-7-1-1z', builder: 'M3 7a5 5 0 1 0 0.01 0zM9 7a5 5 0 1 0 0.01 0zM9 9.5l2 2',
};
const TOOLS: [Tool, string, string][] = [
  ['select', 'S', 'Select and transform (S): click, Shift+click, drag a box; Ctrl+click picks inside groups; drag to move, corners scale (Shift: in proportion), sides stretch, just outside a corner turns'],
  ['node', 'N', 'Nodes (N): drag nodes and handles, double-click a curve to add one, Delete removes; drag a corner’s dot to round it (live corners)'],
  ['rect', 'R', 'Rectangle (R): Ctrl square, Shift from the center'], ['ellipse', 'E', 'Ellipse (E): Ctrl circle, Shift from the center'],
  ['star', '*', 'Star and polygon (*): drag from the center; Ctrl snaps the angle'], ['spiral', 'I', 'Spiral (I): drag from the center'],
  ['pen', 'B', 'Pen, Bézier (B): click corners, drag smooth points, click the first point to close, Enter or double-click to finish, Backspace removes the last point'],
  ['pencil', 'P', 'Pencil (P): freehand lines, smoothed'], ['calli', 'C', 'Calligraphy (C): brush strokes as filled shapes, thinner when fast'],
  ['text', 'T', 'Text (T): click to type'], ['spray', 'A', 'Spray (A): select something first, then drag to spray copies of it'],
  ['dropper', 'D', 'Dropper (D): click a shape to take its fill and stroke (onto the selection too)'],
  ['builder', 'M', 'Shape builder (M): select shapes first. Drag across regions to merge them, Alt + drag to delete them, click one to cut it out'],
];
const icon = (d: string) => `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><path d="${d}"/></svg>`;
const DASHES: [string, number[]][] = [['Solid', []], ['Dashed', [3, 2]], ['Dotted', [0.01, 2]], ['Dash dot', [4, 2, 0.01, 2]], ['Long dash', [8, 3]], ['Sparse dots', [0.01, 4]]];
let clip: string[] = []; let openWin: { focus: () => void } | null = null;
const STAGE_BG = 'sp.sve.bg';

export interface SvgEditorOpts { title: string; text: string; fileName?: string; apply: (text: string) => void }

/** Open the SVG editor window (one at a time). */
export function openSvgEditor(o: SvgEditorOpts) {
  if (openWin) { openWin.focus(); return; }
  const back = h('div.modal-back.sve-back');
  const win = h('div.modal.sve-win', { role: 'dialog', 'aria-modal': 'true', 'aria-label': o.title, tabindex: '-1' });
  const stage = h('div.sve-stage', { tabindex: '0', 'aria-label': 'Drawing: wheel zooms, middle drag or Space + drag pans' });
  const wrapEl = h('div.sve-wrap', { 'aria-hidden': 'true' });
  const live = document.createElementNS(NS, 'svg') as SVGSVGElement; live.classList.add('sve-live');
  const ui = document.createElementNS(NS, 'svg') as SVGSVGElement; ui.classList.add('sve-ui');
  stage.append(wrapEl, live, ui);
  const toolsEl = h('div.sve-tools'), ctx = h('div.sve-ctx'), side = h('div.sve-side'), topBar = h('div.sve-top'), status = h('span.sve-status'), coords = h('span.sve-xy');

  // ---------------------------------------------------------------- state
  let root: Element | null = null; let rootAttrs: Record<string, string | null> = {};
  let box: [number, number, number, number] = [0, 0, 100, 100];
  let tool: Tool = 'select'; let sel: Element[] = []; let nodeSel = new Set<string>();
  const view = { z: 1, x: 0, y: 0 }; let D: M = I;
  const opt = { rx: 0, corners: 5, ratio: 0.5, polygon: false, round: 0, rnd: 0, seed: 1, turns: 3, div: 1, inner: 0, fontSize: 32, font: 'sans-serif', bold: false, italic: false,
    fill: '#ffffff', stroke: '#000000', fillOn: true, strokeOn: true, width: 4, smooth: 4, cw: 16, thin: 0.5, sprayR: 60, sprayN: 2, sprayS: 0.3, sprayRot: 180,
    radius: 10, offset: 4, rough: 2, rcount: 8, rcenter: 'page', gcols: 3, grows: 3, ggap: 10, jit: 0.1, align: 'sel', grid: 10, gridOn: false, snap: false, wrap: false };
  try { Object.assign(opt, JSON.parse(localStorage.getItem('sp.sve.opt') || '{}')); } catch { /* */ }
  let stageBg: Bg2D = (localStorage.getItem(STAGE_BG) as Bg2D) || 'dark';
  const undo: string[] = [], redo: string[] = []; let applied = o.text; let shown = '';

  // ---------------------------------------------------------------- document
  function load(text: string, keepView = false) {
    const doc = parseSvg(text); live.replaceChildren(); sel = []; nodeSel.clear(); pathEdits = []; builder = null;
    if (!doc) { root = null; return false; }
    root = document.importNode(doc.documentElement, true) as Element; box = viewBoxOf(doc);
    rootAttrs = {}; for (const k of ['width', 'height', 'viewBox', 'preserveAspectRatio', 'style', 'x', 'y']) rootAttrs[k] = root.getAttribute(k);
    live.setAttribute('viewBox', box.join(' ')); live.setAttribute('preserveAspectRatio', 'none');
    while (root.firstChild) live.appendChild(root.firstChild);
    if (!keepView) requestAnimationFrame(fit);
    return true;
  }
  function serialize(): string {
    if (!root) return o.text;
    const out = root.cloneNode(false) as Element;
    for (const c of Array.from(live.childNodes)) { if ((c as Element).classList?.contains('sve-tmp')) continue; const k = c.cloneNode(true) as Element; k.querySelectorAll?.('.sve-tmp').forEach((x) => x.remove()); out.appendChild(k); }
    for (const [k, v] of Object.entries(rootAttrs)) { if (v == null) out.removeAttribute(k); else out.setAttribute(k, v); }
    out.setAttribute('viewBox', box.join(' '));
    return new XMLSerializer().serializeToString(out);
  }
  const pathOf = (e: Element) => { const p: number[] = []; for (let x: Element | null = e; x && x !== live; x = x.parentElement) p.unshift(Array.from(x.parentElement!.children).indexOf(x)); return p; };
  const byPath = (p: number[]) => { let x: Element | null = live; for (const i of p) { x = x?.children[i] || null; } return x && x !== live ? x : null; };
  /** Before a change: keep the drawing for Undo. */
  function mark() { undo.push(serialize()); if (undo.length > 200) undo.shift(); redo.length = 0; }
  /** After a change. */
  function done() { refreshWrap(); renderSide(); renderTop(); draw(); }
  function restore(from: string[], to: string[]) {
    if (!from.length) return; const keep = sel.map(pathOf); to.push(serialize()); load(from.pop()!, true);
    sel = keep.map(byPath).filter((x): x is Element => !!x); done(); renderCtx();
  }
  const layer = (): Element => Array.from(live.children).reverse().find((c) => isLayer(c)) || live;
  const ctm = (e: Element | null): M => { let m: M = I; for (let x: Element | null = e; x && x !== live; x = x.parentElement) m = mul(parseTransform(x.getAttribute('transform')), m); return m; };
  const parentM = (e: Element) => ctm((e.parentElement as Element | null) === live ? null : e.parentElement);
  const stageRect = () => stage.getBoundingClientRect();
  const toDoc = (cx: number, cy: number) => { const r = stageRect(); return ap(inv(D), cx - r.left, cy - r.top); };
  const scr = (x: number, y: number) => ap(D, x, y);
  const snapP = (q: P2, force = false): P2 => (opt.snap || force) && opt.grid > 0 ? { x: Math.round((q.x - box[0]) / opt.grid) * opt.grid + box[0], y: Math.round((q.y - box[1]) / opt.grid) * opt.grid + box[1] } : q;
  function bboxOf(e: Element) {
    let b: DOMRect; try { b = (e as SVGGraphicsElement).getBBox(); } catch { return null; } if (!b || (b.width === 0 && b.height === 0 && e.tagName !== 'path')) { if (!b) return null; }
    const m = ctm(e); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) { const p = ap(m, x, y); x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
    return { x0, y0, x1, y1 };
  }
  function bbox(list = sel) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const e of list) { const b = bboxOf(e); if (!b) continue; x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); }
    return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
  }
  /** Apply a document-space transform to an element (kept in its own transform attribute). */
  function xformEl(e: Element, m: M, base: M) { const P = parentM(e); e.setAttribute('transform', mStr(mul(mul(inv(P), mul(m, P)), base))); }
  const tf = (e: Element) => parseTransform(e.getAttribute('transform'));
  const pickTop = (t: EventTarget | null, deep = false): Element | null => {
    let e = t as Element | null; if (!e || !live.contains(e) || e === live) return null;
    if (!deep) while (e.parentElement && (e.parentElement as Element) !== live && !isLayer(e.parentElement)) e = e.parentElement;
    return editable(e) && !isLayer(e) && !locked(e) ? e : null;
  };
  const docOrder = (l: Element[]) => [...new Set(l)].sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  const S = (tag: string, a: Record<string, any>) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); return e; };
  const addEl = (tag: string, a: Record<string, any>, parent: Element = layer()) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); parent.appendChild(e); return e; };
  const local = (q: P2, parent: Element = layer()) => ap(inv(ctm(parent === live ? null : parent)), q.x, q.y);
  const style = (e: Element) => { setSt(e, 'fill', opt.fillOn ? opt.fill : 'none'); setSt(e, 'stroke', opt.strokeOn ? opt.stroke : 'none'); setSt(e, 'stroke-width', String(opt.width)); };
  const ensureDefs = () => { let d = live.querySelector(':scope > defs'); if (!d) { d = document.createElementNS(NS, 'defs'); live.insertBefore(d, live.firstChild); } return d; };
  const freeId = (base: string) => { let i = 1; while (live.querySelector('#' + base + i)) i++; return base + i; };
  const clearLive = (e: Element) => { e.removeAttribute('data-sp-base'); e.removeAttribute('data-sp-r'); };
  const say = (t: string) => { status.textContent = t; };

  // ---------------------------------------------------------------- view
  function place() {
    const z = view.z; D = [z, 0, 0, z, view.x - box[0] * z, view.y - box[1] * z];
    Object.assign(live.style, { left: view.x + 'px', top: view.y + 'px', width: box[2] * z + 'px', height: box[3] * z + 'px' });
    if (opt.wrap) Object.assign(wrapEl.style, { backgroundSize: `${box[2] * z}px ${box[3] * z}px`, backgroundPosition: `${view.x}px ${view.y}px` });
    zoomLabel.textContent = Math.round(z * 100) + '%';
  }
  function fit() { const r = stageRect(); if (r.width < 10) return; view.z = Math.min(r.width / box[2], r.height / box[3]) * 0.86; view.x = (r.width - box[2] * view.z) / 2; view.y = (r.height - box[3] * view.z) / 2; draw(); }
  function zoomAt(f: number, sx?: number, sy?: number) { const r = stageRect(); const x = sx ?? r.width / 2, y = sy ?? r.height / 2; const q = ap(inv(D), x, y); view.z = Math.max(0.02, Math.min(400, view.z * f)); view.x = x - (q.x - box[0]) * view.z; view.y = y - (q.y - box[1]) * view.z; draw(); }
  function zoomSel() { const b = bbox(); if (!b) return fit(); const r = stageRect(); view.z = Math.min(r.width / Math.max(b.x1 - b.x0, 1e-3), r.height / Math.max(b.y1 - b.y0, 1e-3)) * 0.7; view.x = r.width / 2 - ((b.x0 + b.x1) / 2 - box[0]) * view.z; view.y = r.height / 2 - ((b.y0 + b.y1) / 2 - box[1]) * view.z; draw(); }
  function refreshWrap() {
    wrapEl.hidden = !opt.wrap; if (!opt.wrap) return; const t = serialize(); if (t === shown) return; shown = t;
    wrapEl.style.backgroundImage = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(t.includes('xmlns=') ? t : t.replace('<svg', `<svg xmlns="${NS}"`))}")`; place();
  }
  const applyStageBg = () => { const g = BG2D_LIST.find((x) => x.id === stageBg) || BG2D_LIST[1]; stage.style.background = g.id === 'default' ? '#1b1b1b' : g.css.replace('8px 8px', '16px 16px'); };

  // ---------------------------------------------------------------- drawing the overlay
  type PE = { el: Element; sps: Spline[]; radii: Record<string, number>; live: boolean };
  let pathEdits: PE[] = [];
  let builder: { regs: { g: Poly; el: Element | null; src: Element }[]; hover: number; trail: Set<number>; alt: boolean } | null = null;
  let pen: { el: SVGPathElement; sp: Spline; parent: Element } | null = null;
  let hoverPt: P2 | null = null;
  function loadEdits() {
    pathEdits = sel.filter((x) => x.tagName.toLowerCase() === 'path').map((el) => {
      const base = el.getAttribute('data-sp-base'); let radii: Record<string, number> = {}; try { radii = JSON.parse(el.getAttribute('data-sp-r') || '{}'); } catch { /* */ }
      return { el, sps: svgSplines(base || el.getAttribute('d') || '', { fit: false, margin: 0, flipY: false }), radii, live: !!base };
    });
  }
  function writePath(pe: PE) {
    const r = Object.entries(pe.radii).filter(([, v]) => v > 0);
    if (r.length) { pe.radii = Object.fromEntries(r); pe.live = true; pe.el.setAttribute('data-sp-base', splinesToD(pe.sps)); pe.el.setAttribute('data-sp-r', JSON.stringify(pe.radii)); pe.el.setAttribute('d', splinesToD(roundCorners(pe.sps, pe.radii))); }
    else { clearLive(pe.el); pe.live = false; pe.el.setAttribute('d', splinesToD(pe.sps)); }
  }
  function draw() {
    place(); ui.replaceChildren();
    const r = stageRect(); ui.setAttribute('width', String(r.width)); ui.setAttribute('height', String(r.height));
    if (!root) { ui.append(Object.assign(S('text', { x: 20, y: 40, class: 'sve-err' }), { textContent: 'This SVG can’t be read: open </> Code to fix it' })); return; }
    // grid and page
    if (opt.gridOn && opt.grid * view.z >= 4) {
      const g = opt.grid * view.z; const pat = S('pattern', { id: 'sve-grid', width: g, height: g, patternUnits: 'userSpaceOnUse', x: view.x, y: view.y }); pat.append(S('path', { d: `M${g} 0H0V${g}`, class: 'sve-gl' }));
      const defs = S('defs', {}); defs.append(pat); ui.append(defs, S('rect', { x: 0, y: 0, width: r.width, height: r.height, fill: 'url(#sve-grid)' }));
    }
    const p0 = scr(box[0], box[1]); ui.append(S('rect', { class: 'sve-page', x: p0.x, y: p0.y, width: box[2] * view.z, height: box[3] * view.z }));
    if (builder) return drawBuilder();
    if (tool === 'node') { for (const e of sel) outline(e, true); return drawNodes(); }
    for (const e of sel) outline(e);
    if (!sel.length || tool !== 'select') return;
    const b = bbox(); if (!b) return;
    const c = [scr(b.x0, b.y0), scr(b.x1, b.y0), scr(b.x1, b.y1), scr(b.x0, b.y1)];
    ui.append(S('polygon', { class: 'sve-box', points: c.map((p) => p.x + ',' + p.y).join(' ') }));
    c.forEach((p, i) => { const z = S('circle', { class: 'sve-rot', cx: p.x, cy: p.y, r: ROT_ZONE, 'data-h': 'r' + i }); (z as SVGElement).style.cursor = ROT_CURSOR; ui.append(z); });
    const sides = [0, 1, 2, 3].map((i) => ({ x: (c[i].x + c[(i + 1) % 4].x) / 2, y: (c[i].y + c[(i + 1) % 4].y) / 2 }));
    sides.forEach((p, i) => ui.append(S('rect', { class: 'sve-h side', x: p.x - 4, y: p.y - 4, width: 8, height: 8, 'data-h': 's' + i })));
    c.forEach((p, i) => ui.append(S('rect', { class: 'sve-h', x: p.x - 5, y: p.y - 5, width: 10, height: 10, 'data-h': 'c' + i })));
  }
  function outline(e: Element, faint = false) { let b: DOMRect; try { b = (e as SVGGraphicsElement).getBBox(); } catch { return; } const m = mul(D, ctm(e));
    const c = [ap(m, b.x, b.y), ap(m, b.x + b.width, b.y), ap(m, b.x + b.width, b.y + b.height), ap(m, b.x, b.y + b.height)]; ui.append(S('polygon', { class: 'sve-sel' + (faint ? ' faint' : ''), points: c.map((p) => p.x + ',' + p.y).join(' ') })); }
  const curveD = (sp: Spline, m: M) => { const N = sp.n.length; const seg = sp.closed ? N : N - 1; const p0 = ap(m, sp.n[0].x, sp.n[0].y); let d = `M${p0.x} ${p0.y}`;
    for (let i = 0; i < seg; i++) { const a = sp.n[i], b = sp.n[(i + 1) % N]; const c1 = ap(m, a.ox, a.oy), c2 = ap(m, b.ix, b.iy), q = ap(m, b.x, b.y); d += ` C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}`; } return d + (sp.closed ? 'Z' : ''); };
  function drawNodes() {
    pathEdits.forEach((pe, pi) => {
      const m = mul(D, ctm(pe.el)); const sc = det(m);
      pe.sps.forEach((sp, si) => {
        if (!sp.n.length) return;
        ui.append(S('path', { class: 'sve-curve' + (pe.live ? ' base' : ''), d: curveD(sp, m), 'data-curve': pi + ':' + si }));
        sp.n.forEach((a, i) => {
          const k = pi + ':' + si + ':' + i; const p = ap(m, a.x, a.y); const on = nodeSel.has(k);
          if (on) for (const [hx, hy, w] of [[a.ix, a.iy, 'i'], [a.ox, a.oy, 'o']] as const) { const q = ap(m, hx, hy); if (Math.hypot(q.x - p.x, q.y - p.y) < 0.5) continue; ui.append(S('line', { class: 'sve-hl', x1: p.x, y1: p.y, x2: q.x, y2: q.y }), S('circle', { class: 'sve-hd', cx: q.x, cy: q.y, r: 4, 'data-hd': k + ':' + w })); }
          ui.append(S('rect', { class: 'sve-node' + (on ? ' on' : ''), x: p.x - 4.5, y: p.y - 4.5, width: 9, height: 9, transform: `rotate(45 ${p.x} ${p.y})`, 'data-nd': k }));
          // live corner widget: on the bisector, at the arc's middle (or a little inside the corner)
          const c = cornerInfo(sp, i); if (!c || c.th < 0.05 || c.th > Math.PI - 0.05 || maxRadius(sp, i) <= 0) return;
          const bx = c.dIn[0] + c.dOut[0], by = c.dIn[1] + c.dOut[1]; const bl = Math.hypot(bx, by) || 1; const rr = pe.radii[si + ':' + i] || 0;
          const dist = rr > 0 ? rr / Math.sin(c.th / 2) - rr : 0; const dScr = Math.max(dist * sc, 16);
          const w = { x: p.x + ((m[0] * bx + m[2] * by) / bl / sc) * dScr, y: p.y + ((m[1] * bx + m[3] * by) / bl / sc) * dScr };
          ui.append(S('circle', { class: 'sve-corner' + (rr > 0 ? ' on' : ''), cx: w.x, cy: w.y, r: 4.5, 'data-cw': k }));
        });
      });
    });
  }
  function drawBuilder() {
    const B = builder!;
    B.regs.forEach((r, i) => {
      const d = r.g.map((ring) => 'M' + ring.map((v) => { const q = scr(v[0], v[1]); return q.x + ' ' + q.y; }).join('L') + 'Z').join(' ');
      ui.append(S('path', { class: 'sve-reg' + (B.trail.has(i) ? (B.alt ? ' del' : ' on') : i === B.hover ? ' hover' : ''), d, 'fill-rule': 'evenodd' }));
    });
  }

  // ---------------------------------------------------------------- the bars
  const btn = (label: string, title: string, fn: () => void, cls = '') => h('button.sve-b' + cls, { type: 'button', html: label, title, onclick: fn }) as HTMLButtonElement;
  const zoomLabel = h('span.sve-zoom', { title: 'Zoom: 5 fits the page, 3 the selection, 1 is 100 %' });
  function renderTools() {
    toolsEl.replaceChildren(...TOOLS.map(([t, key, title]) => { const b = btn(icon(ICON[t]), title, () => setTool(t), t === tool ? '.on' : ''); b.dataset.key = key; b.setAttribute('aria-pressed', String(t === tool)); return b; }));
  }
  function renderTop() {
    const tg = (label: string, on: boolean, title: string, fn: () => void) => btn(label, title, fn, on ? '.on.txt' : '.txt');
    topBar.replaceChildren(
      btn(icon('M8 5L3 10l5 5M3 10h9a5 5 0 0 1 0 10'), 'Undo (Ctrl+Z)', () => restore(undo, redo), undo.length ? '' : '.off'),
      btn(icon('M12 5l5 5-5 5M17 10H8a5 5 0 0 0 0 10'), 'Redo (Ctrl+Shift+Z, Ctrl+Y)', () => restore(redo, undo), redo.length ? '' : '.off'), h('span.sve-sep'),
      btn('−', 'Zoom out (-)', () => zoomAt(1 / 1.25), '.txt'), zoomLabel, btn('+', 'Zoom in (+)', () => zoomAt(1.25), '.txt'),
      btn('Fit', 'Fit the page (5)', fit, '.txt'), btn('Selection', 'Zoom to the selection (3)', zoomSel, '.txt'), h('span.sve-sep'),
      tg('Grid', opt.gridOn, 'Show the grid (#)', () => { opt.gridOn = !opt.gridOn; renderTop(); draw(); }),
      numIn('', opt.grid, 0.5, 1000, 1, (v) => { opt.grid = v; draw(); }, 'Grid spacing (document units)'),
      tg('Snap', opt.snap, 'Snap to the grid (%)', () => { opt.snap = !opt.snap; renderTop(); }),
      tg('Wrap preview', opt.wrap, 'Show the drawing repeated around the page, as the tile repeats', () => { opt.wrap = !opt.wrap; shown = ''; refreshWrap(); renderTop(); }), h('span.sve-sep'),
      h('label.sve-nl', { title: 'The page (viewBox) size' }, h('span', { text: 'Page' }), pageIn(2), h('span', { text: '×' }), pageIn(3)),
      h('span.sve-gap'),
      btn('&lt;/&gt; Code', 'The drawing as SVG code', async () => { const v = await codeWindow({ title: 'SVG code', text: serialize(), fileName: o.fileName }); if (v == null) return; mark(); load(v, true); done(); }, '.txt'),
      btn('Load…', 'Open an .svg file', () => { const inp = h('input', { type: 'file', accept: '.svg,image/svg+xml' }) as HTMLInputElement; inp.onchange = async () => { const f = inp.files?.[0]; if (!f) return; const t = await f.text(); if (!parseSvg(t)) { say('That file is not a readable SVG'); return; } mark(); load(t); done(); }; inp.click(); }, '.txt'),
      btn('Save…', 'Save the drawing as an .svg file', () => { const a = h('a', { href: URL.createObjectURL(new Blob([prettySvg(serialize())], { type: 'image/svg+xml' })), download: o.fileName || 'drawing.svg' }) as HTMLAnchorElement; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }, '.txt'));
  }
  function pageIn(k: 2 | 3) { return numIn('', box[k], 1, 100000, 1, (v) => { mark(); box[k] = v; live.setAttribute('viewBox', box.join(' ')); rootAttrs.width = rootAttrs.height = null; done(); }, k === 2 ? 'Page width' : 'Page height').querySelector('input')!; }
  function numIn(label: string, v: number, min: number, max: number, step: number, set: (v: number) => void, title = '') {
    const i = h('input.sve-num', { type: 'number', value: String(+(+v).toFixed(3)), min, max, step, title }) as HTMLInputElement;
    i.addEventListener('change', () => { const x = parseFloat(i.value); if (Number.isFinite(x)) set(Math.max(min, Math.min(max, x))); }); i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); });
    return h('label.sve-nl', { title }, label ? h('span', { text: label }) : null, i);
  }
  const check = (label: string, on: boolean, set: (v: boolean) => void, title = '') => { const c = h('input', { type: 'checkbox', checked: on }) as HTMLInputElement; c.addEventListener('change', () => set(c.checked)); return h('label.sve-nl', { title }, c, h('span', { text: label })); };
  const select = (label: string, v: string, items: [string, string][], set: (v: string) => void, title = '') => { const s = h('select.sve-sel', { title }, ...items.map(([k, l]) => h('option', { value: k, text: l, selected: k === v }))) as HTMLSelectElement; s.addEventListener('change', () => set(s.value)); s.addEventListener('keydown', (e) => e.stopPropagation()); return h('label.sve-nl', {}, label ? h('span', { text: label }) : null, s); };
  /** The tool's own settings, along the top of the drawing. */
  function renderCtx() {
    const k: (HTMLElement | null)[] = [];
    if (tool === 'select') {
      const b = bbox();
      if (b) { const set = (which: 'x' | 'y' | 'w' | 'h') => (v: number) => { const bb = bbox(); if (!bb) return; mark(); const base = sel.map(tf); let m: M;
          if (which === 'x') m = T(v - bb.x0, 0); else if (which === 'y') m = T(0, v - bb.y0); else if (which === 'w') m = about(bb.x0, bb.y0, Sc(v / Math.max(bb.x1 - bb.x0, 1e-6), 1)); else m = about(bb.x0, bb.y0, Sc(1, v / Math.max(bb.y1 - bb.y0, 1e-6)));
          sel.forEach((e, i) => xformEl(e, m, base[i])); done(); renderCtx(); };
        k.push(numIn('X', b.x0, -1e5, 1e5, 1, set('x')), numIn('Y', b.y0, -1e5, 1e5, 1, set('y')), numIn('W', b.x1 - b.x0, 0.001, 1e5, 1, set('w')), numIn('H', b.y1 - b.y0, 0.001, 1e5, 1, set('h')), h('span.sve-sep'));
      }
      k.push(btn('⟲', 'Turn 90° left (Ctrl+[)', () => rotSel(-90)), btn('⟳', 'Turn 90° right (Ctrl+])', () => rotSel(90)), btn('⇆', 'Flip horizontally (H)', () => flip(true)), btn('⇅', 'Flip vertically (V)', () => flip(false)), h('span.sve-sep'),
        btn('⤒', 'Raise to top (Home)', () => order('top')), btn('↑', 'Raise (Page Up)', () => order('up')), btn('↓', 'Lower (Page Down)', () => order('down')), btn('⤓', 'Lower to bottom (End)', () => order('bottom')), h('span.sve-sep'),
        btn('⧉', 'Duplicate (Ctrl+D)', duplicate), btn('▣', 'Group (Ctrl+G)', group), btn('▢', 'Ungroup (Ctrl+Shift+G)', ungroup), btn('✕', 'Delete (Delete)', del));
    } else if (tool === 'node') {
      k.push(btn('Cusp', 'Make the selected nodes corners (handles move on their own)', () => nodeType('cusp'), '.txt'), btn('Smooth', 'Make the selected nodes smooth', () => nodeType('smooth'), '.txt'), btn('Symmetric', 'Make the selected nodes smooth with equal handles', () => nodeType('sym'), '.txt'), h('span.sve-sep'),
        btn('Line', 'Straighten the segments between the selected nodes', () => segType(false), '.txt'), btn('Curve', 'Curve the segments between the selected nodes', () => segType(true), '.txt'), h('span.sve-sep'),
        btn('Add', 'Add nodes between the selected ones (Insert)', addMid, '.txt'), btn('Delete', 'Remove the selected nodes (Delete)', delNodes, '.txt'), btn('Break', 'Break the path at the selected nodes', breakAt, '.txt'), btn('Join', 'Join two selected end nodes', joinEnds, '.txt'), h('span.sve-sep'),
        numIn('Corner radius', opt.radius, 0, 1e5, 1, (v) => { opt.radius = v; }, 'Radius for Round'), btn('Round', 'Round the selected corners (live: change it later by dragging their dots)', () => roundSel(opt.radius), '.txt'), btn('Square', 'Remove the rounding of the selected corners', () => roundSel(0), '.txt'));
    } else if (tool === 'rect') k.push(numIn('Rounded', opt.rx, 0, 1e4, 1, (v) => { opt.rx = v; if (sel.some((e) => e.tagName === 'rect')) { mark(); sel.forEach((e) => { if (e.tagName === 'rect') { e.setAttribute('rx', String(v)); e.setAttribute('ry', String(v)); } }); done(); } }, 'Corner radius of new (and selected) rectangles; Node tool › Round rounds corners one by one'));
    else if (tool === 'star') k.push(check('Polygon', opt.polygon, (v) => (opt.polygon = v)), numIn('Corners', opt.corners, 3, 200, 1, (v) => (opt.corners = Math.round(v))), numIn('Spoke', opt.ratio, 0.02, 1, 0.05, (v) => (opt.ratio = v), 'Inner radius / outer radius'), numIn('Rounded', opt.round, 0, 2, 0.1, (v) => (opt.round = v)), numIn('Randomized', opt.rnd, 0, 2, 0.1, (v) => (opt.rnd = v)));
    else if (tool === 'spiral') k.push(numIn('Turns', opt.turns, 0.1, 100, 0.5, (v) => (opt.turns = v)), numIn('Divergence', opt.div, 0.1, 10, 0.1, (v) => (opt.div = v), '1 evenly spaced; more opens outward'), numIn('Inner', opt.inner, 0, 0.95, 0.05, (v) => (opt.inner = v), 'Starting radius'));
    else if (tool === 'pencil') k.push(numIn('Smoothing', opt.smooth, 0, 40, 1, (v) => (opt.smooth = v), 'Screen pixels'));
    else if (tool === 'calli') k.push(numIn('Width', opt.cw, 1, 500, 1, (v) => (opt.cw = v), 'Screen pixels'), numIn('Thinning', opt.thin, -1, 1, 0.1, (v) => (opt.thin = v), 'Thinner when fast (negative: thicker)'));
    else if (tool === 'text') {
      k.push(numIn('Size', opt.fontSize, 1, 2000, 1, (v) => { opt.fontSize = v; styleText((e) => setSt(e, 'font-size', v + 'px')); }),
        select('', opt.font, ['sans-serif', 'serif', 'monospace', 'Arial', 'Arial Black', 'Georgia', 'Impact', 'Times New Roman', 'Courier New', 'Verdana', 'Segoe UI', 'Trebuchet MS', 'Comic Sans MS', 'cursive', 'fantasy'].map((f) => [f, f]), (v) => { opt.font = v; styleText((e) => setSt(e, 'font-family', v)); }),
        check('Bold', opt.bold, (v) => { opt.bold = v; styleText((e) => setSt(e, 'font-weight', v ? 'bold' : null)); }), check('Italic', opt.italic, (v) => { opt.italic = v; styleText((e) => setSt(e, 'font-style', v ? 'italic' : null)); }));
    } else if (tool === 'spray') k.push(numIn('Width', opt.sprayR, 4, 1000, 5, (v) => (opt.sprayR = v), 'Screen pixels'), numIn('Amount', opt.sprayN, 1, 20, 1, (v) => (opt.sprayN = v)), numIn('Scale ±', opt.sprayS, 0, 1, 0.05, (v) => (opt.sprayS = v)), numIn('Turn ±°', opt.sprayRot, 0, 180, 5, (v) => (opt.sprayRot = v)));
    else if (tool === 'builder') k.push(h('span.sve-hint', { text: builder ? `${builder.regs.length} regions · drag across to merge · Alt + drag to delete · click one to cut it out · Esc ends` : 'Select two or more overlapping shapes first' }));
    else if (tool === 'pen') k.push(h('span.sve-hint', { text: 'Click: corner · drag: curve · click the first point: close · Enter or double-click: finish · Backspace: remove the last point · Esc: cancel' }));
    else if (tool === 'dropper') k.push(h('span.sve-hint', { text: 'Click a shape: its fill and stroke become the current style (and the selection’s). Shift: stroke only' }));
    ctx.replaceChildren(...(k.filter(Boolean) as HTMLElement[]));
  }
  const styleText = (fn: (e: Element) => void) => { const t = sel.filter((e) => e.tagName === 'text'); if (!t.length) return; mark(); t.forEach(fn); done(); };
  function setTool(t: Tool) {
    finishPen(false); tool = t; nodeSel.clear(); builder = null; stage.dataset.tool = t;
    if (t === 'node') { const pp = toPath(sel); if (pp.changed) done(); loadEdits(); }
    if (t === 'builder') startBuilder();
    renderTools(); renderCtx(); draw();
    say(TOOLS.find((x) => x[0] === t)![2]);
  }

  // ---------------------------------------------------------------- the side panels
  const sec = (title: string, open: boolean, ...kids: (HTMLElement | null)[]) => { const d = h('details.sve-sec', { open }) as HTMLDetailsElement; d.append(h('summary', { text: title }), h('div.sve-secb', {}, ...(kids.filter(Boolean) as HTMLElement[]))); d.addEventListener('toggle', () => (openSecs[title] = d.open)); return d; };
  const openSecs: Record<string, boolean> = (() => { try { return JSON.parse(localStorage.getItem('sp.sve.secs') || '{}'); } catch { return {}; } })();
  const isOpen = (t: string, d: boolean) => openSecs[t] ?? d;
  function gradOf(e: Element) {
    const f = getSt(e, 'fill'); const m = f.match(/url\(\s*['"]?#([^'")]+)/); if (!m) return null;
    let g = live.querySelector('#' + CSS.escape(m[1])); if (!g) return null; const kind = g.tagName.toLowerCase().startsWith('radial') ? 'radial' : 'linear';
    let stops = g.querySelectorAll('stop'); for (let i = 0; i < 4 && !stops.length; i++) { const hr = g.getAttribute('href') || g.getAttribute('xlink:href'); const t = hr ? live.querySelector(hr) : null; if (!t) break; g = t; stops = g.querySelectorAll('stop'); }
    const sc = (s?: Element) => toHex(s ? getSt(s, 'stop-color') || '#000' : '#000');
    const x1 = parseFloat(g.getAttribute('x1') || '0'), y1 = parseFloat(g.getAttribute('y1') || '0'), x2 = parseFloat(g.getAttribute('x2') || '1'), y2 = parseFloat(g.getAttribute('y2') || '0');
    return { kind, a: sc(stops[0]), b: sc(stops[stops.length - 1]), ang: Math.round((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI) };
  }
  function setGradient(kind: 'linear' | 'radial', a: string, b: string, ang: number) {
    if (!sel.length) return; mark(); const defs = ensureDefs(); const id = freeId('sveGrad');
    const g = document.createElementNS(NS, kind === 'linear' ? 'linearGradient' : 'radialGradient'); g.setAttribute('id', id);
    if (kind === 'linear') { const r = (ang * Math.PI) / 180; g.setAttribute('x1', String(fmt(0.5 - Math.cos(r) / 2))); g.setAttribute('y1', String(fmt(0.5 - Math.sin(r) / 2))); g.setAttribute('x2', String(fmt(0.5 + Math.cos(r) / 2))); g.setAttribute('y2', String(fmt(0.5 + Math.sin(r) / 2))); }
    for (const [off, c] of [[0, a], [1, b]] as const) { const s = document.createElementNS(NS, 'stop'); s.setAttribute('offset', String(off)); s.setAttribute('stop-color', c); g.appendChild(s); }
    defs.appendChild(g); sel.forEach((e) => setSt(e, 'fill', `url(#${id})`)); done();
  }
  function setBlur(v: number) {
    if (!sel.length) return; mark();
    for (const e of sel) { const old = getSt(e, 'filter').match(/#([^)'"]+)/); if (old) live.querySelector('#' + CSS.escape(old[1]))?.remove(); if (v <= 0) { setSt(e, 'filter', null); continue; }
      const id = freeId('sveBlur'); const f = S('filter', { id, x: '-50%', y: '-50%', width: '200%', height: '200%' }); f.append(S('feGaussianBlur', { stdDeviation: v })); ensureDefs().appendChild(f); setSt(e, 'filter', `url(#${id})`); }
    done();
  }
  const blurOf = (e: Element) => { const m = getSt(e, 'filter').match(/#([^)'"]+)/); const g = m ? live.querySelector('#' + CSS.escape(m[1]) + ' feGaussianBlur') : null; return g ? parseFloat(g.getAttribute('stdDeviation') || '0') : 0; };
  const changeSel = (fn: (e: Element) => void) => { if (!sel.length) return; mark(); sel.forEach(fn); done(); };
  function styleFromSel() {
    const e = sel[0]; if (!e) return;
    const f = getSt(e, 'fill') || getComputedStyle(e).fill, s = getSt(e, 'stroke') || getComputedStyle(e).stroke;
    opt.fillOn = f !== 'none'; if (opt.fillOn && !f.startsWith('url')) opt.fill = toHex(f); opt.strokeOn = !!s && s !== 'none'; if (opt.strokeOn) opt.stroke = toHex(s);
    const w = parseFloat(getSt(e, 'stroke-width') || getComputedStyle(e).strokeWidth); if (w > 0) opt.width = w;
  }
  function renderSide() {
    const e = sel[0];
    const color = (v: string, set: (c: string) => void, title: string) => { const c = h('input.sve-col', { type: 'color', value: v, title }) as HTMLInputElement; let began = false;
      c.addEventListener('input', () => { if (!began && sel.length) { mark(); began = true; } set(c.value); draw(); }); c.addEventListener('change', () => { began = false; set(c.value); done(); }); return c; };
    const live1 = (fn: (e: Element) => void) => { sel.forEach(fn); };
    // fill
    const g = e ? gradOf(e) : null; const fk = !e ? (opt.fillOn ? 'flat' : 'none') : g ? g.kind : (getSt(e, 'fill') || getComputedStyle(e).fill) === 'none' ? 'none' : 'flat';
    const kinds = (cur: string, list: [string, string][], set: (k: string) => void) => h('div.sve-seg', {}, ...list.map(([k, l]) => btn(l, l, () => set(k), k === cur ? '.on.txt' : '.txt')));
    const fillRow = kinds(fk, [['none', 'None'], ['flat', 'Flat'], ['linear', 'Linear'], ['radial', 'Radial']], (k) => {
      if (k === 'none') { opt.fillOn = false; changeSel((x) => setSt(x, 'fill', 'none')); } else if (k === 'flat') { opt.fillOn = true; changeSel((x) => setSt(x, 'fill', opt.fill)); } else setGradient(k as any, g?.a || opt.fill, g?.b || '#000000', g?.ang || 90);
      renderSide(); });
    const fillCtl = fk === 'flat' ? h('div.sve-row', {}, color(opt.fill, (c) => { opt.fill = c; opt.fillOn = true; live1((x) => setSt(x, 'fill', c)); }, 'Fill color'), numIn('Opacity %', parseFloat(e ? getSt(e, 'fill-opacity') || '1' : '1') * 100, 0, 100, 5, (v) => changeSel((x) => setSt(x, 'fill-opacity', v >= 100 ? null : String(v / 100)))))
      : g ? h('div.sve-row', {}, color(g.a, (c) => { const gg = gradOf(sel[0]); setGradientQuiet(c, gg?.b || g.b); }, 'First color'), color(g.b, (c) => { const gg = gradOf(sel[0]); setGradientQuiet(gg?.a || g.a, c); }, 'Last color'),
        g.kind === 'linear' ? numIn('Angle', g.ang, -360, 360, 15, (v) => setGradient('linear', g.a, g.b, v)) : null, btn('⇄', 'Swap the colors', () => setGradient(g.kind as any, g.b, g.a, g.ang))) : null;
    // stroke
    const sOn = e ? (getSt(e, 'stroke') || getComputedStyle(e).stroke) !== 'none' : opt.strokeOn;
    const dash = e ? getSt(e, 'stroke-dasharray') : ''; const sw = e ? parseFloat(getSt(e, 'stroke-width') || getComputedStyle(e).strokeWidth) || 1 : opt.width;
    const dashIdx = !dash || dash === 'none' ? 0 : Math.max(0, DASHES.findIndex(([, p]) => p.length && p.map((v) => fmt(v * sw)).join(',') === dash.replace(/\s+/g, ',')));
    const strokeRows = [kinds(sOn ? 'flat' : 'none', [['none', 'None'], ['flat', 'Color']], (k) => { opt.strokeOn = k === 'flat'; changeSel((x) => setSt(x, 'stroke', opt.strokeOn ? opt.stroke : 'none')); renderSide(); }),
      sOn ? h('div.sve-row', {}, color(opt.stroke, (c) => { opt.stroke = c; opt.strokeOn = true; live1((x) => setSt(x, 'stroke', c)); }, 'Stroke color'), numIn('Width', sw, 0, 1e4, 0.5, (v) => { opt.width = v; changeSel((x) => { setSt(x, 'stroke-width', String(v)); const d = DASHES[dashIdx][1]; if (d.length) setSt(x, 'stroke-dasharray', d.map((q) => fmt(q * v)).join(',')); }); })) : null,
      sOn ? h('div.sve-row', {}, select('Dashes', String(dashIdx), DASHES.map(([l], i) => [String(i), l]), (v) => { const d = DASHES[+v][1]; changeSel((x) => { const w = parseFloat(getSt(x, 'stroke-width') || '1') || 1; setSt(x, 'stroke-dasharray', d.length ? d.map((q) => fmt(q * w)).join(',') : null); if (d.some((q) => q < 0.1)) setSt(x, 'stroke-linecap', 'round'); }); })) : null,
      sOn ? h('div.sve-row', {}, select('Caps', e ? getSt(e, 'stroke-linecap') || 'butt' : 'butt', [['butt', 'Butt'], ['round', 'Round'], ['square', 'Square']], (v) => changeSel((x) => setSt(x, 'stroke-linecap', v))),
        select('Joins', e ? getSt(e, 'stroke-linejoin') || 'miter' : 'miter', [['miter', 'Miter'], ['round', 'Round'], ['bevel', 'Bevel']], (v) => changeSel((x) => setSt(x, 'stroke-linejoin', v)))) : null];
    const look = e ? [h('div.sve-row', {}, numIn('Opacity %', parseFloat(getSt(e, 'opacity') || '1') * 100, 0, 100, 5, (v) => changeSel((x) => setSt(x, 'opacity', v >= 100 ? null : String(v / 100)))), numIn('Blur', blurOf(e), 0, 1000, 0.5, setBlur, 'Gaussian blur (document units)')),
      h('div.sve-row', {}, select('Blend', getSt(e, 'mix-blend-mode') || 'normal', ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'].map((x) => [x, x[0].toUpperCase() + x.slice(1).replace('-', ' ')]), (v) => changeSel((x) => setSt(x, 'mix-blend-mode', v === 'normal' ? null : v))))] : [];
    const fs = sec('Fill and stroke', isOpen('Fill and stroke', true), h('div.sve-sub', { text: 'Fill' }), fillRow, fillCtl, h('div.sve-sub', { text: 'Stroke' }), ...strokeRows, ...(look.length ? [h('div.sve-sub', { text: 'Layer' }), ...look] : []));
    const pb = (label: string, title: string, fn: () => void) => btn(label, title, fn, '.txt.wide');
    const corners = sec('Corners', isOpen('Corners', true), h('div.sve-row', {}, numIn('Radius', opt.radius, 0, 1e5, 1, (v) => (opt.radius = v)), btn('Round', 'Round the corners: the selected nodes in the Node tool, else every corner of the selection', () => roundSel(opt.radius), '.txt'), btn('Square', 'Remove the rounding', () => roundSel(0), '.txt')),
      h('div.sve-note', { text: 'Live corners, like Illustrator’s: in the Node tool (N) each corner has a dot; drag it to round that corner (or every selected one). The rounding stays editable.' }));
    const path = sec('Path', isOpen('Path', true), h('div.sve-grid', {},
      pb('Union', 'Union (Ctrl++)', () => bool('union')), pb('Difference', 'Bottom minus the others (Ctrl+-)', () => bool('diff')), pb('Intersection', 'Intersection (Ctrl+*)', () => bool('inter')), pb('Exclusion', 'Exclusion: where an odd number overlap (Ctrl+^)', () => bool('xor')),
      pb('Division', 'Cut into every region (Ctrl+/)', division), pb('Cut out', 'Top shape cuts the others, keeping both pieces', cutOut), pb('Combine', 'One path from many (Ctrl+K)', combine), pb('Break apart', 'One path per piece (Ctrl+Shift+K)', breakApart),
      pb('Outline stroke', 'The stroke as a filled shape (Ctrl+Alt+C)', outlineStroke), pb('Object to path', 'Shapes become paths (Ctrl+Shift+C)', () => { const r = toPath(sel); if (r.changed) done(); }), pb('Reverse', 'Reverse the direction', reverse), pb('Simplify', 'Fewer nodes, smoother (Ctrl+L)', simplify)),
      h('div.sve-row', {}, numIn('Offset', opt.offset, -1e4, 1e4, 1, (v) => (opt.offset = v)), btn('Outset', 'Grow by the offset (Ctrl+))', () => offset(Math.abs(opt.offset)), '.txt'), btn('Inset', 'Shrink by the offset (Ctrl+()', () => offset(-Math.abs(opt.offset)), '.txt')),
      h('div.sve-row', {}, numIn('Roughness', opt.rough, 0, 100, 0.5, (v) => (opt.rough = v)), btn('Roughen', 'Jagged, hand-made edges (like Inkscape’s Roughen)', roughen, '.txt')));
    const ab = (d: string, title: string, fn: () => void) => btn(icon(d), title, fn);
    const align = sec('Align and distribute', isOpen('Align and distribute', false), h('div.sve-row', {}, select('Relative to', opt.align, [['sel', 'Selection'], ['page', 'Page'], ['first', 'First selected'], ['big', 'Biggest']], (v) => (opt.align = v))),
      h('div.sve-row', {}, ab('M3 2v16M6 6h10v3H6zM6 11h6v3H6z', 'Left edges', () => alignSel('x', 0)), ab('M10 2v16M4 6h12v3H4zM6 11h8v3H6z', 'Centers on the vertical axis', () => alignSel('x', 0.5)), ab('M17 2v16M4 6h10v3H4zM8 11h6v3H8z', 'Right edges', () => alignSel('x', 1)),
        ab('M2 3h16M6 6v10h3V6zM11 6v6h3V6z', 'Top edges', () => alignSel('y', 0)), ab('M2 10h16M6 4v12h3V4zM11 6v8h3V6z', 'Centers on the horizontal axis', () => alignSel('y', 0.5)), ab('M2 17h16M6 4v10h3V4zM11 8v6h3V8z', 'Bottom edges', () => alignSel('y', 1))),
      h('div.sve-row', {}, btn('Distribute ↔', 'Even spacing across (centers)', () => distribute('x'), '.txt'), btn('Distribute ↕', 'Even spacing down (centers)', () => distribute('y'), '.txt'), btn('Center on page', 'Move the selection to the page’s center', () => { const k = opt.align; opt.align = 'page'; alignSel('x', 0.5); alignSel('y', 0.5); opt.align = k; }, '.txt')));
    const rep = sec('Repeat', isOpen('Repeat', false),
      h('div.sve-row', {}, numIn('Copies', opt.rcount, 2, 200, 1, (v) => (opt.rcount = Math.round(v))), select('', opt.rcenter, [['page', 'Around the page center'], ['sel', 'Around the selection center'], ['below', 'Around a point below it']], (v) => (opt.rcenter = v)), btn('Radial', 'Copies turned around a center (Illustrator’s Repeat › Radial)', radial, '.txt')),
      h('div.sve-row', {}, numIn('Columns', opt.gcols, 1, 100, 1, (v) => (opt.gcols = Math.round(v))), numIn('Rows', opt.grows, 1, 100, 1, (v) => (opt.grows = Math.round(v))), numIn('Gap', opt.ggap, -1e4, 1e4, 1, (v) => (opt.ggap = v)), btn('Grid', 'Copies in rows and columns', gridRepeat, '.txt')),
      h('div.sve-row', {}, btn('Mirror ↔', 'A copy flipped across the page’s vertical middle', () => mirror(true), '.txt'), btn('Mirror ↕', 'A copy flipped across the page’s horizontal middle', () => mirror(false), '.txt'),
        btn('Wrap copies', 'Copies across the page edges, so the tile repeats without seams', wrapCopies, '.txt')),
      h('div.sve-row', {}, numIn('Jitter', opt.jit, 0, 2, 0.05, (v) => (opt.jit = v)), btn('Jitter', 'Move, turn and scale each selected object a little at random', jitter, '.txt')));
    side.replaceChildren(fs, corners, path, align, rep, sec('Objects', isOpen('Objects', true), objectsList()));
  }
  function setGradientQuiet(a: string, b: string) { const e = sel[0]; const g = e && gradOf(e); if (!g) return; const id = getSt(e, 'fill').match(/#([^)'"]+)/)![1]; const st = live.querySelectorAll('#' + CSS.escape(id) + ' stop'); if (st[0]) st[0].setAttribute('stop-color', a); if (st[st.length - 1]) st[st.length - 1].setAttribute('stop-color', b); }
  function objectsList(): HTMLElement {
    const list = h('div.sve-objs'); const rows: HTMLElement[] = [];
    const walk = (p: Element, depth: number) => {
      for (const c of Array.from(p.children).reverse()) {
        if (!editable(c)) continue; const hidden = getSt(c, 'display') === 'none'; const lk = c.hasAttribute('data-sp-lock');
        const name = c.getAttribute('inkscape:label') || c.getAttribute('id') || `${c.tagName.toLowerCase()}${c.tagName === 'text' ? ' “' + (c.textContent || '').slice(0, 16) + '”' : ''}`;
        const row = h('div.sve-obj' + (sel.includes(c) ? '.on' : ''), { style: { paddingLeft: 4 + depth * 14 + 'px' }, title: 'Click: select · Shift+click: add · double-click: rename' },
          h('button.sve-eye' + (hidden ? '.off' : ''), { type: 'button', title: hidden ? 'Show' : 'Hide', html: hidden ? '◌' : '●', onclick: (ev: Event) => { ev.stopPropagation(); mark(); setSt(c, 'display', hidden ? null : 'none'); done(); } }),
          h('button.sve-lock' + (lk ? '.on' : ''), { type: 'button', title: lk ? 'Unlock' : 'Lock (can’t be picked in the drawing)', html: lk ? '🔒' : '🔓', onclick: (ev: Event) => { ev.stopPropagation(); mark(); if (lk) c.removeAttribute('data-sp-lock'); else { c.setAttribute('data-sp-lock', ''); sel = sel.filter((x) => x !== c); } done(); } }),
          h('span.sve-on', { text: (c.tagName.toLowerCase() === 'g' ? (isLayer(c) ? '▤ ' : '▣ ') : '') + name }));
        row.addEventListener('click', (ev) => { if (locked(c)) return; sel = (ev as MouseEvent).shiftKey ? (sel.includes(c) ? sel.filter((x) => x !== c) : [...sel, c]) : [c]; styleFromSel(); afterSel(); });
        row.addEventListener('dblclick', () => { const sp = row.querySelector('.sve-on') as HTMLElement; const inp = h('input.sve-ren', { value: c.getAttribute('id') || '' }) as HTMLInputElement; sp.replaceWith(inp); inp.focus(); inp.select();
          const fin = (ok: boolean) => { const v = inp.value.trim().replace(/[^\w-]/g, '_'); if (ok && v && !/^\d/.test(v) && (!live.querySelector('#' + v) || live.querySelector('#' + v) === c)) { mark(); c.setAttribute('id', v); done(); } else renderSide(); };
          inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') fin(true); if (ev.key === 'Escape') fin(false); }); inp.addEventListener('blur', () => fin(true)); });
        rows.push(row); if (c.tagName.toLowerCase() === 'g' && depth < 4) walk(c, depth + 1);
      }
    };
    walk(live, 0); if (!rows.length) rows.push(h('div.sve-note', { text: 'Nothing drawn yet' }));
    list.append(...rows); return list;
  }
  function afterSel() { nodeSel.clear(); if (tool === 'node') loadEdits(); renderSide(); renderCtx(); draw(); const b = bbox(); say(sel.length ? `${sel.length} selected · ${sel.map((x) => x.tagName.toLowerCase()).filter((v, i, a) => a.indexOf(v) === i).join(', ')}${b ? ` · ${fmt(b.x1 - b.x0)} × ${fmt(b.y1 - b.y0)}` : ''}` : ''); }

  // ---------------------------------------------------------------- object actions
  function order(k: 'top' | 'up' | 'down' | 'bottom') { if (!sel.length) return; mark(); for (const e of k === 'down' || k === 'top' ? docOrder(sel) : docOrder(sel).reverse()) { const p = e.parentElement!;
    if (k === 'top') p.appendChild(e); else if (k === 'bottom') { let f = p.firstElementChild; while (f && !editable(f)) f = f.nextElementSibling; p.insertBefore(e, f); } else if (k === 'up') { let n = e.nextElementSibling; while (n && !editable(n)) n = n.nextElementSibling; if (n) p.insertBefore(n, e); } else { let n = e.previousElementSibling; while (n && !editable(n)) n = n.previousElementSibling; if (n) p.insertBefore(e, n); } }
    done(); }
  function flip(hz: boolean) { const b = bbox(); if (!b) return; const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; changeSel((e) => xformEl(e, about(cx, cy, Sc(hz ? -1 : 1, hz ? 1 : -1)), tf(e))); }
  function rotSel(deg: number) { const b = bbox(); if (!b) return; const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; changeSel((e) => xformEl(e, about(cx, cy, R((deg * Math.PI) / 180)), tf(e))); }
  function duplicate() { if (!sel.length) return; mark(); sel = docOrder(sel).map((e) => { const c = e.cloneNode(true) as Element; c.removeAttribute('id'); e.parentElement!.insertBefore(c, docOrder(sel).at(-1)!.nextSibling); return c; }); done(); }
  function del() { if (!sel.length) return; mark(); sel.forEach((e) => e.remove()); sel = []; pathEdits = []; done(); afterSel(); }
  function group() { if (!sel.length) return; mark(); const L = docOrder(sel); const last = L.at(-1)!; const g = document.createElementNS(NS, 'g'); last.parentElement!.insertBefore(g, last.nextSibling);
    const gm = ctm(g); for (const e of L) { const m = mul(inv(gm), ctm(e)); g.appendChild(e); e.setAttribute('transform', mStr(m)); }
    sel = [g]; done(); afterSel(); }
  function ungroup() { const gs = sel.filter((e) => e.tagName.toLowerCase() === 'g'); if (!gs.length) return; mark(); const out: Element[] = sel.filter((e) => !gs.includes(e));
    for (const g of gs) { const gm = tf(g); const kids: Element[] = [];
      for (const c of Array.from(g.children)) { if (editable(c)) { c.setAttribute('transform', mStr(mul(gm, tf(c)))); kids.push(c); } g.parentElement!.insertBefore(c, g); }
      // the group's own style passes to its children (where they don't set it)
      for (const a of STYLE_KEYS) { const v = getSt(g, a); if (v) kids.forEach((c) => { if (!getSt(c, a)) setSt(c, a, v); }); }
      out.push(...kids); g.remove(); }
    sel = out; done(); afterSel(); }
  /** Shapes become paths (their transform kept). */
  function toPath(list = sel, record = true): { out: Element[]; changed: boolean } {
    let changed = false; const out: Element[] = [];
    for (const e of list) { const tag = e.tagName.toLowerCase(); if (tag === 'path' || tag === 'g' || tag === 'text') { out.push(e); continue; } const d = shapeToD(e); if (!d) { out.push(e); continue; }
      if (!changed && record) mark(); changed = true; const p = document.createElementNS(NS, 'path');
      for (const a of Array.from(e.attributes)) if (!['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'points'].includes(a.name)) p.setAttribute(a.name, a.value);
      p.setAttribute('d', d); e.replaceWith(p); out.push(p); }
    if (changed) sel = sel.map((x) => (list.includes(x) ? out[list.indexOf(x)] : x));
    return { out, changed };
  }
  /** A new path with polygons given in document space, placed like `like` (its parent, its style). */
  function polyPath(g: MPoly, like: Element, before: Node | null = like.nextSibling) {
    const P = like.parentElement || live; const m = inv(ctm(P === live ? null : P)); const loc = g.map((p) => p.map((r) => r.map((v) => { const q = ap(m, v[0], v[1]); return [q.x, q.y] as [number, number]; })));
    const e = document.createElementNS(NS, 'path'); copyStyle(like, e); e.setAttribute('d', polysToD(loc, (0.5 / view.z) / det(m))); P.insertBefore(e, before); return e;
  }
  const step = () => 0.6 / view.z;
  const areaOf = (e: Element) => (e.tagName.toLowerCase() === 'g' ? union(...Array.from(e.querySelectorAll('path,rect,circle,ellipse,polygon,polyline,line')).map((c) => fillArea(c, ctm(c), step(), getSt(c, 'fill-rule') || 'nonzero'))) : fillArea(e, ctm(e), step(), getSt(e, 'fill-rule') || 'nonzero'));
  const shapesSel = () => docOrder(sel).filter((e) => e.tagName.toLowerCase() !== 'text');
  function bool(k: 'union' | 'diff' | 'inter' | 'xor') {
    const L = shapesSel(); if (L.length < (k === 'union' ? 1 : 2)) { say('Select two or more shapes'); return; } const G = L.map(areaOf);
    const r = k === 'union' ? union(...G) : k === 'diff' ? diff(G[0], ...G.slice(1)) : k === 'inter' ? G.slice(1).reduce((a, b) => inter(a, b), G[0]) : xor(...G);
    mark(); const like = k === 'diff' ? L[0] : L.at(-1)!; const e = polyPath(r, like); L.forEach((x) => x.remove()); sel = [e]; done(); afterSel();
    say(mpArea(r) > 0 ? `${k === 'union' ? 'Union' : k === 'diff' ? 'Difference' : k === 'inter' ? 'Intersection' : 'Exclusion'} done` : 'Nothing left');
  }
  function division() { const L = shapesSel(); if (L.length < 2) { say('Select two or more shapes'); return; } const regs = planarRegions(L.map(areaOf)); mark(); const last = L.at(-1)!; const nx = last.nextSibling;
    const out = regs.map((r) => polyPath([r.g], L[r.src], nx)); L.forEach((x) => x.remove()); sel = out; done(); afterSel(); say(`${out.length} pieces`); }
  function cutOut() { const L = shapesSel(); if (L.length < 2) { say('Select the cutter on top and what it cuts'); return; } const top = L.at(-1)!; const cut = areaOf(top); mark(); const out: Element[] = [];
    for (const e of L.slice(0, -1)) { const g = areaOf(e); for (const part of [inter(g, cut), diff(g, cut)]) if (mpArea(part) > 1e-6) out.push(polyPath(part, e)); e.remove(); } top.remove(); sel = out; done(); afterSel(); }
  function combine() { const L = docOrder(sel).filter((e) => e.tagName.toLowerCase() !== 'text' && e.tagName.toLowerCase() !== 'g'); if (L.length < 2) return; mark(); const first = toPath([L[0]], false).out[0]; const fm = inv(ctm(first));
    const sps: Spline[] = []; for (const e of L) sps.push(...mapSpl(elementSplines(e), mul(fm, ctm(e)))); clearLive(first); first.setAttribute('d', splinesToD(sps)); L.slice(1).forEach((x) => x.remove()); sel = [first]; done(); afterSel(); }
  function breakApart() { const L = sel.filter((e) => e.tagName.toLowerCase() === 'path'); if (!L.length) return; mark(); const out: Element[] = [];
    for (const e of L) { const sps = elementSplines(e); if (sps.length < 2) { out.push(e); continue; } for (const sp of sps) { const c = e.cloneNode(false) as Element; c.removeAttribute('id'); clearLive(c); c.setAttribute('d', splinesToD([sp])); e.parentElement!.insertBefore(c, e); out.push(c); } e.remove(); }
    sel = out; done(); afterSel(); }
  function outlineStroke() {
    const L = docOrder(sel).filter((e) => e.tagName.toLowerCase() !== 'text' && (getSt(e, 'stroke') || getComputedStyle(e).stroke) !== 'none'); if (!L.length) { say('Select shapes with a stroke'); return; } mark(); const out: Element[] = [];
    for (const e of L) {
      const cs = getComputedStyle(e); const m = ctm(e); const w = (parseFloat(getSt(e, 'stroke-width') || cs.strokeWidth) || 1) * det(m);
      const dash = (getSt(e, 'stroke-dasharray') || '').split(/[\s,]+/).map(Number).filter((v) => Number.isFinite(v)).map((v) => v * det(m));
      const lines = elementSplines(e).flatMap((sp) => { const pts = simplifyPts(splinePts(sp, m, step()), step() * 0.3); return dashes(pts, sp.closed, dash).map((pp, _i, all) => ({ pts: pp, closed: sp.closed && all.length === 1 && !dash.length })); });
      const g = strokeArea(lines, w, getSt(e, 'stroke-linejoin') || cs.strokeLinejoin || 'miter', getSt(e, 'stroke-linecap') || cs.strokeLinecap || 'butt');
      const p = polyPath(g, e); setSt(p, 'fill', getSt(e, 'stroke') || cs.stroke); setSt(p, 'fill-opacity', getSt(e, 'stroke-opacity') || null); for (const k of ['stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity']) setSt(p, k, null); setSt(p, 'stroke', 'none');
      const filled = (getSt(e, 'fill') || cs.fill) !== 'none'; if (filled) { setSt(e, 'stroke', 'none'); out.push(e); } else e.remove(); out.push(p);
    }
    sel = out; done(); afterSel();
  }
  function offset(d: number) { const L = shapesSel(); if (!L.length) return; mark(); sel = L.map((e) => { const p = polyPath(offsetArea(areaOf(e), d), e); e.remove(); return p; }); done(); afterSel(); }
  function eachPath(fn: (sps: Spline[], e: Element) => string) { const cand = sel.filter((e) => !['text', 'g'].includes(e.tagName.toLowerCase())); if (!cand.length) { say('Select shapes or paths'); return; } mark(); const L = toPath(cand, false).out; for (const e of L) { const d = fn(elementSplines(e), e); clearLive(e); e.setAttribute('d', d); } sel = sel.map((x) => x); done(); afterSel(); }
  const diag = (e: Element) => { const b = bboxOf(e); return b ? Math.hypot(b.x1 - b.x0, b.y1 - b.y0) : 100; };
  function simplify() { eachPath((sps, e) => { const k = diag(e) / det(ctm(e)); return sps.map((sp) => { const pts = simplifyPts(splinePts(sp, I, k * 0.002), k * 0.004); return smoothPathD(pts, sp.closed, 1.0); }).join(' '); }); }
  function roughen() { let seed = 1; eachPath((sps, e) => { const k = diag(e) / det(ctm(e)); return sps.map((sp) => smoothPathD(roughPts(splinePts(sp, I, k * 0.01), sp.closed, k * 0.025, (opt.rough * k) / 100, seed++ * 17), sp.closed, 0.3)).join(' '); }); }
  function reverse() { eachPath((sps) => splinesToD(sps.map((sp) => ({ closed: sp.closed, n: [...sp.n].reverse().map((a) => ({ ...a, ix: a.ox, iy: a.oy, ox: a.ix, oy: a.iy })) })))); }
  function refRect(): { x0: number; y0: number; x1: number; y1: number } | null {
    if (opt.align === 'page') return { x0: box[0], y0: box[1], x1: box[0] + box[2], y1: box[1] + box[3] };
    if (opt.align === 'first') return bboxOf(sel[0]); if (opt.align === 'big') { let best: any = null, ba = -1; for (const e of sel) { const b = bboxOf(e); if (b && (b.x1 - b.x0) * (b.y1 - b.y0) > ba) { ba = (b.x1 - b.x0) * (b.y1 - b.y0); best = b; } } return best; }
    return bbox();
  }
  function alignSel(ax: 'x' | 'y', f: number) { const r = refRect(); if (!r || !sel.length) return; mark(); for (const e of sel) { const b = bboxOf(e); if (!b) continue; const d = ax === 'x' ? r.x0 + (r.x1 - r.x0) * f - (b.x0 + (b.x1 - b.x0) * f) : r.y0 + (r.y1 - r.y0) * f - (b.y0 + (b.y1 - b.y0) * f); xformEl(e, ax === 'x' ? T(d, 0) : T(0, d), tf(e)); } done(); }
  function distribute(ax: 'x' | 'y') { if (sel.length < 3) { say('Select three or more'); return; } const L = sel.map((e) => ({ e, b: bboxOf(e)! })).filter((x) => x.b).map((x) => ({ ...x, c: ax === 'x' ? (x.b.x0 + x.b.x1) / 2 : (x.b.y0 + x.b.y1) / 2 })).sort((a, b) => a.c - b.c);
    mark(); const a = L[0].c, z = L.at(-1)!.c; L.forEach((x, i) => { const d = a + ((z - a) * i) / (L.length - 1) - x.c; xformEl(x.e, ax === 'x' ? T(d, 0) : T(0, d), tf(x.e)); }); done(); }
  function cloneAt(e: Element, m: M, parent: Element | null = null) { const c = e.cloneNode(true) as Element; c.removeAttribute('id'); c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id')); (parent || e.parentElement!).appendChild(c); xformEl(c, m, tf(e)); return c; }
  function radial() { const b = bbox(); if (!b) return; const n = Math.max(2, opt.rcount); const cx = opt.rcenter === 'page' ? box[0] + box[2] / 2 : (b.x0 + b.x1) / 2, cy = opt.rcenter === 'page' ? box[1] + box[3] / 2 : opt.rcenter === 'sel' ? (b.y0 + b.y1) / 2 : b.y1 + (b.y1 - b.y0);
    mark(); const L = docOrder(sel); const g = document.createElementNS(NS, 'g'); L.at(-1)!.parentElement!.insertBefore(g, L.at(-1)!.nextSibling); for (const e of L) g.appendChild(e);
    for (let k = 1; k < n; k++) for (const e of L) cloneAt(e, about(cx, cy, R((k * 2 * Math.PI) / n)), g);
    sel = [g]; done(); afterSel(); }
  function gridRepeat() { const b = bbox(); if (!b) return; mark(); const L = docOrder(sel); const g = document.createElementNS(NS, 'g'); L.at(-1)!.parentElement!.insertBefore(g, L.at(-1)!.nextSibling); for (const e of L) g.appendChild(e);
    const w = b.x1 - b.x0 + opt.ggap, hh = b.y1 - b.y0 + opt.ggap; for (let r = 0; r < opt.grows; r++) for (let c = 0; c < opt.gcols; c++) if (r || c) for (const e of L) cloneAt(e, T(c * w, r * hh), g);
    sel = [g]; done(); afterSel(); }
  function mirror(hz: boolean) { if (!sel.length) return; mark(); const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2; sel = [...sel, ...docOrder(sel).map((e) => cloneAt(e, about(cx, cy, Sc(hz ? -1 : 1, hz ? 1 : -1))))]; done(); afterSel(); }
  function wrapCopies() { if (!sel.length) return; mark(); let n = 0; const out = [...sel];
    for (const e of docOrder(sel)) { const b = bboxOf(e); if (!b) continue; for (const dx of [-box[2], 0, box[2]]) for (const dy of [-box[3], 0, box[3]]) { if (!dx && !dy) continue;
      if (b.x1 + dx > box[0] && b.x0 + dx < box[0] + box[2] && b.y1 + dy > box[1] && b.y0 + dy < box[1] + box[3]) { out.push(cloneAt(e, T(dx, dy))); n++; } } }
    sel = out; done(); afterSel(); say(n ? `${n} wrap copies: the tile now repeats without seams` : 'Nothing crosses the page edges'); }
  function jitter() { if (!sel.length) return; mark(); let s = Date.now() % 9973; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280) * 2 - 1;
    for (const e of sel) { const b = bboxOf(e); if (!b) continue; const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, sz = Math.max(b.x1 - b.x0, b.y1 - b.y0); const k = opt.jit;
      xformEl(e, mul(T(rnd() * k * sz, rnd() * k * sz), about(cx, cy, mul(R(rnd() * k * Math.PI), Sc(1 + rnd() * k * 0.5, 1 + rnd() * k * 0.5)))), tf(e)); } done(); }

  // ---------------------------------------------------------------- nodes
  const keyParts = (k: string) => k.split(':').map(Number) as [number, number, number];
  function eachSelNode(fn: (pe: PE, sp: Spline, a: SNode, i: number, si: number) => void) { for (const k of nodeSel) { const [pi, si, i] = keyParts(k); const pe = pathEdits[pi]; const sp = pe?.sps[si]; if (sp?.n[i]) fn(pe, sp, sp.n[i], i, si); } }
  const touched = () => new Set([...nodeSel].map((k) => keyParts(k)[0]));
  function nodeEdit(fn: () => void) { if (!nodeSel.size) { say('Select nodes first (click, Shift+click, drag a box)'); return; } mark(); fn(); for (const pi of touched()) if (pathEdits[pi]) writePath(pathEdits[pi]); done(); }
  function nodeType(k: 'cusp' | 'smooth' | 'sym') { nodeEdit(() => eachSelNode((_pe, sp, a, i) => {
    if (k === 'cusp') return; const N = sp.n.length; const pv = sp.n[(i - 1 + N) % N], nx = sp.n[(i + 1) % N];
    let dx = nx.x - pv.x, dy = nx.y - pv.y; const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
    const li = Math.max(Math.hypot(a.ix - a.x, a.iy - a.y), Math.hypot(pv.x - a.x, pv.y - a.y) / 3), lo = Math.max(Math.hypot(a.ox - a.x, a.oy - a.y), Math.hypot(nx.x - a.x, nx.y - a.y) / 3); const m = (li + lo) / 2;
    a.ix = a.x - dx * (k === 'sym' ? m : li); a.iy = a.y - dy * (k === 'sym' ? m : li); a.ox = a.x + dx * (k === 'sym' ? m : lo); a.oy = a.y + dy * (k === 'sym' ? m : lo); })); }
  function segType(curve: boolean) { nodeEdit(() => eachSelNode((_pe, sp, a, i) => { const N = sp.n.length; const nk = (i + 1) % N; if (!sp.closed && i === N - 1) return; const b = sp.n[nk]; if (![...nodeSel].some((k) => keyParts(k)[2] === nk)) return;
    if (curve) { const dx = b.x - a.x, dy = b.y - a.y; a.ox = a.x + dx / 3 - dy / 6; a.oy = a.y + dy / 3 + dx / 6; b.ix = b.x - dx / 3 - dy / 6; b.iy = b.y - dy / 3 + dx / 6; } else { a.ox = a.x + (b.x - a.x) / 3; a.oy = a.y + (b.y - a.y) / 3; b.ix = b.x + (a.x - b.x) / 3; b.iy = b.y + (a.y - b.y) / 3; } })); }
  function shiftRadii(pe: PE, si: number, from: number, d: number) { const r: Record<string, number> = {}; for (const [k, v] of Object.entries(pe.radii)) { const [s, i] = k.split(':').map(Number); r[s === si && i >= from ? s + ':' + (i + d) : k] = v; } pe.radii = r; }
  function splitSeg(pe: PE, si: number, i: number, t: number) {
    const sp = pe.sps[si]; const N = sp.n.length; const a = sp.n[i], b = sp.n[(i + 1) % N]; const L = (p: number, q: number) => p + (q - p) * t;
    const p01x = L(a.x, a.ox), p01y = L(a.y, a.oy), p12x = L(a.ox, b.ix), p12y = L(a.oy, b.iy), p23x = L(b.ix, b.x), p23y = L(b.iy, b.y);
    const q0x = p01x + (p12x - p01x) * t, q0y = p01y + (p12y - p01y) * t, q1x = p12x + (p23x - p12x) * t, q1y = p12y + (p23y - p12y) * t;
    a.ox = p01x; a.oy = p01y; b.ix = p23x; b.iy = p23y; shiftRadii(pe, si, i + 1, 1);
    sp.n.splice(i + 1, 0, { x: q0x + (q1x - q0x) * t, y: q0y + (q1y - q0y) * t, h: 1, t: 0.05, ix: q0x, iy: q0y, ox: q1x, oy: q1y }); return i + 1;
  }
  function addMid() { const add: [number, number, number][] = []; eachSelNode((_pe, sp, _a, i, si) => { const N = sp.n.length; const nk = (i + 1) % N; if (!sp.closed && i === N - 1) return; const pi = pathEdits.indexOf(_pe); if (nodeSel.has(pi + ':' + si + ':' + nk)) add.push([pi, si, i]); });
    if (!add.length) { say('Select two neighboring nodes'); return; } nodeEdit(() => { add.sort((a, b) => b[2] - a[2]).forEach(([pi, si, i]) => splitSeg(pathEdits[pi], si, i, 0.5)); nodeSel.clear(); }); }
  function delNodes() { nodeEdit(() => { const by = new Map<string, number[]>(); for (const k of nodeSel) { const [pi, si, i] = keyParts(k); const kk = pi + ':' + si; (by.get(kk) || by.set(kk, []).get(kk)!).push(i); }
    for (const [kk, is] of by) { const [pi, si] = kk.split(':').map(Number); const pe = pathEdits[pi]; is.sort((a, b) => b - a).forEach((i) => { pe.sps[si].n.splice(i, 1); delete pe.radii[si + ':' + i]; shiftRadii(pe, si, i + 1, -1); }); }
    for (const pe of pathEdits) pe.sps = pe.sps.filter((s) => s.n.length > 1); nodeSel.clear(); }); }
  function breakAt() { nodeEdit(() => { const ks = [...nodeSel].map(keyParts).sort((a, b) => b[2] - a[2]);
    for (const [pi, si, i] of ks) { const pe = pathEdits[pi]; const sp = pe.sps[si]; if (!sp) continue;
      if (sp.closed) { const n = [...sp.n.slice(i), ...sp.n.slice(0, i), { ...sp.n[i] }]; pe.sps[si] = { closed: false, n }; }
      else if (i > 0 && i < sp.n.length - 1) { const a = sp.n.slice(0, i + 1), b = [{ ...sp.n[i] }, ...sp.n.slice(i + 1)]; pe.sps.splice(si, 1, { closed: false, n: a }, { closed: false, n: b }); } }
    pathEdits.forEach((pe) => (pe.radii = {})); nodeSel.clear(); }); }
  function joinEnds() { const ks = [...nodeSel].map(keyParts); if (ks.length !== 2 || ks[0][0] !== ks[1][0]) { say('Select two end nodes of one path'); return; } const pe = pathEdits[ks[0][0]]; const [, s1, i1] = ks[0], [, s2, i2] = ks[1];
    const A = pe.sps[s1], B = pe.sps[s2]; if (A.closed || B.closed) return; const endA = i1 === A.n.length - 1, startA = i1 === 0, endB = i2 === B.n.length - 1, startB = i2 === 0; if (!(endA || startA) || !(endB || startB)) { say('Select end nodes'); return; }
    nodeEdit(() => { if (s1 === s2) { A.closed = true; } else { const a = endA ? A.n : [...A.n].reverse().map((x) => ({ ...x, ix: x.ox, iy: x.oy, ox: x.ix, oy: x.iy })); const b = startB ? B.n : [...B.n].reverse().map((x) => ({ ...x, ix: x.ox, iy: x.oy, ox: x.ix, oy: x.iy }));
      pe.sps[s1] = { closed: false, n: [...a, ...b] }; pe.sps.splice(s2, 1); } pe.radii = {}; nodeSel.clear(); }); }
  /** Round corners: the selected nodes in the Node tool, else every corner of the selected objects. */
  function roundSel(r: number) {
    if (tool === 'node' && nodeSel.size) { nodeEdit(() => eachSelNode((pe, sp, _a, i, si) => { pe.radii[si + ':' + i] = Math.min(r, maxRadius(sp, i) * 4); })); return; }
    const L = sel.filter((e) => !['text', 'g'].includes(e.tagName.toLowerCase())); if (!L.length) { say('Select shapes first'); return; } mark();
    const ps = toPath(L, false).out; for (const el of ps) { const base = el.getAttribute('data-sp-base'); const sps = svgSplines(base || el.getAttribute('d') || '', { fit: false, margin: 0, flipY: false }); const radii: Record<string, number> = {};
      if (r > 0) sps.forEach((sp, si) => sp.n.forEach((_a, i) => { if (maxRadius(sp, i) > 0) radii[si + ':' + i] = r; })); writePath({ el, sps, radii, live: !!base }); }
    if (tool === 'node') loadEdits(); done();
  }

  // ---------------------------------------------------------------- shape builder
  function startBuilder() {
    const L = shapesSel(); if (L.length < 1) { builder = null; say('Shape builder: select shapes first'); return; }
    const regs = planarRegions(L.map(areaOf)); builder = { regs: regs.map((r) => ({ g: r.g, el: null, src: L[r.src] })), hover: -1, trail: new Set(), alt: false };
  }
  const regionAt = (q: P2) => { if (!builder) return -1; for (let i = builder.regs.length - 1; i >= 0; i--) if (inPoly(builder.regs[i].g, q.x, q.y)) return i; return -1; };
  function builderApply(ids: number[], del: boolean) {
    const B = builder!; if (!ids.length) return; mark();
    // the first action replaces the shapes by their regions
    if (B.regs.some((r) => !r.el)) { const srcs = [...new Set(B.regs.map((r) => r.src))]; const after = docOrder(srcs).at(-1)!; const nx = after.nextSibling;
      for (const r of B.regs) r.el = polyPath([r.g], r.src, nx); srcs.forEach((x) => x.remove()); }
    if (del) { for (const i of ids) B.regs[i].el!.remove(); B.regs = B.regs.filter((_, i) => !ids.includes(i)); }
    else if (ids.length > 1) { const g = union(...ids.map((i) => [B.regs[i].g] as MPoly)); const keep = B.regs[ids[0]]; const e = polyPath(g, keep.el!, keep.el!); ids.forEach((i) => B.regs[i].el!.remove());
      const rest = B.regs.filter((_, i) => !ids.includes(i)); B.regs = [...rest, ...g.map((p) => ({ g: p, el: e, src: e }))]; }
    sel = [...new Set(B.regs.map((r) => r.el!))].filter((x) => x.isConnected); B.trail.clear(); done(); renderCtx();
  }

  // ---------------------------------------------------------------- pointer
  function drag(e: PointerEvent, move: (q: P2, ev: PointerEvent) => void, end?: (moved: boolean, ev: PointerEvent) => void, thresh = 3) {
    try { stage.setPointerCapture(e.pointerId); } catch { /* */ } let moved = false;
    const mv = (ev: PointerEvent) => { if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < thresh) return; moved = true; move(toDoc(ev.clientX, ev.clientY), ev); };
    const up = (ev: PointerEvent) => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); end?.(moved, ev); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  }
  let space = false;
  function pan(e: PointerEvent) { const x0 = view.x, y0 = view.y; stage.classList.add('panning'); drag(e, (_q, ev) => { view.x = x0 + ev.clientX - e.clientX; view.y = y0 + ev.clientY - e.clientY; draw(); }, () => stage.classList.remove('panning'), 0); }
  ui.addEventListener('pointerdown', (e) => {
    const t = e.target as Element; if (e.button !== 0 || space) return;
    const hh = t.getAttribute('data-h'), nd = t.getAttribute('data-nd'), hd = t.getAttribute('data-hd'), cw = t.getAttribute('data-cw');
    if (hh) { e.preventDefault(); e.stopPropagation(); return boxDrag(e, hh); }
    if (cw) { e.preventDefault(); e.stopPropagation(); return cornerDrag(e, cw); }
    if (nd) { e.preventDefault(); e.stopPropagation();
      if (e.shiftKey) { nodeSel.has(nd) ? nodeSel.delete(nd) : nodeSel.add(nd); draw(); return; }
      if (!nodeSel.has(nd)) { nodeSel = new Set([nd]); draw(); }
      const keys = [...nodeSel]; const start = keys.map((k) => { const [pi, si, i] = keyParts(k); return { ...pathEdits[pi].sps[si].n[i] }; }); let began = false; const q0 = toDoc(e.clientX, e.clientY);
      drag(e, (q0q) => { const q = snapP(q0q); if (!began) { mark(); began = true; }
        keys.forEach((k, j) => { const [pi, si, i] = keyParts(k); const pe = pathEdits[pi]; const lm = inv(ctm(pe.el)); const d0 = ap(lm, q0.x, q0.y), d1 = ap(lm, q.x, q.y); const lx = d1.x - d0.x, ly = d1.y - d0.y; const a = pe.sps[si].n[i], s0 = start[j];
          Object.assign(a, { x: s0.x + lx, y: s0.y + ly, ix: s0.ix + lx, iy: s0.iy + ly, ox: s0.ox + lx, oy: s0.oy + ly }); });
        for (const pi of touched()) writePath(pathEdits[pi]); draw(); }, (m) => { if (m) done(); });
      return; }
    if (hd) { e.preventDefault(); e.stopPropagation(); const [pi, si, i] = keyParts(hd); const w = hd.split(':')[3]; const pe = pathEdits[pi]; const a = pe.sps[si].n[i]; let began = false; const lm = inv(ctm(pe.el));
      drag(e, (q, ev) => { if (!began) { mark(); began = true; } const l = ap(lm, q.x, q.y); const [hx, hy, ox, oy] = w === 'i' ? ['ix', 'iy', 'ox', 'oy'] as const : ['ox', 'oy', 'ix', 'iy'] as const;
        (a as any)[hx] = l.x; (a as any)[hy] = l.y; if (!ev.altKey) { const L = Math.hypot((a as any)[ox] - a.x, (a as any)[oy] - a.y), d = Math.hypot(l.x - a.x, l.y - a.y) || 1; if (L > 1e-6) { (a as any)[ox] = a.x - ((l.x - a.x) / d) * L; (a as any)[oy] = a.y - ((l.y - a.y) / d) * L; } }
        writePath(pe); draw(); }, (m) => { if (m) done(); });
      return; }
  });
  ui.addEventListener('dblclick', (e) => {
    const cv = (e.target as Element).getAttribute('data-curve'); if (cv == null) return; const [pi, si] = cv.split(':').map(Number); const pe = pathEdits[pi]; const sp = pe.sps[si];
    const r = stageRect(); const mx = e.clientX - r.left, my = e.clientY - r.top; const m = mul(D, ctm(pe.el)); const N = sp.n.length; const seg = sp.closed ? N : N - 1; let best = { d: Infinity, i: 0, t: 0 };
    for (let i = 0; i < seg; i++) { const a = sp.n[i], b = sp.n[(i + 1) % N]; for (let k = 1; k < 48; k++) { const t = k / 48, u = 1 - t;
      const x = u * u * u * a.x + 3 * u * u * t * a.ox + 3 * u * t * t * b.ix + t * t * t * b.x, y = u * u * u * a.y + 3 * u * u * t * a.oy + 3 * u * t * t * b.iy + t * t * t * b.y; const p = ap(m, x, y); const d = Math.hypot(p.x - mx, p.y - my); if (d < best.d) best = { d, i, t }; } }
    mark(); const ni = splitSeg(pe, si, best.i, best.t); nodeSel = new Set([pi + ':' + si + ':' + ni]); writePath(pe); done();
  });
  function cornerDrag(e: PointerEvent, k: string) {
    const [pi, si, i] = keyParts(k); const pe = pathEdits[pi]; const sp = pe.sps[si]; const c = cornerInfo(sp, i)!; const a = sp.n[i]; const lm = inv(ctm(pe.el));
    const bx = c.dIn[0] + c.dOut[0], by = c.dIn[1] + c.dOut[1]; const bl = Math.hypot(bx, by) || 1; const f = 1 / Math.sin(c.th / 2) - 1;
    const targets = nodeSel.has(k) ? [...nodeSel].map(keyParts).filter(([p]) => p === pi) : [[pi, si, i] as [number, number, number]]; let began = false;
    drag(e, (q) => { if (!began) { mark(); began = true; } const l = ap(lm, q.x, q.y); const along = ((l.x - a.x) * bx + (l.y - a.y) * by) / bl; const r = Math.max(0, Math.min(maxRadius(sp, i), along / f));
      for (const [, s2, i2] of targets) pe.radii[s2 + ':' + i2] = Math.min(r, maxRadius(pe.sps[s2], i2)); writePath(pe); draw(); say(`Corner radius ${fmt(r)}`); }, (m) => { if (m) done(); }, 1);
  }
  function boxDrag(e: PointerEvent, hh: string) {
    const b = bbox(); if (!b) return; mark(); const base = sel.map(tf);
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; const corners = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
    const c0 = scr(cx, cy); const r = stageRect(); const a0 = Math.atan2(e.clientY - r.top - c0.y, e.clientX - r.left - c0.x);
    drag(e, (q0, ev) => { const q = snapP(q0); let m: M;
      if (hh[0] === 'r') { let deg = ((Math.atan2(ev.clientY - r.top - c0.y, ev.clientX - r.left - c0.x) - a0) * 180) / Math.PI; if (ev.shiftKey || ev.ctrlKey) deg = Math.round(deg / 15) * 15; m = about(cx, cy, R((deg * Math.PI) / 180)); showRotBadge(ev.clientX, ev.clientY, deg); }
      else { const i = +hh[1]; let ax: number, ay: number, sx = 1, sy = 1;
        if (hh[0] === 'c') { const o = ev.altKey ? [cx, cy] : corners[(i + 2) % 4]; ax = o[0]; ay = o[1]; const c = corners[i]; sx = (q.x - ax) / ((c[0] - ax) || 1e-9); sy = (q.y - ay) / ((c[1] - ay) || 1e-9); if (ev.shiftKey || ev.ctrlKey) { const k = Math.max(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx || 1) * k; sy = Math.sign(sy || 1) * k; } }
        else if (i === 0 || i === 2) { ay = ev.altKey ? cy : i === 0 ? b.y1 : b.y0; ax = cx; sy = (q.y - ay) / (((i === 0 ? b.y0 : b.y1) - ay) || 1e-9); } else { ax = ev.altKey ? cx : i === 1 ? b.x0 : b.x1; ay = cy; sx = (q.x - ax) / (((i === 1 ? b.x1 : b.x0) - ax) || 1e-9); }
        m = about(ax, ay, Sc(sx || 1e-3, sy || 1e-3)); }
      sel.forEach((x, k) => xformEl(x, m, base[k])); draw(); }, (moved) => { hideRotBadge(); if (moved) { done(); renderCtx(); } else undo.pop(); });
  }
  function finishPen(keep = true) {
    if (!pen) return; const p = pen; pen = null; p.el.classList.remove('sve-tmp');
    if (!keep || p.sp.n.length < 2) { p.el.remove(); if (!keep) undo.pop(); draw(); return; }
    straightHandles(p.sp); p.el.setAttribute('d', splinesToD([p.sp])); sel = [p.el]; done(); afterSel();
  }
  function down(e: PointerEvent) {
    stage.focus({ preventScroll: true });
    if (e.button === 1 || (e.button === 0 && space)) { e.preventDefault(); return pan(e); }
    if (e.button !== 0 || !root) return; e.preventDefault();
    const q = toDoc(e.clientX, e.clientY); const qs = snapP(q); const hit = pickTop(e.target, e.ctrlKey && tool === 'select');
    if (tool === 'select' || tool === 'node') {
      if (hit) {
        if (e.shiftKey) sel = sel.includes(hit) ? sel.filter((x) => x !== hit) : [...sel, hit]; else if (!sel.includes(hit)) sel = [hit];
        if (tool === 'node') { const r = toPath(sel); if (r.changed) done(); }
        styleFromSel(); afterSel();
        if (tool === 'select') { const base = sel.map(tf); const b0 = bbox(); let began = false;
          drag(e, (qq, ev) => { if (!began) { mark(); began = true; } let dx = qq.x - q.x, dy = qq.y - q.y; if (ev.ctrlKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
            if (opt.snap && b0) { const s = snapP({ x: b0.x0 + dx, y: b0.y0 + dy }); dx = s.x - b0.x0; dy = s.y - b0.y0; }
            sel.forEach((x, k) => xformEl(x, T(dx, dy), base[k])); draw(); }, (m) => { if (m) { done(); renderCtx(); } }); }
        return;
      }
      // empty: rubber band (objects, or nodes in the Node tool)
      const r0 = stageRect(); const band = S('rect', { class: 'sve-band' }); ui.append(band); const s0 = { x: e.clientX - r0.left, y: e.clientY - r0.top };
      drag(e, (_q, ev) => { const x = ev.clientX - r0.left, y = ev.clientY - r0.top; band.setAttribute('x', String(Math.min(x, s0.x))); band.setAttribute('y', String(Math.min(y, s0.y))); band.setAttribute('width', String(Math.abs(x - s0.x))); band.setAttribute('height', String(Math.abs(y - s0.y))); },
        (moved, ev) => { const x0 = Math.min(s0.x, ev.clientX - r0.left), x1 = Math.max(s0.x, ev.clientX - r0.left), y0 = Math.min(s0.y, ev.clientY - r0.top), y1 = Math.max(s0.y, ev.clientY - r0.top); band.remove();
          if (!moved) { if (tool === 'node' && nodeSel.size) { nodeSel.clear(); draw(); return; } sel = []; afterSel(); return; }
          if (tool === 'node' && pathEdits.length) { const ks = e.shiftKey ? new Set(nodeSel) : new Set<string>(); pathEdits.forEach((pe, pi) => { const m = mul(D, ctm(pe.el)); pe.sps.forEach((sp, si) => sp.n.forEach((a, i) => { const p = ap(m, a.x, a.y); if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) ks.add(pi + ':' + si + ':' + i); })); }); nodeSel = ks; draw(); return; }
          const items = Array.from(layer().children).filter((x) => editable(x) && !isLayer(x) && !locked(x) && getSt(x, 'display') !== 'none');
          const inside = items.filter((x) => { const b = bboxOf(x); if (!b) return false; const a = scr(b.x0, b.y0), c = scr(b.x1, b.y1); return a.x >= x0 && c.x <= x1 && a.y >= y0 && c.y <= y1; });
          sel = e.shiftKey ? [...new Set([...sel, ...inside])] : inside; styleFromSel(); afterSel(); });
      return;
    }
    if (tool === 'rect' || tool === 'ellipse' || tool === 'star' || tool === 'spiral') {
      mark(); const L = layer(); const l0 = local(qs, L);
      const el = tool === 'rect' ? addEl('rect', { x: l0.x, y: l0.y, width: 0, height: 0, ...(opt.rx ? { rx: opt.rx, ry: opt.rx } : {}) }) : tool === 'ellipse' ? addEl('ellipse', { cx: l0.x, cy: l0.y, rx: 0, ry: 0 }) : addEl('path', { d: '' });
      style(el); if (tool === 'spiral') setSt(el, 'fill', 'none'); if (tool === 'spiral' && !opt.strokeOn) setSt(el, 'stroke', opt.fill);
      const seed = (opt.seed = (opt.seed * 7 + 13) % 997);
      drag(e, (qq, ev) => { const l = local(snapP(qq), L); let w = l.x - l0.x, hh = l.y - l0.y;
        if (ev.ctrlKey && (tool === 'rect' || tool === 'ellipse')) { const k = Math.max(Math.abs(w), Math.abs(hh)); w = Math.sign(w || 1) * k; hh = Math.sign(hh || 1) * k; }
        const cx = ev.shiftKey ? l0.x - w : l0.x, cy = ev.shiftKey ? l0.y - hh : l0.y; const W = ev.shiftKey ? 2 * w : w, H = ev.shiftKey ? 2 * hh : hh;
        if (tool === 'rect') { el.setAttribute('x', String(fmt(Math.min(cx, cx + W)))); el.setAttribute('y', String(fmt(Math.min(cy, cy + H)))); el.setAttribute('width', String(fmt(Math.abs(W)))); el.setAttribute('height', String(fmt(Math.abs(H)))); }
        else if (tool === 'ellipse') { el.setAttribute('cx', String(fmt(cx + W / 2))); el.setAttribute('cy', String(fmt(cy + H / 2))); el.setAttribute('rx', String(fmt(Math.abs(W) / 2))); el.setAttribute('ry', String(fmt(Math.abs(H) / 2))); }
        else { let a = Math.atan2(hh, w); if (ev.ctrlKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12); const rr = Math.hypot(w, hh);
          el.setAttribute('d', tool === 'star' ? starD(l0.x, l0.y, rr, a, { ...opt, seed }) : spiralD(l0.x, l0.y, rr, a, opt.turns, opt.div, opt.inner)); }
        draw(); }, (moved) => { if (!moved) { el.remove(); undo.pop(); draw(); return; } sel = [el]; done(); afterSel(); });
      return;
    }
    if (tool === 'pencil' || tool === 'calli') {
      mark(); const L = layer(); const pts: [number, number][] = [[local(q, L).x, local(q, L).y]]; const tms = [performance.now()]; const el = addEl('path', { d: '' }) as SVGPathElement; style(el);
      if (tool === 'pencil') { setSt(el, 'fill', 'none'); if (!opt.strokeOn) setSt(el, 'stroke', opt.fill); } else { setSt(el, 'stroke', 'none'); setSt(el, 'fill', opt.fillOn ? opt.fill : opt.stroke); }
      const sc = det(mul(D, ctm(L === live ? null : L))); const widths: number[] = [opt.cw / sc];
      const calliD = () => { // left side out, right side back
        const Lf: [number, number][] = [], Rt: [number, number][] = [];
        for (let i = 0; i < pts.length; i++) { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; let nx = -(b[1] - a[1]), ny = b[0] - a[0]; const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l; const w = widths[i] / 2; Lf.push([pts[i][0] + nx * w, pts[i][1] + ny * w]); Rt.push([pts[i][0] - nx * w, pts[i][1] - ny * w]); }
        return [...Lf, ...Rt.reverse()];
      };
      drag(e, (qq) => { const l = local(qq, L); const last = pts[pts.length - 1]; const now = performance.now(); const sp = Math.hypot(l.x - last[0], l.y - last[1]) * sc / Math.max(1, now - tms[tms.length - 1]);
        pts.push([l.x, l.y]); tms.push(now); widths.push(Math.max(0.05, (opt.cw / sc) * (1 - opt.thin * Math.min(1, sp / 2.5))) * 0.5 + widths[widths.length - 1] * 0.5);
        el.setAttribute('d', tool === 'pencil' ? 'M' + pts.map((p) => `${fmt(p[0])} ${fmt(p[1])}`).join(' L') : 'M' + calliD().map((p) => `${fmt(p[0])} ${fmt(p[1])}`).join(' L') + 'Z'); }, (moved) => {
        if (!moved || pts.length < 2) { el.remove(); undo.pop(); draw(); return; }
        if (tool === 'pencil') { const closed = Math.hypot(pts[0][0] - pts.at(-1)![0], pts[0][1] - pts.at(-1)![1]) * sc < 8 && pts.length > 8; el.setAttribute('d', smoothPathD(simplifyPts(closed ? pts.slice(0, -1) : pts, Math.max(0.2, opt.smooth) / sc), closed, 1.4)); }
        else { // the ends rounded off by tapering the first and last widths
          for (let i = 0; i < Math.min(4, widths.length); i++) { widths[i] *= (i + 1) / 5; widths[widths.length - 1 - i] *= (i + 1) / 5; }
          el.setAttribute('d', smoothPathD(simplifyPts(calliD(), 0.6 / sc), true, 2.2)); }
        sel = [el]; done(); afterSel(); });
      return;
    }
    if (tool === 'pen') {
      const L = pen?.parent || layer(); const l = local(qs, L);
      if (!pen) { mark(); const el = addEl('path', { d: '' }, L) as SVGPathElement; el.classList.add('sve-tmp'); style(el); if (!opt.fillOn) setSt(el, 'fill', 'none'); pen = { el, sp: { closed: false, n: [] }, parent: L }; }
      const P = pen; const f = P.sp.n[0];
      if (f && P.sp.n.length > 2) { const fs = scr(...(Object.values(ap(ctm(L === live ? null : L), f.x, f.y)) as [number, number])); const r = stageRect(); if (Math.hypot(fs.x - (e.clientX - r.left), fs.y - (e.clientY - r.top)) < 9) { P.sp.closed = true; finishPen(); return; } }
      const a = nodeAt(l.x, l.y); P.sp.n.push(a); updPen();
      drag(e, (qq) => { const k = local(snapP(qq), L); a.ox = k.x; a.oy = k.y; a.ix = 2 * a.x - k.x; a.iy = 2 * a.y - k.y; updPen(); });
      return;
    }
    if (tool === 'text') {
      const t0 = hit && hit.tagName === 'text' ? hit : null;
      const r = stageRect(); const inp = h('input.sve-text', { type: 'text', value: t0 ? t0.textContent || '' : '', placeholder: 'Type, Enter to place' }) as HTMLInputElement;
      inp.style.left = e.clientX - r.left + 'px'; inp.style.top = e.clientY - r.top - 14 + 'px'; stage.append(inp); inp.focus(); setTimeout(() => inp.focus(), 0);
      const L = layer(); const l = local(qs, L); let fin0 = false;
      const fin = (ok: boolean) => { if (fin0) return; fin0 = true; const v = inp.value; inp.remove(); stage.focus(); if (!ok || !v.trim()) return; mark();
        const el = t0 || addEl('text', { x: fmt(l.x), y: fmt(l.y) }, L); if (!t0) { setSt(el, 'font-size', opt.fontSize + 'px'); setSt(el, 'font-family', opt.font); if (opt.bold) setSt(el, 'font-weight', 'bold'); if (opt.italic) setSt(el, 'font-style', 'italic'); setSt(el, 'fill', opt.fillOn ? opt.fill : '#ffffff'); if (opt.strokeOn && opt.width) { setSt(el, 'stroke', opt.stroke); setSt(el, 'stroke-width', String(Math.min(opt.width, opt.fontSize / 12))); setSt(el, 'paint-order', 'stroke'); } }
        el.textContent = v; sel = [el]; done(); afterSel(); };
      inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') fin(true); if (ev.key === 'Escape') fin(false); }); inp.addEventListener('blur', () => fin(true));
      return;
    }
    if (tool === 'dropper') {
      const src = pickTop(e.target, true); if (!src) return; const cs = getComputedStyle(src);
      const f = getSt(src, 'fill') || cs.fill, s = getSt(src, 'stroke') || cs.stroke, w = getSt(src, 'stroke-width') || cs.strokeWidth;
      if (!e.shiftKey) { opt.fillOn = f !== 'none'; if (opt.fillOn && !f.startsWith('url')) opt.fill = toHex(f); }
      opt.strokeOn = s !== 'none'; if (opt.strokeOn) opt.stroke = toHex(s); opt.width = parseFloat(w) || opt.width;
      const tgt = sel.filter((x) => x !== src); if (tgt.length) { mark(); tgt.forEach((x) => { if (!e.shiftKey) setSt(x, 'fill', f); setSt(x, 'stroke', s); setSt(x, 'stroke-width', String(parseFloat(w) || 1)); }); done(); }
      say(`Took ${e.shiftKey ? '' : 'fill ' + (opt.fillOn ? opt.fill : 'none') + ', '}stroke ${opt.strokeOn ? opt.stroke : 'none'}`); renderSide(); return;
    }
    if (tool === 'spray') {
      const src = docOrder(sel); if (!src.length) { say('Spray: select what to spray first'); return; } const b = bbox(src)!; const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; mark(); let n = 0; let s = Date.now() % 7919;
      const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280); let lastT = 0;
      const shoot = (qq: P2) => { const now = performance.now(); if (now - lastT < 30) return; lastT = now; const R0 = opt.sprayR / view.z;
        for (let k = 0; k < opt.sprayN; k++) { const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * R0; const px = qq.x + Math.cos(a) * d, py = qq.y + Math.sin(a) * d; const sc = 1 + (rnd() * 2 - 1) * opt.sprayS; const rot = ((rnd() * 2 - 1) * opt.sprayRot * Math.PI) / 180;
          for (const e0 of src) cloneAt(e0, mul(T(px - cx, py - cy), about(cx, cy, mul(R(rot), Sc(sc, sc))))); n++; } draw(); };
      shoot(q); drag(e, (qq) => shoot(qq), () => { if (!n) undo.pop(); else { done(); say(`${n * src.length} copies sprayed`); } }, 0);
      return;
    }
    if (tool === 'builder') {
      if (!builder) { startBuilder(); draw(); renderCtx(); return; }
      const B = builder; B.alt = e.altKey; const i0 = regionAt(q); if (i0 >= 0) B.trail.add(i0); draw();
      drag(e, (qq, ev) => { B.alt = ev.altKey; const i = regionAt(qq); if (i >= 0) B.trail.add(i); draw(); }, (_m, ev) => { const ids = [...B.trail]; B.trail.clear(); if (ids.length) builderApply(ids, ev.altKey || B.alt); else draw(); }, 0);
    }
  }
  function updPen() { if (!pen) return; const tmp: Spline = { closed: false, n: pen.sp.n.map((x) => ({ ...x })) }; if (hoverPt && tmp.n.length) { const l = local(hoverPt, pen.parent); tmp.n.push(nodeAt(l.x, l.y)); } straightHandles(tmp); pen.el.setAttribute('d', splinesToD([tmp])); draw(); }
  stage.addEventListener('pointerdown', down);
  stage.addEventListener('pointermove', (e) => {
    const q = toDoc(e.clientX, e.clientY); coords.textContent = `${fmt(q.x)}, ${fmt(q.y)}`;
    if (pen && !e.buttons) { hoverPt = snapP(q); updPen(); }
    if (builder && !e.buttons) { const i = regionAt(q); if (i !== builder.hover) { builder.hover = i; draw(); } }
  });
  stage.addEventListener('dblclick', (e) => { if (tool === 'pen') { if (pen?.sp.n.length) pen.sp.n.pop(); finishPen(); return; } const hit = pickTop(e.target); if (tool === 'select' && hit) { if (hit.tagName === 'text') setTool('text'); else if (hit.tagName.toLowerCase() === 'g') { sel = Array.from(hit.children).filter(editable); afterSel(); } else { sel = [hit]; setTool('node'); } } });
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const r = stageRect(); if (e.ctrlKey || !e.shiftKey) zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top); else { view.x -= e.deltaY; draw(); } }, { passive: false });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------------------------------------------------------------- keys
  function key(e: KeyboardEvent) {
    if (!win.isConnected) return; const tgt = e.target as HTMLElement; if (tgt?.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('.cw-back')) return;
    if (e.key === ' ') { if (!space) { space = true; stage.classList.add('space'); } e.preventDefault(); e.stopPropagation(); return; }
    const k = e.key; const c = e.ctrlKey || e.metaKey; let used = true;
    if (c) {
      const kl = k.toLowerCase();
      if (kl === 'z' && !e.shiftKey) restore(undo, redo); else if ((kl === 'z' && e.shiftKey) || kl === 'y') restore(redo, undo);
      else if (kl === 'd') duplicate(); else if (kl === 'a') { sel = Array.from(layer().children).filter((x) => editable(x) && !isLayer(x) && !locked(x)); if (tool === 'node') { loadEdits(); nodeSel = new Set(pathEdits.flatMap((pe, pi) => pe.sps.flatMap((sp, si) => sp.n.map((_a, i) => pi + ':' + si + ':' + i)))); } afterSel(); if (tool === 'node') draw(); }
      else if (kl === 'c' && e.shiftKey) { const r = toPath(sel); if (r.changed) done(); } else if (kl === 'c' && e.altKey) outlineStroke();
      else if (kl === 'c') clip = docOrder(sel).map((x) => new XMLSerializer().serializeToString(x));
      else if (kl === 'x') { clip = docOrder(sel).map((x) => new XMLSerializer().serializeToString(x)); del(); }
      else if (kl === 'v') { if (!clip.length) return; mark(); const L = layer(); sel = clip.map((t) => { const d = new DOMParser().parseFromString(`<svg xmlns="${NS}">${t}</svg>`, 'image/svg+xml'); const el = document.importNode(d.documentElement.firstElementChild!, true) as Element; el.removeAttribute('id'); L.appendChild(el); return el; }); done(); afterSel(); }
      else if (kl === 'g' && e.shiftKey) ungroup(); else if (kl === 'g') group();
      else if (kl === 'k' && e.shiftKey) breakApart(); else if (kl === 'k') combine();
      else if (k === '+' || k === '=') bool('union'); else if (k === '-') bool('diff'); else if (k === '*') bool('inter'); else if (k === '^') bool('xor'); else if (k === '/') division();
      else if (k === ')') offset(Math.abs(opt.offset)); else if (k === '(') offset(-Math.abs(opt.offset)); else if (kl === 'l') simplify();
      else if (k === '[') rotSel(-90); else if (k === ']') rotSel(90); else used = false;
    } else if (k === 'Delete' || k === 'Backspace') { if (tool === 'pen' && pen) { pen.sp.n.pop(); if (!pen.sp.n.length) finishPen(false); else updPen(); } else if (tool === 'node' && nodeSel.size) delNodes(); else del(); }
    else if (k === 'Enter') { if (pen) finishPen(); else used = false; }
    else if (k === 'Escape') { if (pen) finishPen(false); else if (builder) { builder = null; setTool('select'); } else if (nodeSel.size) { nodeSel.clear(); draw(); } else if (sel.length) { sel = []; afterSel(); } else used = false; }
    else if (k === 'Insert') addMid();
    else if (k.startsWith('Arrow')) { const st = (e.shiftKey ? 10 : 1) * (e.altKey ? 1 / view.z : opt.snap ? opt.grid : 1); const dx = k === 'ArrowLeft' ? -st : k === 'ArrowRight' ? st : 0, dy = k === 'ArrowUp' ? -st : k === 'ArrowDown' ? st : 0;
      if (tool === 'node' && nodeSel.size) nodeEdit(() => eachSelNode((pe, _sp, a) => { const lm = inv(ctm(pe.el)); const d0 = ap(lm, 0, 0), d1 = ap(lm, dx, dy); const lx = d1.x - d0.x, ly = d1.y - d0.y; a.x += lx; a.y += ly; a.ix += lx; a.iy += ly; a.ox += lx; a.oy += ly; }));
      else changeSel((x) => xformEl(x, T(dx, dy), tf(x))); }
    else if (k === 'PageUp') order('up'); else if (k === 'PageDown') order('down'); else if (k === 'Home') order('top'); else if (k === 'End') order('bottom');
    else if (k === 'h' || k === 'H') flip(true); else if (k === 'v' || k === 'V') flip(false);
    else if (k === '[') rotSel(e.shiftKey ? -90 : -15); else if (k === ']') rotSel(e.shiftKey ? 90 : 15);
    else if (k === '5') fit(); else if (k === '3') zoomSel(); else if (k === '1') zoomAt(1 / view.z); else if (k === '+' || k === '=') zoomAt(1.25); else if (k === '-') zoomAt(0.8);
    else if (k === '#') { opt.gridOn = !opt.gridOn; renderTop(); draw(); } else if (k === '%') { opt.snap = !opt.snap; renderTop(); }
    else { const t = TOOLS.find(([, kk]) => kk.toLowerCase() === k.toLowerCase()); if (t) setTool(t[0]); else used = false; }
    if (used) { e.preventDefault(); e.stopPropagation(); }
  }
  const keyUp = (e: KeyboardEvent) => { if (e.key === ' ') { space = false; stage.classList.remove('space'); } };

  // ---------------------------------------------------------------- the window
  const head = h('div.modal-head.sve-head', {}, h('h2', { text: o.title }), h('span.cw-lang', { text: 'SVG' }), h('span.cw-sp'), h('button.sve-x', { type: 'button', title: 'Close (Cancel)', text: '✕', onclick: () => cancel() }));
  const cancelBtn = h('button.btn.ghost', { type: 'button', text: 'Cancel', onclick: () => cancel() }) as HTMLButtonElement;
  const foot = h('div.sve-foot', {}, status, h('span.cw-sp'), coords,
    cancelBtn, h('button.btn', { type: 'button', text: 'Apply', title: 'Use the drawing in the node, keep editing (Ctrl+S)', onclick: () => apply() }),
    h('button.btn.primary', { type: 'button', text: 'Done', title: 'Apply and close (Ctrl+Enter)', onclick: () => { apply(); close(); } }));
  const bgRow = bgSwatches(() => stageBg, (b) => { stageBg = b; try { localStorage.setItem(STAGE_BG, b); } catch { /* */ } applyStageBg(); }, { compact: true });
  stage.append(bgRow);
  win.append(head, topBar, h('div.sve-body', {}, toolsEl, h('div.sve-mid', {}, ctx, stage), side), foot);
  back.append(win); document.body.append(back);
  let armed = 0;
  function apply() { const t = serialize(); applied = t; o.apply(t); say('Applied to the node'); }
  function cancel() { if (serialize() !== applied && Date.now() - armed > 3000) { armed = Date.now(); cancelBtn.textContent = 'Discard changes?'; cancelBtn.classList.add('danger'); setTimeout(() => { cancelBtn.textContent = 'Cancel'; cancelBtn.classList.remove('danger'); }, 3000); return; } close(); }
  function close() { try { localStorage.setItem('sp.sve.opt', JSON.stringify(opt)); localStorage.setItem('sp.sve.secs', JSON.stringify(openSecs)); } catch { /* */ } back.remove(); window.removeEventListener('keydown', key, true); window.removeEventListener('keydown', winKeys, true); window.removeEventListener('keyup', keyUp, true); ro.disconnect(); openWin = null; }
  const winKeys = (e: KeyboardEvent) => { if (!win.isConnected || document.querySelector('.cw-back')) return; if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); apply(); } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); apply(); close(); } };
  window.addEventListener('keydown', winKeys, true); window.addEventListener('keydown', key, true); window.addEventListener('keyup', keyUp, true);
  // drag the window by its title
  head.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('button')) return; const r = win.getBoundingClientRect(); const ox = e.clientX - r.left, oy = e.clientY - r.top; win.style.position = 'fixed'; win.style.margin = '0';
    const mv = (ev: PointerEvent) => { win.style.left = Math.max(0, Math.min(innerWidth - 80, ev.clientX - ox)) + 'px'; win.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - oy)) + 'px'; };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
  const ro = new ResizeObserver(() => draw()); ro.observe(stage);
  openWin = { focus: () => stage.focus() };
  applyStageBg(); load(o.text); renderTools(); renderTop(); renderCtx(); renderSide(); stage.dataset.tool = tool; refreshWrap();
  requestAnimationFrame(() => { fit(); stage.focus(); });
  say('Wheel zooms, middle drag or Space + drag pans. S select, N nodes, R E * I shapes, B pen, P pencil, C calligraphy, T text, A spray, D dropper, M shape builder');
  // test hooks
  return { el: win, get sel() { return sel; }, set sel(v: Element[]) { sel = [...new Set(v)]; afterSel(); }, live, setTool, serialize, bool, division, outlineStroke, offset, roundSel, combine, breakApart, simplify, roughen, radial, gridRepeat, wrapCopies, mirror, alignSel, startBuilder, builderApply, get builder() { return builder; }, get pathEdits() { return pathEdits; }, set nodeSel(v: Set<string>) { nodeSel = v; }, apply, close, undo: () => restore(undo, redo), fit, toDoc, scr: (x: number, y: number) => { const r = stageRect(); const p = scr(x, y); return { x: p.x + r.left, y: p.y + r.top }; }, setGradient, setBlur };
}
