import { textOutlines } from './textoutline';
import { MARKER_REACH, markerShift } from './markers';
import { textGlyphs } from './textglyphs';
import { DEG, identity, invert, multiply, rectUnion, rotate, transformRect, transformToMatrix, translate, type Mat, type Rect, type Vec } from '../math/matrix';
import type { Store } from '../model/store';
import type { PathData, RadialNode, Style, TextNode, VNode } from '../model/types';
import { hasStroke, widestStroke } from '../model/types';
import { fxReach } from '../paint/paintfx';
import { engine, type RingSet } from './boolean';
import { anchor, arcAnchors, ellipseArcPath, ellipsePath, flattenPath, pathBounds, rectPath, transformPath } from './path';
import { shapeTextLayout } from './textshape';
import { runEffects, SOURCED, type PathEffect } from './effects';
import { metaballRings } from './metaball';
import { applyLiveCorners, rectCorner, starPath } from './corners';
import { fitRing } from './fit';
import type { CornerStyle } from '../model/types';
import { textPathBounds, textPathLayout } from './textpath';
import { hasRuns, pieceFont, shownText, styledLines, type TextPiece } from './richtext';

/** Rectangle with per-corner live corners (tl, tr, br, bl) in any corner style. */
export function rectGeometry(w: number, h: number, radius: [number, number, number, number], cs: CornerStyle | CornerStyle[] = 'round'): PathData {
  const pts = [anchor(0, 0), anchor(w, 0), anchor(w, h), anchor(0, h)];
  pts.forEach((p, i) => { if (radius[i] > 0) { p.r = radius[i]; p.cs = Array.isArray(cs) ? cs[i] : cs; } });
  return applyLiveCorners([{ closed: true, nodes: pts }]);
}

const geomCache = new Map<string, { rev: string | number; d: PathData | null }>();
const boundsCache = new Map<string, { rev: string | number; r: Rect | null }>();

/**
 * Cache key of a node's geometry: its revision, plus for a linked offset its source's revision and where both are
 * (the offset follows its source live).
 */
export function geomKey(store: Store, id: string): string | number {
  const n = store.get(id);
  if (!n) return -1;
  const fx = n.effects?.filter((e) => e.on && SOURCED.has(e.kind) && e.source);
  if (fx?.length) return `${baseKey(store, id)}|${fx.map((e) => { const o = store.get(e.source!); return o ? `${geomKey(store, e.source!)}:${o.transform.rotation},${o.transform.scaleX},${o.transform.scaleY}` : 'x'; }).join(';')}`;
  return baseKey(store, id);
}
function baseKey(store: Store, id: string): string | number {
  const n = store.get(id)!;
  if (n.type === 'clone') { const o = store.get(n.ref); return o ? `${n.rev}|c${geomKey(store, n.ref)}` : `${n.rev}|gone`; }
  // Text on a path follows the path's shape and both objects' places.
  if (n.type === 'text' && n.onPath) {
    const p = store.get(n.onPath.ref);
    if (!p) return `${n.rev}|gone`;
    const f = (m: Mat) => m.map((v) => v.toFixed(4)).join(',');
    return `${n.rev}|p${geomKey(store, n.onPath.ref)}|${f(store.worldMatrix(n.onPath.ref))}|${f(store.worldMatrix(id))}`;
  }
  // Text inside a shape follows the shape (its own layout caches what it depends on, see textshape.ts).
  if (n.type === 'text' && n.inShape) {
    const p = store.get(n.inShape.ref);
    if (!p) return `${n.rev}|gone`;
    const f = (m: Mat) => m.map((v) => v.toFixed(4)).join(',');
    const deep = (id: string): string => { const c = store.get(id); return c ? `${geomKey(store, id)}@${f(store.worldMatrix(id))}${c.type === 'group' ? `[${c.children.map(deep).join(';')}]` : ''}` : 'x'; };
    return `${n.rev}|s${deep(n.inShape.ref)}|${f(store.worldMatrix(id))}`;
  }
  if (n.type !== 'offset' || !n.source) return n.rev;
  const src = store.get(n.source);
  if (!src) return `${n.rev}|gone`;
  const f = (m: Mat) => m.map((v) => v.toFixed(4)).join(',');
  return `${n.rev}|${src.rev}|${f(store.worldMatrix(n.source))}|${f(store.worldMatrix(id))}`;
}

