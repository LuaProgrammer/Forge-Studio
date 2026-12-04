// Copied from VectorForge (src/core/geometry/shapes.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Live basic shapes (the Shapes tool): triangle, arrow, cross, heart, ring, crescent, gear and speech bubble, plus the
// user's own shapes (any path saved from the gallery, `custom:<id>`). Like Inkscape's spiral, each is a path that keeps its recipe (kind, size and settings):
// its settings stay editable until its nodes are edited by hand, then it is an ordinary path. The shape fills the box
// (0, 0)–(w, h) in the path's own space; resizing it rebuilds it at the new size, so arrow heads, tooth depths and
// corner radii keep their proportions instead of stretching. Corners get Live Corners (round), still draggable with
// the corner widgets.
import type { Anchor, PathData, PathNode, SubPath } from '../model/types';
import { arcAnchors, pathBounds } from './path';

export type BuiltinShapeKind = 'triangle' | 'arrow' | 'cross' | 'heart' | 'ring' | 'crescent' | 'gear' | 'bubble';
/** A built-in shape, or one of the user's own (`custom:<id>`, see registerCustomShape). */
export type ShapeKind = BuiltinShapeKind | `custom:${string}`;

export interface ShapeParam {
  key: string; label: string; def: number; min: number; max: number; step?: number; suffix?: string; title?: string;
  /** An on / off setting (0 or 1). */
  toggle?: boolean;
}
export interface ShapeDef {
  name: string; desc: string; params: ShapeParam[]; build: (w: number, h: number, p: Record<string, number>) => PathData;
  /** Its natural width ÷ height (what Ctrl+drag and a typed-in size keep; unset: 1, a square). */
  aspect?: (p: Record<string, number>) => number;
}
export interface LiveShape { kind: ShapeKind; w: number; h: number; p: Record<string, number>; /** The path it made last. */ sig: string }

/** A short signature of a path (VectorForge's core/geometry/spiral.ts): tells whether a path is still the recipe's. */
function pathSig(d: PathData) {
  let h = 2166136261;
  for (const sp of d) for (const a of sp.nodes) for (const v of [a.x, a.y, a.ox, a.oy]) { h = Math.imul(h ^ Math.round(v * 100), 16777619); }
  return `${d.reduce((s, sp) => s + sp.nodes.length, 0)}:${(h >>> 0).toString(36)}`;
}

const A = (x: number, y: number, r = 0): Anchor => (r > 0 ? { x, y, ix: x, iy: y, ox: x, oy: y, r, cs: 'round' } : { x, y, ix: x, iy: y, ox: x, oy: y });
const poly = (pts: [number, number][], r = 0): SubPath => ({ closed: true, nodes: pts.map(([x, y]) => A(x, y, r)) });
const ROUND: ShapeParam = { key: 'round', label: 'Corners', def: 0, min: 0, max: 1000, suffix: 'px', title: 'Corner radius (also draggable with the corner widgets)' };
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Scale and move unit-space anchors into the box. */
function mapAnchors(nodes: Anchor[], sx: number, sy: number, tx: number, ty: number): Anchor[] {
  return nodes.map((a) => ({ ...a, x: a.x * sx + tx, y: a.y * sy + ty, ix: a.ix * sx + tx, iy: a.iy * sy + ty, ox: a.ox * sx + tx, oy: a.oy * sy + ty }));
}
/** A shape drawn in any space, scaled to fill the box exactly. */
function fitBox(d: PathData, w: number, h: number): PathData {
  const b = pathBounds(d);
  if (!b || b.w <= 0 || b.h <= 0) return d;
  const sx = w / b.w, sy = h / b.h;
  return d.map((sp) => ({ closed: sp.closed, nodes: mapAnchors(sp.nodes, sx, sy, -b.x * sx, -b.y * sy) }));
}
/** A unit circle arc (center 0, 0, radius 1) from a0 to a1 (radians; either way round). */
const unitArc = (cx: number, cy: number, r: number, a0: number, a1: number) => arcAnchors(cx, cy, r, a0, a1);
/** Join arcs into one closed subpath: each next arc starts where the last ended (the shared point becomes one node). */
function joinArcs(parts: Anchor[][]): SubPath {
  const nodes: Anchor[] = [];
  for (const part of parts) {
    if (nodes.length) {
      const last = nodes[nodes.length - 1], f = part[0];
      if (Math.hypot(last.x - f.x, last.y - f.y) < 1e-9) { last.ox = f.ox; last.oy = f.oy; last.smooth = false; nodes.push(...part.slice(1).map((a) => ({ ...a }))); continue; }
    }
    nodes.push(...part.map((a) => ({ ...a })));
  }
  const first = nodes[0], last = nodes[nodes.length - 1];
  if (nodes.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-9) { first.ix = last.ix; first.iy = last.iy; first.smooth = false; nodes.pop(); }
  return { closed: true, nodes };
}
const reverse = (sp: SubPath): SubPath => ({ closed: sp.closed, nodes: [...sp.nodes].reverse().map((a) => ({ ...a, ix: a.ox, iy: a.oy, ox: a.ix, oy: a.iy })) });
const ellipseRing = (rx: number, ry: number, cx: number, cy: number): SubPath => joinArcs([mapAnchors(unitArc(0, 0, 1, 0, Math.PI * 2), rx, ry, cx, cy)]);

