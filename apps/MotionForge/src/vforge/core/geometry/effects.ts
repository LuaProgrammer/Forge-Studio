// Copied from VectorForge (src/core/geometry/effects.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Inkscape's Path Effects (LPE), live and stackable on paths and shapes: Power Stroke, Taper Stroke, Pattern Along
// Path, Bend, Roughen, Dashed Stroke, Hatches and Sketch, the ones in effects-inkscape.ts (Stitch Sub-Paths, Rotate
// Copies, Mirror Symmetry, Knot, Von Koch, Gears and more), plus VectorForge's own Drape, Ink Pool and Braid. The node keeps its own outline (the Node tool edits that); what you see is the outline run
// through the effects in order. Object to Path bakes them.
import type { PathData, Anchor, WidthPoint } from '../model/types';
import type { Vec } from '../math/matrix';
import { flattenPath, pathBounds } from './path';
import { densify, fitRing } from './fit';
import { engine } from './boolean';
import { metaballRings } from './metaball';
import { flatGrid, warpPath } from './envelope';
import { flatQuad, perspectivePath } from './perspective';
import type { Mat } from '../math/matrix';
import { at, poly, rng, smoothstep, tracks, variableStroke, type Cap } from './effects-core';
import { bspline, boundingBox, circle3, circleRadius, constructGrid, ellipse5, ellipseFromPoints, extrude, gears, interpolatePoints, interpolateSubpaths, knot, mirrorSymmetry, rotateCopies, ruler, showHandles, simplifyPath, stitchSubpaths, vonKoch, type EllipseMethod, type KochPreset, type MirrorAxis, type RulerBorder, type RulerSide } from './effects-inkscape';
import { braid, dashedStroke, drape, hatches, inkPool, powerStroke, sketch, type Interp } from './effects-strokes';
export type { Cap } from './effects-core';
export type { Interp } from './effects-strokes';

export type EffectKind = 'powerstroke' | 'taper' | 'pattern' | 'bend' | 'roughen' | 'envelope' | 'perspective' | 'dashed' | 'hatches' | 'sketch' | 'drape' | 'inkpool' | 'braid' | 'metaball'
  | 'stitch' | 'interpolate' | 'rotatecopies' | 'mirror' | 'knot' | 'vonkoch' | 'grid' | 'ruler' | 'handles' | 'bbox' | 'bspline' | 'simplify'
  | 'interppoints' | 'extrude' | 'gears' | 'circle3' | 'circleradius' | 'ellipse5' | 'pts2ellipse';