/** Guards against a clone that (through groups) contains itself. */
const cloneStack = new Set<string>();
export function cloneDepth<T>(ref: string, f: () => T): T | null {
  if (cloneStack.has(ref) || cloneStack.size > 16) return null;
  cloneStack.add(ref);
  try { return f(); } finally { cloneStack.delete(ref); }
}

export function clearGeometryCache() { geomCache.clear(); boundsCache.clear(); leafBoundsCache.clear(); }

/** Local-space outline of a node (null for containers without own geometry, images and text). */
export function nodeGeometry(store: Store, id: string): PathData | null {
  const n = store.get(id);
  if (!n) return null;
  const key = geomKey(store, id);
  const hit = geomCache.get(id);
  if (hit && hit.rev === key) return hit.d;
  let d = ownGeometry(store, n), fx = n.effects;
  const mb = metaballOf(n);
  if (mb) { d = metaballGeometry(store, n as VNode & { type: 'group' }, mb); fx = fx!.slice(fx!.indexOf(mb) + 1); }
  if (d && fx?.some((e) => e.on)) d = runEffects(d, fx, effectSource(store, id));
  geomCache.set(id, { rev: key, d });
  return d;
}

// ───────────── metaball groups ─────────────

/** A group's Metaball effect, when it has one turned on: the group is then drawn as one blended shape. */
export function metaballOf(n: VNode | undefined): PathEffect | null {
  if (!n || n.type !== 'group' || n.clip || !n.effects) return null;
  return n.effects.find((e) => e.on && e.kind === 'metaball') ?? null;
}
/** The shapes a metaball group blends, each its own body (in the space `m`): every shape inside it, nested groups
 *  included; a metaball group inside it is one body. */
function metaballBodies(store: Store, id: string, m: Mat): RingSet[] {
  const n = store.get(id);
  if (!n || !n.visible) return [];
  if ((n.type === 'group' || n.type === 'layer') && !(n.type === 'group' && (n.clip || metaballOf(n)))) {
    const local = multiply(m, transformToMatrix(n.transform));
    return n.children.flatMap((c) => metaballBodies(store, c, local));
  }
  const r = regionOf(store, id, m);
  return r.length ? [r] : [];
}
/** A metaball group's blended outline as polygon rings, in its own space. */
export function metaballRingsOf(store: Store, id: string): RingSet {
  const n = store.get(id), e = metaballOf(n);
  if (!n || n.type !== 'group' || !e) return [];
  const bodies = n.children.flatMap((c) => metaballBodies(store, c, identity()));
  return metaballRings(bodies, e.blend ?? 20, e.quality ?? 'normal', e.melt ?? 'liquid').filter((r) => r.length >= 3);
}
function metaballGeometry(store: Store, n: VNode & { type: 'group' }, _e: PathEffect): PathData {
  return metaballRingsOf(store, n.id).map((r) => fitRing(engine().simplify(r, 0.05), true, 0.25));
}
/** What a metaball group paints with: its bottom shape's fill and stroke (as a live boolean takes them). */
export function metaballStyle(store: Store, id: string): Style {
  const n = store.get(id)!;
  const find = (cid: string): Style | null => {
    const c = store.get(cid);
    if (!c || !c.visible) return null;
    if (c.type === 'group' || c.type === 'layer') { if (metaballOf(c)) return metaballStyle(store, cid); for (const k of c.children) { const s = find(k); if (s) return s; } return null; }
    return c.type === 'image' ? null : c.style;
  };
  if (n.type === 'group') for (const c of n.children) { const s = find(c); if (s) return s; }
  return n.style;
}

/** A node's outline before its path effects. */
function ownGeometry(store: Store, n: VNode): PathData | null {
  switch (n.type) {
    case 'path': return applyLiveCorners(n.d);
    case 'rect': return rectGeometry(n.w, n.h, n.radius, [0, 1, 2, 3].map((i) => rectCorner(n, i)));
    case 'star': return starPath(n.points, n.outer, n.inner, n.star, n.corner, n.cornerStyle);
    case 'ellipse': return n.start !== undefined && n.end !== undefined ? ellipseArcPath(n.w, n.h, n.start, n.end, n.arc ?? 'slice') : ellipsePath(n.w, n.h);
    case 'boolean': return booleanGeometry(store, n.id);
    case 'radial': return n.params.mode === 'wedge' ? wedgeGeometry(n) : null;
    case 'offset': return offsetGeometry(store, n);
    // Text runs through effects as outlines (an envelope warp on text, Bend…); otherwise it's drawn as text.
    case 'text': return textHasEffects(n) ? textOutlines(n, textGlyphs(store, n)) : null;
    default: return null;
  }
}
/**
 * The outline a node paints, text included: its geometry, or for plain text its letters traced. For what has to work
 * on any object's outline (per-paint effects, width profiles, markers, clips, exports) while text stays text.
 */
