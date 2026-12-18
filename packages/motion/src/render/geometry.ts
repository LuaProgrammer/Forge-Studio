import { cssFont } from '../core/css-font';
import { isStyled, letterWeight, type CharStyle } from '../core/text';
import { charStyles, sameStyle } from '@forge/drawing/geometry/richtext';
import { cornerStyleIndex, expandCorners } from '../core/geometry/corners';
import { V, subsBounds } from '../core/geometry/path';
import { BOX_SHAPES, boxParams, roundable } from '../core/geometry/live-shapes';
import { KAPPA, ellipseArc, ellipsePath, polyPoints, starPoints, wavePath } from '../core/geometry/shape-gen';
import { evalLayer, isAnimated } from '../core/model/interp';
import { Assets, P } from '../core/model/project';
import { KIND_PROPS } from '../core/model/schema';
import { clamp, cx, deep, lerp, mkCanvas, uid } from '../core/util';
import { warpMap, warpOn, warpSubs } from './warp';
import { pathEffects, pathFxOn } from './vf-fx';
import { imageBounds } from './image';
import { motionHost } from '../host';


/* ================= layer geometry & drawing ================= */
export function layerMatrix(ev) {
  const m = new DOMMatrix();
  m.translateSelf(ev.position[0], ev.position[1]);
  m.rotateSelf(ev.rotation);
  if (ev.skew) m.skewXSelf(ev.skew);
  m.scaleSelf(ev.scale[0] / 100, ev.scale[1] / 100);
  m.translateSelf(-ev.anchor[0], -ev.anchor[1]);
  return m;
}
/**
 * A layer's position, rotation, skew and scale from its matrix (the reverse of `layerMatrix`). A matrix has several
 * answers (half a turn more with both scales negative, any number of full turns): the one nearest `near` is given.
 */
export function decompose(m: DOMMatrix, anchor: number[], near: { rotation: number; scale: number[] }) {
  const p = m.transformPoint(new DOMPoint(anchor[0], anchor[1])), D = 180 / Math.PI;
  let rot: number, sx = Math.hypot(m.a, m.b), sy: number, skew = 0;
  if (sx > 1e-9) {
    const c = m.a / sx, s = m.b / sx, along = m.c * c + m.d * s;
    sy = m.d * c - m.c * s; rot = Math.atan2(m.b, m.a) * D;
    if (Math.abs(sy) > 1e-9) skew = Math.atan(along / sy) * D;
  } else { sy = Math.hypot(m.c, m.d); rot = Math.atan2(-m.c, m.d) * D; }
  const turns = (r: number) => r + Math.round((near.rotation - r) / 360) * 360, a = turns(rot), b = turns(rot + 180);
  const flip = Math.abs(b - near.rotation) < Math.abs(a - near.rotation) - 1e-6;
  return { position: [p.x, p.y], rotation: flip ? b : a, skew, scale: flip ? [-sx * 100, -sy * 100] : [sx * 100, sy * 100] };
}
/* local -> composition matrix, following the parent chain */
export function layerWorld(L, t, ev?: any, depth = 0) {
  if (L.type === 'sound') return new DOMMatrix();   // a sound has no place on the canvas
  const m = layerMatrix(ev || evalLayer(L, t));
  const par = L.parent && depth < 24 ? P.layers.find(x => x.id === L.parent) : null;
  return par ? layerWorld(par, t, null, depth + 1).multiply(m) : m;
}
export function parentWorld(L, t) { const par = L.parent ? P.layers.find(x => x.id === L.parent) : null; return par ? layerWorld(par, t) : new DOMMatrix(); }
export function isAncestor(a, L) { let p = L, n = 0; while (p && p.parent && n++ < 64) { if (p.parent === a.id) return true; p = P.layers.find(x => x.id === p.parent); } return false; }
/* vertex[6] = corner radius (only used on corner nodes without handles) */
export function hasHandles(v) { return Math.abs(v[2]) > 1e-6 || Math.abs(v[3]) > 1e-6 || Math.abs(v[4]) > 1e-6 || Math.abs(v[5]) > 1e-6; }
/* editable node version of the parametric shapes (corner radius kept per node) */
/* number of rounded corners on a parametric shape, and the radius of corner i */
export function cornerCount(L, ev) { return L.kind === 'rect' ? 4 : L.kind === 'polygon' ? Math.max(3, Math.round(ev.points)) : L.kind === 'star' ? Math.max(3, Math.round(ev.points)) * 2 : roundable(L.kind) ? boxCorners(L, ev) : 0; }
export function cornerBase(L, ev, i) { return L.kind === 'rect' || roundable(L.kind) ? ev.radius : L.kind === 'polygon' ? ev.roundness : L.kind === 'star' ? (i % 2 ? ev.iroundness : ev.roundness) : 0; }
export function cornerRadius(L, ev, i) { const c = ev.cornerR; return c && c.length === cornerCount(L, ev) && c[i] != null ? c[i] : cornerBase(L, ev, i); }
/* smooth path through points (Catmull-Rom → cubic) */
export function catmull(pts) { const n = pts.length; return pts.map((q, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)]; const tx = (b[0] - a[0]) / 6, ty = (b[1] - a[1]) / 6; return V(q[0], q[1], i ? -tx : 0, i ? -ty : 0, i < n - 1 ? tx : 0, i < n - 1 ? ty : 0); }); }
/** The degrees an ellipse covers: 360 = whole. Equal angles are a whole ellipse, unless they are animated (then it is
    the empty end of a sweep, such as a pie growing from nothing). */