export type { EllipseMethod, KochPreset, MirrorAxis, RulerBorder, RulerSide } from './effects-inkscape';
export interface PathEffect {
  id: string;
  kind: EffectKind;
  on: boolean;
  /** powerstroke / taper / inkpool: width. Old power strokes: widths at start, middle and end (fractions of width). */
  width?: number; w0?: number; w1?: number; w2?: number;
  /** powerstroke: width points (where along the whole path 0…1, × width), how widths ease between them, the caps. */
  points?: WidthPoint[]; interp?: Interp; capStart?: Cap; capEnd?: Cap;
  /** dashed: dashes per run, hole factor (−0.99…0.99), a run per segment, half dashes at the ends, equal dashes. */
  count?: number; hole?: number; perSegment?: boolean; halfEnds?: boolean; equalize?: boolean;
  /** hatches: angle (°), spacing (px), spacing randomness and growth (%), turn randomness (0…1), bend (px),
   *  thickness one way / the other way / at the turns (px). Uses `seed`. */
  angle?: number; random?: number; growth?: number; turnRandom?: number; front?: number; back?: number; turn?: number;
  /** sketch: strokes, stroke length (px) and its randomness (0…1), overlap (0…1), offset, tremble (px), tremble detail,
   *  construction lines, their max length (px) and scale. Uses `seed`. */
  strokes?: number; length?: number; lengthRandom?: number; overlap?: number; offset?: number; tremble?: number; detail?: number;
  lines?: number; lineLength?: number; lineScale?: number;
  /** drape: extra length (%), gravity direction (°, 90 = down), stiffness (0…1), hang only from the two ends. */
  slack?: number; gravity?: number; stiffness?: number; endsOnly?: boolean;
  /** inkpool: width on straight runs / on tight bends (× width), how soon a bend pools (px), how far ink spreads (px),
   *  nib (0…1) and its angle (°), taper at the ends (% of the length). Uses `width`, `smooth`. */
  thin?: number; pool?: number; reach?: number; spread?: number; nib?: number; nibAngle?: number; ends?: number;
  /** braid: strands, plait (else twist), braid width (px), strand width (px), twist length (px), gap (px). */
  strands?: number; plait?: boolean; braidWidth?: number; strand?: number; twist?: number; gap?: number;
  /** metaball: the widest gap (px) across which shapes still melt together, how finely the bridges are traced, and
   *  how they melt (liquid or round fillets). */
  blend?: number; quality?: import('./metaball').MetaballQuality; melt?: import('./metaball').MetaballStyle;
  /** taper: how much of the length tapers at each end (0…0.5); smooth 0…1. */
  start?: number; end?: number; smooth?: number;
  /** pattern along path: the object drawn along this path, its height scale, spacing, repeated or stretched. */
  source?: string; scale?: number; spacing?: number; repeat?: boolean; normal?: number;
  /** bend: −100…100, the direction (horizontal: bends left/right edges up/down). */
  amount?: number; vertical?: boolean;
  /** roughen: displacement and segment length (px), seed. */
  amp?: number; seg?: number; seed?: number;
  /** envelope (live Envelope Warp): `D` takes the node's own points to the patch's u, v; `grid` is the 4 × 4 patch
   *  in the node's own coordinates. Made and edited by the Envelope Warp tool. */
  env?: { D: number[]; grid: Vec[] };
  /** perspective (live Perspective Warp): `D` as for the envelope; `quad` is the four corners (top left, top right,
   *  bottom right, bottom left) in the node's own coordinates. Made and edited by the Perspective Warp tool. */
  persp?: { D: number[]; quad: Vec[] };
  /** stitch: stitches per pair of subpaths (uses `count`), random shifts of the start and end points across (edge)
   *  and along (spacing) the guide paths (0…1), width scale (uses `scale`), width relative to length. Uses `seed`,
   *  `source` (the stitch path; a straight line without one). */
  startEdge?: number; startSpacing?: number; endEdge?: number; endSpacing?: number; relative?: boolean;
  /** interpolate: steps from the first subpath to the second (ends included). */
  steps?: number;
  /** rotatecopies: copies, start angle (°, where the first mirror line points), angle between copies (°), origin
   *  moved from the box centre (px), every other copy mirrored, copies melted into one shape. */
  copies?: number; startAngle?: number; rotAngle?: number; ox?: number; oy?: number; mirrorCopies?: boolean; fuse?: boolean;
  /** mirror: the mirror line (vertical, horizontal or at `angle`), moved across itself by `axisOffset` px; fuse the
   *  halves into one shape (keep the other side: `opposite`), or keep only the mirror image (`discard`). */
  axis?: MirrorAxis; axisOffset?: number; discard?: boolean; opposite?: boolean;
  /** knot: gap (px) where a strand passes under, gaps in both strands, swap over and under. */
  both?: boolean; swap?: boolean;
  /** vonkoch: generations, the built-in generator (unless `source` is picked), draw all generations. */
  generations?: number; preset?: KochPreset; drawAll?: boolean;
  /** grid: cells across and down. */
  nx?: number; ny?: number;
  /** ruler: mark distance, major / minor mark length (px), a major mark every n, which side, first mark's offset,
   *  marks shifted by n steps, mark angle (°), marks at the ends. */
  markDistance?: number; major?: number; minor?: number; majorSteps?: number; side?: RulerSide; markOffset?: number; shift?: number; markAngle?: number; border?: RulerBorder;
  /** handles: show nodes, handles, the path; node size (px). */
  showNodes?: boolean; showHandles?: boolean; showPath?: boolean; nodeSize?: number;
  /** bspline: handle weight (0…0.5 of each segment). */
  weight?: number;
  /** simplify: threshold (‰ of the path's size), repeats. */
  threshold?: number; repeats?: number;
  /** extrude: direction and distance (px). */
  dx?: number; dy?: number;
  /** gears: teeth, pressure angle (°), smallest radius (px). */
  teeth?: number; phi?: number; minRadius?: number;
  /** pts2ellipse: how the ellipse is found, keep the source path. */
  method?: EllipseMethod; keepSource?: boolean;
  /** Set when adding a stroke effect moved the stroke color to the fill; undone on removal. */
  swapped?: boolean;
  /** Set when adding a line effect (dashes, sketch) moved the fill color to the stroke; undone on removal. */
  fillSwapped?: boolean;
  /** The fill and stroke before adding the effect changed them (Hatches on a filled and stroked shape); put back on removal. */
  restore?: { fill: import('../model/types').Paint; stroke: import('../model/types').Paint };
}