export function inkGeometry(store: Store, id: string): PathData | null {
  const d = nodeGeometry(store, id), n = store.get(id);
  return d || n?.type !== 'text' ? d : textOutlines(n, textGlyphs(store, n));
}

/** The outline Pattern Along Path draws along: another object's, in this node's space. */
function effectSource(store: Store, id: string) {
  return (src: string) => {
    const o = store.get(src);
    if (!o || src === id) return null;
    const g = cloneDepth(src, () => nodeGeometry(store, src));
    return g ? transformPath(g, [...transformToMatrix({ ...o.transform, x: 0, y: 0 })] as Mat) : null;
  };
}
/** The outline one of a node's path effects receives: its own outline run through the effects above that one. */
export function effectInput(store: Store, id: string, fxId: string): PathData | null {
  const n = store.get(id);
  if (!n) return null;
  const mb = metaballOf(n), i = n.effects?.findIndex((e) => e.id === fxId) ?? -1;
  const from = mb ? n.effects!.indexOf(mb) + 1 : 0;
  const d = mb ? metaballGeometry(store, n as VNode & { type: 'group' }, mb) : ownGeometry(store, n);
  if (!d || i < from) return d;
  return runEffects(d, n.effects!.slice(from, i), effectSource(store, id));
}

// ───────────── booleans ─────────────

/** Filled region (normalized rings) of a subtree, expressed in the coordinate space given by `m`. */
export function regionOf(store: Store, id: string, m: Mat, tol = 0.15): RingSet {
  const n = store.get(id);
  if (!n || !n.visible) return [];
  const local = multiply(m, transformToMatrix(n.transform));
  const rule = (n.style.fillRule === 'evenodd' ? 1 : 0) as 0 | 1;
  switch (n.type) {
    case 'path': case 'rect': case 'star': case 'ellipse': case 'boolean': case 'offset': {
      const d = nodeGeometry(store, id);
      if (!d) return [];
      const rings = flattenPath(d, tol, local).filter((r) => r.pts.length >= 3).map((r) => r.pts);
      return engine().normalize(rings, n.type === 'boolean' || n.type === 'offset' ? 1 : rule);
    }
    case 'image': {
      const d = rectPath(n.w, n.h);
      return flattenPath(d, tol, local).map((r) => r.pts);
    }
    case 'radial': {
      if (n.params.mode === 'wedge') return engine().normalize(flattenPath(wedgeGeometry(n), tol, local).map((r) => r.pts), 0);
      let acc: RingSet = [];
      for (const inst of radialInstances(store, n)) for (const c of n.children) acc = engine().boolean('union', acc, 1, regionOf(store, c, multiply(local, inst), tol), 1);
      return acc;
    }
    case 'group': case 'layer': {
      if (metaballOf(n)) {
        const d = nodeGeometry(store, id);
        return d ? engine().normalize(flattenPath(d, tol, local).filter((r) => r.pts.length >= 3).map((r) => r.pts), 0) : [];
      }
      let acc: RingSet = [];
      for (const c of n.children) acc = engine().boolean('union', acc, 1, regionOf(store, c, local, tol), 1);
      return acc;
    }
    case 'clone': {
      const o = store.get(n.ref);
      return o ? cloneDepth(n.ref, () => regionOf(store, n.ref, multiply(local, invert(transformToMatrix(o.transform))), tol)) ?? [] : [];
    }
    default: return [];
  }
}

/** The outlines (real curves, not flattened) of a subtree's shapes in the space `m`: what a path operation's result
 *  is rebuilt from, so it keeps the shapes' own curves. */
