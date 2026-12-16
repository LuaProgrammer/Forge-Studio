// The SVG editor: a floating window (like the code window) for the SVG and SVG to Spline nodes, with Inkscape and
// Illustrator style tools. Its own view (wheel zoom, middle / Space drag pan), its own undo; Apply writes the drawing
// into the node (one undo step in the graph), Done applies and closes, Cancel drops the changes.
//   Tools: S select, N nodes (with live corners), R rectangle, E ellipse, * star / polygon, I spiral, B pen (Bézier),
//   P pencil, C calligraphy, T text, A spray, D dropper, M shape builder.
//   Panels: Fill and stroke (flat / linear / radial, dashes, caps, joins, opacity, blur, blend), Corners, Path
//   (booleans, division, combine, outline stroke, offset, simplify, roughen…), Align and distribute, Repeat (radial,
//   grid, mirror, wrap copies for seamless tiles, jitter), Objects (show / lock / rename / order).
import { cssFamily } from '../core/fonts';
import { h } from '../util';
import { ROT_ZONE, ROT_CURSOR, showRotBadge, hideRotBadge, inRotZone, wrapDeg } from '../ui/rotbadge';
import { boxDraggerSvg, type BoxPt } from '../ui/boxdrag';
import { bgSwatches, BG2D_LIST } from '../ui/bg2d';
import type { Bg2D } from '../core/state';
import { codeWindow } from '../ui/codewin';
import { closeGradientWindow, gradientEditor, type Stops } from '../ui/gradient';
import { slider, colorRow, selectRow } from '../ui/widgets';
import { attachToolCard, TOOL_INFO } from '../ui/toolcards';
import { icon } from '../ui/icons';
import { createMiniDock } from '../ui/minidock';
import { textControls } from '../decals/decalpanel';
import { type TextStyle, defaultText, charStyles } from '../decals/decals';
import { type Spline, type SNode, svgSplines, traceLoops } from './splines';
import { parseSvg, viewBoxOf, parseTransform, shapeToD, SAMPLE_SVG, prettySvg } from './svgdoc';
import { type MPoly, type Ring, type Poly, elementSplines, splinePts, fillArea, polysToD, union, inter, diff, xor, planarRegions, inPoly, strokeArea, dashes, offsetArea, simplifyPts, smoothPathD, roughPts, roundCorners, cornerInfo, maxRadius, mpArea, type Brush, BRUSHES, brushStroke, svgMotif } from './svgops';
import { DragCard, DropSlot, dragSession, restRect, rowAt, reach } from '@forge/controls/dragflow';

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
const editable = (e: Element) => !SKIP.has(e.tagName.toLowerCase()) && !e.tagName.includes(':') && !e.classList.contains('sve-tmp') && !e.hasAttribute('data-sp-brushfor');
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
const ICON: Record<Tool, string> = { select: 'svSelect', node: 'svNode', rect: 'svRect', ellipse: 'svEllipse', star: 'svStar', spiral: 'svSpiral', pen: 'path', pencil: 'svPencil', calli: 'svCalli', text: 'text', spray: 'svSpray', dropper: 'picker', builder: 'svBuilder' };
const TOOLS: [Tool, string, string][] = [
  ['select', 'S', 'Select and transform (S): click, Shift+click, drag a box; Ctrl+click picks inside groups; drag to move, corners scale (Shift: in proportion), sides stretch, just outside a corner turns'],
  ['node', 'N', 'Nodes (N): drag nodes and handles, double-click a curve to add one, Delete removes; drag a corner’s dot to round it (live corners)'],
  ['rect', 'R', 'Rectangle (R): Ctrl square, Shift from the center'], ['ellipse', 'E', 'Ellipse (E): Ctrl circle, Shift from the center'],
  ['star', '*', 'Star and polygon (*): drag from the center; Ctrl snaps the angle'], ['spiral', 'I', 'Spiral (I): drag from the center'],
  ['pen', 'B', 'Pen, Bézier (B): click corners, drag smooth points, click the first point to close, Enter or double-click to finish, Backspace removes the last point'],
  ['pencil', 'P', 'Pencil (P): freehand lines, smoothed'], ['calli', 'C', 'Calligraphy (C): brush strokes as filled shapes, thinner when fast'],
  ['text', 'T', 'Text (T): click to type; the Text panel has the rest (letters’ colors, outline, bends, effects, text on a path)'], ['spray', 'A', 'Spray (A): select something first, then drag to spray copies of it'],
  ['dropper', 'D', 'Dropper (D): click a shape to take its fill and stroke (onto the selection too)'],
  ['builder', 'M', 'Shape builder (M): select shapes first. Drag across regions to merge them, Alt + drag to delete them, click one to cut it out'],
];
const SV_NAMES: Record<Tool, string> = { select: 'Select', node: 'Nodes', rect: 'Rectangle', ellipse: 'Ellipse', star: 'Star and polygon', spiral: 'Spiral', pen: 'Pen (Bézier)', pencil: 'Pencil', calli: 'Calligraphy', text: 'Text', spray: 'Spray', dropper: 'Dropper', builder: 'Shape builder' };
Object.assign(TOOL_INFO, {
  'sv-select': { what: 'Picks, moves, scales and turns objects.', how: ['Click to select; Shift+click adds; drag on empty space for a box. Ctrl+click picks inside a group.', 'Drag a corner to scale (Shift or Ctrl: in proportion, Alt: from the center); a side stretches (Shift or Ctrl: in proportion).', 'Just outside a corner turns it (Shift: 15° steps). Smart guides snap it to other objects.'], tip: 'Laying out a design, and fine placement with X, Y, W and H in the bar.' },
  'sv-node': { what: 'Edits the points of a path and their curve handles; rounds corners live.', how: ['Drag a node or a handle; drag a box to pick several nodes.', 'Double-click the line to add a node; Delete removes the selected ones.', 'Drag the dot inside a corner to round it (Illustrator’s live corners).'], tip: 'Reshaping anything precisely, and soft rounded corners that stay editable.' },
  'sv-rect': { what: 'Draws rectangles.', how: ['Drag from a corner; Ctrl makes a square, Shift draws from the center.', 'Rounded sets the corner radius; the Node tool rounds corners one by one.'], tip: 'Panels, frames and tiles.' },
  'sv-ellipse': { what: 'Draws ellipses and circles.', how: ['Drag the box; Ctrl makes a circle, Shift draws from the center.'], tip: 'Rivets, bolts, dots and rings.' },
  'sv-star': { what: 'Draws stars and polygons from their center.', how: ['Drag from the center; Ctrl snaps the angle.', 'Corners, spoke ratio, rounding and randomness are in the bar.'], tip: 'Badges, gears, sparkles.' },
  'sv-spiral': { what: 'Draws spirals.', how: ['Drag from the center; turns, divergence and the inner radius are in the bar.'], tip: 'Ornaments, snail shells, swirls.' },
  'sv-pen': { what: 'Draws Bézier paths point by point.', how: ['Click for a corner, drag for a smooth point.', 'Click the first point to close; Enter or a double-click finishes; Backspace removes the last point.'], tip: 'Clean logos and exact outlines.' },
  'sv-pencil': { what: 'Draws freehand lines, smoothed into curves.', how: ['Drag to draw; Smoothing in the bar. Ending near the start closes it.'], tip: 'Quick sketches and organic shapes.' },
  'sv-calli': { what: 'Draws brush strokes as filled shapes, thinner where you move fast.', how: ['Drag to draw; Width and Thinning are in the bar.'], tip: 'Hand-lettering and ink lines.' },
  'sv-text': { what: 'Places text with the same rich text as Texture Painting.', how: ['Click to type, Enter to place; click a text to edit it in the Text panel.', 'Select a text and a path to run it along the path.'], tip: 'Labels, numbers and signs on a tile.' },
  'sv-spray': { what: 'Sprays copies of the selection around the pointer.', how: ['Select what to spray, then drag. Width, amount, scale and turn jitter are in the bar.'], tip: 'Scattered leaves, stars, rivets.' },
  'sv-dropper': { what: 'Takes the fill and stroke of a shape.', how: ['Click a shape: its style becomes the current style and goes onto the selection. Shift: stroke only.'] },
  'sv-builder': { what: 'Illustrator’s Shape builder: merges or deletes the regions overlapping shapes make.', how: ['Select shapes, then drag across regions to merge them.', 'Alt+drag deletes regions; a click cuts one out on its own.'], tip: 'Building complex shapes from simple overlapping ones.' },
});
const DASHES: [string, number[]][] = [['Solid', []], ['Dashed', [3, 2]], ['Dotted', [0.01, 2]], ['Dash dot', [4, 2, 0.01, 2]], ['Long dash', [8, 3]], ['Sparse dots', [0.01, 4]]];
let clip: string[] = []; let clipSvg = ''; let openWin: { focus: () => void } | null = null;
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
  const toolsEl = h('div.sve-tools'), ctx = h('div.sve-ctx'), topBar = h('div.sve-top'), status = h('span.sve-status'), coords = h('span.sve-xy');

  // ---------------------------------------------------------------- state
  let root: Element | null = null; let rootAttrs: Record<string, string | null> = {};
  let box: [number, number, number, number] = [0, 0, 100, 100];
  let tool: Tool = 'select'; let sel: Element[] = []; let nodeSel = new Set<string>();
  const view = { z: 1, x: 0, y: 0 }; let D: M = I;
  const opt = { rx: 0, corners: 5, ratio: 0.5, polygon: false, round: 0, rnd: 0, seed: 1, turns: 3, div: 1, inner: 0, fontSize: 32, font: 'sans-serif', bold: false, italic: false,
    fill: '#ffffff', stroke: '#000000', fillOn: true, strokeOn: true, width: 4, smooth: 4, cw: 16, thin: 0.5, sprayR: 60, sprayN: 2, sprayS: 0.3, sprayRot: 180,
    radius: 10, offset: 4, rough: 2, rcount: 8, rcenter: 'page', gcols: 3, grows: 3, ggap: 10, jit: 0.1, align: 'sel', grid: 10, gridOn: false, snap: true, wrap: false,
    sn: { bbox: true, mid: true, center: true, nodes: true, page: true, guides: true, grid: true, dist: 8 }, gap: '' as string, textSize: 32 };
  try { const sv = JSON.parse(localStorage.getItem('sp.sve.opt') || '{}'); if (!sv.sn) delete sv.snap; /* snapping was grid-only before: smart guides start on */ Object.assign(opt, sv, { sn: { ...opt.sn, ...(sv.sn || {}) } }); } catch { /* */ }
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
  function done() { syncBrushes(); refreshWrap(); renderPanels(); renderTop(); draw(); }
  function restore(from: string[], to: string[]) {
    closeGradientWindow();
    if (!from.length) return; const keep = sel.map(pathOf); to.push(serialize()); load(from.pop()!, true);
    sel = keep.map(byPath).filter((x): x is Element => !!x); done(); renderCtx();
  }
  const layer = (): Element => Array.from(live.children).reverse().find((c) => isLayer(c)) || live;
  const ctm = (e: Element | null): M => { let m: M = I; for (let x: Element | null = e; x && x !== live; x = x.parentElement) m = mul(parseTransform(x.getAttribute('transform')), m); return m; };
  const parentM = (e: Element) => ctm((e.parentElement as Element | null) === live ? null : e.parentElement);
  const stageRect = () => stage.getBoundingClientRect();
  const toDoc = (cx: number, cy: number) => { const r = stageRect(); return ap(inv(D), cx - r.left, cy - r.top); };
  const scr = (x: number, y: number) => ap(D, x, y);
  const gridSnap = (q: P2): P2 => ({ x: Math.round((q.x - box[0]) / opt.grid) * opt.grid + box[0], y: Math.round((q.y - box[1]) / opt.grid) * opt.grid + box[1] });
  // ---------------------------------------------------------------- snapping: Illustrator's smart guides plus Inkscape's snap menu
  type SPt = { x: number; y: number; k: string };
  type Guide = { x1: number; y1: number; x2: number; y2: number; k?: string; pt?: boolean };
  let guides: Guide[] = [];
  /** What can be snapped to (document space): the page, other objects' boxes (corners, edge middles, centers) and path nodes. */
  function snapTargets(skip: Element[] = [], skipPts: P2[] = []): SPt[] {
    const s = opt.sn; const out: SPt[] = [];
    if (s.page) { const [x0, y0, w, hh] = box; for (const [fx, fy, k] of [[0, 0, 'page corner'], [1, 0, 'page corner'], [0, 1, 'page corner'], [1, 1, 'page corner'], [0.5, 0, 'page edge'], [0.5, 1, 'page edge'], [0, 0.5, 'page edge'], [1, 0.5, 'page edge'], [0.5, 0.5, 'page center']] as const) out.push({ x: x0 + w * fx, y: y0 + hh * fy, k }); }
    const skipped = (e: Element) => skip.some((x) => x === e || x.contains(e) || e.contains(x));
    const shown = (c: Element) => editable(c) && !skipped(c) && getSt(c, 'display') !== 'none';
    const tops: Element[] = []; for (const c of Array.from(live.children)) { if (isLayer(c)) tops.push(...Array.from(c.children).filter(shown)); else if (shown(c)) tops.push(c); }
    for (const e of tops) { const b = bboxOf(e); if (!b) continue; const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      if (s.bbox) out.push({ x: b.x0, y: b.y0, k: 'corner' }, { x: b.x1, y: b.y0, k: 'corner' }, { x: b.x0, y: b.y1, k: 'corner' }, { x: b.x1, y: b.y1, k: 'corner' });
      if (s.mid) out.push({ x: cx, y: b.y0, k: 'edge middle' }, { x: cx, y: b.y1, k: 'edge middle' }, { x: b.x0, y: cy, k: 'edge middle' }, { x: b.x1, y: cy, k: 'edge middle' });
      if (s.center) out.push({ x: cx, y: cy, k: 'center' }); }
    if (s.nodes) { let n = 0; for (const e of Array.from(live.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon'))) { if (n > 5000) break; if (!editable(e) || locked(e) || (skipped(e) && !skipPts.length)) continue; const m = ctm(e);
      for (const sp of elementSplines(e)) for (const a of sp.n) { const p = ap(m, a.x, a.y); if (skipPts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1e-6)) continue; out.push({ x: p.x, y: p.y, k: 'node' }); n++; } } }
    return out;
  }
  /** A point (the pointer, a node, a corner being dragged) onto the nearest target, else lined up with one (smart guides), else the grid. */
  function snapPt(q: P2, Tg: SPt[] | null): P2 {
    guides = []; if (!opt.snap || !Tg) return q; const s = opt.sn; const thr = s.dist / view.z;
    let best: SPt | null = null, bd = thr; for (const t of Tg) { const d = Math.hypot(t.x - q.x, t.y - q.y); if (d < bd) { bd = d; best = t; } }
    if (best) { guides.push({ x1: best.x, y1: best.y, x2: best.x, y2: best.y, k: best.k, pt: true }); return { x: best.x, y: best.y }; }
    if (s.guides) { let bx: SPt | null = null, dx = thr, by: SPt | null = null, dy = thr;
      for (const t of Tg) { const a = Math.abs(t.x - q.x), b = Math.abs(t.y - q.y); if (a < dx) { dx = a; bx = t; } if (b < dy) { dy = b; by = t; } }
      if (bx || by) { const r = { x: bx ? bx.x : q.x, y: by ? by.y : q.y }; if (bx) guides.push({ x1: bx.x, y1: bx.y, x2: r.x, y2: r.y, k: bx.k }); if (by) guides.push({ x1: by.x, y1: by.y, x2: r.x, y2: r.y, k: by.k }); return r; } }
    if (s.grid && opt.gridOn && opt.grid > 0) return gridSnap(q);
    return q;
  }
  /** A moving box (b moved by dx, dy): its edges, middles and center line up with the targets on each axis. */
  function snapMove(b: { x0: number; y0: number; x1: number; y1: number }, dx: number, dy: number, Tg: SPt[] | null): [number, number] {
    guides = []; if (!opt.snap || !Tg) return [dx, dy]; const s = opt.sn; const thr = s.dist / view.z;
    const X = [b.x0 + dx, b.x1 + dx, (b.x0 + b.x1) / 2 + dx], Y = [b.y0 + dy, b.y1 + dy, (b.y0 + b.y1) / 2 + dy];
    if (!s.guides) { // point to point only: one of the box's nine points onto a target
      let best: [number, number, SPt] | null = null; let bd = thr;
      for (const t of Tg) for (const x of X) for (const y of Y) { const d = Math.hypot(t.x - x, t.y - y); if (d < bd) { bd = d; best = [t.x - x, t.y - y, t]; } }
      if (best) { guides.push({ x1: best[2].x, y1: best[2].y, x2: best[2].x, y2: best[2].y, k: best[2].k, pt: true }); return [dx + best[0], dy + best[1]]; }
    } else {
      let bx: [number, SPt, number] | null = null, by: [number, SPt, number] | null = null;
      for (const t of Tg) { X.forEach((v, i) => { const d = t.x - v; if (Math.abs(d) < thr && (!bx || Math.abs(d) < Math.abs(bx[0]))) bx = [d, t, i]; }); Y.forEach((v, i) => { const d = t.y - v; if (Math.abs(d) < thr && (!by || Math.abs(d) < Math.abs(by[0]))) by = [d, t, i]; }); }
      const ndx = dx + (bx ? (bx as [number, SPt, number])[0] : 0), ndy = dy + (by ? (by as [number, SPt, number])[0] : 0);
      if (bx) { const t = (bx as [number, SPt, number])[1]; guides.push({ x1: t.x, y1: t.y, x2: t.x, y2: t.y < b.y0 + ndy ? b.y1 + ndy : b.y0 + ndy, k: t.k }); }
      if (by) { const t = (by as [number, SPt, number])[1]; guides.push({ x1: t.x, y1: t.y, x2: t.x < b.x0 + ndx ? b.x1 + ndx : b.x0 + ndx, y2: t.y, k: t.k }); }
      if (bx || by) return [ndx, ndy];
    }
    if (s.grid && opt.gridOn && opt.grid > 0) { const g = gridSnap({ x: b.x0 + dx, y: b.y0 + dy }); return [g.x - b.x0, g.y - b.y0]; }
    return [dx, dy];
  }
  function drawGuides() {
    for (const g of guides) {
      const a = scr(g.x1, g.y1), b = scr(g.x2, g.y2);
      if (!g.pt) ui.append(S('line', { class: 'sve-guide', x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
      for (const p of g.pt ? [a] : [a, b]) ui.append(S('path', { class: 'sve-gx', d: `M${p.x - 4} ${p.y - 4}L${p.x + 4} ${p.y + 4}M${p.x + 4} ${p.y - 4}L${p.x - 4} ${p.y + 4}` }));
      if (g.k) ui.append(Object.assign(S('text', { class: 'sve-gk', x: a.x + 7, y: a.y - 6 }), { textContent: g.k }));
    }
  }
  const endSnap = () => { if (guides.length) { guides = []; draw(); } };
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
    if (e.hasAttribute('data-sp-brushfor')) e = e.previousElementSibling || e;   // a custom stroke picks its line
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
    place(); followBrushes(); ui.replaceChildren();
    const r = stageRect(); ui.setAttribute('width', String(r.width)); ui.setAttribute('height', String(r.height));
    if (!root) { ui.append(Object.assign(S('text', { x: 20, y: 40, class: 'sve-err' }), { textContent: 'This SVG can’t be read: open </> Code to fix it' })); return; }
    // grid and page
    if (opt.gridOn && opt.grid * view.z >= 4) {
      const g = opt.grid * view.z; const pat = S('pattern', { id: 'sve-grid', width: g, height: g, patternUnits: 'userSpaceOnUse', x: view.x, y: view.y }); pat.append(S('path', { d: `M${g} 0H0V${g}`, class: 'sve-gl' }));
      const defs = S('defs', {}); defs.append(pat); ui.append(defs, S('rect', { x: 0, y: 0, width: r.width, height: r.height, fill: 'url(#sve-grid)' }));
    }
    const p0 = scr(box[0], box[1]); ui.append(S('rect', { class: 'sve-page', x: p0.x, y: p0.y, width: box[2] * view.z, height: box[3] * view.z }));
    drawGuides();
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
    if (toolsEl.childElementCount) { toolsEl.querySelectorAll<HTMLElement>('.sve-b').forEach((b, i) => { const on = TOOLS[i][0] === tool; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); return; }
    toolsEl.replaceChildren(...TOOLS.map(([t, key, title]) => { const b = btn(icon(ICON[t], 18), title, () => setTool(t), t === tool ? '.on' : ''); b.dataset.key = key; b.setAttribute('aria-pressed', String(t === tool)); attachToolCard(b, 'sv-' + t, SV_NAMES[t], key, ICON[t]); return b; }));
  }
  function renderTop() {
    const tg = (name: string, label: string, on: boolean, title: string, fn: () => void) => btn(icon(name, 15) + (label ? `<span>${label}</span>` : ''), title, fn, on ? '.on.txt' : '.txt');
    const snapMenuBtn = btn(icon('chevronDown', 11), 'What to snap to (Inkscape’s snap menu)', () => snapMenu(snapMenuBtn), '.caret');
    topBar.replaceChildren(
      ib('undo', 'Undo (Ctrl+Z)', () => restore(undo, redo), undo.length ? '' : '.off'), ib('redo', 'Redo (Ctrl+Shift+Z, Ctrl+Y)', () => restore(redo, undo), redo.length ? '' : '.off'), h('span.sve-sep'),
      ib('svZoomOut', 'Zoom out (-)', () => zoomAt(1 / 1.25)), zoomLabel, ib('svZoomIn', 'Zoom in (+)', () => zoomAt(1.25)), ib('svFit', 'Fit the page (5)', fit), ib('zoom', 'Zoom to the selection (3)', zoomSel), h('span.sve-sep'),
      tg('grid', 'Grid', opt.gridOn, 'Show the grid (#)', () => { opt.gridOn = !opt.gridOn; renderTop(); draw(); }),
      numIn('', opt.grid, 0.5, 1000, 1, (v) => { opt.grid = v; draw(); }, 'Grid spacing (document units)'),
      h('span.sve-split', {}, tg('magnet', 'Snap', opt.snap, 'Snapping (%): smart guides line things up with other objects, the page, nodes and the grid', () => { opt.snap = !opt.snap; renderTop(); }), snapMenuBtn),
      tg('svWrap', 'Wrap preview', opt.wrap, 'Show the drawing repeated around the page, as the tile repeats', () => { opt.wrap = !opt.wrap; shown = ''; refreshWrap(); renderTop(); }), h('span.sve-sep'),
      h('label.sve-nl', { title: 'The page (viewBox) size' }, h('span', { html: icon('svPage', 14) }), pageIn(2), h('span', { text: '×' }), pageIn(3)),
      h('span.sve-gap'),
      tg('svCode', 'Code', false, 'The drawing as SVG code', async () => { const v = await codeWindow({ title: 'SVG code', text: serialize(), fileName: o.fileName }); if (v == null) return; mark(); load(v, true); done(); }),
      tg('folder', 'Load', false, 'Open an .svg file', () => { const inp = h('input', { type: 'file', accept: '.svg,image/svg+xml' }) as HTMLInputElement; inp.onchange = async () => { const f = inp.files?.[0]; if (!f) return; const t = await f.text(); if (!parseSvg(t)) { say('That file is not a readable SVG'); return; } mark(); load(t); done(); }; inp.click(); }),
      tg('save', 'Save', false, 'Save the drawing as an .svg file', () => { const a = h('a', { href: URL.createObjectURL(new Blob([prettySvg(serialize())], { type: 'image/svg+xml' })), download: o.fileName || 'drawing.svg' }) as HTMLAnchorElement; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }));
  }
  /** Inkscape-style popover: what snapping reaches for, and how close. */
  function snapMenu(anchor: HTMLElement) {
    document.querySelector('.sve-pop')?.remove();
    const s = opt.sn; const row = (label: string, k: keyof typeof s, title = '') => check(label, !!s[k], (v) => { (s as any)[k] = v; }, title);
    const pop = h('div.sve-pop', { role: 'dialog', 'aria-label': 'Snapping' },
      check('Snapping on (%)', opt.snap, (v) => { opt.snap = v; renderTop(); }),
      subh('Bounding boxes'), row('Corners', 'bbox'), row('Edge middles', 'mid'), row('Object centers', 'center'),
      subh('Paths'), row('Nodes', 'nodes', 'Path and shape nodes (corners and smooth points)'),
      subh('Page'), row('Page corners, edges and center', 'page'),
      subh('Alignment'), row('Smart guides', 'guides', 'Line up with other objects along X or Y, like Illustrator (guide lines show where)'), row('Grid (while shown)', 'grid'),
      h('div.sve-row', {}, numIn('Reach (px)', s.dist, 1, 50, 1, (v) => { s.dist = v; }, 'How close (screen pixels) before it snaps')));
    pop.addEventListener('pointerdown', (e) => e.stopPropagation());
    const r = anchor.getBoundingClientRect(); Object.assign(pop.style, { left: r.left + 'px', top: r.bottom + 4 + 'px' }); document.body.append(pop);
    const off = (e: PointerEvent) => { if (!pop.contains(e.target as Node) && e.target !== anchor) { pop.remove(); window.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => window.addEventListener('pointerdown', off, true));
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
      k.push(ib('svRotL', 'Turn 90° left (Ctrl+[)', () => rotSel(-90)), ib('svRotR', 'Turn 90° right (Ctrl+])', () => rotSel(90)), ib('mirrorH', 'Flip horizontally (H)', () => flip(true)), ib('mirrorV', 'Flip vertically (V)', () => flip(false)), h('span.sve-sep'),
        ib('svTop', 'Raise to top (Home)', () => order('top')), ib('svUp', 'Raise (Page Up)', () => order('up')), ib('svDown', 'Lower (Page Down)', () => order('down')), ib('svBottom', 'Lower to bottom (End)', () => order('bottom')), h('span.sve-sep'),
        ib('duplicate', 'Duplicate (Ctrl+D)', duplicate), ib('svGroup', 'Group (Ctrl+G)', group), ib('svUngroup', 'Ungroup (Ctrl+Shift+G)', ungroup), ib('trash', 'Delete (Delete)', del), h('span.sve-sep'),
        ib('svAlignL', 'Align left edges (Align panel for more)', () => alignSel('x', 0)), ib('svAlignCH', 'Align centers across', () => alignSel('x', 0.5)), ib('svAlignR', 'Align right edges', () => alignSel('x', 1)),
        ib('svAlignT', 'Align top edges', () => alignSel('y', 0)), ib('svAlignCV', 'Align middles', () => alignSel('y', 0.5)), ib('svAlignB', 'Align bottom edges', () => alignSel('y', 1)));
    } else if (tool === 'node') {
      k.push(btn('Cusp', 'Make the selected nodes corners (handles move on their own)', () => nodeType('cusp'), '.txt'), btn('Smooth', 'Make the selected nodes smooth', () => nodeType('smooth'), '.txt'), btn('Symmetric', 'Make the selected nodes smooth with equal handles', () => nodeType('sym'), '.txt'), h('span.sve-sep'),
        btn('Line', 'Straighten the segments between the selected nodes', () => segType(false), '.txt'), btn('Curve', 'Curve the segments between the selected nodes', () => segType(true), '.txt'), h('span.sve-sep'),
        ib('svAlignCH', 'Line the selected nodes up vertically (same X)', () => alignNodes('x')), ib('svAlignCV', 'Line the selected nodes up horizontally (same Y)', () => alignNodes('y')), h('span.sve-sep'),
        btn('Add', 'Add nodes between the selected ones (Insert)', addMid, '.txt'), btn('Delete', 'Remove the selected nodes (Delete)', delNodes, '.txt'), btn('Break', 'Break the path at the selected nodes', breakAt, '.txt'), btn('Join', 'Join two selected end nodes', joinEnds, '.txt'), h('span.sve-sep'),
        numIn('Corner radius', opt.radius, 0, 1e5, 1, (v) => { opt.radius = v; }, 'Radius for Round'), btn('Round', 'Round the selected corners (live: change it later by dragging their dots)', () => roundSel(opt.radius), '.txt'), btn('Square', 'Remove the rounding of the selected corners', () => roundSel(0), '.txt'));
    } else if (tool === 'rect') k.push(numIn('Rounded', opt.rx, 0, 1e4, 1, (v) => { opt.rx = v; if (sel.some((e) => e.tagName === 'rect')) { mark(); sel.forEach((e) => { if (e.tagName === 'rect') { e.setAttribute('rx', String(v)); e.setAttribute('ry', String(v)); } }); done(); } }, 'Corner radius of new (and selected) rectangles; Node tool › Round rounds corners one by one'));
    else if (tool === 'star') k.push(check('Polygon', opt.polygon, (v) => (opt.polygon = v)), numIn('Corners', opt.corners, 3, 200, 1, (v) => (opt.corners = Math.round(v))), numIn('Spoke', opt.ratio, 0.02, 1, 0.05, (v) => (opt.ratio = v), 'Inner radius / outer radius'), numIn('Rounded', opt.round, 0, 2, 0.1, (v) => (opt.round = v)), numIn('Randomized', opt.rnd, 0, 2, 0.1, (v) => (opt.rnd = v)));
    else if (tool === 'spiral') k.push(numIn('Turns', opt.turns, 0.1, 100, 0.5, (v) => (opt.turns = v)), numIn('Divergence', opt.div, 0.1, 10, 0.1, (v) => (opt.div = v), '1 evenly spaced; more opens outward'), numIn('Inner', opt.inner, 0, 0.95, 0.05, (v) => (opt.inner = v), 'Starting radius'));
    else if (tool === 'pencil') k.push(numIn('Smoothing', opt.smooth, 0, 40, 1, (v) => (opt.smooth = v), 'Screen pixels'));
    else if (tool === 'calli') k.push(numIn('Width', opt.cw, 1, 500, 1, (v) => (opt.cw = v), 'Screen pixels'), numIn('Thinning', opt.thin, -1, 1, 0.1, (v) => (opt.thin = v), 'Thinner when fast (negative: thicker)'));
    else if (tool === 'text') { k.push(h('span.sve-hint', { text: 'Click to type a new text; click a text to edit it in the Text panel (font, letters’ colors, outline, spacing, bends, gradient, shadow, glow, text on a path).' })); }
    else if (tool === 'spray') k.push(numIn('Width', opt.sprayR, 4, 1000, 5, (v) => (opt.sprayR = v), 'Screen pixels'), numIn('Amount', opt.sprayN, 1, 20, 1, (v) => (opt.sprayN = v)), numIn('Scale ±', opt.sprayS, 0, 1, 0.05, (v) => (opt.sprayS = v)), numIn('Turn ±°', opt.sprayRot, 0, 180, 5, (v) => (opt.sprayRot = v)));
    else if (tool === 'builder') k.push(h('span.sve-hint', { text: builder ? `${builder.regs.length} regions · drag across to merge · Alt + drag to delete · click one to cut it out · Esc ends` : 'Select two or more overlapping shapes first' }));
    else if (tool === 'pen') k.push(h('span.sve-hint', { text: 'Click: corner · drag: curve · click the first point: close · Enter or double-click: finish · Backspace: remove the last point · Esc: cancel' }));
    else if (tool === 'dropper') k.push(h('span.sve-hint', { text: 'Click a shape: its fill and stroke become the current style (and the selection’s). Shift: stroke only' }));
    ctx.replaceChildren(...(k.filter(Boolean) as HTMLElement[]));
  }
  function setTool(t: Tool) {
    finishPen(false); tool = t; nodeSel.clear(); builder = null; stage.dataset.tool = t;
    if (t === 'node') { const pp = toPath(sel); if (pp.changed) done(); loadEdits(); }
    if (t === 'builder') startBuilder();
    if (t === 'text') dock?.show('text');
    renderTools(); renderCtx(); draw();
    say(TOOLS.find((x) => x[0] === t)![2]);
  }

  // ---------------------------------------------------------------- rich text (the painter's text: runs, effects, bends, text on a path)
  type SvgText = TextStyle & { size?: number; onPath?: string };
  const isRich = (e: Element | null | undefined): boolean => !!e && e.hasAttribute('data-sp-text');
  const textOf = (e: Element): SvgText => { try { return JSON.parse(e.getAttribute('data-sp-text') || ''); } catch { return newTextStyle(); } };
  function newTextStyle(): SvgText { return { ...defaultText(), align: 'left', color: opt.fillOn ? opt.fill : '#ffffff', size: opt.textSize }; }
  let nextText: SvgText = newTextStyle();
  const measureCtx = document.createElement('canvas').getContext('2d')!;
  /** Write a rich text group's SVG from its style (its gradient, filter and arc path live in its own <defs>). */
  function buildText(g: Element, st: SvgText) {
    g.setAttribute('data-sp-text', JSON.stringify(st)); g.replaceChildren();
    let uid = g.getAttribute('data-sp-uid'); if (!uid || live.querySelectorAll(`[data-sp-uid="${uid}"]`).length > 1) { uid = freeId('sveT'); while (live.querySelector(`[data-sp-uid="${uid}"]`)) uid += 'x'; g.setAttribute('data-sp-uid', uid); }
    const px = st.size || 32; const text = st.text || ' '; const cs = charStyles({ ...st, text });
    const ls = st.spacing * px * 0.1, ol = Math.max(0, st.outline) * px * 0.12; const defs = S('defs', {}); g.append(defs);
    let fill = st.color;
    if (st.grad?.on) { const r = (st.grad.angle * Math.PI) / 180; const lg = S('linearGradient', { id: uid + 'g', x1: fmt(0.5 - Math.sin(r) / 2), y1: fmt(0.5 - Math.cos(r) / 2), x2: fmt(0.5 + Math.sin(r) / 2), y2: fmt(0.5 + Math.cos(r) / 2) });
      lg.append(S('stop', { offset: 0, 'stop-color': st.grad.from }), S('stop', { offset: 1, 'stop-color': st.grad.to })); defs.append(lg); fill = `url(#${uid}g)`; }
    const sh = st.shadow?.on ? st.shadow : null, gl = st.glow?.on ? st.glow : null; const inner = S('g', {});
    if (sh || gl) {
      const f = S('filter', { id: uid + 'f', x: '-60%', y: '-60%', width: '220%', height: '220%', 'color-interpolation-filters': 'sRGB' }); const merge: string[] = [];
      if (gl) { const ft = S('feComponentTransfer', { in: 'gb', result: 'gb2' }); ft.append(S('feFuncA', { type: 'linear', slope: fmt(gl.strength * 3) }));
        f.append(S('feGaussianBlur', { in: 'SourceAlpha', stdDeviation: fmt((gl.size * px * 0.35) / 2), result: 'gb' }), ft, S('feFlood', { 'flood-color': gl.color, result: 'gc' }), S('feComposite', { in: 'gc', in2: 'gb2', operator: 'in', result: 'glow' })); merge.push('glow'); }
      if (sh) { const a = (sh.angle * Math.PI) / 180, d = sh.dist * px * 0.25;
        f.append(S('feGaussianBlur', { in: 'SourceAlpha', stdDeviation: fmt((sh.blur * px * 0.25) / 2), result: 'sb' }), S('feOffset', { in: 'sb', dx: fmt(Math.cos(a) * d), dy: fmt(Math.sin(a) * d), result: 'so' }),
          S('feFlood', { 'flood-color': sh.color, 'flood-opacity': sh.opacity, result: 'sc' }), S('feComposite', { in: 'sc', in2: 'so', operator: 'in', result: 'shadow' })); merge.push('shadow'); }
      const m = S('feMerge', {}); for (const k of [...merge, 'SourceGraphic']) m.append(S('feMergeNode', { in: k })); f.append(m); defs.append(f); inner.setAttribute('filter', `url(#${uid}f)`);
    }
    const lines = text.split('\n'); const onPath = st.onPath && live.querySelector('#' + CSS.escape(st.onPath)) ? st.onPath : '';
    const arc = !onPath && Math.abs(st.arc) > 1 && lines.length === 1;
    const T = S('text', { 'font-family': `${cssFamily(st.font, "'")}, sans-serif`, 'font-size': px, 'font-weight': st.bold ? 700 : 400, 'font-style': st.italic ? 'italic' : 'normal', 'letter-spacing': fmt(ls), fill,
      'text-anchor': onPath || arc ? 'middle' : st.align === 'left' ? 'start' : st.align === 'right' ? 'end' : 'middle' });
    if (ol > 0) for (const [k, v] of [['stroke', st.outlineColor], ['stroke-width', fmt(ol * 2)], ['paint-order', 'stroke'], ['stroke-linejoin', 'round']] as [string, string | number][]) T.setAttribute(k, String(v));
    const key = (i: number) => { const c = cs[i] || {}; return JSON.stringify([c.color, c.bold, c.italic, c.under]); };
    const pieces = (parent: Element, a: number, b: number) => { let k0 = a; for (let i = a + 1; i <= b; i++) if (i === b || key(i) !== key(k0)) {
      const c = cs[k0] || {}; const t = S('tspan', {}); if (c.color) t.setAttribute('fill', c.color); if (c.bold !== undefined) t.setAttribute('font-weight', c.bold ? '700' : '400'); if (c.italic !== undefined) t.setAttribute('font-style', c.italic ? 'italic' : 'normal'); if (c.under) t.setAttribute('text-decoration', 'underline');
      t.textContent = text.slice(k0, i); parent.append(t); k0 = i; } };
    if (onPath || arc) {
      let href = '#' + onPath;
      if (arc) { measureCtx.font = `${st.italic ? 'italic ' : ''}${st.bold ? '700 ' : ''}${px}px ${cssFamily(st.font)}, sans-serif`; const w = measureCtx.measureText(text).width + ls * text.length;
        const ang = (Math.abs(st.arc) * Math.PI) / 180; const R = w / ang; const t = Math.min(Math.PI * 0.999, ang / 2 + 0.6); const up = st.arc > 0;
        const P = (th: number) => `${fmt(R * Math.sin(th))} ${fmt(up ? R - R * Math.cos(th) : -(R - R * Math.cos(th)))}`;
        defs.append(S('path', { id: uid + 'a', d: `M${P(-t)} A${fmt(R)} ${fmt(R)} 0 ${2 * t > Math.PI ? 1 : 0} ${up ? 1 : 0} ${P(t)}` })); href = `#${uid}a`; }
      const tp = S('textPath', { href, startOffset: fmt(50 + (st.offset || 0) * 50) + '%' }); pieces(tp, 0, text.length); T.append(tp);
    } else { let at = 0; lines.forEach((l, li) => { const ln = S('tspan', { x: 0, dy: li ? fmt(px * st.lineHeight) : 0 }); if (l.length) pieces(ln, at, at + l.length); else ln.textContent = ' '; T.append(ln); at += l.length + 1; }); }
    inner.append(T); g.append(inner);
  }
  /** Copies of rich text get their own ids for their gradient / filter / arc. */
  function fixClones(el: Element) { for (const g of [el, ...Array.from(el.querySelectorAll('[data-sp-text]'))]) if (isRich(g)) { g.removeAttribute('data-sp-uid'); buildText(g, textOf(g)); } }
  /** A plain <text> becomes rich text (its words, size, font and fill kept). */
  function richFrom(t: Element) {
    mark(); const st = newTextStyle(); st.text = t.textContent || 'Text'; st.size = parseFloat(getSt(t, 'font-size') || getComputedStyle(t).fontSize) || 32;
    st.font = (getSt(t, 'font-family') || 'Arial').split(',')[0].replace(/['"]/g, '').trim(); const f = getSt(t, 'fill'); if (f && !f.startsWith('url') && f !== 'none') st.color = toHex(f);
    st.bold = /bold|[6-9]00/.test(getSt(t, 'font-weight')); st.italic = getSt(t, 'font-style') === 'italic'; st.align = 'left';
    const g = document.createElementNS(NS, 'g'); g.setAttribute('transform', mStr(mul(tf(t), T(parseFloat(t.getAttribute('x') || '0'), parseFloat(t.getAttribute('y') || '0'))))); t.replaceWith(g); buildText(g, st); sel = [g]; done(); afterSel();
  }
  let lastMark = { k: '', t: 0 };
  /** One undo step for a burst of the same change (typing, dragging a slider). */
  function markOnce(k: string) { const now = Date.now(); if (k !== lastMark.k || now - lastMark.t > 900) mark(); lastMark = { k, t: now }; }

  // ---------------------------------------------------------------- the panels (dockable: see ui/minidock.ts)
  const ib = (name: string, title: string, fn: () => void, cls = '') => btn(icon(name, 16), title, fn, cls);
  const lb = (name: string, label: string, title: string, fn: () => void) => btn(icon(name, 15) + `<span>${label}</span>`, title, fn, '.txt.wide');
  const subh = (t: string) => h('div.sve-sub', { text: t });
  const note = (t: string) => h('div.sve-note', { text: t });
  // ---- paint (fill / stroke): flat colors and multi-stop gradients edited with the app's gradient editor
  type PK = 'fill' | 'stroke';
  const urlId = (v: string) => v.match(/url\(\s*['"]?#([^'")]+)/)?.[1] || null;
  /** The gradient a paint uses (following href to the element that holds its stops). */
  function gradDef(e: Element, k: PK): { def: Element; stopsAt: Element } | null {
    const id = urlId(getSt(e, k)); if (!id) return null; const def = live.querySelector('#' + CSS.escape(id)); if (!def || !/gradient$/i.test(def.tagName)) return null;
    let g: Element = def; for (let i = 0; i < 4 && !g.querySelector('stop'); i++) { const hr = g.getAttribute('href') || g.getAttribute('xlink:href'); const t = hr ? live.querySelector(hr) : null; if (!t) break; g = t; }
    return { def, stopsAt: g };
  }
  const paintKind = (e: Element, k: PK): 'none' | 'flat' | 'linear' | 'radial' => { const g = gradDef(e, k); if (g) return g.def.tagName.toLowerCase().startsWith('radial') ? 'radial' : 'linear'; const v = getSt(e, k) || (getComputedStyle(e) as any)[k]; return !v || v === 'none' ? 'none' : 'flat'; };
  const stopColor = (s: Element) => { const c = getSt(s, 'stop-color') || '#000000'; return toHex(c); };
  function readStops(g: Element): Stops { const st = Array.from(g.querySelectorAll('stop')); return st.map((s) => [Math.max(0, Math.min(1, parseFloat(s.getAttribute('offset') || '0') / (/%/.test(s.getAttribute('offset') || '') ? 100 : 1))), stopColor(s)] as [number, string]); }
  function writeStops(g: Element, stops: Stops) { g.querySelectorAll('stop').forEach((s) => s.remove()); for (const [o, c] of [...stops].sort((a, b) => a[0] - b[0])) g.appendChild(S('stop', { offset: fmt(o), 'stop-color': c })); }
  const gradAngle = (g: Element) => { const x1 = parseFloat(g.getAttribute('x1') || '0'), y1 = parseFloat(g.getAttribute('y1') || '0'), x2 = parseFloat(g.getAttribute('x2') || '1'), y2 = parseFloat(g.getAttribute('y2') || '0'); return Math.round((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI); };
  function setLinearAngle(g: Element, ang: number) { const r = (ang * Math.PI) / 180; g.setAttribute('gradientUnits', 'objectBoundingBox'); g.setAttribute('x1', String(fmt(0.5 - Math.cos(r) / 2))); g.setAttribute('y1', String(fmt(0.5 - Math.sin(r) / 2))); g.setAttribute('x2', String(fmt(0.5 + Math.cos(r) / 2))); g.setAttribute('y2', String(fmt(0.5 + Math.sin(r) / 2))); }
  /** Give the selection a paint kind (one shared new gradient for gradients, its colors kept). */
  function setPaintKind(k: PK, kind: 'none' | 'flat' | 'linear' | 'radial', stops?: Stops) {
    if (!sel.length) return; mark(); const e0 = sel.find((x) => !isRich(x)) || sel[0]; const cur = gradDef(e0, k);
    const flat = toHex(getSt(e0, k) && !getSt(e0, k).startsWith('url') && getSt(e0, k) !== 'none' ? getSt(e0, k) : k === 'fill' ? opt.fill : opt.stroke);
    if (kind === 'none' || kind === 'flat') { const c = cur ? readStops(cur.stopsAt)[0]?.[1] || flat : flat; sel.forEach((x) => setSt(x, k, kind === 'none' ? 'none' : c)); if (k === 'fill') opt.fillOn = kind !== 'none'; else opt.strokeOn = kind !== 'none'; if (kind === 'flat') (opt as any)[k] = c; done(); return; }
    const id = freeId('sveGrad'); const g = document.createElementNS(NS, kind === 'linear' ? 'linearGradient' : 'radialGradient'); g.setAttribute('id', id);
    if (kind === 'linear') setLinearAngle(g, cur && cur.def.tagName.toLowerCase().startsWith('linear') ? gradAngle(cur.def) : 0); else { g.setAttribute('cx', '0.5'); g.setAttribute('cy', '0.5'); g.setAttribute('r', '0.5'); }
    writeStops(g, stops || (cur ? readStops(cur.stopsAt) : [[0, flat], [1, '#000000']])); ensureDefs().appendChild(g); sel.forEach((x) => setSt(x, k, `url(#${id})`)); done();
  }
  /** Kept for the test hooks: a two-color gradient on the fill. */
  function setGradient(kind: 'linear' | 'radial', a: string, b: string, ang: number) { setPaintKind('fill', kind, [[0, a], [1, b]]); const g = sel[0] && gradDef(sel[0], 'fill'); if (g && kind === 'linear') setLinearAngle(g.def, ang); done(); }
  function setBlur(v: number) {
    if (!sel.length) return; mark();
    for (const e of sel) { const old = getSt(e, 'filter').match(/#([^)'"]+)/); if (old) live.querySelector('#' + CSS.escape(old[1]))?.remove(); if (v <= 0) { setSt(e, 'filter', null); continue; }
      const id = freeId('sveBlur'); const f = S('filter', { id, x: '-50%', y: '-50%', width: '200%', height: '200%' }); f.append(S('feGaussianBlur', { stdDeviation: v })); ensureDefs().appendChild(f); setSt(e, 'filter', `url(#${id})`); }
    done();
  }
  const blurOf = (e: Element) => { const m = getSt(e, 'filter').match(/#([^)'"]+)/); const g = m ? live.querySelector('#' + CSS.escape(m[1]) + ' feGaussianBlur') : null; return g ? parseFloat(g.getAttribute('stdDeviation') || '0') : 0; };
  const changeSel = (fn: (e: Element) => void) => { if (!sel.length) return; mark(); sel.forEach(fn); done(); };
  function styleFromSel() {
    const e = sel[0]; if (!e || isRich(e)) return;
    const f = getSt(e, 'fill') || getComputedStyle(e).fill, s = getSt(e, 'stroke') || getComputedStyle(e).stroke;
    opt.fillOn = f !== 'none'; if (opt.fillOn && !f.startsWith('url')) opt.fill = toHex(f); opt.strokeOn = !!s && s !== 'none'; if (opt.strokeOn && !s.startsWith('url')) opt.stroke = toHex(s);
    const w = parseFloat(getSt(e, 'stroke-width') || getComputedStyle(e).strokeWidth); if (w > 0) opt.width = w;
  }
  /** A slider / color change: one undo step per drag, the drawing follows live. */
  const liveUp = { show: () => { refreshWrap(); syncBrushes(); draw(); } };
  const KINDS = [{ v: 'none', l: 'None' }, { v: 'flat', l: 'Flat color' }, { v: 'linear', l: 'Linear gradient' }, { v: 'radial', l: 'Radial gradient' }];
  /** Fill or stroke: the kind in a dropdown, then always its color (or its gradient). */
  function paintRows(k: PK, shapes: Element[]): HTMLElement[] {
    const e = shapes[0]; const label = k === 'fill' ? 'Fill' : 'Stroke'; const kind = e ? paintKind(e, k) : (k === 'fill' ? opt.fillOn : opt.strokeOn) ? 'flat' : 'none';
    const rows: HTMLElement[] = [selectRow(label, e ? KINDS : KINDS.slice(0, 2), () => kind, (v) => { if (!e) { if (k === 'fill') opt.fillOn = v !== 'none'; else opt.strokeOn = v !== 'none'; renderPanels(); return; } setPaintKind(k, v); }, k === 'fill' ? 'What fills the shape' : 'What draws the outline')];
    const g = e ? gradDef(e, k) : null;
    if (g) {
      const obj = { stops: readStops(g.stopsAt) };
      rows.push(gradientEditor(obj, 'stops', { touch: () => markOnce('grad-' + k), changed: () => { writeStops(g.stopsAt, obj.stops); liveUp.show(); } }, { title: label + ' gradient' }));
      if (kind === 'linear') rows.push(slider({ label: 'Angle', min: -180, max: 180, step: 1, get: () => gradAngle(g.def), set: (v) => { markOnce('angle-' + k); setLinearAngle(g.def, v); liveUp.show(); }, fmt: (v) => Math.round(v) + '°' }));
      else rows.push(slider({ label: 'Radius', min: 0.05, max: 1.5, step: 0.01, get: () => parseFloat(g.def.getAttribute('r') || '0.5'), set: (v) => { markOnce('r-' + k); g.def.setAttribute('r', String(fmt(v))); liveUp.show(); } }),
        slider({ label: 'Center X', min: 0, max: 1, step: 0.01, get: () => parseFloat(g.def.getAttribute('cx') || '0.5'), set: (v) => { markOnce('cx-' + k); g.def.setAttribute('cx', String(fmt(v))); g.def.removeAttribute('fx'); liveUp.show(); } }),
        slider({ label: 'Center Y', min: 0, max: 1, step: 0.01, get: () => parseFloat(g.def.getAttribute('cy') || '0.5'), set: (v) => { markOnce('cy-' + k); g.def.setAttribute('cy', String(fmt(v))); g.def.removeAttribute('fy'); liveUp.show(); } }));
      rows.push(selectRow('Beyond the ends', [{ v: 'pad', l: 'Keep the end colors' }, { v: 'reflect', l: 'Mirror' }, { v: 'repeat', l: 'Repeat' }], () => g.def.getAttribute('spreadMethod') || 'pad', (v) => { mark(); g.def.setAttribute('spreadMethod', v); done(); }));
    } else {
      // flat (and none: picking a color turns it on)
      const cur = () => { const v = e ? getSt(e, k) : ''; return v && v !== 'none' && !v.startsWith('url') ? toHex(v) : (opt as any)[k]; };
      rows.push(colorRow('Color', cur, (v) => { (opt as any)[k] = v; if (k === 'fill') opt.fillOn = true; else opt.strokeOn = true; shapes.forEach((x) => setSt(x, k, v)); liveUp.show(); },
        { onStart: () => { if (shapes.length) markOnce('color-' + k); }, onEnd: () => { if (shapes.length) done(); else renderPanels(); }, title: kind === 'none' ? 'Picking a color turns the ' + k + ' on' : '' }));
    }
    const ok = k === 'fill' ? 'fill-opacity' : 'stroke-opacity';
    // a custom stroke hides the line itself (its opacity is kept aside in data-sp-so for the brushed shape)
    const brushed = (x: Element) => k === 'stroke' && x.hasAttribute('data-sp-brush');
    if (e && kind !== 'none') rows.push(slider({ label: label + ' opacity', min: 0, max: 1, step: 0.01, get: () => parseFloat((brushed(e) ? e.getAttribute('data-sp-so') : getSt(e, ok)) || '1'),
      set: (v) => { markOnce(ok); shapes.forEach((x) => { if (brushed(x)) x.setAttribute('data-sp-so', String(fmt(v))); else setSt(x, ok, v >= 1 ? null : String(fmt(v))); }); liveUp.show(); }, fmt: (v) => Math.round(v * 100) + '%' }));
    return rows;
  }
  function stylePanel(): (HTMLElement | null)[] {
    const shapes = sel.filter((x) => !isRich(x)); const e = shapes[0];
    if (sel.length && !shapes.length) return [note('Rich text has its own colors, outline and effects: see the Text panel.')];
    const sw = e ? parseFloat(getSt(e, 'stroke-width') || getComputedStyle(e).strokeWidth) || 1 : opt.width; const sOn = e ? paintKind(e, 'stroke') !== 'none' : opt.strokeOn;
    const dash = e ? getSt(e, 'stroke-dasharray') : ''; const dashIdx = !dash || dash === 'none' ? 0 : Math.max(0, DASHES.findIndex(([, p]) => p.length && p.map((v) => fmt(v * sw)).join(',') === dash.replace(/\s+/g, ',')));
    const br = e ? brushOf(e) : null;
    const strokeStyle = sOn ? [
      slider({ label: 'Width', min: 0, max: 50, step: 0.1, get: () => sw, set: (v) => { markOnce('sw'); opt.width = v; shapes.forEach((x) => { setSt(x, 'stroke-width', String(fmt(v))); const d = DASHES[dashIdx][1]; if (d.length) setSt(x, 'stroke-dasharray', d.map((q) => fmt(q * Math.max(v, 0.01))).join(',')); }); liveUp.show(); }, fmt: (v) => String(fmt(v)) }),
      ...(e ? [
        selectRow('Custom stroke', [{ v: '', l: 'None (plain stroke)' }, ...BRUSHES.map((b, i) => ({ v: String(i), l: (b.kind === 'profile' ? 'Width · ' : 'Pattern · ') + b.name })), ...(br && !BRUSHES.some((b) => b.name === br.name) ? [{ v: 'mine', l: 'Your drawn stroke' }] : [])],
          () => (!br ? '' : BRUSHES.findIndex((b) => b.name === br.name) >= 0 ? String(BRUSHES.findIndex((b) => b.name === br.name)) : 'mine'), (v) => { if (v === 'mine') return; setBrush(v === '' ? null : BRUSHES[+v]); }, 'Illustrator-style brushes: a width profile, or a motif repeated along the line'),
        h('div.row', {}, h('button.btn.small', { type: 'button', text: 'Draw a custom stroke…', title: 'Draw your own width profile or pattern motif', onclick: () => openBrushPad(br) }), br ? h('button.btn.small.ghost', { type: 'button', text: 'Remove', onclick: () => setBrush(null) }) : null)] : []),
      br ? null : selectRow('Dashes', DASHES.map(([l], i) => ({ v: String(i), l })), () => String(dashIdx), (v) => { const d = DASHES[+v][1]; changeSel((x) => { const w = parseFloat(getSt(x, 'stroke-width') || '1') || 1; setSt(x, 'stroke-dasharray', d.length ? d.map((q) => fmt(q * w)).join(',') : null); if (d.some((q) => q < 0.1)) setSt(x, 'stroke-linecap', 'round'); }); }),
      br ? null : selectRow('Caps', [{ v: 'butt', l: 'Butt' }, { v: 'round', l: 'Round' }, { v: 'square', l: 'Square' }], () => (e ? getSt(e, 'stroke-linecap') || 'butt' : 'butt'), (v) => changeSel((x) => setSt(x, 'stroke-linecap', v))),
      br ? null : selectRow('Joins', [{ v: 'miter', l: 'Miter' }, { v: 'round', l: 'Round' }, { v: 'bevel', l: 'Bevel' }], () => (e ? getSt(e, 'stroke-linejoin') || 'miter' : 'miter'), (v) => changeSel((x) => setSt(x, 'stroke-linejoin', v))),
      ...(e && !br ? [selectRow('Start marker', MARKERS.map((m) => ({ v: m, l: MARKER_NAME[m] })), () => markerOf(e, 'start'), (v) => setMarker('start', v)),
        selectRow('End marker', MARKERS.map((m) => ({ v: m, l: MARKER_NAME[m] })), () => markerOf(e, 'end'), (v) => setMarker('end', v))] : []),
    ] : [];
    const look = e ? [slider({ label: 'Opacity', min: 0, max: 1, step: 0.01, get: () => parseFloat(getSt(e, 'opacity') || '1'), set: (v) => { markOnce('op'); shapes.forEach((x) => setSt(x, 'opacity', v >= 1 ? null : String(fmt(v)))); liveUp.show(); }, fmt: (v) => Math.round(v * 100) + '%' }),
      slider({ label: 'Blur', min: 0, max: 20, step: 0.1, get: () => blurOf(e), set: (v) => { lastMark = { k: 'blur', t: Date.now() }; setBlur(v); }, fmt: (v) => String(fmt(v)) }),
      selectRow('Blend', ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'].map((x) => ({ v: x, l: x[0].toUpperCase() + x.slice(1).replace('-', ' ') })), () => getSt(e, 'mix-blend-mode') || 'normal', (v) => changeSel((x) => setSt(x, 'mix-blend-mode', v === 'normal' ? null : v)))] : [];
    return [subh(e ? 'Fill' : 'Fill (next shape)'), ...paintRows('fill', shapes), subh(e ? 'Stroke' : 'Stroke (next shape)'), ...paintRows('stroke', shapes), ...strokeStyle, ...(look.length ? [subh('Object'), ...look] : [])];
  }
  // ---- markers (Inkscape's start / end markers), one per kind and color
  const MARKERS = ['none', 'arrow', 'triangle', 'dot', 'square', 'diamond', 'bar'] as const; type MK = typeof MARKERS[number];
  const MARKER_NAME: Record<MK, string> = { none: 'None', arrow: 'Arrow', triangle: 'Triangle', dot: 'Dot', square: 'Square', diamond: 'Diamond', bar: 'Bar' };
  const markerOf = (e: Element, end: 'start' | 'end') => { const id = urlId(getSt(e, 'marker-' + end)) || ''; const m = id.match(/^sveMk-(\w+)-/); return m ? m[1] : 'none'; };
  function setMarker(end: 'start' | 'end', kind: string) {
    changeSel((e) => {
      if (kind === 'none') { setSt(e, 'marker-' + end, null); return; }
      const col = toHex(getSt(e, 'stroke') || '#000000'); const id = `sveMk-${kind}-${col.slice(1)}`;
      if (!live.querySelector('#' + id)) { const m = S('marker', { id, viewBox: '-5 -5 10 10', markerWidth: 4, markerHeight: 4, orient: 'auto-start-reverse', refX: kind === 'arrow' || kind === 'triangle' ? 2 : 0, refY: 0 });
        const d = ({ arrow: 'M-4 -4 L4 0 L-4 4 L-2 0 Z', triangle: 'M-4 -4 L4 0 L-4 4 Z', dot: 'M-3 0 A3 3 0 1 0 3 0 A3 3 0 1 0 -3 0 Z', square: 'M-3 -3 H3 V3 H-3 Z', diamond: 'M0 -4 L4 0 L0 4 L-4 0 Z', bar: 'M-1 -4.5 H1 V4.5 H-1 Z' } as Record<string, string>)[kind];
        m.append(S('path', { d, fill: col })); ensureDefs().appendChild(m); }
      setSt(e, 'marker-' + end, `url(#${id})`);
    });
  }
  // ---- custom strokes: the element keeps its line; a filled companion path right after it draws the brush
  const brushOf = (e: Element): Brush | null => { try { return JSON.parse(e.getAttribute('data-sp-brush') || 'null'); } catch { return null; } };
  function setBrush(b: Brush | null) {
    const L = sel.filter((x) => !isRich(x) && x.tagName.toLowerCase() !== 'g'); if (!L.length) return; mark();
    for (const e of L) { if (b) { e.setAttribute('data-sp-brush', JSON.stringify(b)); if (!e.hasAttribute('data-sp-so')) e.setAttribute('data-sp-so', getSt(e, 'stroke-opacity') || '1'); setSt(e, 'stroke-opacity', '0'); }
      else if (e.hasAttribute('data-sp-brush')) { e.removeAttribute('data-sp-brush'); const so = e.getAttribute('data-sp-so'); e.removeAttribute('data-sp-so'); setSt(e, 'stroke-opacity', so && so !== '1' ? so : null); } }
    done();
  }
  const brushKeys = new WeakMap<Element, string>();
  /** Every brushed element gets its companion right after it (regenerated when its line, width, paint or brush change). */
  function syncBrushes() {
    for (const c of Array.from(live.querySelectorAll('[data-sp-brushfor]'))) { const o = c.previousElementSibling; if (!o || o.getAttribute('data-sp-bid') !== c.getAttribute('data-sp-brushfor') || !o.hasAttribute('data-sp-brush')) c.remove(); }
    for (const e of Array.from(live.querySelectorAll('[data-sp-brush]'))) {
      let bid = e.getAttribute('data-sp-bid'); if (!bid || live.querySelectorAll(`[data-sp-bid="${bid}"]`).length > 1) { bid = 'b' + Math.random().toString(36).slice(2, 9); e.setAttribute('data-sp-bid', bid); }
      let c = e.nextElementSibling; if (!c || c.getAttribute('data-sp-brushfor') !== bid) { c = S('path', { 'data-sp-brushfor': bid }); e.after(c); brushKeys.delete(c); }
      const b = brushOf(e)!; const w = parseFloat(getSt(e, 'stroke-width') || '1') || 1; const paint = getSt(e, 'stroke') || '#000000';
      const t = e.getAttribute('transform'); if (t) c.setAttribute('transform', t); else c.removeAttribute('transform');
      c.setAttribute('style', `fill:${paint};stroke:none;opacity:${getSt(e, 'opacity') || 1};fill-opacity:${e.getAttribute('data-sp-so') || 1}`);
      const key = (e.getAttribute('d') || shapeToD(e) || '') + '|' + w + '|' + e.getAttribute('data-sp-brush');
      if (brushKeys.get(c) === key) continue; brushKeys.set(c, key);
      const step = Math.max(w * 0.08, 0.05); const g: MPoly = [];
      for (const sp of elementSplines(e)) { const pts = simplifyPts(splinePts(sp, I, step), step * 0.2); if (pts.length > 1) g.push(...brushStroke(pts, sp.closed, w, b)); }
      c.setAttribute('d', polysToD(g)); c.setAttribute('fill-rule', 'nonzero');
    }
  }
  /** Keep companions on their element while it is dragged (only the transform). */
  function followBrushes() { for (const c of Array.from(live.querySelectorAll('[data-sp-brushfor]'))) { const o = c.previousElementSibling; if (!o) continue; const t = o.getAttribute('transform'); if ((c.getAttribute('transform') || null) !== t) { if (t) c.setAttribute('transform', t); else c.removeAttribute('transform'); } } }
  const ringArea = (r: Ring) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return Math.abs(a / 2); };
  /** The browser draws the SVG (256 px) and its outline is traced: shapes the vector reader misses still come through. */
  async function rasterMotif(text: string): Promise<{ rings: Ring[]; aspect: number } | null> {
    try {
      let t = text.trim(); if (!/<svg[\s>]/i.test(t)) t = `<svg xmlns="${NS}"><path d="${t.replace(/"/g, '')}"/></svg>`;
      const d = new DOMParser().parseFromString(t.slice(t.search(/<svg[\s>]/i)), 'image/svg+xml'); if (d.querySelector('parsererror')) return null;
      const r = d.documentElement; if (!r.getAttribute('xmlns')) r.setAttribute('xmlns', NS);
      const vb = (r.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number); const bw = vb.length === 4 && vb[2] > 0 ? vb[2] : parseFloat(r.getAttribute('width') || '') || 300, bh = vb.length === 4 && vb[3] > 0 ? vb[3] : parseFloat(r.getAttribute('height') || '') || 150;
      const S = 256 / Math.max(bw, bh), W = Math.max(8, Math.round(bw * S)), H = Math.max(8, Math.round(bh * S)); r.setAttribute('width', String(W)); r.setAttribute('height', String(H));
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(d)], { type: 'image/svg+xml' }));
      const img = new Image(); await new Promise<void>((ok, no) => { img.onload = () => ok(); img.onerror = () => no(); img.src = url; }); URL.revokeObjectURL(url);
      const P = 2, cw = W + 2 * P, ch = H + 2 * P; const cv = document.createElement('canvas'); cv.width = cw; cv.height = ch; const c = cv.getContext('2d')!; c.drawImage(img, P, P, W, H);
      const px = c.getImageData(0, 0, cw, ch).data; const g = new Float32Array(cw * ch); for (let i = 0; i < g.length; i++) g[i] = px[i * 4 + 3] / 255;
      const loops = traceLoops(g, cw, ch, 0.5, 0.6).map((l) => l.map((q) => ({ x: q.x * cw, y: (1 - q.y) * ch }))); if (!loops.length) return null;   // traceLoops gives 0…1, y up
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const l of loops) for (const p of l) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
      const w = Math.max(x1 - x0, 1e-3), hh = Math.max(y1 - y0, 1e-3);
      return { rings: loops.map((l) => l.map((p) => [(p.x - x0) / w, (p.y - y0) / hh] as [number, number])).filter((q) => q.length > 2), aspect: w / hh };
    } catch { return null; }
  }
  /** Draw your own brush: a width profile (drag across the band) or a motif (draw shapes in the box). */
  /** The selection as a standalone SVG document (each object placed where it is on the page). */
  function selectionSvg(list = docOrder(sel)): string {
    const parts = list.map((e) => `<g transform="${mStr(parentM(e))}">${new XMLSerializer().serializeToString(e)}</g>`);
    const defs = live.querySelector(':scope > defs'); return `<svg xmlns="${NS}" viewBox="${box.join(' ')}">${defs ? new XMLSerializer().serializeToString(defs) : ''}${parts.join('')}</svg>`;
  }
  /** Copy: the editor's own clipboard plus the system clipboard (SVG code; as image/svg+xml too where allowed). */
  function copySel() {
    clip = docOrder(sel).map((x) => new XMLSerializer().serializeToString(x)); clipSvg = selectionSvg(); if (!sel.length) return;
    const t = clipSvg; (async () => { try { const CI = (window as any).ClipboardItem; if (CI?.supports?.('image/svg+xml')) await navigator.clipboard.write([new CI({ 'text/plain': new Blob([t], { type: 'text/plain' }), 'image/svg+xml': new Blob([t], { type: 'image/svg+xml' }) })]); else await navigator.clipboard.writeText(t); } catch { try { await navigator.clipboard.writeText(t); } catch { /* the editor's own clipboard still has it */ } } })();
  }
  /** An SVG from wherever it can be found: a paste event's data, the system clipboard, else what was copied here. */
  const svgIn = (t: string) => { if (!t) return ''; const i = t.search(/<svg[\s>]/i); if (i >= 0) { const j = t.lastIndexOf('</svg>'); return j > i ? t.slice(i, j + 6) : t.slice(i); } return /^\s*[mM][\s\d.,-]/.test(t) ? t.trim() : ''; };
  async function fromTransfer(d: DataTransfer | null): Promise<string> {
    if (!d) return '';
    for (const ty of ['text/plain', 'image/svg+xml', 'text/html']) { const v = svgIn(d.getData(ty)); if (v) return v; }
    for (const f of Array.from(d.files || [])) if (/svg/.test(f.type) || /\.svg$/i.test(f.name)) return svgIn(await f.text());
    return '';
  }
  async function readClipboardSvg(): Promise<string> {
    try { const items = await (navigator.clipboard as any).read(); for (const it of items) for (const ty of ['text/plain', 'image/svg+xml', 'text/html']) if (it.types.includes(ty)) { const v = svgIn(await (await it.getType(ty)).text()); if (v) return v; } } catch { /* not allowed or not supported */ }
    try { const v = svgIn(await navigator.clipboard.readText()); if (v) return v; } catch { /* */ }
    return clipSvg;
  }
  /** Draw your own brush: a width profile (drag across the band) or a motif built from pieces (drawn strokes and pasted
   *  SVGs), each picked, moved, scaled, stretched and turned with the app's transform box. */
  function openBrushPad(cur: Brush | null) {
    document.querySelector('.sve-pad')?.remove();
    let mode: 'profile' | 'pattern' = cur?.kind || 'profile'; let profL = (cur?.kind === 'profile' && cur.prof?.slice()) || Array(33).fill(1);
    let aspect = cur?.aspect || 1.5, gap = cur?.gap ?? 0.3, thick = 0.18;
    // a piece: rings in a unit box, its center (x across 0…aspect, y −0.5…0.5, both in box heights), size and turn
    type Item = { rings: Ring[]; cx: number; cy: number; w: number; h: number; rot: number }; let items: Item[] = []; let pick = -1;
    const pieceOf = (rings: Ring[]): Item | null => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const r of rings) for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      if (!Number.isFinite(x0)) return null; const w = Math.max(x1 - x0, 1e-4), hh = Math.max(y1 - y0, 1e-4);
      return { rings: rings.map((r) => r.map(([x, y]) => [(x - x0) / w, (y - y0) / hh] as [number, number])), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w, h: hh, rot: 0 }; };
    if (cur?.kind === 'pattern' && cur.motif?.length) { const p = pieceOf(cur.motif.map((r) => r.map(([x, y]) => [x * aspect, y] as [number, number]))); if (p) items.push(p); }
    const W = 360, H = 150; const cv = h('canvas.sve-padcv', { width: W, height: H }) as HTMLCanvasElement; const c2 = cv.getContext('2d')!;
    const giz = document.createElementNS(NS, 'svg') as SVGSVGElement; giz.setAttribute('class', 'sve-padgiz'); giz.setAttribute('width', String(W)); giz.setAttribute('height', String(H));
    const stageBox = h('div.sve-padst', {}, cv, giz);
    const preview = h('canvas.sve-padpv', { width: W, height: 70 }) as HTMLCanvasElement;
    const box = () => { const bw = Math.min(W - 40, (H - 30) * aspect); return { x: (W - bw) / 2, y: 15, w: bw, h: H - 30 }; };
    const unit = () => box().h;   // one box height in pixels
    const toPx = (X: number, Y: number) => { const b = box(); return [b.x + X * b.h, b.y + (Y + 0.5) * b.h] as [number, number]; };
    const fromPx = (px: number, py: number) => { const b = box(); return [(px - b.x) / b.h, (py - b.y) / b.h - 0.5] as [number, number]; };
    const place = (it: Item, u: number, v: number): [number, number] => { const lx = (u - 0.5) * it.w, ly = (v - 0.5) * it.h, c = Math.cos(it.rot), s = Math.sin(it.rot); return [it.cx + lx * c - ly * s, it.cy + lx * s + ly * c]; };
    const cornersPx = (it: Item) => [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => { const [X, Y] = place(it, u, v); const [px, py] = toPx(X, Y); return { x: px, y: py }; });
    const toLocal = (it: Item, X: number, Y: number) => { const dx = X - it.cx, dy = Y - it.cy, c = Math.cos(-it.rot), s = Math.sin(-it.rot); return [dx * c - dy * s, dx * s + dy * c]; };
    const inside = (it: Item, X: number, Y: number) => { const [lx, ly] = toLocal(it, X, Y); return Math.abs(lx) <= it.w / 2 + 0.02 && Math.abs(ly) <= it.h / 2 + 0.02; };
    const motifOf = (): Ring[] => items.flatMap((it) => it.rings.map((r) => r.map(([u, v]) => { const [X, Y] = place(it, u, v); return [X / aspect, Y] as [number, number]; })));
    const fillRings = (ctx: CanvasRenderingContext2D, rings: Ring[], f: (x: number, y: number) => [number, number]) => { ctx.beginPath(); for (const r of rings) { r.forEach(([x, y], i) => { const [px, py] = f(x, y); if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); }); ctx.closePath(); } ctx.fill('nonzero'); };
    const drawGiz = () => {
      giz.replaceChildren(); const it = items[pick]; if (mode !== 'pattern' || !it) return;
      const q = cornersPx(it); const mid = (a: BoxPt, b: BoxPt) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
      giz.insertAdjacentHTML('beforeend', boxDraggerSvg(q, { sides: [mid(q[0], q[1]), mid(q[1], q[2]), mid(q[2], q[3]), mid(q[3], q[0])], ids: ['c0', 'c1', 'c2', 'c3', 's0', 's1', 's2', 's3'] }));
    };
    const paint = () => {
      c2.clearRect(0, 0, W, H); c2.fillStyle = '#1c1c1c'; c2.fillRect(0, 0, W, H);
      if (mode === 'profile') { c2.fillStyle = '#4aa3ff'; c2.beginPath(); profL.forEach((v, i) => { const x = 10 + (i / 32) * (W - 20); c2.lineTo(x, H / 2 - v * (H / 2 - 10)); }); for (let i = 32; i >= 0; i--) c2.lineTo(10 + (i / 32) * (W - 20), H / 2 + profL[i] * (H / 2 - 10)); c2.fill();
        c2.strokeStyle = 'rgba(255,255,255,.25)'; c2.beginPath(); c2.moveTo(10, H / 2); c2.lineTo(W - 10, H / 2); c2.stroke(); }
      else { const b = box(); c2.strokeStyle = 'rgba(255,255,255,.3)'; c2.setLineDash([4, 3]); c2.strokeRect(b.x, b.y, b.w, b.h); c2.setLineDash([]);
        items.forEach((it, i) => { c2.fillStyle = i === pick ? '#7cc0ff' : '#4aa3ff'; fillRings(c2, it.rings, (u, v) => toPx(...place(it, u, v))); }); }
      drawGiz();
      const p2 = preview.getContext('2d')!; p2.clearRect(0, 0, W, 70); p2.fillStyle = '#1c1c1c'; p2.fillRect(0, 0, W, 70);
      const pts: Ring = Array.from({ length: 80 }, (_, i) => [15 + (i / 79) * (W - 30), 35 + Math.sin((i / 79) * Math.PI * 2) * 14] as [number, number]);
      p2.fillStyle = '#ddd'; fillRings(p2, brushStroke(pts, false, 18, mine()).flat(), (x, y) => [x, y]);
    };
    const mine = (): Brush => (mode === 'profile' ? { kind: 'profile', name: 'Drawn width', prof: profL.map((v) => +v.toFixed(3)) } : { kind: 'pattern', name: 'Drawn pattern', motif: motifOf(), aspect, gap });
    /** An SVG (document or path data) as a new piece. */
    async function addSvg(text: string) {
      (window as any).__sveLastPaste = text;
      // the vector reading keeps exact curves; the browser's own picture (traced) checks it: when the vector one covers
      // much less than what the browser draws (shapes it does not read: text, images, odd markup), the traced one wins
      let m = svgMotif(text); const cover = (q: typeof m) => (q ? q.rings.reduce((a, r) => a + ringArea(r), 0) : 0); const lit = (q: typeof m) => cover(q) > 0.01;
      const r = await rasterMotif(text); if (lit(r) && (!lit(m) || cover(m) < cover(r) * 0.5)) m = r;
      if (!m || !lit(m)) { say('No shapes found in what was pasted: copy shapes (or SVG code) and try again'); return false; }
      mode = 'pattern'; const rings = m.rings;
      if (!items.length) { aspect = Math.max(0.2, Math.min(6, m.aspect)); items.push({ rings, cx: aspect / 2, cy: 0, w: aspect, h: 1, rot: 0 }); }
      else { const hh = 0.7; items.push({ rings, cx: aspect / 2, cy: 0, w: m.aspect * hh, h: hh, rot: 0 }); }
      pick = items.length - 1; drawTabs(); paint(); say('Pasted: drag it, its corners scale (Shift: freely), sides stretch, just outside a corner turns it; Delete removes it'); return true;
    }
    const pasteBtn = async () => { const t = await readClipboardSvg(); if (!t) { say('Nothing to paste: copy shapes (Ctrl+C here or in another app) or SVG code first'); return; } addSvg(t); };
    const onPaste = async (e: ClipboardEvent) => { if (!pad.isConnected) { document.removeEventListener('paste', onPaste, true); return; } e.preventDefault(); e.stopPropagation(); const t = (await fromTransfer(e.clipboardData)) || clipSvg; if (!t) { say('Nothing usable on the clipboard'); return; } addSvg(t); };
    document.addEventListener('paste', onPaste, true);
    const loadFile = () => { const inp = h('input', { type: 'file', accept: '.svg,image/svg+xml' }) as HTMLInputElement; inp.onchange = async () => { const f = inp.files?.[0]; if (f) addSvg(await f.text()); }; inp.click(); };
    // hover cursors like the main transform box
    stageBox.addEventListener('pointermove', (e) => { if (e.buttons || mode !== 'pattern') return; const r = cv.getBoundingClientRect(); const px = e.clientX - r.left, py = e.clientY - r.top; cv.style.cursor = cursorAt(px, py); });
    const handleAt = (px: number, py: number): string | null => {
      const it = items[pick]; if (!it) return null; const q = cornersPx(it);
      for (let i = 0; i < 4; i++) if (Math.hypot(q[i].x - px, q[i].y - py) < 8) return 'c' + i;
      for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; if (Math.hypot((a.x + b.x) / 2 - px, (a.y + b.y) / 2 - py) < 7) return 's' + i; }
      const [X, Y] = fromPx(px, py); if (inRotZone(q, px, py, inside(it, X, Y))) return 'rot';
      return inside(it, X, Y) ? 'move' : null;
    };
    const cursorAt = (px: number, py: number) => { const k = handleAt(px, py); if (k === 'rot') return ROT_CURSOR; if (k === 'move') return 'move'; if (k?.[0] === 'c') return 'nwse-resize'; if (k?.[0] === 's') return 'ew-resize';
      const [X, Y] = fromPx(px, py); return items.some((it) => inside(it, X, Y)) ? 'pointer' : 'crosshair'; };
    stageBox.addEventListener('pointerdown', (e) => {
      e.preventDefault(); pad.focus(); cv.setPointerCapture(e.pointerId); const r = cv.getBoundingClientRect(); const pts: [number, number][] = [];
      const at = (ev: PointerEvent) => [ev.clientX - r.left, ev.clientY - r.top] as [number, number];
      const follow = (mv: (ev: PointerEvent) => void, end?: () => void) => { const up = () => { cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); hideRotBadge(); end?.(); paint(); }; cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); };
      if (mode === 'pattern') {
        const [px, py] = at(e); let k = handleAt(px, py);
        if (!k) { const [X, Y] = fromPx(px, py); const hit = items.map((_, i) => i).reverse().find((i) => inside(items[i], X, Y)); if (hit != null) { pick = hit; k = 'move'; paint(); } }
        const it = items[pick];
        if (k && it) {
          const s0 = { ...it }; const [X0, Y0] = fromPx(px, py);
          if (k === 'move') { follow((ev) => { const [X, Y] = fromPx(...at(ev)); it.cx = s0.cx + X - X0; it.cy = s0.cy + Y - Y0; paint(); }); return; }
          if (k === 'rot') { const a0 = Math.atan2(Y0 - s0.cy, X0 - s0.cx); follow((ev) => { const [X, Y] = fromPx(...at(ev)); let d = Math.atan2(Y - s0.cy, X - s0.cx) - a0; if (ev.shiftKey) d = Math.round(d / (Math.PI / 12)) * (Math.PI / 12);
            it.rot = s0.rot + d; showRotBadge(ev.clientX, ev.clientY, wrapDeg((it.rot * 180) / Math.PI)); paint(); }); return; }
          // corners scale against the opposite corner, sides stretch against the opposite side (in the piece's own frame)
          const ci = +k[1]; const sgn = k[0] === 'c' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]][ci] : [[0, -1], [1, 0], [0, 1], [-1, 0]][ci];
          const opp = [-sgn[0] * s0.w / 2, -sgn[1] * s0.h / 2]; const c = Math.cos(s0.rot), s = Math.sin(s0.rot);
          follow((ev) => { const [X, Y] = fromPx(...at(ev)); const dx = X - s0.cx, dy = Y - s0.cy; const lx = dx * c + dy * s, ly = -dx * s + dy * c;
            let w = sgn[0] ? Math.max(0.02, Math.abs(lx - opp[0])) : s0.w, hh = sgn[1] ? Math.max(0.02, Math.abs(ly - opp[1])) : s0.h;
            if (k![0] === 'c' && !ev.shiftKey) { const f = Math.max(w / s0.w, hh / s0.h); w = s0.w * f; hh = s0.h * f; }
            if (k![0] === 's' && (ev.shiftKey || ev.ctrlKey)) { const f = sgn[0] ? w / s0.w : hh / s0.h; w = s0.w * f; hh = s0.h * f; }
            const mx = sgn[0] ? opp[0] + sgn[0] * w / 2 : 0, my = sgn[1] ? opp[1] + sgn[1] * hh / 2 : 0;
            it.w = w; it.h = hh; it.cx = s0.cx + mx * c - my * s; it.cy = s0.cy + mx * s + my * c; paint(); });
          return;
        }
        if (pick >= 0) { pick = -1; paint(); }
      }
      const mv = (ev: PointerEvent) => { const [x, y] = at(ev);
        if (mode === 'profile') { const i = Math.round(((x - 10) / (W - 20)) * 32); if (i >= 0 && i <= 32) { const v = Math.max(0, Math.min(1, Math.abs(y - H / 2) / (H / 2 - 10))); profL[i] = v; if (pts.length) { const [pi] = pts[pts.length - 1]; const a = Math.min(pi, i), z = Math.max(pi, i); for (let k = a; k <= z; k++) profL[k] = profL[pi] + (v - profL[pi]) * (z === a ? 1 : (k - pi) / (i - pi || 1)); } pts.push([i, 0]); } paint(); }
        else { pts.push(fromPx(x, y)); c2.fillStyle = '#9cd0ff'; c2.fillRect(x - 2, y - 2, 4, 4); } };
      mv(e); follow(mv, () => {
        if (mode !== 'pattern' || pts.length < 2) return; const closed = pts.length > 6 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.12;
        const shape = closed ? union([[closeRingX2(simplifyPts(pts, 0.01))]]) : strokeArea([{ pts: simplifyPts(pts, 0.01), closed: false }], thick, 'round', 'round');
        const p = pieceOf(shape.flat()); if (p) { items.push(p); pick = items.length - 1; } });
    });
    const tabs = h('div.sve-seg', {}); const extra = h('div.sve-padx');
    const delPiece = () => { if (items[pick]) { items.splice(pick, 1); pick = -1; paint(); } };
    const dupPiece = () => { const it = items[pick]; if (!it) return; items.push({ ...it, rings: it.rings.map((r) => r.slice()), cx: it.cx + 0.15, cy: it.cy }); pick = items.length - 1; paint(); };
    const drawTabs = () => { tabs.replaceChildren(...(['profile', 'pattern'] as const).map((m) => h('button.sve-b.txt' + (mode === m ? '.on' : ''), { type: 'button', text: m === 'profile' ? 'Width profile' : 'Pattern', onclick: () => { mode = m; drawTabs(); paint(); } })));
      extra.replaceChildren(...(mode === 'profile' ? [h('span.sve-hint', { text: 'Drag across the band: its height is the stroke’s thickness along the line.' }), h('button.btn.small.ghost', { type: 'button', text: 'Even', onclick: () => { profL = Array(33).fill(1); paint(); } })]
        : [h('span.sve-hint', { text: 'Draw pieces in the box (closed loops fill, open strokes get the thickness) or paste an SVG (Ctrl+V). Click a piece to move, scale, stretch or turn it.' }),
          h('button.btn.small', { type: 'button', text: 'Paste SVG', title: 'Shapes copied here (Ctrl+C) or in another app, or SVG code (Ctrl+V works too)', onclick: pasteBtn }), h('button.btn.small.ghost', { type: 'button', text: 'Load .svg…', onclick: loadFile }),
          h('button.btn.small.ghost', { type: 'button', text: 'Duplicate', title: 'A copy of the selected piece (Ctrl+D)', onclick: dupPiece }), h('button.btn.small.ghost', { type: 'button', text: 'Delete', title: 'Remove the selected piece (Delete)', onclick: delPiece }),
          numIn('Thickness', thick, 0.02, 1, 0.02, (v) => (thick = v)), numIn('Length', aspect, 0.2, 6, 0.1, (v) => { aspect = v; paint(); }, 'The motif’s length / height'), numIn('Gap', gap, -1, 4, 0.05, (v) => { gap = v; paint(); }),
          h('button.btn.small.ghost', { type: 'button', text: 'Clear', onclick: () => { items = []; pick = -1; paint(); } })])); };
    const close = () => { pad.remove(); document.removeEventListener('paste', onPaste, true); hideRotBadge(); };
    const pad = h('div.sve-pad', { role: 'dialog', 'aria-label': 'Custom stroke', tabindex: '-1' }, h('div.sve-padh', {}, h('b', { text: 'Custom stroke' }), h('span.grow'), h('button.sve-x', { type: 'button', text: '✕', onclick: close })),
      tabs, stageBox, extra, h('div.sve-sub', { text: 'Preview' }), preview,
      h('div.row.sve-padf', {}, h('span.grow'), h('button.btn.ghost', { type: 'button', text: 'Cancel', onclick: close }), h('button.btn.primary', { type: 'button', text: 'Use it on the selection', onclick: () => { if (mode === 'pattern' && !items.length) { say('Draw or paste a piece first'); return; } setBrush(mine()); close(); } })));
    pad.addEventListener('keydown', (e) => { const inField = !!(e.target as HTMLElement).closest('input');
      if (!inField && (e.key === 'Delete' || e.key === 'Backspace')) { delPiece(); e.preventDefault(); }
      if (!inField && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') { dupPiece(); e.preventDefault(); }
      if (e.key === 'Escape') { if (pick >= 0) { pick = -1; paint(); } else close(); } e.stopPropagation(); });
    win.append(pad); drawTabs(); paint(); pad.focus();
    return { addSvg, rasterMotif, items: () => items, pick: (i: number) => { pick = i; paint(); } };
  }
  const closeRingX2 = (r: [number, number][]): Ring => (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r);
  function textPanel(): (HTMLElement | null)[] {
    const g = sel.find((x) => isRich(x)); const plain = !g ? sel.find((e) => e.tagName.toLowerCase() === 'text') : null;
    if (plain) return [note('This is plain SVG text. Make it rich text to edit it here: per-letter colors, bold / italic / underline, outline, spacing, bends, gradient, shadow and glow.'), lb('text', 'Make it rich text', 'Turn it into editable rich text', () => richFrom(plain))];
    const st: SvgText = g ? textOf(g) : nextText;
    const apply = () => { if (g) { buildText(g, st); refreshWrap(); draw(); renderPanels('text'); } else nextText = st; };
    const change = (label: string, fn: () => void) => { if (g) markOnce('text:' + label); fn(); apply(); };
    const path = sel.find((e) => e.tagName.toLowerCase() === 'path');
    const onPathRows = g ? [subh('On a path'),
      st.onPath ? h('div.sve-row', {}, numIn('Shift along', (st.offset || 0) * 100, -100, 100, 1, (v) => change('offset', () => { st.offset = v / 100; }), 'Moves the text along its path (%)'), btn('Off the path', 'Back to a straight line', () => change('path', () => { st.onPath = undefined; }), '.txt'))
        : path ? lb('path', 'Put on the selected path', 'The text runs along the path (Inkscape’s Text › Put on Path)', () => { if (!path.id) path.setAttribute('id', freeId('svePath')); change('path', () => { st.onPath = path.id; }); }) : note('Select this text and a path (Shift+click) to run the text along it.')] : [];
    return [g ? null : note('Settings for the next text (click with T). Select a text to edit it.'),
      h('div.sve-row', {}, numIn('Size', st.size || opt.textSize, 1, 4000, 1, (v) => change('size', () => { st.size = v; if (!g) opt.textSize = v; }), 'Letter size (document units)')),
      h('div.sve-textctl', {}, ...(textControls(st, change) as (HTMLElement | null)[]).filter(Boolean) as HTMLElement[]), ...onPathRows];
  }
  function cornersPanel(): (HTMLElement | null)[] {
    return [h('div.sve-row', {}, numIn('Radius', opt.radius, 0, 1e5, 1, (v) => (opt.radius = v)), lb('svCorner', 'Round', 'Round the corners: the selected nodes in the Node tool, else every corner of the selection', () => roundSel(opt.radius)), lb('svRect', 'Square', 'Remove the rounding', () => roundSel(0))),
      note('Live corners, like Illustrator’s: in the Node tool (N) each corner has a dot; drag it to round that corner (or every selected one). The rounding stays editable.')];
  }
  function pathPanel(): (HTMLElement | null)[] {
    return [subh('Combine shapes'), h('div.sve-grid', {},
      lb('svUnion', 'Union', 'Union (Ctrl++)', () => bool('union')), lb('svDiff', 'Difference', 'Bottom minus the others (Ctrl+-)', () => bool('diff')), lb('svInter', 'Intersection', 'Intersection (Ctrl+*)', () => bool('inter')), lb('svXor', 'Exclusion', 'Exclusion: where an odd number overlap (Ctrl+^)', () => bool('xor')),
      lb('svDivide', 'Division', 'Cut into every region (Ctrl+/)', division), lb('svCut', 'Cut out', 'Top shape cuts the others, keeping both pieces', cutOut), lb('svCombine', 'Combine', 'One path from many (Ctrl+K)', combine), lb('svBreak', 'Break apart', 'One path per piece (Ctrl+Shift+K)', breakApart)),
      subh('Change paths'), h('div.sve-grid', {},
      lb('svOutline', 'Outline stroke', 'The stroke as a filled shape (Ctrl+Alt+C)', outlineStroke), lb('svToPath', 'Object to path', 'Shapes become paths (Ctrl+Shift+C)', () => { const r = toPath(sel); if (r.changed) done(); }), lb('svReverse', 'Reverse', 'Reverse the direction', reverse), lb('svSimplify', 'Simplify', 'Fewer nodes, smoother (Ctrl+L)', simplify)),
      h('div.sve-row', {}, numIn('Offset', opt.offset, -1e4, 1e4, 1, (v) => (opt.offset = v)), lb('svOutset', 'Outset', 'Grow by the offset (Ctrl+))', () => offset(Math.abs(opt.offset))), lb('svInset', 'Inset', 'Shrink by the offset (Ctrl+()', () => offset(-Math.abs(opt.offset)))),
      h('div.sve-row', {}, numIn('Roughness', opt.rough, 0, 100, 0.5, (v) => (opt.rough = v)), lb('svRoughen', 'Roughen', 'Jagged, hand-made edges (like Inkscape’s Roughen)', roughen))];
  }
  function alignPanel(): (HTMLElement | null)[] {
    const gapIn = h('input.sve-num', { type: 'text', value: opt.gap, placeholder: 'even', title: 'Gap for Distribute gaps and Stack (document units). Empty: even spacing' }) as HTMLInputElement;
    gapIn.addEventListener('change', () => { opt.gap = gapIn.value.trim(); }); gapIn.addEventListener('keydown', (e) => e.stopPropagation());
    return [h('div.sve-row', {}, select('Relative to', opt.align, [['sel', 'Selection'], ['page', 'Page'], ['first', 'First selected'], ['last', 'Last selected'], ['big', 'Biggest object'], ['small', 'Smallest object']], (v) => (opt.align = v))),
      subh('Align'), h('div.sve-icons', {}, ib('svAlignL', 'Left edges', () => alignSel('x', 0)), ib('svAlignCH', 'Centers on the vertical axis', () => alignSel('x', 0.5)), ib('svAlignR', 'Right edges', () => alignSel('x', 1)),
        ib('svAlignT', 'Top edges', () => alignSel('y', 0)), ib('svAlignCV', 'Centers on the horizontal axis', () => alignSel('y', 0.5)), ib('svAlignB', 'Bottom edges', () => alignSel('y', 1)),
        ib('svFit', 'Center on the page', () => { const k = opt.align; opt.align = 'page'; alignSel('x', 0.5); alignSel('y', 0.5); opt.align = k; })),
      subh('Distribute'), h('div.sve-icons', {}, ib('svAlignL', 'Distribute left edges evenly', () => distributeBy('x', 0)), ib('svDistH', 'Distribute centers evenly, across', () => distributeBy('x', 0.5)), ib('svAlignR', 'Distribute right edges evenly', () => distributeBy('x', 1)), ib('svGapH', 'Even gaps across (or the Gap below)', () => distributeBy('x', 'gap'))),
      h('div.sve-icons', {}, ib('svAlignT', 'Distribute top edges evenly', () => distributeBy('y', 0)), ib('svDistV', 'Distribute centers evenly, down', () => distributeBy('y', 0.5)), ib('svAlignB', 'Distribute bottom edges evenly', () => distributeBy('y', 1)), ib('svGapV', 'Even gaps down (or the Gap below)', () => distributeBy('y', 'gap'))),
      h('div.sve-row', {}, h('label.sve-nl', {}, h('span', { text: 'Gap' }), gapIn)),
      subh('Match and arrange'), h('div.sve-icons', {}, ib('svSameW', 'Same width as the reference', () => sameSize('w')), ib('svSameH', 'Same height as the reference', () => sameSize('h')), ib('svOutset', 'Same width and height as the reference', () => sameSize('both')),
        ib('svStack', 'Stack across, side by side (with the Gap)', () => stack('x')), ib('svDistV', 'Stack down, one under another (with the Gap)', () => stack('y')),
        ib('svSwap', 'Exchange positions (each takes the next one’s place)', exchange), ib('svSpread', 'Remove overlaps (push them apart, with the Gap)', removeOverlaps), ib('svJitter', 'Scatter at random over the reference', randomizePos))];
  }
  function repeatPanel(): (HTMLElement | null)[] {
    return [h('div.sve-row', {}, numIn('Copies', opt.rcount, 2, 200, 1, (v) => (opt.rcount = Math.round(v))), select('', opt.rcenter, [['page', 'Around the page center'], ['sel', 'Around the selection center'], ['below', 'Around a point below it']], (v) => (opt.rcenter = v)), lb('svRadial', 'Radial', 'Copies turned around a center (Illustrator’s Repeat › Radial)', radial)),
      h('div.sve-row', {}, numIn('Columns', opt.gcols, 1, 100, 1, (v) => (opt.gcols = Math.round(v))), numIn('Rows', opt.grows, 1, 100, 1, (v) => (opt.grows = Math.round(v))), numIn('Gap', opt.ggap, -1e4, 1e4, 1, (v) => (opt.ggap = v)), lb('svGridRep', 'Grid', 'Copies in rows and columns', gridRepeat)),
      h('div.sve-grid', {}, lb('mirrorH', 'Mirror ↔', 'A copy flipped across the page’s vertical middle', () => mirror(true)), lb('mirrorV', 'Mirror ↕', 'A copy flipped across the page’s horizontal middle', () => mirror(false)),
        lb('svWrap', 'Wrap copies', 'Copies across the page edges, so the tile repeats without seams', wrapCopies), lb('svJitter', 'Jitter', 'Move, turn and scale each selected object a little at random', jitter)),
      h('div.sve-row', {}, numIn('Jitter amount', opt.jit, 0, 2, 0.05, (v) => (opt.jit = v)))];
  }
  // ---- Layers: every object, groups as folders (fold arrow), a picture of each, show / lock, drag to reorder or into a folder
  const folded = new WeakSet<Element>();
  function thumbOf(e: Element) {
    const b = bboxOf(e); if (!b) return h('span.sve-lt'); const w = Math.max(b.x1 - b.x0, 1e-3), hh = Math.max(b.y1 - b.y0, 1e-3), s = Math.max(w, hh) * 0.08;
    const sv = document.createElementNS(NS, 'svg'); sv.setAttribute('viewBox', `${fmt(b.x0 - s)} ${fmt(b.y0 - s)} ${fmt(w + 2 * s)} ${fmt(hh + 2 * s)}`); sv.setAttribute('class', 'sve-ltsvg');
    const wrap = S('g', { transform: mStr(parentM(e)) }); const c = e.cloneNode(true) as Element; c.removeAttribute('id'); setSt(c, 'display', null); wrap.append(c); sv.append(wrap);
    const box = h('span.sve-lt'); box.append(sv); return box;
  }
  function layersList(): HTMLElement {
    const list = h('div.sve-layers'); const rows: HTMLElement[] = []; let n = 0;
    const walk = (p: Element, depth: number) => {
      for (const c of Array.from(p.children).reverse()) {
        if (!editable(c)) continue; n++; const tag = c.tagName.toLowerCase(); const grp = tag === 'g' && !isRich(c); const hidden = getSt(c, 'display') === 'none'; const lk = c.hasAttribute('data-sp-lock');
        const kids = grp ? Array.from(c.children).filter(editable).length : 0;
        const name = c.getAttribute('inkscape:label') || c.getAttribute('id') || (isRich(c) ? '“' + textOf(c).text.slice(0, 24) + '”' : tag === 'text' ? '“' + (c.textContent || '').slice(0, 24) + '”' : grp ? (isLayer(c) ? 'Layer' : 'Group') + ` (${kids})` : tag === 'image' ? 'Image' : 'Path');
        const ic = grp ? 'folder' : isRich(c) || tag === 'text' ? 'text' : tag === 'image' ? 'svImage' : 'path';
        const fold = grp ? h('button.sve-fold' + (folded.has(c) ? '' : '.open'), { type: 'button', title: folded.has(c) ? 'Open' : 'Close', html: icon('chevronDown', 11), onclick: (ev: Event) => { ev.stopPropagation(); if (folded.has(c)) folded.delete(c); else folded.add(c); renderPanels(); } }) : h('span.sve-fold');
        const row = h('div.sve-lrow' + (sel.includes(c) ? '.on' : '') + (hidden ? '.hid' : ''), { style: { paddingLeft: 4 + depth * 16 + 'px' }, title: 'Click: select · Shift / Ctrl+click: add · double-click: rename · drag: reorder (onto a folder’s middle: into it)' },
          fold, n <= 300 ? thumbOf(c) : h('span.sve-lt'), h('span.sve-lic' + (grp ? '.folder' : ''), { html: icon(ic, 14) }), h('span.sve-on', { text: name }),
          h('button.sve-lb' + (hidden ? '.off' : ''), { type: 'button', title: hidden ? 'Show' : 'Hide', html: icon(hidden ? 'eyeOff' : 'eye', 14), onclick: (ev: Event) => { ev.stopPropagation(); mark(); setSt(c, 'display', hidden ? null : 'none'); done(); } }),
          h('button.sve-lb' + (lk ? '.on' : '.dim'), { type: 'button', title: lk ? 'Unlock' : 'Lock (can’t be picked in the drawing)', html: icon(lk ? 'lock' : 'unlock', 14), onclick: (ev: Event) => { ev.stopPropagation(); mark(); if (lk) c.removeAttribute('data-sp-lock'); else { c.setAttribute('data-sp-lock', ''); sel = sel.filter((x) => x !== c); } done(); } }));
        (row as any).__el = c;
        row.addEventListener('pointerdown', (ev) => { if (ev.button !== 0 || (ev.target as HTMLElement).closest('button, input')) return; layerDrag(ev, c, row, list); });
        row.addEventListener('dblclick', () => { const sp = row.querySelector('.sve-on') as HTMLElement; const inp = h('input.sve-ren', { value: c.getAttribute('id') || '' }) as HTMLInputElement; sp.replaceWith(inp); inp.focus(); inp.select();
          const fin = (ok: boolean) => { const v = inp.value.trim().replace(/[^\w-]/g, '_'); if (ok && v && !/^\d/.test(v) && (!live.querySelector('#' + v) || live.querySelector('#' + v) === c)) { mark(); c.setAttribute('id', v); done(); } else renderPanels(); };
          inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') fin(true); if (ev.key === 'Escape') fin(false); }); inp.addEventListener('blur', () => fin(true)); });
        rows.push(row); if (grp && depth < 6 && !folded.has(c)) walk(c, depth + 1);
      }
    };
    walk(live, 0); if (!rows.length) rows.push(note('Nothing drawn yet'));
    list.append(...rows); return list;
  }
  /** Click selects; a drag moves the object above / below another row, or into a folder (its place on the page kept). */
  function layerDrag(e: PointerEvent, c: Element, row: HTMLElement, list: HTMLElement) {
    type Aim = { el: Element; where: 'above' | 'below' | 'into'; ref: Element | null; depth: number; light: HTMLElement | null; room: boolean };
    const slot = new DropSlot('row'); let card: DragCard | null = null; let target: Aim | null = null; let lit: HTMLElement | null = null;
    const of = (r: HTMLElement) => (r as any).__el as Element; const depthOf = (r: HTMLElement) => Math.round(((parseFloat(r.style.paddingLeft) || 4) - 4) / 16);
    const rows = () => [...list.querySelectorAll<HTMLElement>(':scope > .sve-lrow:not(.drag-away)')];
    const past = (r: HTMLElement) => { const all = rows(); let i = all.indexOf(r); while (i + 1 < all.length && of(r).contains(of(all[i + 1]))) i++; return all[i].nextElementSibling; };
    const size = (depth: number) => ({ height: row.offsetHeight || 36, margin: `0 4px 0 ${4 + depth * 16}px` });
    const light = (el: HTMLElement | null) => { if (el === lit) return; lit?.classList.remove('drop-in'); el?.classList.add('drop-in'); lit = el; };
    const look = (x: number, y: number): Aim | null => {
      const all = rows(), lr = (list.closest('.sve-pb') ?? list).getBoundingClientRect(); if (!all.length || x < lr.left - reach(30, 120) || x > lr.right + reach(30, 120) || y < lr.top - reach(30, 120) || y > lr.bottom + reach(30, 120)) return null;
      const over = rowAt(all, y) ?? (y < restRect(all[0]).top ? all[0] : all[all.length - 1]); const el = of(over), r = restRect(over), f = (y - r.top) / r.height, d = depthOf(over); const grp = el.tagName.toLowerCase() === 'g' && !isRich(el);
      if (grp && f > 0.28 && f < 0.72) return { el, where: 'into', ref: over.nextElementSibling, depth: d + 1, light: over, room: !folded.has(el) };
      return f < 0.5 ? { el, where: 'above', ref: over, depth: d, light: null, room: true } : { el, where: 'below', ref: past(over), depth: d, light: null, room: true };
    };
    dragSession(e, {
      scroll: () => [list.closest('.sve-pb')],
      click: (ev) => { if (locked(c)) return; sel = ev.shiftKey || ev.ctrlKey ? (sel.includes(c) ? sel.filter((x) => x !== c) : [...sel, c]) : [c]; styleFromSel(); afterSel(); },
      start: (ev) => {
        card = new DragCard({ title: row.querySelector('.sve-on')?.textContent || 'Object', picture: row.querySelector('.sve-lt')?.cloneNode(true) ?? null }, ev.clientX, ev.clientY);
        slot.take([row, ...rows().filter((r) => r !== row && c.contains(of(r)))], size(depthOf(row)));
      },
      move: (x, y) => {
        card!.move(x, y); if (!target || !slot.has(x, y)) target = look(x, y);
        light(target?.light ?? null); if (!target) { slot.close(); return; }
        if (target.room) slot.put(list, target.ref === slot.el ? slot.el.nextElementSibling : target.ref, size(target.depth)); else slot.quiet(true);
        card!.say(target.where === 'into' ? 'Into the group' : '');
      },
      cancel: () => { light(null); card!.remove(); slot.cancel(); },
      drop: () => {
        light(null); card!.remove(target && slot.open ? slot.el : null);
        if (!target) { slot.cancel(); return; } slot.end(); mark(); const doc = ctm(c); const t = target;
        // the list runs top to bottom = last to first in the document
        if (t.where === 'into') t.el.appendChild(c); else if (t.where === 'above') t.el.after(c); else t.el.before(c);
        c.setAttribute('transform', mStr(mul(inv(parentM(c)), doc))); done();
      },
    });
  }
  const PANELS: { id: string; title: string; icon: string; build: () => (HTMLElement | null)[] }[] = [
    { id: 'layers', title: 'Layers', icon: 'folder', build: () => [layersList()] },
    { id: 'style', title: 'Fill and stroke', icon: 'palette', build: stylePanel },
    { id: 'text', title: 'Text', icon: 'text', build: textPanel },
    { id: 'corners', title: 'Corners', icon: 'svCorner', build: cornersPanel },
    { id: 'path', title: 'Path', icon: 'svUnion', build: pathPanel },
    { id: 'align', title: 'Align', icon: 'svAlignL', build: alignPanel },
    { id: 'repeat', title: 'Repeat', icon: 'svRadial', build: repeatPanel },
  ];
  const pEl: Record<string, HTMLElement> = Object.fromEntries(PANELS.map((p) => [p.id, h('div.dock-body.props.sve-pb', { 'data-panel': p.id })]));
  function renderPanels(skip?: string) { for (const p of PANELS) if (p.id !== skip) pEl[p.id].replaceChildren(...(p.build().filter(Boolean) as HTMLElement[])); }
  let dock: ReturnType<typeof createMiniDock> | null = null;
  function afterSel() { if (sel.some((x) => isRich(x))) dock?.show('text'); nodeSel.clear(); if (tool === 'node') loadEdits(); renderPanels(); renderCtx(); draw(); const b = bbox(); say(sel.length ? `${sel.length} selected · ${sel.map((x) => x.tagName.toLowerCase()).filter((v, i, a) => a.indexOf(v) === i).join(', ')}${b ? ` · ${fmt(b.x1 - b.x0)} × ${fmt(b.y1 - b.y0)}` : ''}` : ''); }

  // ---------------------------------------------------------------- object actions
  function order(k: 'top' | 'up' | 'down' | 'bottom') { if (!sel.length) return; mark(); for (const e of k === 'down' || k === 'top' ? docOrder(sel) : docOrder(sel).reverse()) { const p = e.parentElement!;
    if (k === 'top') p.appendChild(e); else if (k === 'bottom') { let f = p.firstElementChild; while (f && !editable(f)) f = f.nextElementSibling; p.insertBefore(e, f); } else if (k === 'up') { let n = e.nextElementSibling; while (n && !editable(n)) n = n.nextElementSibling; if (n) p.insertBefore(n, e); } else { let n = e.previousElementSibling; while (n && !editable(n)) n = n.previousElementSibling; if (n) p.insertBefore(e, n); } }
    done(); }
  function flip(hz: boolean) { const b = bbox(); if (!b) return; const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; changeSel((e) => xformEl(e, about(cx, cy, Sc(hz ? -1 : 1, hz ? 1 : -1)), tf(e))); }
  function rotSel(deg: number) { const b = bbox(); if (!b) return; const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; changeSel((e) => xformEl(e, about(cx, cy, R((deg * Math.PI) / 180)), tf(e))); }
  function duplicate() { if (!sel.length) return; mark(); const L = docOrder(sel); const after = L.at(-1)!.nextSibling; sel = L.map((e) => { const c = e.cloneNode(true) as Element; c.removeAttribute('id'); L.at(-1)!.parentElement!.insertBefore(c, after); fixClones(c); return c; }); done(); afterSel(); }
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
    if (opt.align === 'first') return bboxOf(sel[0]); if (opt.align === 'last') return bboxOf(sel[sel.length - 1]);
    if (opt.align === 'big' || opt.align === 'small') { let best: any = null, ba = opt.align === 'big' ? -1 : Infinity; for (const e of sel) { const b = bboxOf(e); if (!b) continue; const a = (b.x1 - b.x0) * (b.y1 - b.y0); if (opt.align === 'big' ? a > ba : a < ba) { ba = a; best = b; } } return best; }
    return bbox();
  }
  const moveBy = (e: Element, dx: number, dy: number) => xformEl(e, T(dx, dy), tf(e));
  const boxes = () => sel.map((e) => ({ e, b: bboxOf(e)! })).filter((x) => x.b);
  const fixedGap = () => (opt.gap.trim() !== '' && Number.isFinite(+opt.gap) ? +opt.gap : null);
  function alignSel(ax: 'x' | 'y', f: number) { const r = refRect(); if (!r || !sel.length) return; mark(); for (const { e, b } of boxes()) { const d = ax === 'x' ? r.x0 + (r.x1 - r.x0) * f - (b.x0 + (b.x1 - b.x0) * f) : r.y0 + (r.y1 - r.y0) * f - (b.y0 + (b.y1 - b.y0) * f); moveBy(e, ax === 'x' ? d : 0, ax === 'y' ? d : 0); } done(); }
  /** Distribute by an edge / the centers (f 0, 0.5, 1) or with even (or fixed) gaps between them. */
  function distributeBy(ax: 'x' | 'y', f: number | 'gap') {
    const L = boxes(); const lo = (b: any) => (ax === 'x' ? b.x0 : b.y0), hi = (b: any) => (ax === 'x' ? b.x1 : b.y1);
    if (L.length < (f === 'gap' ? 2 : 3)) { say(f === 'gap' ? 'Select two or more' : 'Select three or more'); return; } mark();
    if (f === 'gap') { L.sort((a, b) => lo(a.b) - lo(b.b)); const size = L.reduce((s, x) => s + hi(x.b) - lo(x.b), 0); const g0 = fixedGap(); const gap = g0 ?? (hi(L[L.length - 1].b) - lo(L[0].b) - size) / (L.length - 1);
      let at = lo(L[0].b); for (const x of L) { const d = at - lo(x.b); moveBy(x.e, ax === 'x' ? d : 0, ax === 'y' ? d : 0); at += hi(x.b) - lo(x.b) + gap; } }
    else { const k = (b: any) => lo(b) + (hi(b) - lo(b)) * f; L.sort((a, b) => k(a.b) - k(b.b)); const a = k(L[0].b), z = k(L[L.length - 1].b);
      L.forEach((x, i) => { const d = a + ((z - a) * i) / (L.length - 1) - k(x.b); moveBy(x.e, ax === 'x' ? d : 0, ax === 'y' ? d : 0); }); }
    done();
  }
  function sameSize(which: 'w' | 'h' | 'both') { const r = refRect(); if (!r || !sel.length) return; mark(); const W = r.x1 - r.x0, H = r.y1 - r.y0;
    for (const { e, b } of boxes()) { const sx = which === 'h' ? 1 : W / Math.max(b.x1 - b.x0, 1e-6), sy = which === 'w' ? 1 : H / Math.max(b.y1 - b.y0, 1e-6); xformEl(e, about((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, Sc(sx, sy)), tf(e)); } done(); }
  function stack(ax: 'x' | 'y') { const L = boxes(); if (L.length < 2) return; mark(); const gap = fixedGap() ?? 0; L.sort((a, b) => (ax === 'x' ? a.b.x0 - b.b.x0 : a.b.y0 - b.b.y0));
    let at = ax === 'x' ? L[0].b.x0 : L[0].b.y0; for (const x of L) { const d = at - (ax === 'x' ? x.b.x0 : x.b.y0); moveBy(x.e, ax === 'x' ? d : 0, ax === 'y' ? d : 0); at += (ax === 'x' ? x.b.x1 - x.b.x0 : x.b.y1 - x.b.y0) + gap; } done(); }
  function exchange() { const L = boxes(); if (L.length < 2) return; mark(); const c = L.map((x) => ({ x: (x.b.x0 + x.b.x1) / 2, y: (x.b.y0 + x.b.y1) / 2 }));
    L.forEach((x, i) => { const t = c[(i + 1) % L.length]; moveBy(x.e, t.x - c[i].x, t.y - c[i].y); }); done(); }
  function removeOverlaps() { const L = boxes().map((x) => ({ ...x, d: { x: 0, y: 0 } })); if (L.length < 2) return; mark(); const gap = fixedGap() ?? 0;
    const at = (x: typeof L[0]) => ({ x0: x.b.x0 + x.d.x, y0: x.b.y0 + x.d.y, x1: x.b.x1 + x.d.x, y1: x.b.y1 + x.d.y });
    for (let it = 0; it < 60; it++) { let any = false; for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { const a = at(L[i]), b = at(L[j]);
      const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + gap, oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + gap; if (ox <= 0 || oy <= 0) continue; any = true;
      if (ox < oy) { const s = (a.x0 + a.x1 < b.x0 + b.x1 ? -1 : 1) * ox / 2; L[i].d.x += s; L[j].d.x -= s; } else { const s = (a.y0 + a.y1 < b.y0 + b.y1 ? -1 : 1) * oy / 2; L[i].d.y += s; L[j].d.y -= s; } }
      if (!any) break; }
    for (const x of L) moveBy(x.e, x.d.x, x.d.y); done(); }
  function randomizePos() { const r = sel.length > 1 && opt.align === 'sel' ? bbox() : refRect(); if (!r) return; mark(); let s = Date.now() % 7919; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    for (const { e, b } of boxes()) { const w = b.x1 - b.x0, hh = b.y1 - b.y0; moveBy(e, r.x0 + rnd() * Math.max(0, r.x1 - r.x0 - w) - b.x0, r.y0 + rnd() * Math.max(0, r.y1 - r.y0 - hh) - b.y0); } done(); }
  function alignNodes(ax: 'x' | 'y') { if (nodeSel.size < 2) { say('Select two or more nodes'); return; } const pts: { pe: PE; a: SNode; p: P2 }[] = []; eachSelNode((pe, _sp, a) => pts.push({ pe, a, p: ap(ctm(pe.el), a.x, a.y) }));
    const m = pts.reduce((s, x) => s + (ax === 'x' ? x.p.x : x.p.y), 0) / pts.length;
    nodeEdit(() => { for (const { pe, a, p } of pts) { const t = ax === 'x' ? { x: m, y: p.y } : { x: p.x, y: m }; const l = ap(inv(ctm(pe.el)), t.x, t.y); const dx = l.x - a.x, dy = l.y - a.y; a.x += dx; a.y += dy; a.ix += dx; a.iy += dy; a.ox += dx; a.oy += dy; } }); }
  function cloneAt(e: Element, m: M, parent: Element | null = null) { const c = e.cloneNode(true) as Element; c.removeAttribute('id'); c.querySelectorAll('[id]').forEach((x) => x.removeAttribute('id')); (parent || e.parentElement!).appendChild(c); xformEl(c, m, tf(e)); fixClones(c); return c; }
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
      const docOf = (k: string, a: SNode) => ap(ctm(pathEdits[keyParts(k)[0]].el), a.x, a.y); const grab = docOf(nd, start[keys.indexOf(nd)]);
      const Tg = opt.snap ? snapTargets([], keys.map((k, j) => docOf(k, start[j]))) : null;
      drag(e, (qq) => { const sn = snapPt({ x: grab.x + qq.x - q0.x, y: grab.y + qq.y - q0.y }, Tg); const q = { x: q0.x + sn.x - grab.x, y: q0.y + sn.y - grab.y }; if (!began) { mark(); began = true; }
        keys.forEach((k, j) => { const [pi, si, i] = keyParts(k); const pe = pathEdits[pi]; const lm = inv(ctm(pe.el)); const d0 = ap(lm, q0.x, q0.y), d1 = ap(lm, q.x, q.y); const lx = d1.x - d0.x, ly = d1.y - d0.y; const a = pe.sps[si].n[i], s0 = start[j];
          Object.assign(a, { x: s0.x + lx, y: s0.y + ly, ix: s0.ix + lx, iy: s0.iy + ly, ox: s0.ox + lx, oy: s0.oy + ly }); });
        for (const pi of touched()) writePath(pathEdits[pi]); draw(); }, (m) => { guides = []; if (m) done(); else draw(); });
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
    const c0 = scr(cx, cy); const r = stageRect(); const a0 = Math.atan2(e.clientY - r.top - c0.y, e.clientX - r.left - c0.x); const Tg = hh[0] !== 'r' && opt.snap ? snapTargets(sel) : null;
    drag(e, (q0, ev) => { const q = hh[0] === 'r' ? q0 : snapPt(q0, Tg); let m: M;
      if (hh[0] === 'r') { let deg = ((Math.atan2(ev.clientY - r.top - c0.y, ev.clientX - r.left - c0.x) - a0) * 180) / Math.PI; if (ev.shiftKey || ev.ctrlKey) deg = Math.round(deg / 15) * 15; m = about(cx, cy, R((deg * Math.PI) / 180)); showRotBadge(ev.clientX, ev.clientY, deg); }
      else { const i = +hh[1]; let ax: number, ay: number, sx = 1, sy = 1;
        if (hh[0] === 'c') { const o = ev.altKey ? [cx, cy] : corners[(i + 2) % 4]; ax = o[0]; ay = o[1]; const c = corners[i]; sx = (q.x - ax) / ((c[0] - ax) || 1e-9); sy = (q.y - ay) / ((c[1] - ay) || 1e-9); if (ev.shiftKey || ev.ctrlKey) { const k = Math.max(Math.abs(sx), Math.abs(sy)); sx = Math.sign(sx || 1) * k; sy = Math.sign(sy || 1) * k; } }
        else if (i === 0 || i === 2) { ay = ev.altKey ? cy : i === 0 ? b.y1 : b.y0; ax = cx; sy = (q.y - ay) / (((i === 0 ? b.y0 : b.y1) - ay) || 1e-9); } else { ax = ev.altKey ? cx : i === 1 ? b.x0 : b.x1; ay = cy; sx = (q.x - ax) / (((i === 1 ? b.x1 : b.x0) - ax) || 1e-9); }
        // a side with Shift / Ctrl scales both ways, in proportion (Inkscape's Ctrl on a side handle)
        if (hh[0] === 's' && (ev.shiftKey || ev.ctrlKey)) { if (i === 0 || i === 2) sx = Math.abs(sy); else sy = Math.abs(sx); }
        m = about(ax, ay, Sc(sx || 1e-3, sy || 1e-3)); }
      sel.forEach((x, k) => xformEl(x, m, base[k])); draw(); }, (moved) => { hideRotBadge(); guides = []; if (moved) { done(); renderCtx(); } else { undo.pop(); draw(); } });
  }
  function finishPen(keep = true) {
    penTg = null; guides = [];
    if (!pen) return; const p = pen; pen = null; p.el.classList.remove('sve-tmp');
    if (!keep || p.sp.n.length < 2) { p.el.remove(); if (!keep) undo.pop(); draw(); return; }
    straightHandles(p.sp); p.el.setAttribute('d', splinesToD([p.sp])); sel = [p.el]; done(); afterSel();
  }
  function down(e: PointerEvent) {
    stage.focus({ preventScroll: true });
    if (e.button === 1 || (e.button === 0 && space)) { e.preventDefault(); return pan(e); }
    if (e.button !== 0 || !root) return; e.preventDefault();
    const q = toDoc(e.clientX, e.clientY); const drawing = ['rect', 'ellipse', 'star', 'spiral', 'pen', 'text'].includes(tool); const Tg0 = drawing && opt.snap ? snapTargets(pen ? [pen.el] : []) : null; const qs = drawing ? snapPt(q, Tg0) : q; const hit = pickTop(e.target, e.ctrlKey && tool === 'select');
    if (tool === 'select' || tool === 'node') {
      if (hit) {
        if (e.shiftKey) sel = sel.includes(hit) ? sel.filter((x) => x !== hit) : [...sel, hit]; else if (!sel.includes(hit)) sel = [hit];
        if (tool === 'node') { const r = toPath(sel); if (r.changed) done(); }
        styleFromSel(); afterSel();
        if (tool === 'select') { const base = sel.map(tf); const b0 = bbox(); let began = false;
          const Tg = opt.snap ? snapTargets(sel) : null;
          drag(e, (qq, ev) => { if (!began) { mark(); began = true; } let dx = qq.x - q.x, dy = qq.y - q.y; if (ev.ctrlKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
            if (b0 && !ev.altKey) { const [sx, sy] = snapMove(b0, dx, dy, Tg); if (ev.ctrlKey) { if (dx) dx = sx; else dy = sy; } else { dx = sx; dy = sy; } } else guides = [];
            sel.forEach((x, k) => xformEl(x, T(dx, dy), base[k])); draw(); }, (m) => { guides = []; if (m) { done(); renderCtx(); } else draw(); }); }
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
      const TgD = opt.snap ? snapTargets([el]) : null;
      drag(e, (qq, ev) => { const l = local(snapPt(qq, TgD), L); let w = l.x - l0.x, hh = l.y - l0.y;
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
      drag(e, (qq) => { const k = local(snapPt(qq, Tg0), L); a.ox = k.x; a.oy = k.y; a.ix = 2 * a.x - k.x; a.iy = 2 * a.y - k.y; updPen(); });
      return;
    }
    if (tool === 'text') {
      const rich = hit && isRich(hit) ? hit : null; const plain = hit && hit.tagName.toLowerCase() === 'text' ? hit : null;
      if (rich || plain) { sel = [(rich || plain)!]; afterSel(); dock?.show('text'); return; }
      const r = stageRect(); const inp = h('input.sve-text', { type: 'text', value: '', placeholder: 'Type, Enter to place' }) as HTMLInputElement;
      inp.style.left = e.clientX - r.left + 'px'; inp.style.top = e.clientY - r.top - 14 + 'px'; stage.append(inp); inp.focus(); setTimeout(() => inp.focus(), 0);
      const L = layer(); const l = local(qs, L); let fin0 = false;
      const fin = (ok: boolean) => { if (fin0) return; fin0 = true; const v = inp.value; inp.remove(); stage.focus(); if (!ok || !v.trim()) return; mark();
        const g = addEl('g', { transform: `translate(${fmt(l.x)} ${fmt(l.y)})` }, L); buildText(g, { ...nextText, text: v, runs: undefined }); sel = [g]; done(); afterSel(); dock?.show('text'); };
      inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') fin(true); if (ev.key === 'Escape') fin(false); }); inp.addEventListener('blur', () => fin(true));
      return;
    }
    if (tool === 'dropper') {
      const src = pickTop(e.target, true); if (!src) return; const cs = getComputedStyle(src);
      const f = getSt(src, 'fill') || cs.fill, s = getSt(src, 'stroke') || cs.stroke, w = getSt(src, 'stroke-width') || cs.strokeWidth;
      if (!e.shiftKey) { opt.fillOn = f !== 'none'; if (opt.fillOn && !f.startsWith('url')) opt.fill = toHex(f); }
      opt.strokeOn = s !== 'none'; if (opt.strokeOn) opt.stroke = toHex(s); opt.width = parseFloat(w) || opt.width;
      const tgt = sel.filter((x) => x !== src); if (tgt.length) { mark(); tgt.forEach((x) => { if (!e.shiftKey) setSt(x, 'fill', f); setSt(x, 'stroke', s); setSt(x, 'stroke-width', String(parseFloat(w) || 1)); }); done(); }
      say(`Took ${e.shiftKey ? '' : 'fill ' + (opt.fillOn ? opt.fill : 'none') + ', '}stroke ${opt.strokeOn ? opt.stroke : 'none'}`); renderPanels(); return;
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
  let penTg: SPt[] | null = null;
  function updPen() { if (!pen) return; const tmp: Spline = { closed: false, n: pen.sp.n.map((x) => ({ ...x })) }; if (hoverPt && tmp.n.length) { const l = local(hoverPt, pen.parent); tmp.n.push(nodeAt(l.x, l.y)); } straightHandles(tmp); pen.el.setAttribute('d', splinesToD([tmp])); draw(); }
  stage.addEventListener('pointerdown', down);
  stage.addEventListener('pointermove', (e) => {
    const q = toDoc(e.clientX, e.clientY); coords.textContent = `${fmt(q.x)}, ${fmt(q.y)}`;
    if (pen && !e.buttons) { hoverPt = snapPt(q, penTg ||= opt.snap ? snapTargets([pen.el]) : null); updPen(); } else if (!e.buttons && guides.length && !pen) { guides = []; draw(); }
    if (builder && !e.buttons) { const i = regionAt(q); if (i !== builder.hover) { builder.hover = i; draw(); } }
  });
  stage.addEventListener('dblclick', (e) => { if (tool === 'pen') { if (pen?.sp.n.length) pen.sp.n.pop(); finishPen(); return; } const hit = pickTop(e.target); if (tool === 'select' && hit) { if (hit.tagName === 'text' || isRich(hit)) { sel = [hit]; setTool('text'); afterSel(); dock?.show('text'); } else if (hit.tagName.toLowerCase() === 'g') { sel = Array.from(hit.children).filter(editable); afterSel(); } else { sel = [hit]; setTool('node'); } } });
  stage.addEventListener('wheel', (e) => { e.preventDefault(); const r = stageRect(); if (e.ctrlKey || !e.shiftKey) zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top); else { view.x -= e.deltaY; draw(); } }, { passive: false });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------------------------------------------------------------- keys
  function key(e: KeyboardEvent) {
    if (!win.isConnected) return; const tgt = e.target as HTMLElement; if (tgt?.closest?.('input, textarea, select, [contenteditable], .sve-pad') || document.querySelector('.cw-back')) return;
    if (e.key === ' ') { if (!space) { space = true; stage.classList.add('space'); } e.preventDefault(); e.stopPropagation(); return; }
    const k = e.key; const c = e.ctrlKey || e.metaKey; let used = true;
    if (c) {
      const kl = k.toLowerCase();
      if (kl === 'z' && !e.shiftKey) restore(undo, redo); else if ((kl === 'z' && e.shiftKey) || kl === 'y') restore(redo, undo);
      else if (kl === 'd') duplicate(); else if (kl === 'a') { sel = Array.from(layer().children).filter((x) => editable(x) && !isLayer(x) && !locked(x)); if (tool === 'node') { loadEdits(); nodeSel = new Set(pathEdits.flatMap((pe, pi) => pe.sps.flatMap((sp, si) => sp.n.map((_a, i) => pi + ':' + si + ':' + i)))); } afterSel(); if (tool === 'node') draw(); }
      else if (kl === 'c' && e.shiftKey) { const r = toPath(sel); if (r.changed) done(); } else if (kl === 'c' && e.altKey) outlineStroke();
      else if (kl === 'c') copySel();
      else if (kl === 'x') { copySel(); del(); }
      else if (kl === 'v') { if (!clip.length) return; mark(); const L = layer(); sel = clip.map((t) => { const d = new DOMParser().parseFromString(`<svg xmlns="${NS}">${t}</svg>`, 'image/svg+xml'); const el = document.importNode(d.documentElement.firstElementChild!, true) as Element; el.removeAttribute('id'); L.appendChild(el); fixClones(el); return el; }); done(); afterSel(); }
      else if (kl === 'g' && e.shiftKey) ungroup(); else if (kl === 'g') group();
      else if (kl === 'k' && e.shiftKey) breakApart(); else if (kl === 'k') combine();
      else if (k === '+' || k === '=') bool('union'); else if (k === '-') bool('diff'); else if (k === '*') bool('inter'); else if (k === '^') bool('xor'); else if (k === '/') division();
      else if (k === ')') offset(Math.abs(opt.offset)); else if (k === '(') offset(-Math.abs(opt.offset)); else if (kl === 'l') simplify();
      else if (k === '[') rotSel(-90); else if (k === ']') rotSel(90); else used = false;
    } else if (k === 'Delete' || k === 'Backspace') { if (tool === 'pen' && pen) { pen.sp.n.pop(); if (!pen.sp.n.length) finishPen(false); else updPen(); } else if (tool === 'node' && nodeSel.size) delNodes(); else del(); }
    else if (k === 'Enter') { if (pen) finishPen(); else used = false; }
    else if (k === 'Escape') { if (pen) finishPen(false); else if (builder) { builder = null; setTool('select'); } else if (nodeSel.size) { nodeSel.clear(); draw(); } else if (sel.length) { sel = []; afterSel(); } else used = false; }
    else if (k === 'Insert') addMid();
    else if (k.startsWith('Arrow')) { const st = (e.shiftKey ? 10 : 1) * (e.altKey ? 1 / view.z : opt.snap && opt.gridOn ? opt.grid : 1); const dx = k === 'ArrowLeft' ? -st : k === 'ArrowRight' ? st : 0, dy = k === 'ArrowUp' ? -st : k === 'ArrowDown' ? st : 0;
      if (tool === 'node' && nodeSel.size) nodeEdit(() => eachSelNode((pe, _sp, a) => { const lm = inv(ctm(pe.el)); const d0 = ap(lm, 0, 0), d1 = ap(lm, dx, dy); const lx = d1.x - d0.x, ly = d1.y - d0.y; a.x += lx; a.y += ly; a.ix += lx; a.iy += ly; a.ox += lx; a.oy += ly; }));
      else changeSel((x) => xformEl(x, T(dx, dy), tf(x))); }
    else if (k === 'PageUp') order('up'); else if (k === 'PageDown') order('down'); else if (k === 'Home') order('top'); else if (k === 'End') order('bottom');
    else if (k === 'h' || k === 'H') flip(true); else if (k === 'v' || k === 'V') flip(false);
    else if (k === '[') rotSel(e.shiftKey ? -90 : -15); else if (k === ']') rotSel(e.shiftKey ? 90 : 15);
    else if (k === '5') fit(); else if (k === '3') zoomSel(); else if (k === '1') zoomAt(1 / view.z); else if (k === '+' || k === '=') zoomAt(1.25); else if (k === '-') zoomAt(0.8);
    else if (k === '#') { opt.gridOn = !opt.gridOn; renderTop(); draw(); } else if (k === '%') { opt.snap = !opt.snap; renderTop(); say(opt.snap ? 'Snapping on' : 'Snapping off'); }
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
  const leftCol = h('div.sve-dcol.sve-coll'), rightCol = h('div.sve-dcol.sve-colr'), floatsEl = h('div.sve-floats');
  win.append(head, topBar, h('div.sve-body', {}, toolsEl, leftCol, h('div.sve-mid', {}, ctx, stage), rightCol), foot, floatsEl);
  back.append(win); document.body.append(back);
  // the panels: dock them anywhere (left, right, as tabs) or float them, like Painter's
  dock = createMiniDock({ left: leftCol, right: rightCol, floats: floatsEl, key: 'sp.sve.dock', panels: PANELS.map((p) => ({ id: p.id, title: p.title, icon: p.icon, el: pEl[p.id] })), changed: () => draw(),
    def: () => ({ left: { w: 260, groups: [{ tabs: ['layers'], active: 'layers', size: 1 }] }, right: { w: 300, groups: [{ tabs: ['style', 'text'], active: 'style', size: 0.46 }, { tabs: ['path', 'corners'], active: 'path', size: 0.3 }, { tabs: ['align', 'repeat'], active: 'align', size: 0.24 }] }, floats: [] }) });
  requestAnimationFrame(() => requestAnimationFrame(fit));
  let armed = 0;
  function apply() { const t = serialize(); applied = t; o.apply(t); say('Applied to the node'); }
  function cancel() { if (serialize() !== applied && Date.now() - armed > 3000) { armed = Date.now(); cancelBtn.textContent = 'Discard changes?'; cancelBtn.classList.add('danger'); setTimeout(() => { cancelBtn.textContent = 'Cancel'; cancelBtn.classList.remove('danger'); }, 3000); return; } close(); }
  function close() { try { localStorage.setItem('sp.sve.opt', JSON.stringify(opt)); } catch { /* */ } back.remove(); document.querySelector('.sve-pop')?.remove(); window.removeEventListener('keydown', key, true); window.removeEventListener('keydown', winKeys, true); window.removeEventListener('keyup', keyUp, true); ro.disconnect(); openWin = null; }
  const winKeys = (e: KeyboardEvent) => { if (!win.isConnected || document.querySelector('.cw-back')) return; if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); apply(); } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); apply(); close(); } };
  window.addEventListener('keydown', winKeys, true); window.addEventListener('keydown', key, true); window.addEventListener('keyup', keyUp, true);
  // drag the window by its title
  head.addEventListener('pointerdown', (e) => { if ((e.target as HTMLElement).closest('button')) return; const r = win.getBoundingClientRect(); const ox = e.clientX - r.left, oy = e.clientY - r.top; win.style.position = 'fixed'; win.style.margin = '0';
    const mv = (ev: PointerEvent) => { win.style.left = Math.max(0, Math.min(innerWidth - 80, ev.clientX - ox)) + 'px'; win.style.top = Math.max(0, Math.min(innerHeight - 40, ev.clientY - oy)) + 'px'; };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); }; window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); });
  const ro = new ResizeObserver(() => draw()); ro.observe(stage);
  openWin = { focus: () => stage.focus() };
  applyStageBg(); load(o.text); renderTools(); renderTop(); renderCtx(); renderPanels(); stage.dataset.tool = tool; refreshWrap();
  requestAnimationFrame(() => { fit(); stage.focus(); });
  say('Wheel zooms, middle drag or Space + drag pans. S select, N nodes, R E * I shapes, B pen, P pencil, C calligraphy, T text, A spray, D dropper, M shape builder');
  // test hooks
  return { el: win, get sel() { return sel; }, set sel(v: Element[]) { sel = [...new Set(v)]; afterSel(); }, live, setTool, serialize, bool, division, outlineStroke, offset, roundSel, combine, breakApart, simplify, roughen, radial, gridRepeat, wrapCopies, mirror, alignSel, startBuilder, builderApply, get builder() { return builder; }, get pathEdits() { return pathEdits; }, set nodeSel(v: Set<string>) { nodeSel = v; }, apply, close, undo: () => restore(undo, redo), fit, toDoc, scr: (x: number, y: number) => { const r = stageRect(); const p = scr(x, y); return { x: p.x + r.left, y: p.y + r.top }; }, setGradient, setBlur, openBrushPad };
}