export const EFFECTS: [EffectKind, string, string][] = [
  ['powerstroke', 'Power Stroke', 'A filled stroke whose width changes along the path'],
  ['taper', 'Taper Stroke', 'A filled stroke with pointed ends'],
  ['pattern', 'Pattern Along Path', 'Draws another object along this path'],
  ['bend', 'Bend', 'Curves the shape like an arc'],
  ['roughen', 'Roughen', 'Makes the outline rough and hand-drawn'],
  ['dashed', 'Dashed Stroke', 'Cuts the path into dashes that fit each segment exactly'],
  ['hatches', 'Hatches', 'Fills the shape with rough zig-zag hatching, thick one way and thin the other'],
  ['sketch', 'Sketch', 'Redraws the path as overlapping pencil strokes with construction lines'],
  ['drape', 'Drape', 'Segments hang between their nodes like chains or cables under gravity'],
  ['inkpool', 'Ink Pool', 'A stroke that thickens on tight bends and thins on straight runs, like ink from a nib'],
  ['braid', 'Braid', 'Strands woven over and under each other along the path'],
  ['metaball', 'Metaball', 'Shapes melt into each other where they come close (on a group, or the parts of a path)'],
  ['stitch', 'Stitch Sub-Paths', 'Stitches between the subpaths of a path (combine two paths first)'],
  ['interpolate', 'Interpolate Sub-Paths', 'Steps that blend the first subpath into the second'],
  ['rotatecopies', 'Rotate Copies', 'Copies turned around a center, for rosettes and wheels'],
  ['mirror', 'Mirror Symmetry', 'The path and its mirror image, optionally fused into one shape'],
  ['knot', 'Knot', 'Gaps where the path crosses itself, so it weaves over and under'],
  ['vonkoch', 'Von Koch', 'A fractal: the path copied again and again through a generator'],
  ['extrude', 'Extrude', 'A moved copy joined to the path, like a 3D extrusion'],
  ['bspline', 'BSpline', 'The nodes become control points of a smooth B-spline'],
  ['interppoints', 'Interpolate Points', 'A smooth curve through the nodes'],
  ['simplify', 'Simplify', 'The path redrawn with fewer nodes, live'],
  ['ruler', 'Ruler', 'Measure marks along the path'],
  ['grid', 'Construct Grid', 'A grid from the first three nodes (a corner and its two sides)'],
  ['handles', 'Show Handles', 'Draws the nodes and handles as part of the art'],
  ['bbox', 'Bounding Box', 'The path\'s bounding box'],
  ['gears', 'Gears', 'Meshing gears from the nodes: center, radius, then the next gears\' centers'],
  ['circle3', 'Circle by 3 Points', 'The circle through the first three nodes'],
  ['circleradius', 'Circle by Center and Radius', 'The first node is the center, the last is on the circle'],
  ['ellipse5', 'Ellipse by 5 Points', 'The ellipse through the first five nodes'],
  ['pts2ellipse', 'Ellipse from Points', 'A circle or ellipse fitted to the nodes, or a triangle\'s Steiner ellipse'],
  ['envelope', 'Envelope Warp', 'Bends the object through a 4 × 4 mesh (edit it with the Envelope Warp tool)'],
  ['perspective', 'Perspective Warp', 'Tilts the object in perspective by its four corners (edit it with the Perspective Warp tool)'],
];
/** Effects that can use another object's outline (the pattern, the stitch, the Von Koch generator). */
export const SOURCED = new Set<EffectKind>(['pattern', 'stitch', 'vonkoch']);
/** Effects whose result is a filled outline made from the stroke (the stroke color moves to the fill). */
export const STROKE_TO_FILL = new Set<EffectKind>(['powerstroke', 'taper', 'inkpool', 'braid']);
/** Effects whose result is open lines (a fill-only shape gets its fill color as the stroke). */
export const FILL_TO_STROKE = new Set<EffectKind>(['dashed', 'sketch', 'stitch', 'knot', 'ruler', 'grid', 'handles']);