export function leafCurves(store: Store, id: string, m: Mat): PathData[] {
  const n = store.get(id);
  if (!n || !n.visible) return [];
  const local = multiply(m, transformToMatrix(n.transform));
  switch (n.type) {
    case 'path': case 'rect': case 'star': case 'ellipse': case 'offset': case 'boolean': {
      const d = nodeGeometry(store, id);
      // A live boolean's own outline is a polygon: its operands' curves are the real ones.
      const kids = n.type === 'boolean' ? n.children.flatMap((c) => leafCurves(store, c, local)) : [];
      return d ? [transformPath(d, local), ...kids] : kids;
    }
    case 'image': return [transformPath(rectPath(n.w, n.h), local)];
    case 'radial': {
      if (n.params.mode === 'wedge') return [transformPath(wedgeGeometry(n), local)];
      const out: PathData[] = [];
      for (const inst of radialInstances(store, n)) for (const c of n.children) out.push(...leafCurves(store, c, multiply(local, inst)));
      return out;
    }
    case 'group': case 'layer': {
      // A metaball group: its blended outline, and its shapes' own curves (kept where the outline runs along them).
      const d = metaballOf(n) ? nodeGeometry(store, id) : null;
      return [...(d ? [transformPath(d, local)] : []), ...n.children.flatMap((c) => leafCurves(store, c, local))];
    }
    case 'clone': {
      const o = store.get(n.ref);
      return o ? cloneDepth(n.ref, () => leafCurves(store, n.ref, multiply(local, invert(transformToMatrix(o.transform))))) ?? [] : [];
    }
    default: return [];
  }
}

function booleanGeometry(store: Store, id: string): PathData | null {
  const n = store.get(id);
  if (!n || n.type !== 'boolean' || !n.children.length) return null;
  const regions = n.children.map((c) => regionOf(store, c, identity()));
  let acc = regions[0];
  const e = engine();
  if (n.op === 'subtract') {
    let cutter: RingSet = [];
    for (let i = 1; i < regions.length; i++) cutter = e.boolean('union', cutter, 1, regions[i], 1);
    acc = e.boolean('subtract', acc, 1, cutter, 1);
  } else {
    for (let i = 1; i < regions.length; i++) acc = e.boolean(n.op, acc, 1, regions[i], 1);
  }
  return acc.map((ring) => ({ closed: true, nodes: ring.map((p) => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y })) }));
}

// ───────────── radial ─────────────

/** Angle (degrees, 0 = 12 o'clock, clockwise) of each element center. */
export function radialAngles(p: RadialNode['params']): number[] {
  const count = Math.max(1, Math.round(p.count));
  const full = Math.abs(p.sweep) >= 359.999;
  const out: number[] = [];
  if (p.mode === 'wedge' || full) {
    const span = p.sweep / count;
    for (let i = 0; i < count; i++) out.push(p.startAngle + span * (i + (p.mode === 'wedge' ? 0.5 : 0)));
  } else {
    const step = count > 1 ? p.sweep / (count - 1) : 0;
    for (let i = 0; i < count; i++) out.push(p.startAngle + step * i);
  }
  return out;
}

/** Instance matrices (radial-local) for clone mode: each centers the template on the ring. */
export function radialInstances(store: Store, n: RadialNode): Mat[] {
  let tb: Rect | null = null;
  for (const c of n.children) tb = rectUnion(tb, childBounds(store, c));
  const cx = tb ? tb.x + tb.w / 2 : 0, cy = tb ? tb.y + tb.h / 2 : 0;
  return radialAngles(n.params).map((deg) => {
    const a = deg * DEG;
    const px = Math.sin(a) * n.params.radius, py = -Math.cos(a) * n.params.radius;
    let m = translate(px, py);
    if (n.params.autoRotate) m = multiply(m, rotate(deg));
    return multiply(m, translate(-cx, -cy));
  });
}

export function wedgeGeometry(n: RadialNode): PathData {
  const p = n.params;
  const count = Math.max(1, Math.round(p.count));
  const Ro = Math.max(p.outerRadius, p.innerRadius + 0.01), Ri = Math.max(0, Math.min(p.innerRadius, Ro - 0.01));
  const g = Math.max(0, p.gap) / 2;
  const span = (p.sweep / count) * DEG;
  const out: PathData = [];
  for (const deg of radialAngles(p)) {
    const c = (deg - 90) * DEG;
    const a0 = c - span / 2, a1 = c + span / 2;
    const dO = g ? Math.asin(Math.min(1, g / Ro)) : 0;
    if (a1 - dO <= a0 + dO) continue;
    const outer = arcAnchors(0, 0, Ro, a0 + dO, a1 - dO);
    let inner;
    if (Ri > g + 1e-6) {
      const dI = g ? Math.asin(Math.min(1, g / Ri)) : 0;
      inner = a1 - dI > a0 + dI ? arcAnchors(0, 0, Ri, a1 - dI, a0 + dI) : null;
    }
    const nodes = [...outer];
    if (inner) nodes.push(...inner);
    else {
      const half = span / 2;
      const r = g && Math.sin(half) > 1e-6 ? g / Math.sin(half) : 0;
      const ax = Math.cos(c) * r, ay = Math.sin(c) * r;
      nodes.push({ x: ax, y: ay, ix: ax, iy: ay, ox: ax, oy: ay });
    }
    out.push({ closed: true, nodes });
  }
  return out;
}