/**
 * The heart, in units of its lobes' radius: two circles touching the top and the sides, straight sides from their
 * outer edge down to the point (tangent to them), and a notch whose sides leave the lobes at `notch` degrees.
 */
function heartUnit(p: Record<string, number>): PathData {
  const r = clamp(p.lobes ?? 100, 60, 125) / 100, W = 4, R = r, nd = (clamp(p.notch ?? 45, 10, 80) * Math.PI) / 180;
  const cl = { x: R, y: R };
  // The point sits where sides leaving the lobes at 45° meet (the classic proportions): 2 + R√2 down.
  const T = { x: W / 2, y: W / 2 + R * Math.SQRT2 };
  const dx = T.x - cl.x, dy = T.y - cl.y, d = Math.hypot(dx, dy);
  const a1 = Math.atan2(dy, dx) + Math.acos(Math.min(1, R / d));
  // Where the notch's side leaves the lobe (its tangent there heads down towards the middle).
  let a2 = -nd;
  const P = { x: cl.x + R * Math.cos(a2), y: cl.y + R * Math.sin(a2) };
  const dir = { x: Math.sin(nd), y: Math.cos(nd) };
  let N: { x: number; y: number };
  if (P.x < W / 2 - 1e-9) { const t = (W / 2 - P.x) / dir.x; N = { x: W / 2, y: P.y + dir.y * t }; }
  else {
    // The lobes overlap past the middle: the notch is where the two circles cross.
    const yy = Math.sqrt(Math.max(0, R * R - (W / 2 - cl.x) ** 2));
    N = { x: W / 2, y: cl.y - yy };
    a2 = Math.atan2(N.y - cl.y, N.x - cl.x);
  }
  // Left side: the point, up the straight side, round the lobe, down into the notch.
  const lobe = arcAnchors(cl.x, cl.y, R, a1, a2 + Math.PI * 2 * (a2 < a1 ? 1 : 0));
  const left: Anchor[] = [A(T.x, T.y), ...lobe, A(N.x, N.y)];
  const mirror = (a: Anchor): Anchor => ({ ...a, x: W - a.x, ix: W - a.ox, iy: a.oy, ox: W - a.ix, oy: a.iy, y: a.y });
  // Right side: the mirror image, walked the other way (notch → lobe → point).
  const right = [...lobe].reverse().map(mirror);
  const nodes: Anchor[] = [left[0], ...left.slice(1, -1), A(N.x, N.y), ...right];
  for (const a of nodes) delete a.smooth;
  lobe.forEach((_, i) => { if (i > 0 && i < lobe.length - 1) { nodes[1 + i].smooth = true; nodes[nodes.length - 1 - i].smooth = true; } });
  return [{ closed: true, nodes }];
}
const heartAspect = (p: Record<string, number>) => { const b = pathBounds(heartUnit(p)); return b && b.h > 0 ? b.w / b.h : 1; };
/** The crescent with true circles: a unit circle less a circle of radius `cut` beside it. */
function crescentUnit(p: Record<string, number>): PathData {
  const rc = clamp(p.cut ?? 100, 50, 150) / 100, s = clamp(2 * (clamp(p.thick ?? 38, 2, 98) / 100) + rc - 1, 1e-3, 1 + rc - 1e-3);
  const x = (1 + s * s - rc * rc) / (2 * s), yy = 1 - x * x;
  if (yy <= 0) return [ellipseRing(1, 1, 0, 0)];
  const y = Math.sqrt(yy), t1 = Math.atan2(y, x), t2 = Math.atan2(y, x - s);
  // The moon's far side round from one crossing to the other, then the cut circle's near side back.
  return [joinArcs([unitArc(0, 0, 1, t1, 2 * Math.PI - t1), unitArc(s, 0, rc, 2 * Math.PI - t2, t2)])];
}

