// Live basic shapes (the Shapes tool): triangle, trapezoid, parallelogram, arrow, cross, heart, ring, crescent, gear,
// speech bubble and cloud. Like Inkscape's spiral, each is a path that keeps its recipe (kind, size and settings):
// its settings stay editable until its nodes are edited by hand, then it is an ordinary path. The shape fills the box
// (0, 0)–(w, h) in the path's own space; resizing it rebuilds it at the new size, so arrow heads, tooth depths and
// corner radii keep their proportions instead of stretching. Corners get Live Corners (round), still draggable with
// the corner widgets.
import type { Anchor, PathData, PathNode, SubPath } from '../model/types';
import { arcAnchors, pathBounds } from './path';
import { pathSig } from './spiral';

export type ShapeKind = 'triangle' | 'trapezoid' | 'parallelogram' | 'arrow' | 'cross' | 'heart' | 'ring' | 'crescent' | 'gear' | 'bubble' | 'cloud';

export interface ShapeParam {
  key: string; label: string; def: number; min: number; max: number; step?: number; suffix?: string; title?: string;
  /** An on / off setting (0 or 1). */
  toggle?: boolean;
}
export interface ShapeDef { name: string; desc: string; params: ShapeParam[]; build: (w: number, h: number, p: Record<string, number>) => PathData }
export interface LiveShape { kind: ShapeKind; w: number; h: number; p: Record<string, number>; /** The path it made last. */ sig: string }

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