// ───────────── bounds ─────────────

let measureCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
function measurer() {
  if (!measureCtx) {
    if (typeof OffscreenCanvas !== 'undefined') measureCtx = new OffscreenCanvas(1, 1).getContext('2d');
    else if (typeof document !== 'undefined') measureCtx = document.createElement('canvas').getContext('2d');
  }
  return measureCtx;
}
export const fontString = (t: TextNode) => `${t.fontStyle} ${t.fontWeight} ${t.fontSize}px ${t.fontFamily}`;
/** Text with live effects is drawn, measured and exported as its (warped) outlines. */
export const textHasEffects = (n: VNode) => n.type === 'text' && !!n.effects?.some((e) => e.on);

/** The baseline of a text's line (its own coordinates). */
export const textBaseline = (n: TextNode, line: number) => n.fontSize * n.lineHeight * line + n.fontSize * (0.8 + (n.lineHeight - 1) / 2);

/** Width of one styled piece (with the letter spacing after each of its letters). */
export function pieceWidth(t: TextNode, p: TextPiece): number {
  const ctx = measurer();
  if (!ctx) return p.text.length * (t.fontSize * 0.55 + t.letterSpacing);
  ctx.font = pieceFont(t, p.cs);
  return ctx.measureText(p.text).width + p.text.length * t.letterSpacing;
}
export function textLayout(t: TextNode): { lines: string[]; width: number; height: number; widths: number[] } {
  const l = textLayoutRaw(t);
  // A text box is as wide as the box (its lines are aligned inside it).
  return t.boxWidth && t.boxWidth > 0 && !t.onPath ? { ...l, width: t.boxWidth } : l;
}
function textLayoutRaw(t: TextNode): { lines: string[]; width: number; height: number; widths: number[] } {
  const lines = shownText(t).split('\n');
  const ctx = measurer();
  // Rich text: each line is the sum of its pieces (bold letters are wider), less the spacing after the last letter.
  if (hasRuns(t)) {
    const widths = styledLines(t).map((ps) => { const n = ps.reduce((a, p) => a + p.text.length, 0); return ps.reduce((a, p) => a + pieceWidth(t, p), 0) - (n ? t.letterSpacing : 0); });
    return { lines, widths, width: Math.max(1, ...widths), height: lines.length * t.fontSize * t.lineHeight };
  }
  const widths = lines.map((l) => {
    if (!ctx) return l.length * t.fontSize * 0.55;
    ctx.font = fontString(t);
    return ctx.measureText(l).width + Math.max(0, l.length - 1) * t.letterSpacing;
  });
  return { lines, widths, width: Math.max(1, ...widths), height: lines.length * t.fontSize * t.lineHeight };
}

/** Width of a string in a CSS font (a rough guess when there is no canvas). */
export function measureText(s: string, font: string, fontSize: number): number {
  const ctx = measurer();
  if (!ctx) return s.length * fontSize * 0.55;
  ctx.font = font;
  return ctx.measureText(s).width;
}