/** A power stroke's width points (an older one stored only start, middle and end widths). */
export function psPoints(e: PathEffect): WidthPoint[] {
  return e.points ? e.points : [{ t: 0, w: e.w0 ?? 0.3 }, { t: 0.5, w: e.w1 ?? 1 }, { t: 1, w: e.w2 ?? 0.3 }];
}
/** The same effect with its width points written out (what editing them starts from). */
export function withPoints(e: PathEffect): PathEffect {
  if (e.points) return e;
  return { ...e, points: psPoints(e), interp: 'ease', capStart: 'butt', capEnd: 'butt' };
}
/** The live warps: made and edited with their tools, tied to the object's own points. */
export const WARP_EFFECTS = new Set<EffectKind>(['envelope', 'perspective']);
/** Effects the Add menu offers (the warps are made with their tools). */
export const ADDABLE = EFFECTS.filter((e) => !WARP_EFFECTS.has(e[0]));

export function defaultEffect(kind: EffectKind, id: string, strokeWidth: number): PathEffect {
  const w = Math.max(6, strokeWidth * 3);
  switch (kind) {
    case 'powerstroke': return { id, kind, on: true, width: w, points: [{ t: 0.15, w: 0.6 }, { t: 0.5, w: 1 }, { t: 0.85, w: 0.6 }], interp: 'smooth', capStart: 'zero', capEnd: 'zero', smooth: 0.5 };
    case 'taper': return { id, kind, on: true, width: w, start: 0.2, end: 0.2, smooth: 0.5 };
    case 'pattern': return { id, kind, on: true, scale: 1, spacing: 0, repeat: false, normal: 0 };
    case 'bend': return { id, kind, on: true, amount: 40, vertical: false };
    case 'roughen': return { id, kind, on: true, amp: 3, seg: 6, seed: 1 };
    case 'dashed': return { id, kind, on: true, count: 3, hole: 0, perSegment: true, halfEnds: true, equalize: false };
    case 'hatches': return { id, kind, on: true, angle: 45, spacing: Math.max(6, strokeWidth * 4), random: 30, growth: 0, turnRandom: 0, amount: 0, front: Math.max(1.5, strokeWidth), back: Math.max(0.5, strokeWidth / 3), turn: 0.4, seed: 1 };
    case 'sketch': return { id, kind, on: true, strokes: 5, length: 100, lengthRandom: 0.3, overlap: 0.3, offset: 3, tremble: 3, detail: 1, lines: 5, lineLength: 60, lineScale: 2, seed: 1 };
    case 'drape': return { id, kind, on: true, slack: 20, gravity: 90, stiffness: 0, endsOnly: false };
    case 'inkpool': return { id, kind, on: true, width: w, thin: 0.35, pool: 1.6, reach: 30, spread: 6, nib: 0, nibAngle: 45, ends: 4, smooth: 0.5 };
    case 'braid': return { id, kind, on: true, strands: 3, plait: true, braidWidth: Math.max(18, strokeWidth * 8), strand: Math.max(4, strokeWidth * 2.5), twist: 60, gap: 1.5, smooth: 0.4 };
    case 'metaball': return { id, kind, on: true, blend: 30, quality: 'normal', melt: 'liquid' };
    case 'stitch': return { id, kind, on: true, count: 5, startEdge: 0, startSpacing: 0, endEdge: 0, endSpacing: 0, scale: 1, relative: false, seed: 1 };
    case 'interpolate': return { id, kind, on: true, steps: 5 };
    case 'rotatecopies': return { id, kind, on: true, copies: 6, startAngle: 0, rotAngle: 60, ox: 0, oy: 0, mirrorCopies: false, fuse: false };
    case 'mirror': return { id, kind, on: true, axis: 'vertical', angle: 90, axisOffset: 0, fuse: false, discard: false, opposite: false };
    case 'knot': return { id, kind, on: true, gap: Math.max(6, strokeWidth * 5), both: false, swap: false };
    case 'vonkoch': return { id, kind, on: true, generations: 2, preset: 'koch', drawAll: false };
    case 'extrude': return { id, kind, on: true, dx: -10, dy: 10 };
    case 'bspline': return { id, kind, on: true, weight: 1 / 3 };
    case 'interppoints': return { id, kind, on: true };
    case 'simplify': return { id, kind, on: true, threshold: 5, repeats: 1 };
    case 'ruler': return { id, kind, on: true, markDistance: 20, major: 14, minor: 7, majorSteps: 5, side: 'right', markOffset: 0, shift: 0, markAngle: 0, border: 'both' };
    case 'grid': return { id, kind, on: true, nx: 5, ny: 5 };
    case 'handles': return { id, kind, on: true, showNodes: true, showHandles: true, showPath: true, nodeSize: 10 };
    case 'bbox': return { id, kind, on: true };
    case 'gears': return { id, kind, on: true, teeth: 10, phi: 5, minRadius: 5 };
    case 'circle3': case 'circleradius': case 'ellipse5': return { id, kind, on: true };
    case 'pts2ellipse': return { id, kind, on: true, method: 'auto', keepSource: false };
    case 'envelope': return { id, kind, on: true, env: { D: [1, 0, 0, 1, 0, 0], grid: flatGrid({ x: 0, y: 0, w: 1, h: 1 }) } };
    case 'perspective': return { id, kind, on: true, persp: { D: [1, 0, 0, 1, 0, 0], quad: flatQuad({ x: 0, y: 0, w: 1, h: 1 }) } };
  }
}