export const SHAPES: Record<BuiltinShapeKind, ShapeDef> = {
  triangle: {
    name: 'Triangle', desc: 'Its top point anywhere along the top edge: isosceles, right-angled or leaning',
    params: [{ key: 'apex', label: 'Top', def: 50, min: 0, max: 100, suffix: '%', title: 'Where the top point sits along the top edge (0 % and 100 %: right-angled)' }, ROUND],
    build: (w, h, p) => [poly([[(w * p.apex) / 100, 0], [w, h], [0, h]], p.round)],
  },
  arrow: {
    name: 'Arrow', desc: 'A block arrow: shaft thickness, head length, one or two heads',
    params: [{ key: 'shaft', label: 'Shaft', def: 40, min: 1, max: 100, suffix: '%', title: 'Shaft thickness as a part of the height' }, { key: 'head', label: 'Head', def: 35, min: 1, max: 100, suffix: '%', title: 'Head length as a part of the width' },
      { key: 'double', label: 'Both ends', def: 0, min: 0, max: 1, toggle: true }, { key: 'notch', label: 'Tail notch', def: 0, min: 0, max: 100, suffix: '%', title: 'A V cut into the tail (one-headed arrows)' }, ROUND],
    build: (w, h, p) => {
      const t = (h * p.shaft) / 100 / 2, cy = h / 2, two = !!p.double, hl = Math.min((w * p.head) / 100, two ? w / 2 : w);
      if (two) return [poly([[0, cy], [hl, 0], [hl, cy - t], [w - hl, cy - t], [w - hl, 0], [w, cy], [w - hl, h], [w - hl, cy + t], [hl, cy + t], [hl, h]], p.round)];
      const n = Math.min(w - hl, ((w - hl) * p.notch) / 100);
      return [poly([[0, cy - t], [w - hl, cy - t], [w - hl, 0], [w, cy], [w - hl, h], [w - hl, cy + t], [0, cy + t], ...(n > 0 ? [[n, cy] as [number, number]] : [])], p.round)];
    },
  },
  cross: {
    name: 'Cross', desc: 'A plus sign, its arms any thickness; move the crossing for a Latin cross',
    params: [{ key: 'thick', label: 'Thickness', def: 33, min: 1, max: 100, suffix: '%', title: 'Arm thickness as a part of the size' }, { key: 'at', label: 'Crossing', def: 50, min: 0, max: 100, suffix: '%', title: 'Where the arms cross, from the top (35 %: a Latin cross)' }, ROUND],
    build: (w, h, p) => {
      const tx = (w * p.thick) / 100 / 2, ty = (h * p.thick) / 100 / 2, cx = w / 2, cy = clamp((h * p.at) / 100, ty, h - ty);
      return [poly([[cx - tx, 0], [cx + tx, 0], [cx + tx, cy - ty], [w, cy - ty], [w, cy + ty], [cx + tx, cy + ty], [cx + tx, h], [cx - tx, h], [cx - tx, cy + ty], [0, cy + ty], [0, cy - ty], [cx - tx, cy - ty]], p.round)];
    },
  },
  heart: {
    name: 'Heart', desc: 'Two round lobes and straight sides down to a sharp point; the lobes’ size and the notch between them are adjustable',
    params: [{ key: 'lobes', label: 'Lobes', def: 100, min: 60, max: 125, suffix: '%', title: 'How big the round lobes are (100 %: they meet in the middle)' },
      { key: 'notch', label: 'Notch', def: 45, min: 10, max: 80, suffix: '°', title: 'How steeply the notch between the lobes goes down (45°: the classic heart)' }],
    aspect: (p) => heartAspect(p),
    build: (w, h, p) => fitBox(heartUnit(p), w, h),
  },
  ring: {
    name: 'Ring', desc: 'A donut, or part of one (an arc band)',
    params: [{ key: 'thick', label: 'Thickness', def: 35, min: 1, max: 100, suffix: '%', title: 'Band thickness as a part of the radius (100 %: a solid disc or pie)' },
      { key: 'sweep', label: 'Sweep', def: 360, min: 1, max: 360, suffix: '°', title: 'How much of the circle the band goes round' }, { key: 'start', label: 'Start', def: -90, min: -360, max: 360, suffix: '°', title: 'Where the band starts (−90°: the top)' }],
    build: (w, h, p) => {
      const rx = w / 2, ry = h / 2, k = 1 - clamp(p.thick, 1, 100) / 100, sw = clamp(p.sweep, 1, 360);
      if (sw >= 359.999) return k > 0 ? [ellipseRing(rx, ry, rx, ry), reverse(ellipseRing(rx * k, ry * k, rx, ry))] : [ellipseRing(rx, ry, rx, ry)];
      const a0 = (p.start * Math.PI) / 180, a1 = a0 + (sw * Math.PI) / 180;
      const outer = mapAnchors(unitArc(0, 0, 1, a0, a1), rx, ry, rx, ry);
      if (k <= 0) return [joinArcs([[A(rx, ry)], outer, [A(rx, ry)]])];
      const inner = mapAnchors(unitArc(0, 0, k, a1, a0), rx, ry, rx, ry);
      return [joinArcs([outer, inner])];
    },
  },
  crescent: {
    name: 'Crescent', desc: 'A moon: a circle with a circle cut from its side (true circles at its natural proportions)',
    params: [{ key: 'thick', label: 'Thickness', def: 38, min: 2, max: 98, suffix: '%', title: 'How thick the crescent is at its middle, as a part of the moon’s width' }, { key: 'cut', label: 'Cut size', def: 100, min: 50, max: 150, suffix: '%', title: 'The circle cut out, as a part of the moon (100 %: the same size)' }],
    aspect: (p) => { const b = pathBounds(crescentUnit(p)); return b && b.h > 0 ? b.w / b.h : 1; },
    build: (w, h, p) => fitBox(crescentUnit(p), w, h),
  },
  gear: {
    name: 'Gear', desc: 'A cog: number of teeth, their depth and width, and a hole',
    params: [{ key: 'teeth', label: 'Teeth', def: 12, min: 3, max: 120, step: 1 }, { key: 'depth', label: 'Depth', def: 18, min: 1, max: 80, suffix: '%', title: 'Tooth depth as a part of the radius' },
      { key: 'width', label: 'Tooth width', def: 50, min: 10, max: 90, suffix: '%', title: 'Tooth width as a part of the spacing' }, { key: 'hole', label: 'Hole', def: 25, min: 0, max: 90, suffix: '%', title: 'Center hole as a part of the radius (0: none)' }, ROUND],
    build: (w, h, p) => {
      const n = Math.max(3, Math.round(p.teeth)), r = 1 - clamp(p.depth, 1, 80) / 100, pitch = (Math.PI * 2) / n, tw = clamp(p.width, 10, 90) / 100;
      const pts: [number, number][] = [];
      const at = (rad: number, a: number): [number, number] => [w / 2 + (w / 2) * rad * Math.cos(a), h / 2 + (h / 2) * rad * Math.sin(a)];
      for (let i = 0; i < n; i++) {
        const c = -Math.PI / 2 + i * pitch, top = (pitch * tw) / 2, base = Math.min(pitch / 2 - 1e-3, top + pitch * 0.12);
        pts.push(at(r, c - base), at(1, c - top), at(1, c + top), at(r, c + base));
      }
      const out: PathData = [poly(pts, p.round)];
      if (p.hole > 0) out.push(reverse(ellipseRing((w / 2) * (p.hole / 100), (h / 2) * (p.hole / 100), w / 2, h / 2)));
      return out;
    },
  },
  bubble: {
    name: 'Speech Bubble', desc: 'A rounded box with a tail you can move',
    params: [{ key: 'round', label: 'Corners', def: 16, min: 0, max: 1000, suffix: 'px' }, { key: 'tail', label: 'Tail at', def: 25, min: 0, max: 100, suffix: '%', title: 'Where the tail leaves the box, along the bottom' },
      { key: 'tailW', label: 'Tail width', def: 16, min: 1, max: 100, suffix: '%' }, { key: 'tailH', label: 'Tail length', def: 28, min: 1, max: 90, suffix: '%', title: 'Tail length as a part of the height' },
      { key: 'tip', label: 'Tip at', def: 12, min: 0, max: 100, suffix: '%', title: 'Where the tip points, along the width' }],
    build: (w, h, p) => {
      const bh = h * (1 - p.tailH / 100), tw = (w * p.tailW) / 100, r = Math.min(p.round, bh / 2, w / 2);
      const x1 = clamp((w * p.tail) / 100 - tw / 2, r, Math.max(r, w - r - tw)), x2 = Math.min(w - r, x1 + tw);
      return [{ closed: true, nodes: [A(0, 0, r), A(w, 0, r), A(w, bh, r), A(x2, bh), A((w * p.tip) / 100, h), A(x1, bh), A(0, bh, r)] }];
    },
  },
};
export const BUILTIN_SHAPE_KINDS = Object.keys(SHAPES) as BuiltinShapeKind[];