/** Bounds in the node's own local space. */
export function localBounds(store: Store, id: string): Rect | null {
  const n = store.get(id);
  if (!n) return null;
  const key = geomKey(store, id);
  const hit = boundsCache.get(id);
  if (hit && hit.rev === key) return hit.r;
  let r: Rect | null = null;
  switch (n.type) {
    case 'image': r = { x: 0, y: 0, w: n.w, h: n.h }; break;
    case 'clone': r = cloneDepth(n.ref, () => localBounds(store, n.ref)); break;
    case 'rect': r = { x: 0, y: 0, w: n.w, h: n.h }; break;
    case 'ellipse': r = n.start !== undefined && n.end !== undefined ? pathBounds(nodeGeometry(store, id) ?? []) : { x: 0, y: 0, w: n.w, h: n.h }; break;
    case 'text': {
      if (textHasEffects(n)) { r = pathBounds(nodeGeometry(store, id) ?? []); break; }
      const tp = n.onPath ? textPathLayout(store, n) : null;
      if (tp) { r = textPathBounds(tp, n.fontSize); break; }
      const ts = n.inShape ? shapeTextLayout(store, n) : null;
      if (ts) { r = ts.box; break; }
      const l = textLayout(n); r = { x: 0, y: 0, w: l.width, h: l.height }; break;
    }
    case 'path': case 'boolean': case 'star': case 'offset': {
      const d = nodeGeometry(store, id);
      r = d ? pathBounds(d) : null;
      if (!r && n.type === 'boolean') for (const c of n.children) r = rectUnion(r, childBounds(store, c));
      break;
    }
    case 'radial': {
      if (n.params.mode === 'wedge') r = pathBounds(wedgeGeometry(n));
      else for (const inst of radialInstances(store, n)) for (const c of n.children) { const b = childBounds(store, c); if (b) r = rectUnion(r, transformRect(inst, b)); }
      break;
    }
    case 'group': case 'layer':
      if (n.type === 'group' && n.clip && n.children.length > 1) {
        const src = n.children[n.children.length - 1];
        for (const c of n.children.slice(0, -1)) r = rectUnion(r, childBounds(store, c));
        r = rectIntersect(r, childBounds(store, src));
        break;
      }
      if (metaballOf(n)) { const d = nodeGeometry(store, id); r = d?.length ? pathBounds(d) : null; if (r) break; }
      // A frame is its box (what sticks out of it isn't part of its size, as in Figma).
      if (n.type === 'group' && n.frame) { r = { x: 0, y: 0, w: n.frame.w, h: n.frame.h }; break; }
      for (const c of n.children) r = rectUnion(r, childBounds(store, c));
      break;
  }
  boundsCache.set(id, { rev: key, r });
  return r;
}

/** Bounds of a child expressed in its parent's space (tight for vector shapes). */
export function childBounds(store: Store, id: string): Rect | null {
  const n = store.get(id);
  if (!n || !n.visible) return null;
  const m = transformToMatrix(n.transform);
  const d = hasTightGeometry(n) ? nodeGeometry(store, id) : null;
  if (d) return pathBounds(d, m);
  const lb = localBounds(store, id);
  return lb ? transformRect(m, lb) : null;
}

const hasTightGeometry = (n: VNode) => !!metaballOf(n) || n.type === 'path' || n.type === 'offset' || n.type === 'rect' || n.type === 'star' || n.type === 'ellipse' || n.type === 'boolean' || (n.type === 'radial' && n.params.mode === 'wedge');

export function worldBounds(store: Store, id: string): Rect | null {
  const n = store.get(id);
  if (!n) return null;
  const pm = store.parentWorld(id);
  const m = multiply(pm, transformToMatrix(n.transform));
  const d = hasTightGeometry(n) ? nodeGeometry(store, id) : null;
  if (d) return pathBounds(d, m);
  if (n.type === 'group' || n.type === 'layer' || n.type === 'radial') {
    let r: Rect | null = null;
    if (n.type === 'radial') {
      for (const inst of radialInstances(store, n)) for (const c of n.children) {
        const b = childBounds(store, c);
        if (b) r = rectUnion(r, transformRect(multiply(m, inst), b));
      }
      return r;
    }
    // A frame is its box.
    if (n.type === 'group' && n.frame) return transformRect(m, { x: 0, y: 0, w: n.frame.w, h: n.frame.h });
    if (n.type === 'group' && n.clip && n.children.length > 1) {
      for (const c of n.children.slice(0, -1)) if (store.get(c)?.visible) r = rectUnion(r, worldBounds(store, c));
      return rectIntersect(r, worldBounds(store, n.children[n.children.length - 1]));
    }
    for (const c of n.children) if (store.get(c)?.visible) r = rectUnion(r, worldBounds(store, c));
    return r;
  }
  const lb = localBounds(store, id);
  return lb ? transformRect(m, lb) : null;
}

const leafBoundsCache = new Map<string, { g: string | number; m: Mat; r: Rect | null }>();
/**
 * `worldBounds` of an object that isn't a group, layer or radial, kept until its geometry or its place in the world
 * changes (key: its geometry key + the identity of its cached world matrix). The renderer culls with it and the hit index files objects by it, so a
 * frame or a hover costs what changed, not the size of the document.
 */