export function arcSweep(L, ev) {
  const d = (ev.arcEnd || 0) - (ev.arcStart || 0);
  if (Math.abs(d) < 1e-6) return isAnimated(L, 'arcStart') || isAnimated(L, 'arcEnd') ? 0 : 360;
  const m = ((d % 360) + 360) % 360;
  return m < 1e-6 || m > 360 - 1e-6 ? 360 : m;
}
/** Corner i's style (a number for v[7]): its own, else the layer's. */
export function cornerStyleAt(L, i: number) { return cornerStyleIndex(L.cornerStyles?.[i] ?? L.cornerStyle); }
export function shapeNodes(L, ev) {
  const R = (pts, rf) => ({ c: true, p: pts.map((q, i) => { const v = V(q[0], q[1]); v[6] = rf(i); const cs = cornerStyleAt(L, i); if (cs) v[7] = cs; return v; }) });
  switch (L.kind) {
    case 'rect': { const w = ev.size[0] / 2, hh = ev.size[1] / 2; return [R([[-w, -hh], [w, -hh], [w, hh], [-w, hh]], i => Math.max(0, Math.min(cornerRadius(L, ev, i), w, hh)))]; }
    case 'ellipse': { const sweep = arcSweep(L, ev); return [sweep === 360 ? ellipsePath(ev.size[0], ev.size[1]) : ellipseArc(ev.size[0], ev.size[1], ev.arcStart || 0, sweep, L.arcType || 'slice')]; }
    case 'polygon': return [R(polyPoints(Math.max(3, Math.round(ev.points)), ev.outer), i => cornerRadius(L, ev, i))];
    case 'star': return [R(starPoints(Math.max(3, Math.round(ev.points)), ev.outer, ev.inner), i => cornerRadius(L, ev, i))];
    case 'burst': { const n = Math.max(2, Math.round(ev.rays)), hw = clamp(ev.rayWidth, 1, 100) / 100 * Math.PI / n, out: any[] = []; for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + i * 2 * Math.PI / n, P = (r, an) => V(Math.cos(an) * r, Math.sin(an) * r); const inr = ev.inner > 0.01 ? [P(ev.inner, a + hw), P(ev.inner, a - hw)] : [V(0, 0)], tip = L.rayTip || 'flat';
      let outer;
      if (tip === 'point') outer = [P(ev.outer, a - hw), P(ev.outer + Math.min(ev.outer, ev.outer * hw * 1.4), a), P(ev.outer, a + hw)];
      else if (tip === 'round') { const A = P(ev.outer, a - hw), B = P(ev.outer, a + hw), mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, rr = Math.hypot(B[0] - A[0], B[1] - A[1]) / 2, ux = Math.cos(a), uy = Math.sin(a), k = KAPPA * rr, tx = (B[0] - A[0]) / (2 * rr || 1), ty = (B[1] - A[1]) / (2 * rr || 1); const Tp = V(mx + ux * rr, my + uy * rr, -tx * k, -ty * k, tx * k, ty * k); A[4] = ux * k; A[5] = uy * k; B[2] = ux * k; B[3] = uy * k; outer = [A, Tp, B]; }
      else outer = [P(ev.outer, a - hw), P(ev.outer, a + hw)];
      out.push({ c: true, p: [...outer, ...inr] }); } return out; }
    case 'spiral': { const turns = Math.max(0.1, ev.turns), tot = turns * 2 * Math.PI, n = Math.max(8, Math.ceil(turns * 24)), pts: any[] = []; for (let i = 0; i <= n; i++) { const a = i / n * tot, r = lerp(ev.inner, ev.outer, i / n); pts.push([Math.cos(a - Math.PI / 2) * r, Math.sin(a - Math.PI / 2) * r]); } return [{ c: false, p: catmull(pts) }]; }
    case 'wave': return [wavePath(ev.width, ev.amplitude, ev.wavelength, ev.phase, ev.depth)];
  }
  return BOX_SHAPES[L.kind] ? boxShapeNodes(L, ev) : [];
}
/** A box shape's outline, centered on the layer's origin; its rounded corners take the layer's corner radii. */
function boxShapeNodes(L, ev) {
  const w = Math.max(0.01, ev.size[0]), hh = Math.max(0.01, ev.size[1]), p = boxParams(L.kind, ev);
  // The radius also marks which nodes are corners (they are the ones the recipe rounds).
  if ('round' in p) p.round = Math.max(0.001, p.round);
  const list = ev.cornerR || [];
  let i = 0;
  const total = 'round' in p ? boxCorners(L, ev) : 0, own = list.length && list.length === total;
  return BOX_SHAPES[L.kind].build(w, hh, p).map((sp) => ({
    c: sp.closed, p: sp.nodes.map((a) => {
      const v = V(a.x - w / 2, a.y - hh / 2, a.ix - a.x, a.iy - a.y, a.ox - a.x, a.oy - a.y);
      if (a.r != null) { const r = 'round' in p ? Math.max(0, own ? list[i] ?? ev.radius : ev.radius) : a.r, cs = cornerStyleAt(L, i); i++; if (r > 0.01) { v[6] = r; if (cs) v[7] = cs; } }
      return v;
    }),
  }));
}
/** How many corners a roundable box shape has (counted from its recipe). */
export function boxCorners(L, ev) {
  const p = boxParams(L.kind, ev); p.round = 1;
  return BOX_SHAPES[L.kind].build(Math.max(0.01, ev.size[0]), Math.max(0.01, ev.size[1]), p).reduce((n, sp) => n + sp.nodes.filter((a) => a.r != null).length, 0);
}
/** The layer's outline: corners rounded, then its path effects. */
export function layerShapeRaw(L, ev) {
  if (L.type !== 'path' && L.type !== 'shape') return null;
  const subs = expandCorners(L.type === 'path' ? ev.path : shapeNodes(L, ev));
  return subs && pathFxOn(L) ? pathEffects(subs, L.pathFx, (id) => sourceOutline(L, id, ev._t ?? motionHost.time())) : subs;
}
/** Another layer's outline for a path effect: turned and scaled as that layer is, around its own origin. */
const asking = new Set<string>();
function sourceOutline(L, id: string, t: number): any[] | null {
  const T = P.layers.find((l) => l.id === id); if (!T || id === L.id || asking.has(id) || (T.type !== 'path' && T.type !== 'shape')) return null;
  asking.add(id);
  try {
    const ev = evalLayer(T, t), m = layerMatrix(ev), o = layerShapeRaw(T, ev);
    return o && o.map((s) => ({ c: s.c, p: s.p.map((v) => [m.a * v[0] + m.c * v[1], m.b * v[0] + m.d * v[1], m.a * (v[2] || 0) + m.c * (v[3] || 0), m.b * (v[2] || 0) + m.d * (v[3] || 0), m.a * (v[4] || 0) + m.c * (v[5] || 0), m.b * (v[4] || 0) + m.d * (v[5] || 0)]) }));
  } finally { asking.delete(id); }
}
export function layerShape(L, ev) { const s = layerShapeRaw(L, ev); return s && warpOn(L, ev) ? warpSubs(s, subsBounds(s), ev.warp) : s; }
/* turn a parametric shape into an editable path layer, baking keyframes */
export function shapeToPath(L) {
  if (L.type !== 'shape') return false;
  const kp = KIND_PROPS[L.kind] || [], times = new Map();
  for (const n of kp) { const p = L.props[n]; if (p && p.k) for (const k of p.k) { const key = Math.round(k.t * 1e6) / 1e6; if (!times.has(key)) times.set(key, k.e); } }
  const path: any = { v: shapeNodes(L, evalLayer(L, 0)) };
  if (times.size) path.k = [...times.keys()].sort((a, b) => a - b).map(t => ({ id: uid('k'), t, v: shapeNodes(L, evalLayer(L, t)), e: deep(times.get(t)) }));
  if (path.k) path.v = deep(path.k[0].v);
  for (const n of kp) delete L.props[n];
  L.type = 'path'; L.props.path = path; L.kind = null;
  return true;
}
export const measureCtx = cx(mkCanvas(4, 4));
/** The canvas font of a text layer, or of letters with a style of their own (`cs`). */
export function textFont(L, ev, cs?: CharStyle) {
  const base = L.weight || 700, italic = cs?.italic ?? !!L.italic;
  return `${italic ? 'italic ' : ''}${cs ? letterWeight(base, cs) : base} ${ev.fontSize}px ${cssFont(L.font)}`;
}
function measure(L, ev, text: string, cs?: CharStyle) {
  measureCtx.font = textFont(L, ev, cs);
  try { measureCtx.letterSpacing = (ev.tracking || 0) + 'px'; } catch (e) { }
  return measureCtx.measureText(text).width;
}
/** The pieces of text[a, b): letters of one style with no kerning inside, each with its place along the line. */
export function textPieces(L, ev, a: number, b: number) {
  const text = String(L.text ?? ''), cs = charStyles(text, L.runs);
  const pieces: { text: string; at: number; x: number; w: number; cs: CharStyle }[] = [];
  let x = 0;
  for (let i = a; i < b;) {
    let j = i + 1;
    while (j < b && sameStyle(cs[j], cs[i]) && !L.kerns?.[j]) j++;
    if (i > a) {
      x += ((L.kerns?.[i] || 0) / 1000) * ev.fontSize;
      // Splitting between two letters of one face must not lose the font's own kerning of that pair.
      const pair = text.slice(i - 1, i + 1);
      if (textFont(L, ev, cs[i]) === textFont(L, ev, cs[i - 1]) && !/[\uD800-\uDFFF]/.test(pair)) x += measure(L, ev, pair, cs[i]) - measure(L, ev, pair[0], cs[i]) - measure(L, ev, pair[1], cs[i]);
    }
    const s = text.slice(i, j), w = measure(L, ev, s, cs[i]);
    pieces.push({ text: s, at: i, x, w, cs: cs[i] });
    x += w; i = j;
  }
  return { pieces, width: x };
}
/** A text box wraps its words at its width, VectorForge's way: break at the space before the word that runs over
    (a word wider than the box keeps its own line). Works in character offsets, so letter styles stay on their letters. */