// ───────────── the user's own shapes ─────────────
/** A shape saved by the user: its outline (any size; it is stretched to the box it is drawn in). */
export interface CustomShape { id: string; name: string; d: PathData }
const CUSTOM = new Map<string, ShapeDef>();
/** Add (or replace) one of the user's shapes; its kind is `custom:<id>`. */
export function registerCustomShape(c: CustomShape) {
  const src = c.d.filter((sp) => sp.nodes.length);
  const b = pathBounds(src), aspect = b && b.h > 0 ? b.w / b.h : 1;
  CUSTOM.set(c.id, { name: c.name, desc: 'One of your shapes', params: [], aspect: () => aspect, build: (w, h) => fitBox(src.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a })) })), w, h) });
}
export function unregisterCustomShape(id: string) { CUSTOM.delete(id); }
/** Every shape kind the gallery offers: the built-in ones, then the user's. */
export const shapeKinds = (): ShapeKind[] => [...BUILTIN_SHAPE_KINDS, ...[...CUSTOM.keys()].map((id) => `custom:${id}` as ShapeKind)];
export const isCustomKind = (k: string): k is `custom:${string}` => k.startsWith('custom:');
/** A kind's definition (undefined for a removed custom shape or a kind this version no longer has). */
export function shapeDef(kind: ShapeKind | string): ShapeDef | undefined {
  return isCustomKind(kind) ? CUSTOM.get(kind.slice(7)) : (SHAPES as Record<string, ShapeDef>)[kind];
}

/** Every setting of a kind, the given ones over the defaults. */
export function shapeParams(kind: ShapeKind, p: Record<string, number> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const q of shapeDef(kind)?.params ?? []) out[q.key] = clamp(Number.isFinite(p[q.key]) ? p[q.key] : q.def, q.min, q.max);
  return out;
}
/** The shape's path and recipe, ready to store on a path node. */
export function shapeNode(kind: ShapeKind, w: number, h: number, p: Record<string, number>): { d: PathData; shape: LiveShape } {
  const P = shapeParams(kind, p), W = Math.max(1e-3, w), H = Math.max(1e-3, h);
  const def = shapeDef(kind) ?? SHAPES.triangle;
  const d = def.build(W, H, P);
  return { d, shape: { kind, w: W, h: H, p: P, sig: pathSig(d) } };
}
/** The shape recipe of a path, if it still draws what the recipe made. */
export function liveShape(n: unknown): LiveShape | null {
  const p = n as PathNode & { shape?: LiveShape };
  if (!p || p.type !== 'path' || !p.shape || !shapeDef(p.shape.kind)) return null;
  return pathSig(p.d) === p.shape.sig ? p.shape : null;
}