export function leafWorldBounds(store: Store, id: string): Rect | null {
  const n = store.get(id);
  if (!n) return null;
  if (n.type === 'group' || n.type === 'layer' || n.type === 'radial') return worldBounds(store, id);
  // The world matrix is cached by the store and only replaced when it changes, so its identity is the key.
  const m = store.worldMatrix(id), g = geomKey(store, id);
  const hit = leafBoundsCache.get(id);
  if (hit && hit.g === g && hit.m === m) return hit.r;
  const r = worldBounds(store, id);
  leafBoundsCache.set(id, { g, m, r });
  return r;
}

export function selectionBounds(store: Store, ids = store.selection): Rect | null {
  let r: Rect | null = null;
  for (const id of ids) r = rectUnion(r, worldBounds(store, id));
  return r;
}

/** How far painted pixels can extend beyond geometric bounds (stroke, miter joins, blur). */
export function paintOverflow(s: Store, roots: string[], local = false): number {
  let p = 0;
  for (const root of roots) for (const id of [root, ...s.descendants(root)]) {
    const n = s.get(id);
    if (!n || !n.visible) continue;
    const m = local ? multiply(invert(s.worldMatrix(root)), s.worldMatrix(id)) : s.worldMatrix(id);
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const sw = widestStroke(n.style);
    if (hasStroke(n.style) && sw > 0) {
      const join = n.style.lineJoin === 'miter' || n.style.strokes?.some((x) => x.join === 'miter') ? Math.min(Math.max(n.style.miterLimit, ...(n.style.strokes ?? []).map((x) => x.miter ?? 0)), 4) : 1;
      const al = n.style.strokeAlign === 'outside' || n.style.strokes?.some((x) => x.align === 'outside') ? 2 : n.style.strokeAlign === 'inside' && !n.style.strokes?.length ? 0 : 1;
      const wmax = n.style.widthProfile?.length ? Math.max(1, ...n.style.widthProfile.map((q) => q.w)) : 1;
      p = Math.max(p, (sw / 2) * al * join * wmax * k);
      if (n.style.markerStart || n.style.markerMid || n.style.markerEnd) p = Math.max(p, (n.style.strokeWidth * (n.style.markerScale ?? 1) * MARKER_REACH + markerShift(n.style.markerAdjust)) * k);
    }
    const bl = Math.max(n.style.blur, n.style.blurY ?? 0);
    if (bl > 0) p = Math.max(p, bl * 3 * k);
    // Fills' and strokes' own effects (Appearance): offsets, moves and blurs reach past the outline.
    const st = n.style, lists = [st.fillFx, st.strokeFx, ...(st.fills ?? []).map((f) => f.fx), ...(st.strokes ?? []).map((f) => f.fx)].filter((l) => l?.length);
    if (lists.length) {
      const b = localBounds(s, id), size = b ? Math.max(b.w, b.h) : 0;
      for (const l of lists) p = Math.max(p, (fxReach(l, size) + st.strokeWidth) * k);
    }
  }
  return p ? Math.ceil(p) + 1 : 0;
}

/** Overlap of two boxes (null when either is missing or they don't overlap). */
export function rectIntersect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a || !b) return a && !b ? a : null;
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  return x2 > x && y2 > y ? { x, y, w: x2 - x, h: y2 - y } : null;
}

/** Outline of a dynamic or linked offset: the source region grown (or shrunk) by the distance, fitted to curves. */
function offsetGeometry(store: Store, n: Extract<VNode, { type: 'offset' }>): PathData {
  let rings: Vec[][];
  const src = n.source ? store.get(n.source) : null;
  if (src) rings = regionOf(store, src.id, multiply(invert(store.worldMatrix(n.id)), store.parentWorld(src.id)), 0.1);
  else rings = engine().normalize(flattenPath(n.d, 0.1).filter((r) => r.pts.length >= 3).map((r) => r.pts), 0);
  // Drop collinear points first: the offset is far more robust on clean rings.
  rings = rings.map((r) => engine().simplify(r, 0.02)).filter((r) => r.length >= 3);
  if (!rings.length) return [];
  const out = Math.abs(n.distance) < 1e-6 ? rings : engine().offset(rings, 1, n.distance);
  return out.filter((r) => r.length >= 3).map((r) => fitRing(engine().simplify(r, 0.04), true, 0.3));
}