function wrapWords(text: string, start: number, par: string, width: number, widthOf: (a: number, b: number) => number): [number, number][] {
  const words = par.split(' '), out: [number, number][] = [];
  let a = start, end = start + words[0].length;
  for (let i = 1; i < words.length; i++) {
    const longer = end + 1 + words[i].length;
    if (words[i] && text.slice(a, end).trim() && widthOf(a, longer) > width) { out.push([a, end]); a = end + 1; end = a + words[i].length; }
    else end = longer;
  }
  out.push([a, end]);
  return out;
}
/**
 * Where a text's lines go, in layer space. A text box (`boxWidth`) is centered on the layer across, its top where the
 * drawn box's was. Point text sits left of, on or right of the layer by its alignment; its block is centered up and
 * down, except text made by the Type tool (`flow: 'down'`), whose first line stays put and the rest go below.
 * `starts` is where each line begins in the text; `styled`: some letters have their own style or kerning.
 */
export function textLayout(L, ev) {
  const text = String(L.text ?? ''), styled = isStyled(L), box = L.boxWidth > 0 ? L.boxWidth : 0;
  const widthOf = (a: number, b: number) => (styled ? textPieces(L, ev, a, b).width : measure(L, ev, text.slice(a, b)));
  const spans: [number, number][] = [];
  let at = 0;
  for (const par of text.split('\n')) {
    if (box) spans.push(...wrapWords(text, at, par, box, widthOf)); else spans.push([at, at + par.length]);
    at += par.length + 1;
  }
  const lines = spans.map(([a, b]) => text.slice(a, b)), starts = spans.map(([a]) => a);
  const lh = ev.fontSize * (L.lineHeight || 1.2);
  const ws = spans.map(([a, b]) => widthOf(a, b)), W = box || Math.max(1, ...ws);
  const x = box ? -W / 2 : L.align === 'left' ? 0 : L.align === 'right' ? -W : -W / 2;
  const y = box ? -(L.boxHeight || lh) / 2 : L.flow === 'down' ? -lh / 2 : -lines.length * lh / 2;
  const H = Math.max(lines.length * lh, box ? L.boxHeight || 0 : 0);
  return { lines, starts, styled, ws, lh, W, H, x, y };
}
export function layerBounds(L, ev) {
  if (warpOn(L, ev) && (L.type === 'text' || L.type === 'image' || L.type === 'null' || L.type === 'model')) { const M = warpMap(rawBounds(L, ev), ev.warp), xs: any[] = [], ys: any[] = []; for (let k = 0; k <= 8; k++) for (const [u, v] of [[k / 8, 0], [k / 8, 1], [0, k / 8], [1, k / 8]]) { const rb = rawBounds(L, ev), q = M(rb.x + rb.w * u, rb.y + rb.h * v); xs.push(q[0]); ys.push(q[1]); } return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; }
  return rawBounds(L, ev);
}
export function rawBounds(L, ev) {
  if (L.type === 'sound') return { x: 0, y: 0, w: 0, h: 0 };
  if (L.type === 'image') return imageBounds(L, ev);
  if (L.type === 'text') { const t = textLayout(L, ev); return { x: t.x, y: t.y, w: t.W, h: t.H }; }
  if (L.type === 'model') { const s = Math.max(1, ev.modelSize); return { x: -s / 2, y: -s / 2, w: s, h: s }; }
  if (L.type === 'null') return groupBounds(L, ev);
  if (L.type === 'particles') { const r = Math.max(24, (ev.ptEmit || 0) + 16); return { x: -r, y: -r, w: 2 * r, h: 2 * r }; }
  const s = layerShape(L, ev); return s ? subsBounds(s) : { x: 0, y: 0, w: 0, h: 0 };
}
export function srcBounds(L, ev) { if (L.type === 'path' || L.type === 'shape') { const s = layerShapeRaw(L, ev); return s ? subsBounds(s) : { x: 0, y: 0, w: 0, h: 0 }; } return rawBounds(L, ev); }
/* gradient geometry in layer space: p0 = start / center, p1 = end / radius point. Stored on the paint once edited on the canvas. */
export function groupBounds(G, ev) {
  const kids = P.layers.filter(l => l.parent === G.id); if (!kids.length) return { x: -12, y: -12, w: 24, h: 24 };
  const inv = layerWorld(G, motionHost.time(), ev).inverse(); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const k of kids) { const ke = evalLayer(k, motionHost.time()), b = layerBounds(k, ke), m = inv.multiply(layerWorld(k, motionHost.time(), ke)); for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) { const q = m.transformPoint(new DOMPoint(px, py)); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); } }
  return isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: -12, y: -12, w: 24, h: 24 };
}
export function gradPoints(paint, b) {
  if (paint.p0 && paint.p1) return { p0: paint.p0, p1: paint.p1 };
  const c = [b.x + b.w / 2, b.y + b.h / 2], a = (paint.angle - 90) * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), R = Math.max(1, Math.hypot(b.w, b.h) / 2);
  if (paint.type === 'linear') { const half = Math.abs(dx) * b.w / 2 + Math.abs(dy) * b.h / 2 || 1; return { p0: [c[0] - dx * half, c[1] - dy * half], p1: [c[0] + dx * half, c[1] + dy * half] }; }
  if (paint.type === 'radial') return { p0: c, p1: [c[0] + R, c[1]] };
  if (paint.type === 'angular') return { p0: c, p1: [c[0] + dx * R * 0.6, c[1] + dy * R * 0.6] };
  return { p0: c, p1: [c[0] + dx * Math.max(1, b.w) / 2, c[1] + dy * Math.max(1, b.w) / 2] };
}