export const SHAPES: Record<ShapeKind, ShapeDef> = {
  triangle: {
    name: 'Triangle', desc: 'Its top point anywhere along the top edge: isosceles, right-angled or leaning',
    params: [{ key: 'apex', label: 'Top', def: 50, min: 0, max: 100, suffix: '%', title: 'Where the top point sits along the top edge (0 % and 100 %: right-angled)' }, ROUND],
    build: (w, h, p) => [poly([[(w * p.apex) / 100, 0], [w, h], [0, h]], p.round)],
  },
  trapezoid: {
    name: 'Trapezoid', desc: 'A narrower (or wider) top edge, centered',
    params: [{ key: 'top', label: 'Top width', def: 60, min: 0, max: 100, suffix: '%', title: 'The top edge as a part of the bottom one' }, { key: 'flip', label: 'Upside down', def: 0, min: 0, max: 1, toggle: true }, ROUND],
    build: (w, h, p) => { const t = (w * p.top) / 100, x = (w - t) / 2; return [poly(p.flip ? [[0, 0], [w, 0], [x + t, h], [x, h]] : [[x, 0], [x + t, 0], [w, h], [0, h]], p.round)]; },
  },
  parallelogram: {
    name: 'Parallelogram', desc: 'A leaning rectangle',
    params: [{ key: 'skew', label: 'Lean', def: 25, min: -95, max: 95, suffix: '%', title: 'How far the top edge is moved sideways, as a part of the width' }, ROUND],
    build: (w, h, p) => { const s = (w * Math.abs(p.skew)) / 100; return [poly(p.skew >= 0 ? [[s, 0], [w, 0], [w - s, h], [0, h]] : [[0, 0], [w - s, 0], [w, h], [s, h]], p.round)]; },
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
    name: 'Heart', desc: 'Two round lobes and a point; the dip between the lobes is adjustable',
    params: [{ key: 'dip', label: 'Dip', def: 25, min: 2, max: 45, suffix: '%', title: 'How deep the notch between the lobes goes' }, { key: 'point', label: 'Point', def: 50, min: 0, max: 100, suffix: '%', title: 'How sharp the bottom point is (0 %: rounder)' }],
    build: (w, h, p) => {
      const d = p.dip / 100, k = Math.min(0.15, d), s = 0.3 * (1 - p.point / 200);
      const N = (x: number, y: number, ix: number, iy: number, ox: number, oy: number): Anchor => ({ x: x * w, y: y * h, ix: ix * w, iy: iy * h, ox: ox * w, oy: oy * h });
      return [{ closed: true, nodes: [
        N(0.5, d, 0.5 + 0.12, d - k, 0.5 - 0.12, d - k),
        { ...N(0.25, 0, 0.38, 0, 0.1, 0), smooth: true }, { ...N(0, 0.3, 0, 0.12, 0, 0.55), smooth: true },
        N(0.5, 1, 0.5 - s, 0.78, 0.5 + s, 0.78),
        { ...N(1, 0.3, 1, 0.55, 1, 0.12), smooth: true }, { ...N(0.75, 0, 0.9, 0, 0.62, 0), smooth: true },
      ] }];
    },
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
    name: 'Crescent', desc: 'A moon: a circle with a circle cut from its side',
    params: [{ key: 'thick', label: 'Thickness', def: 40, min: 2, max: 98, suffix: '%', title: 'How thick the crescent is at its middle, as a part of the width' }, { key: 'cut', label: 'Cut size', def: 100, min: 50, max: 150, suffix: '%', title: 'The circle cut out, as a part of the moon (100 %: the same size)' }],
    build: (w, h, p) => {
      // Unit circle at 0, 0 minus a circle of radius rc centered at (s, 0); the crescent is the left part.
      const rc = p.cut / 100, s = clamp(2 * (p.thick / 100) + rc - 1, 1e-3, 1 + rc - 1e-3);
      const x = (1 + s * s - rc * rc) / (2 * s), yy = 1 - x * x;
      if (yy <= 0) return [ellipseRing(w / 2, h / 2, w / 2, h / 2)];
      const y = Math.sqrt(yy), t1 = Math.atan2(y, x), t2 = Math.atan2(y, x - s);
      // The moon's far side round from one crossing to the other, then the cut circle's near side back.
      const outer = unitArc(0, 0, 1, t1, 2 * Math.PI - t1);
      const inner = unitArc(s, 0, rc, 2 * Math.PI - t2, t2);
      return fitBox([joinArcs([outer, inner])], w, h);
    },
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
  cloud: {
    name: 'Cloud', desc: 'Puffs round an oval: how many, and how puffy',
    params: [{ key: 'puffs', label: 'Puffs', def: 9, min: 3, max: 40, step: 1 }, { key: 'puff', label: 'Puffiness', def: 45, min: 5, max: 100, suffix: '%' }, { key: 'vary', label: 'Vary', def: 30, min: 0, max: 100, suffix: '%', title: 'Mix of bigger and smaller puffs' }],
    build: (w, h, p) => {
      const n = Math.max(3, Math.round(p.puffs)), aspect = w / Math.max(1e-9, h), base: { x: number; y: number }[] = [];
      for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI * 2 + (i % 2 ? (p.vary / 100) * (Math.PI / n) * 0.35 : 0); base.push({ x: Math.cos(a) * aspect, y: Math.sin(a) }); }
      const nodes: Anchor[] = base.map((q) => A(q.x, q.y));
      for (let i = 0; i < n; i++) {
        const a = base[i], b = base[(i + 1) % n], ch = Math.hypot(b.x - a.x, b.y - a.y);
        const size = (p.puff / 100) * ch * 1.35 * (1 - (p.vary / 100) * 0.45 * ((i * 7) % 3 === 0 ? 1 : (i * 7) % 3 === 1 ? -0.6 : 0.2));
        const na = Math.hypot(a.x, a.y) || 1, nb = Math.hypot(b.x, b.y) || 1;
        // Each puff bulges outward along the radius at both of its ends.
        nodes[i].ox = a.x + (a.x / na) * size + ((b.x - a.x) * 0.1); nodes[i].oy = a.y + (a.y / na) * size + ((b.y - a.y) * 0.1);
        nodes[(i + 1) % n].ix = b.x + (b.x / nb) * size - ((b.x - a.x) * 0.1); nodes[(i + 1) % n].iy = b.y + (b.y / nb) * size - ((b.y - a.y) * 0.1);
      }
      return fitBox([{ closed: true, nodes }], w, h);
    },
  },
};
export const SHAPE_KINDS = Object.keys(SHAPES) as ShapeKind[];

/** Every setting of a kind, the given ones over the defaults. */
export function shapeParams(kind: ShapeKind, p: Record<string, number> = {}): Record<string, number> {
  const out: Record<string, number> = {};
  for (const q of SHAPES[kind].params) out[q.key] = clamp(Number.isFinite(p[q.key]) ? p[q.key] : q.def, q.min, q.max);
  return out;
}
/** The shape's path and recipe, ready to store on a path node. */
export function shapeNode(kind: ShapeKind, w: number, h: number, p: Record<string, number>): { d: PathData; shape: LiveShape } {
  const P = shapeParams(kind, p), W = Math.max(1e-3, w), H = Math.max(1e-3, h);
  const d = SHAPES[kind].build(W, H, P);
  return { d, shape: { kind, w: W, h: H, p: P, sig: pathSig(d) } };
}
/** The shape recipe of a path, if it still draws what the recipe made. */
export function liveShape(n: unknown): LiveShape | null {
  const p = n as PathNode & { shape?: LiveShape };
  if (!p || p.type !== 'path' || !p.shape || !SHAPES[p.shape.kind]) return null;
  return pathSig(p.d) === p.shape.sig ? p.shape : null;
}