/** Run one effect. `pattern` gives the source object's outline (in this node's space) for Pattern Along Path. */
export function runEffect(d: PathData, e: PathEffect, pattern?: PathData | null): PathData {
  if (!e.on || !d.length) return d;
  switch (e.kind) {
    case 'metaball': {
      // On a path: each closed part is a body (a group's metaball is made in compute.ts from its shapes).
      const e0 = engine();
      const bodies = pathBodies(flattenPath(d, 0.15).filter((r) => r.closed && r.pts.length >= 3).map((r) => r.pts)).map((b) => e0.normalize(b, 1));
      if (bodies.length < 2) return d;
      return metaballRings(bodies, e.blend ?? 20, e.quality ?? 'normal', e.melt ?? 'liquid').filter((r) => r.length >= 3).map((r) => fitRing(e0.simplify(r, 0.05), true, 0.25));
    }
    case 'stitch': return stitchSubpaths(d, { count: e.count ?? 5, startEdge: e.startEdge ?? 0, startSpacing: e.startSpacing ?? 0, endEdge: e.endEdge ?? 0, endSpacing: e.endSpacing ?? 0, scale: e.scale ?? 1, relative: !!e.relative, seed: e.seed ?? 1 }, pattern);
    case 'interpolate': return interpolateSubpaths(d, Math.max(2, Math.round(e.steps ?? 5)));
    case 'rotatecopies': return rotateCopies(d, { copies: Math.min(360, e.copies ?? 6), start: e.startAngle ?? 0, angle: e.rotAngle ?? 60, ox: e.ox ?? 0, oy: e.oy ?? 0, mirror: !!e.mirrorCopies, fuse: !!e.fuse });
    case 'mirror': return mirrorSymmetry(d, { axis: e.axis ?? 'vertical', angle: e.angle ?? 90, offset: e.axisOffset ?? 0, fuse: !!e.fuse, discard: !!e.discard, opposite: !!e.opposite });
    case 'knot': return knot(d, { gap: e.gap ?? 6, both: !!e.both, swap: !!e.swap });
    case 'vonkoch': return vonKoch(d, { generations: Math.min(8, e.generations ?? 2), preset: e.preset ?? 'koch', drawAll: !!e.drawAll }, pattern);
    case 'extrude': return extrude(d, e.dx ?? -10, e.dy ?? 10);
    case 'bspline': return bspline(d, e.weight ?? 1 / 3);
    case 'interppoints': return interpolatePoints(d);
    case 'simplify': return simplifyPath(d, e.threshold ?? 5, Math.min(10, e.repeats ?? 1));
    case 'ruler': return ruler(d, { distance: e.markDistance ?? 20, major: e.major ?? 14, minor: e.minor ?? 7, steps: e.majorSteps ?? 5, side: e.side ?? 'right', offset: e.markOffset ?? 0, shift: e.shift ?? 0, angle: e.markAngle ?? 0, border: e.border ?? 'both' });
    case 'grid': return constructGrid(d, Math.max(1, Math.min(500, Math.round(e.nx ?? 5))), Math.max(1, Math.min(500, Math.round(e.ny ?? 5))));
    case 'handles': return showHandles(d, { nodes: e.showNodes ?? true, handles: e.showHandles ?? true, path: e.showPath ?? true, size: e.nodeSize ?? 10 });
    case 'bbox': return boundingBox(d);
    case 'gears': return gears(d, { teeth: e.teeth ?? 10, phi: e.phi ?? 5, minRadius: e.minRadius ?? 5 });
    case 'circle3': return circle3(d);
    case 'circleradius': return circleRadius(d);
    case 'ellipse5': return ellipse5(d);
    case 'pts2ellipse': return ellipseFromPoints(d, e.method ?? 'auto', !!e.keepSource);
    case 'envelope': return e.env ? warpPath(d, e.env.D as Mat, e.env.grid) : d;
    case 'perspective': return e.persp ? perspectivePath(d, e.persp.D as Mat, e.persp.quad) : d;
    case 'powerstroke': {
      const W = e.width ?? 6;
      if (!e.points) {
        // An older power stroke: a smooth curve through its three widths, on each subpath.
        const a = e.w0 ?? 0.3, b = e.w1 ?? 1, c = e.w2 ?? 0.3;
        return variableStroke(d, () => (f) => W * (f < 0.5 ? a + (b - a) * smoothstep(f * 2) : b + (c - b) * smoothstep((f - 0.5) * 2)), { smooth: e.smooth ?? 0.5 });
      }
      return powerStroke(d, { width: W, points: e.points, interp: e.interp ?? 'smooth', start: e.capStart ?? 'zero', end: e.capEnd ?? 'zero', smooth: e.smooth ?? 0.5 });
    }
    case 'taper': {
      const W = e.width ?? 6, s0 = Math.max(0.001, e.start ?? 0.2), s1 = Math.max(0.001, e.end ?? 0.2);
      return variableStroke(d, () => (f) => W * Math.min(1, smoothstep(f / s0), smoothstep((1 - f) / s1)), { smooth: e.smooth ?? 0.5 });
    }
    case 'dashed': return dashedStroke(d, { count: e.count ?? 3, hole: e.hole ?? 0, perSegment: e.perSegment ?? true, halfEnds: e.halfEnds ?? true, equalize: !!e.equalize });
    case 'hatches': return hatches(d, { angle: e.angle ?? 45, spacing: Math.max(0.5, e.spacing ?? 8), random: e.random ?? 30, growth: e.growth ?? 0, turnRandom: e.turnRandom ?? 0, bend: e.amount ?? 0, front: e.front ?? 2, back: e.back ?? 0.6, turn: e.turn ?? 0.4, seed: e.seed ?? 1 });
    case 'sketch': return sketch(d, { strokes: e.strokes ?? 5, length: Math.max(5, e.length ?? 100), lengthRandom: e.lengthRandom ?? 0.3, overlap: e.overlap ?? 0.3, offset: e.offset ?? 3, tremble: e.tremble ?? 3, detail: e.detail ?? 1, lines: e.lines ?? 5, lineLength: e.lineLength ?? 60, lineScale: e.lineScale ?? 2, seed: e.seed ?? 1 });
    case 'drape': return drape(d, { slack: e.slack ?? 20, gravity: e.gravity ?? 90, stiffness: e.stiffness ?? 0, endsOnly: !!e.endsOnly });
    case 'inkpool': return inkPool(d, { width: e.width ?? 6, thin: e.thin ?? 0.35, pool: e.pool ?? 1.6, reach: e.reach ?? 30, spread: Math.max(0.5, e.spread ?? 6), nib: e.nib ?? 0, nibAngle: e.nibAngle ?? 45, ends: e.ends ?? 4, smooth: e.smooth ?? 0.5 });
    case 'braid': return braid(d, { strands: e.strands ?? 3, plait: e.plait ?? true, spread: e.braidWidth ?? 18, strand: e.strand ?? 4, twist: Math.max(4, e.twist ?? 60), gap: e.gap ?? 1.5, smooth: e.smooth ?? 0.4 });
    case 'roughen': {
      const amp = e.amp ?? 3, seg = Math.max(1, e.seg ?? 6), r = rng(e.seed ?? 1);
      return tracks(d).map((t) => {
        const n = Math.max(3, Math.round(t.total / seg)), pts: Vec[] = [];
        for (let i = 0; i < (t.closed ? n : n + 1); i++) {
          const q = at(t, (t.total * i) / n), k = (r() - 0.5) * 2 * amp, j = (r() - 0.5) * amp;
          pts.push({ x: q.p.x - q.ty * k + q.tx * j, y: q.p.y + q.tx * k + q.ty * j });
        }
        return { closed: t.closed, nodes: pts.map((p) => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y })) };
      });
    }
    case 'bend': {
      const b = pathBounds(d);
      if (!b || !(e.amount ?? 0)) return d;
      const v = !!e.vertical, span = v ? b.h : b.w, k = ((e.amount ?? 0) / 100) * Math.PI;
      if (span <= 0) return d;
      // Wrap the shape around an arc of angle k: the long axis becomes the arc, the other axis its radius.
      const R = span / k, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      const map = (x: number, y: number): Vec => {
        const u = v ? y - cy : x - cx, w = v ? x - cx : y - cy;
        const a = u / R, rr = R - w;
        const px = rr * Math.sin(a), py = R - rr * Math.cos(a);
        return v ? { x: cx - py, y: cy + px } : { x: cx + px, y: cy + py - 0 };
      };
      const step = Math.max(1, span / 120);
      return flattenPath(d, 0.15).map((r) => poly(densify(r.pts, r.closed, step).map((p) => map(p.x, p.y)), r.closed, 0.2));
    }
    case 'pattern': {
      if (!pattern?.length) return d;
      const pb = pathBounds(pattern);
      if (!pb || pb.w <= 0) return d;
      const sc = e.scale ?? 1, gap = e.spacing ?? 0, rings = flattenPath(pattern, 0.1);
      const out: PathData = [];
      for (const t of tracks(d)) {
        const copies = e.repeat ? Math.max(1, Math.floor((t.total + gap) / (pb.w + gap))) : 1;
        const unit = e.repeat ? (t.total - gap * (copies - 1)) / copies : t.total;
        for (let c = 0; c < copies; c++) {
          const s0 = c * (unit + gap);
          for (const r of rings) {
            const pts = densify(r.pts, r.closed, Math.max(0.5, pb.w / 80)).map((p) => {
              const q = at(t, s0 + ((p.x - pb.x) / pb.w) * unit), off = (p.y - (pb.y + pb.h / 2)) * sc + (e.normal ?? 0);
              return { x: q.p.x - q.ty * off, y: q.p.y + q.tx * off };
            });
            out.push(poly(pts, r.closed, 0.25));
          }
        }
      }
      return out;
    }
  }
}

/** Closed rings → bodies: each outer ring with the holes directly inside it (a ring inside an odd number of others
 *  is a hole of the smallest one round it). */
function pathBodies(rings: Vec[][]): Vec[][][] {
  const area = (r: Vec[]) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p.x * q.y - q.x * p.y; } return Math.abs(a / 2); };
  const inside = (p: Vec, r: Vec[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + ((p.y - a.y) / (b.y - a.y)) * (b.x - a.x)) c = !c; } return c; };
  const areas = rings.map(area);
  const holders = rings.map((r, i) => rings.map((_, j) => j).filter((j) => j !== i && areas[j] > areas[i] && inside(r[0], rings[j])));
  const bodies = new Map<number, Vec[][]>();
  rings.forEach((r, i) => { if (holders[i].length % 2 === 0) bodies.set(i, [r]); });
  rings.forEach((r, i) => {
    if (holders[i].length % 2 === 0) return;
    const owner = holders[i].filter((j) => bodies.has(j)).sort((a, b) => areas[a] - areas[b])[0];
    if (owner !== undefined) bodies.get(owner)!.push(r);
  });
  return [...bodies.values()];
}

export function runEffects(d: PathData, list: PathEffect[] | undefined, pattern: (id: string) => PathData | null): PathData {
  let out = d;
  for (const e of list ?? []) out = runEffect(out, e, e.source && SOURCED.has(e.kind) ? pattern(e.source) : null);
  return out;
}

export const plainAnchor = (p: Vec): Anchor => ({ x: p.x, y: p.y, ix: p.x, iy: p.y, ox: p.x, oy: p.y });
