// 3D and Materials: Plane (Rotate), Extrude & Bevel, Revolve and Inflate, as projected, shaded vector faces.
// A TypeScript port of VectorCraft's three-d crate (same parameters, defaults, camera and lighting maths): the 2D art
// is the front of the solid, extruded backwards along the view's z axis about the centre of its bounds. Faces are
// projected, faces of a closed solid that turn away from the viewer are left out, and the rest are drawn back to
// front (a painter's algorithm, not a depth buffer: intersecting profiles can be ambiguous).
//
// View space: x right, y down, z toward the viewer. All angles are degrees, lengths are the document's units.
import type { PathData } from '../model/types';
import type { Rect, Vec } from '../math/matrix';
import { flattenPath, pathBounds } from './path';

// ───────────────────────── settings ─────────────────────────

export type Solid3DKind = 'plane' | 'extrude' | 'revolve' | 'inflate';
export type BevelShape = 'classic' | 'rounded' | 'cove' | 'step' | 'ogee';
export const BEVEL_SHAPES: [BevelShape, string][] = [['classic', 'Classic'], ['rounded', 'Rounded'], ['cove', 'Cove'], ['step', 'Step'], ['ogee', 'Ogee']];

/** The light's Rotation and Height by default: to the left of and above the object, 30° in front of it. */
export const DEFAULT_LIGHT = { rotation: 125.264389682754, height: 30 };
export const MAX_LIGHTS = 10;
export const MAX_PERSPECTIVE = 160;
/** Most faces one solid may have (more is refused: too complex). */
export const MAX_FACES = 60000;

export interface Light3D {
  /** −180…180: round the object on the page, 0° on its right, counterclockwise. */
  rotation: number;
  /** 0…90: from beside the object (0°) to straight in front of it. */
  height: number;
  /** The light is behind the object rather than in front. */
  behind: boolean;
  /** Each channel 0…1. */
  color: [number, number, number];
  /** 0…1. */
  intensity: number;
  /** 0 (a sharp fall-off) to 1: how far round the object the light reaches. */
  softness: number;
}
export const defaultLight = (): Light3D => ({ rotation: DEFAULT_LIGHT.rotation, height: DEFAULT_LIGHT.height, behind: false, color: [1, 1, 1], intensity: 0.8, softness: 0 });

export interface Bevel3D { shape: BevelShape; width: number; height: number; repeat: number; space: number; inside: boolean; bothSides: boolean }
export const defaultBevel = (): Bevel3D => ({ shape: 'classic', width: 4, height: 4, repeat: 1, space: 0, inside: false, bothSides: false });

export interface Solid3DParams {
  kind: Solid3DKind;
  /** The view shared by every kind. */
  rotX: number; rotY: number; rotZ: number;
  /** Perspective, 0° (none) to 160°. */
  perspective: number;
  extrude: { depth: number; twist: number; taper: number; cap: boolean; bevel: Bevel3D | null; hidden: boolean };
  inflate: { depth: number; volume: number; bothSides: boolean; twist: number; taper: number; cap: boolean };
  revolve: { angle: number; offset: number; edge: 'left' | 'right'; segments: number; capEnds: boolean };
  /** Lighting tab. */
  lights: Light3D[];
  ambient: number;
  /** Materials tab: shading on or off, the highlight's strength and tightness. */
  shade: boolean;
  specular: number;
  shininess: number;
}

export function defaultSolid3D(kind: Solid3DKind = 'extrude'): Solid3DParams {
  return {
    kind, rotX: -25, rotY: -30, rotZ: 0, perspective: 0,
    extrude: { depth: 50, twist: 0, taper: 1, cap: true, bevel: null, hidden: false },
    inflate: { depth: 0, volume: 50, bothSides: false, twist: 0, taper: 1, cap: true },
    revolve: { angle: 360, offset: 0, edge: 'left', segments: 64, capEnds: true },
    lights: [defaultLight()], ambient: 0.25, shade: true, specular: 0, shininess: 20,
  };
}

const fin = (v: number, fallback: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** The settings with every value brought into its range (files and fields can hold anything). */
export function sanitizeSolid3D(p: Solid3DParams): Solid3DParams {
  const e = p.extrude, i = p.inflate, r = p.revolve;
  return {
    ...p,
    rotX: fin(p.rotX, 0, -360, 360), rotY: fin(p.rotY, 0, -360, 360), rotZ: fin(p.rotZ, 0, -360, 360),
    perspective: fin(p.perspective, 0, 0, MAX_PERSPECTIVE),
    ambient: fin(p.ambient, 0.25, 0, 2), specular: fin(p.specular, 0, 0, 1), shininess: fin(p.shininess, 20, 1, 200),
    extrude: { ...e, depth: fin(e.depth, 50, 0, 2000), twist: fin(e.twist, 0, 0, 360), taper: fin(e.taper, 1, 0.01, 1),
      bevel: e.bevel ? { ...e.bevel, width: fin(e.bevel.width, 4, 0, 1000), height: fin(e.bevel.height, 4, 0, 1000), repeat: Math.round(fin(e.bevel.repeat, 1, 1, 32)), space: fin(e.bevel.space, 0, 0, 0.9) } : null },
    inflate: { ...i, depth: fin(i.depth, 0, 0, 2000), volume: fin(i.volume, 50, 0, 100), twist: fin(i.twist, 0, 0, 360), taper: fin(i.taper, 1, 0.01, 1) },
    revolve: { ...r, angle: fin(r.angle, 360, 0, 360), offset: fin(r.offset, 0, 0, 1e5), segments: Math.round(fin(r.segments, 64, 8, 128)) },
    lights: (p.lights.length ? p.lights : [defaultLight()]).slice(0, MAX_LIGHTS).map((l) => ({
      rotation: ((fin(l.rotation, DEFAULT_LIGHT.rotation, -1e6, 1e6) + 180) % 360 + 360) % 360 - 180, height: fin(l.height, DEFAULT_LIGHT.height, 0, 90), behind: !!l.behind,
      color: l.color.map((c) => fin(c, 1, 0, 1)) as [number, number, number], intensity: fin(l.intensity, 0.8, 0, 1), softness: fin(l.softness, 0, 0, 1),
    })),
  };
}

// ───────────────────────── vectors and the camera ─────────────────────────

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.sqrt(dot(a, a)); return l < 1e-12 ? [0, 0, 0] : [a[0] / l, a[1] / l, a[2] / l]; };
const rad = (d: number) => (d * Math.PI) / 180;

/** The light's direction in view space: toward the light. */
export function lightDirection(l: Light3D): V3 {
  const sr = Math.sin(rad(l.rotation)), cr = Math.cos(rad(l.rotation)), sh = Math.sin(rad(l.height)), ch = Math.cos(rad(l.height));
  return [ch * cr, -ch * sr, l.behind ? -sh : sh];
}

/** How far the eye is from the centre of an object of half size `size` for a Perspective of `angle` degrees (null: none). */
function eyeDistance(angle: number, size: number): number | null {
  const a = fin(angle, 0, 0, MAX_PERSPECTIVE);
  return a > 0 ? (Math.sqrt(3) * size) / Math.sin(rad(a / 2)) : null;
}
/** The scale of a view-space point `z` in front of the centre plane. */
const perspectiveScale = (eye: number | null, z: number) => (eye === null ? 1 : eye / Math.max(eye - z, eye * 1e-3));

class Camera {
  readonly eye: number | null;
  private sx: number; private cx: number; private sy: number; private cy: number; private sz: number; private cz: number;
  private lights: { dir: V3; l: Light3D }[];
  constructor(readonly p: Solid3DParams, readonly origin: Vec, size: number) {
    this.eye = eyeDistance(p.perspective, size);
    this.sx = Math.sin(rad(p.rotX)); this.cx = Math.cos(rad(p.rotX));
    this.sy = Math.sin(rad(p.rotY)); this.cy = Math.cos(rad(p.rotY));
    this.sz = Math.sin(rad(p.rotZ)); this.cz = Math.cos(rad(p.rotZ));
    this.lights = p.lights.map((l) => ({ dir: lightDirection(l), l }));
  }
  /** X turns before Y and Z, Y before Z, and Z turns in the screen plane. */
  rotate(v: V3): V3 {
    const a: V3 = [v[0], this.cx * v[1] - this.sx * v[2], this.sx * v[1] + this.cx * v[2]];
    const b: V3 = [this.cy * a[0] + this.sy * a[2], a[1], -this.sy * a[0] + this.cy * a[2]];
    return [this.cz * b[0] - this.sz * b[1], this.sz * b[0] + this.cz * b[1], b[2]];
  }
  project(v: V3): Vec { const f = perspectiveScale(this.eye, v[2]); return { x: this.origin.x + v[0] * f, y: this.origin.y + v[1] * f }; }
  /** The cosine between a face's outward normal and the direction from `at` to the eye. */
  facing(at: V3, n: V3) { return dot(n, this.eye === null ? [0, 0, 1] : unit(sub([0, 0, this.eye], at))); }
  /** The light a face with unit normal `n` (in view space) receives, per channel: ambient plus every light where it reaches. */
  illumination(n: V3, at: V3): V3 {
    const p = this.p;
    if (!p.shade) return [1, 1, 1];
    const rgb: V3 = [p.ambient, p.ambient, p.ambient];
    const toEye: V3 = this.eye === null ? [0, 0, 1] : unit(sub([0, 0, this.eye], at));
    for (const { dir, l } of this.lights) {
      const direct = l.intensity * Math.max(0, (dot(n, dir) + l.softness) / (1 + l.softness));
      for (let c = 0; c < 3; c++) rgb[c] += direct * l.color[c];
      if (p.specular > 0 && direct > 0) {
        const hv = unit([dir[0] + toEye[0], dir[1] + toEye[1], dir[2] + toEye[2]]);
        const s = p.specular * l.intensity * Math.pow(Math.max(0, dot(n, hv)), p.shininess);
        for (let c = 0; c < 3; c++) rgb[c] += s;
      }
    }
    return rgb.map((v) => Math.min(1, Math.max(0, v))) as V3;
  }
}

// ───────────────────────── faces ─────────────────────────

export interface Face3D {
  /** Projected contours (holes are contours of their own). */
  contours: Vec[][];
  /** The view-space depth of the face's centre (larger is nearer the viewer). */
  depth: number;
  /** RGB illumination, 0…1 per channel. */
  light: [number, number, number];
  /** The flat end of the solid this is (its front keeps the art's own paint). */
  end?: 'front' | 'back';
  /** A piece of a smooth height-field surface (faces of one shade are drawn as one shape). */
  surface?: boolean;
  /** Turned away from the viewer (kept only with Draw Hidden Faces). */
  away?: boolean;
  /** Sorted after every other face (a flat end covers whatever it overlaps). */
  last?: boolean;
}

export class SolidError extends Error {}

// ───────────────────────── polygons ─────────────────────────

/** The shoelace area: positive for a ring running counterclockwise in the usual x-right, y-up sense (its interior on the left of each edge). */
function area2(p: Vec[]): number {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j].x * p[i].y - p[i].x * p[j].y;
  return a / 2;
}

interface Ring { pts: Vec[]; /** The ring bounds filled area from outside (an outline) rather than from within (a hole). */ outer: boolean; /** +1 when its interior is on the left of its edges. */ left: number }

function pointInRing(p: Vec, r: Vec[]) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

const dedupe = (pts: Vec[]) => pts.filter((p, i) => { const q = pts[(i + pts.length - 1) % pts.length]; return Math.hypot(p.x - q.x, p.y - q.y) > 1e-9; });

/** The closed outlines of a path as rings, each marked an outline or a hole by how many others enclose it (even-odd). */
function shapeRings(d: PathData, tol: number): Ring[] {
  const flat = flattenPath(d, tol).filter((r) => r.closed || r.pts.length > 2).map((r) => dedupe(r.pts)).filter((p) => p.length >= 3 && Math.abs(area2(p)) > 1e-9);
  return flat.map((pts, i) => {
    const probe = pts[0];
    let depth = 0;
    flat.forEach((o, k) => { if (k !== i && pointInRing(probe, o)) depth++; });
    return { pts, outer: depth % 2 === 0, left: area2(pts) > 0 ? 1 : -1 };
  });
}

/**
 * The smooth shading normal of every edge of a ring: its own normal blended toward its neighbours' at each end, except
 * across creases (corners sharper than `crease`°), where the edge keeps its own (a flat wall stays flat).
 */
function smoothEdgeNormals(r: Ring, crease = 35): Vec[] {
  const en = edgeNormals(r), n = en.length, cos = Math.cos(rad(crease));
  const blend = (e: Vec, o: Vec): Vec => (e.x * o.x + e.y * o.y < cos ? e : { x: e.x + o.x, y: e.y + o.y });
  return en.map((e, i) => {
    const s = blend(e, en[(i + n - 1) % n]), t = blend(e, en[(i + 1) % n]), x = s.x + t.x, y = s.y + t.y, l = Math.hypot(x, y) || 1;
    return { x: x / l, y: y / l };
  });
}
/** The outward normal of each edge of a ring. */
function edgeNormals(r: Ring): Vec[] {
  const p = r.pts, n = p.length, s = r.outer ? -r.left : r.left;
  return p.map((a, i) => { const b = p[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1; return { x: (-dy / l) * s, y: (dx / l) * s }; });
}

/** The ring moved into the filled area by `w` (out of it when negative), corners mitered (and cut off when too sharp). */
function inset(r: Ring, w: number): Vec[] {
  if (w === 0) return r.pts;
  const n = r.pts.length, en = edgeNormals(r);
  return r.pts.map((p, i) => {
    const a = en[(i + n - 1) % n], b = en[i], k = Math.max(0.3, 1 + (a.x * b.x + a.y * b.y));
    return { x: p.x - ((a.x + b.x) / k) * w, y: p.y - ((a.y + b.y) / k) * w };
  });
}

// ───────────────────────── building ─────────────────────────

interface Builder {
  cam: Camera; faces: Face3D[]; closed: boolean; hidden: boolean;
}

/** Add a face of model-space contours (before the view rotation) with the outward unit normal `n` (model space). */
function addFace(b: Builder, contours: V3[][], n: V3, o: { end?: 'front' | 'back'; last?: boolean; smooth?: V3; surface?: boolean } = {}) {
  const total = contours.reduce((s, c) => s + c.length, 0);
  if (total < 3) return;
  if (b.faces.length > MAX_FACES) throw new SolidError('This shape is too complex for a 3D effect. Simplify it, or lower the depth, bevel or segment counts.');
  const cam = b.cam;
  const view = contours.map((c) => c.map((v) => cam.rotate(v)));
  let nv = unit(cam.rotate(n)), sv = o.smooth ? unit(cam.rotate(o.smooth)) : nv;
  if (dot(sv, nv) < 0) sv = [-sv[0], -sv[1], -sv[2]];
  const c0 = view[0];
  const centre: V3 = [c0.reduce((s, v) => s + v[0], 0) / c0.length, c0.reduce((s, v) => s + v[1], 0) / c0.length, c0.reduce((s, v) => s + v[2], 0) / c0.length];
  let away = false;
  if (cam.facing(centre, nv) < -1e-9) {
    // A closed solid hides the faces turned away (Draw Hidden Faces keeps them, behind); an open one shows their insides.
    if (b.closed) { if (!b.hidden) return; away = true; } else { nv = [-nv[0], -nv[1], -nv[2]]; sv = [-sv[0], -sv[1], -sv[2]]; }
  }
  b.faces.push({ contours: view.map((c) => c.map((v) => cam.project(v))), depth: centre[2], light: cam.illumination(sv, centre), end: o.end, surface: o.surface, away, last: !!o.last && !away });
}

/** A quad of the band between two rings at index `i` (model space), with its outward direction hint. */
function bandFace(b: Builder, a: V3[], c: V3[], i: number, hint: V3, smooth?: V3) {
  const n = a.length, j = (i + 1) % n;
  const q = [a[i], a[j], c[j], c[i]];
  let nn = unit(cross(sub(q[1], q[0]), sub(q[3], q[0])));
  const nn2 = unit(cross(sub(q[2], q[1]), sub(q[3], q[1])));
  nn = unit([nn[0] + nn2[0], nn[1] + nn2[1], nn[2] + nn2[2]]);
  if (dot(nn, hint) < 0) nn = [-nn[0], -nn[1], -nn[2]];
  addFace(b, [q], nn, { smooth });
}

const bevelAt = (shape: BevelShape, s0: number): [number, number] => {
  const s = Math.min(1, Math.max(0, s0)), q = (s * Math.PI) / 2;
  switch (shape) {
    case 'classic': return [s, s];
    case 'rounded': return [1 - Math.cos(q), Math.sin(q)];
    case 'cove': return [Math.sin(q), 1 - Math.cos(q)];
    case 'step': {
      if (s >= 1) return [1, 1];
      const k = s * 4, i = Math.floor(k), f = k - i;
      return i === 0 ? [0, f * 0.5] : i === 1 ? [f * 0.5, 0.5] : i === 2 ? [0.5, 0.5 + f * 0.5] : [0.5 + f * 0.5, 1];
    }
    case 'ogee': return [s, (1 - Math.cos(s * Math.PI)) / 2];
  }
};
const bevelSamples = (shape: BevelShape) => (shape === 'classic' ? [0, 1] : shape === 'step' ? [0, 0.25, 0.5, 0.75, 1] : Array.from({ length: 9 }, (_, i) => i / 8));

interface Step { inset: number; t: number; face: number }

/** The outline's steps from the front cap's edge to the back cap's edge (VectorCraft's `steps`). */
function extrudeSteps(o: Solid3DParams['extrude']): Step[] {
  const d = Math.max(o.depth, 1e-6), out: Step[] = [];
  const bevel = o.bevel && (o.bevel.width > 0 || o.bevel.height > 0) ? o.bevel : null;
  const sides = bevel?.bothSides ? 2 : 1;
  const height = bevel ? Math.min(bevel.height, o.depth / sides) : 0;
  const profile = (bv: Bevel3D) => {
    const pts: [number, number][] = [[0, 0]], n = Math.max(1, bv.repeat), run = (1 - bv.space) / n, gap = bv.repeat > 1 ? bv.space / (n - 1) : 0;
    for (let k = 0; k < n; k++) {
      const start = k * (run + gap);
      for (const s of bevelSamples(bv.shape).slice(1)) { const [x, y] = bevelAt(bv.shape, s); pts.push([start + x * run, (k + y) / n]); }
      if (bv.repeat > 1 && k + 1 < n) pts.push([start + run + gap, (k + 1) / n]);
    }
    pts[pts.length - 1][0] = 1;
    return pts;
  };
  const wall = bevel && !bevel.inside ? -bevel.width : 0;
  const refine = (pts: [number, number][]) => {
    if (o.twist === 0) return pts;
    const res: [number, number][] = [];
    pts.forEach((p, k) => {
      const q = pts[k - 1];
      if (q) {
        const turn = Math.abs(p[1] - q[1]) * (height / d) * Math.abs(o.twist), m = Math.min(64, Math.max(1, Math.ceil(turn / 6)));
        for (let j = 1; j < m; j++) { const s = j / m; res.push([q[0] + (p[0] - q[0]) * s, q[1] + (p[1] - q[1]) * s]); }
      }
      res.push(p);
    });
    return res;
  };
  if (bevel) for (const [x, y] of refine(profile(bevel))) out.push({ inset: bevel.inside ? bevel.width * (1 - x) : -bevel.width * x, t: (y * height) / d, face: 1 });
  else out.push({ inset: 0, t: 0, face: 1 });
  const slices = o.twist !== 0 ? Math.min(64, Math.max(8, Math.ceil(Math.abs(o.twist) / 6))) : 1;
  const backHeight = bevel?.bothSides ? height : 0, t0 = height / d, t1 = 1 - backHeight / d;
  for (let k = 0; k <= slices; k++) out.push({ inset: wall, t: t0 + ((t1 - t0) * k) / slices, face: 0 });
  if (bevel?.bothSides) for (const [x, y] of refine(profile(bevel)).reverse()) out.push({ inset: bevel.inside ? bevel.width * (1 - x) : -bevel.width * x, t: 1 - (y * height) / d, face: -1 });
  return out.filter((s, i) => i === 0 || Math.abs(s.inset - out[i - 1].inset) > 1e-9 || Math.abs(s.t - out[i - 1].t) > 1e-12);
}

/** Twist and taper at depth fraction `t` (0 front, 1 back), about the centre. */
function turnAt(centre: Vec, twist: number, taper: number, t: number) {
  const s = Math.sin(rad(twist * t)), c = Math.cos(rad(twist * t)), k = 1 + (taper - 1) * t;
  return (p: Vec): Vec => { const x = (p.x - centre.x) * k, y = (p.y - centre.y) * k; return { x: centre.x + x * c - y * s, y: centre.y + x * s + y * c }; };
}

const rectOf = (d: PathData): Rect => { const r = pathBounds(d); return r ?? { x: 0, y: 0, w: 0, h: 0 }; };

function finish(b: Builder): Face3D[] {
  // Back to front: a flat end turned toward the viewer covers whatever it overlaps (drawn last); the faces turned
  // away (Draw Hidden Faces) go behind everything.
  const rank = (f: Face3D) => (f.away ? 0 : f.last ? 2 : 1);
  return b.faces.sort((p, q) => rank(p) - rank(q) || p.depth - q.depth);
}

/** The flat shape turned in 3D about the centre of `bounds` (Rotate). */
function plane(rings: Ring[], b: Builder, bounds: Rect) {
  const o = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  const model = rings.map((r) => r.pts.map((p): V3 => [p.x - o.x, p.y - o.y, 0]));
  b.closed = false;
  addFace(b, model, [0, 0, 1], { end: 'front', last: true });
}

function extrude(rings: Ring[], b: Builder, bounds: Rect, ex: Solid3DParams['extrude']) {
  const o = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  if (ex.depth <= 0) { plane(rings, b, bounds); return; }
  const steps = extrudeSteps(ex), z = (t: number) => ex.depth / 2 - ex.depth * t;
  b.closed = ex.cap; b.hidden = ex.hidden;
  const placed = (ring: Ring, s: Step): V3[] => {
    const turn = turnAt(o, ex.twist, ex.taper, s.t);
    return inset(ring, s.inset).map((p) => { const q = turn(p); return [q.x - o.x, q.y - o.y, z(s.t)] as V3; });
  };
  for (const ring of rings) {
    const levels = steps.map((s) => placed(ring, s)), es = smoothEdgeNormals(ring), en = edgeNormals(ring), n = ring.pts.length;
    for (let k = 0; k + 1 < levels.length; k++) {
      const s1 = steps[k + 1], s0 = steps[k];
      const face = s1.face < 0 ? -1 : s0.face > 0 && s1.face > 0 ? 1 : 0;
      for (let i = 0; i < n; i++) {
        const a = en[i];
        const sm: V3 = [es[i].x, es[i].y, 0];
        // The shaded normal is smoothed round curved outlines; only the walls (a bevel keeps its planar lighting).
        bandFace(b, levels[k], levels[k + 1], i, [a.x, a.y, face], face === 0 && (sm[0] !== 0 || sm[1] !== 0) ? [sm[0], sm[1], 0] : undefined);
      }
    }
  }
  if (ex.cap) {
    const caps: [Step, number, 'front' | 'back'][] = [[steps[0], 1, 'front'], [steps[steps.length - 1], -1, 'back']];
    for (const [s, nz, end] of caps) addFace(b, rings.map((r) => placed(r, s)), [0, 0, nz], { end, last: true });
  }
}

// ───────────────────────── revolve ─────────────────────────

function revolve(d: PathData, b: Builder, bounds: Rect, rv: Solid3DParams['revolve'], tol: number) {
  const axisX = rv.edge === 'left' ? bounds.x - rv.offset : bounds.x + bounds.w + rv.offset, cy = bounds.y + bounds.h / 2;
  const profiles = flattenPath(d, tol).map((r) => ({ pts: dedupe(r.pts), closed: r.closed })).filter((r) => r.pts.length >= 2);
  const steps = Math.max(1, Math.ceil((rv.segments * rv.angle) / 360)), full = rv.angle >= 360 - 1e-9;
  const closedSolid = profiles.length > 0 && profiles.every((p) => p.closed);
  b.closed = closedSolid; b.hidden = false;
  const theta = (k: number) => rad((rv.angle * k) / steps);
  const onAxis = (v: V3) => Math.abs(v[0]) < 1e-9 && Math.abs(v[2]) < 1e-9;
  const at = (p: Vec, k: number): V3 => { const r = p.x - axisX; return [r * Math.cos(theta(k)), p.y - cy, r * Math.sin(theta(k))]; };
  // The side of each profile segment that points out of the swept solid (closed) or any side (open).
  for (const pr of profiles) {
    const pts = pr.pts, n = pts.length, segs = pr.closed ? n : n - 1;
    const outSign = pr.closed ? (area2(pts) > 0 ? -1 : 1) : 1;
    const normal = (i: number): Vec => { const a = pts[i], c = pts[(i + 1) % n], dx = c.x - a.x, dy = c.y - a.y, l = Math.hypot(dx, dy) || 1; return { x: (-dy / l) * outSign, y: (dx / l) * outSign }; };
    // Each segment's smooth normal: blended toward its neighbours' except across creases (a flat disc stays flat).
    const crease = Math.cos(rad(35));
    const smoothOf = (i: number): Vec => {
      const e = normal(i), blend = (o: Vec): Vec => (e.x * o.x + e.y * o.y < crease ? e : { x: e.x + o.x, y: e.y + o.y });
      const prev = pr.closed || i > 0 ? blend(normal((i + n - 1) % n)) : e, next = pr.closed || i < segs - 1 ? blend(normal((i + 1) % n)) : e;
      const x = prev.x + next.x, y = prev.y + next.y, l = Math.hypot(x, y) || 1;
      return { x: x / l, y: y / l };
    };
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % n, e = normal(i), { x: mx, y: my } = smoothOf(i);
      // A segment on the axis sweeps no area.
      if (Math.abs(pts[i].x - axisX) < 1e-9 && Math.abs(pts[j].x - axisX) < 1e-9) continue;
      for (let k = 0; k < steps; k++) {
        const th = (theta(k) + theta(k + 1)) / 2, q = [at(pts[i], k), at(pts[j], k), at(pts[j], k + 1), at(pts[i], k + 1)];
        const hint: V3 = [e.x * Math.cos(th), e.y, e.x * Math.sin(th)], sm: V3 = [mx * Math.cos(th), my, mx * Math.sin(th)];
        const nn = unit(cross(sub(q[1], q[0]), sub(q[3], q[0])));
        const nz = dot(nn, hint) < 0 ? ([-nn[0], -nn[1], -nn[2]] as V3) : nn;
        const degenerate = Math.abs(nz[0]) + Math.abs(nz[1]) + Math.abs(nz[2]) < 1e-9;
        // A segment touching the axis makes a triangle: its normal comes from the other corners.
        const face = degenerate ? unit(cross(sub(q[2], q[0]), sub(q[3], q[1]))) : nz;
        addFace(b, [onAxis(q[0]) ? [q[0], q[1], q[2]] : onAxis(q[1]) ? [q[0], q[1], q[3]] : q], dot(face, hint) < 0 ? [-face[0], -face[1], -face[2]] : face, { smooth: Math.hypot(sm[0], sm[1], sm[2]) > 1e-9 ? sm : hint });
      }
    }
    // Close the circular ends of an open profile (sectors on a partial sweep): a flat disc between the end and the axis.
    if (rv.capEnds && !pr.closed) {
      for (const [p, nrm] of [[pts[0], -1], [pts[n - 1], 1]] as [Vec, number][]) {
        if (Math.abs(p.x - axisX) < 1e-9) continue;
        const ring: V3[] = Array.from({ length: steps + 1 }, (_, k) => at(p, k));
        const fan = full ? ring.slice(0, -1) : [[0, p.y - cy, 0] as V3, ...ring];
        void nrm;
        addFace(b, [fan], [0, p.y > cy ? 1 : -1, 0] as V3);
      }
    }
  }
  if (!full && closedSolid) {
    // A partial sweep of a closed profile: its two cut sides are flat faces of the profile's own area.
    for (const [k, nrm] of [[0, -1], [steps, 1]] as [number, number][]) {
      const model = profiles.map((pr) => pr.pts.map((p) => at(p, k)));
      const tn: V3 = [-Math.sin(theta(k)) * nrm, 0, Math.cos(theta(k)) * nrm];
      addFace(b, model, tn, { last: true });
    }
  }
}

// ───────────────────────── inflate ─────────────────────────

/** Ear-clip triangulation of rings with holes (outlines and their holes bridged). Returns triangles of points. */
function triangulate(rings: Ring[]): [Vec, Vec, Vec][] {
  const out: [Vec, Vec, Vec][] = [];
  const outlines = rings.filter((r) => r.outer), holes = rings.filter((r) => !r.outer);
  for (const o of outlines) {
    let poly = o.pts.slice();
    if (area2(poly) < 0) poly.reverse();
    const mine = holes.filter((h) => pointInRing(h.pts[0], o.pts)).map((h) => { const p = h.pts.slice(); if (area2(p) > 0) p.reverse(); return p; });
    mine.sort((a, c) => Math.max(...c.map((p) => p.x)) - Math.max(...a.map((p) => p.x)));
    const segCross = (a: Vec, b: Vec, c: Vec, e: Vec) => {
      const d1 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x), d2 = (b.x - a.x) * (e.y - a.y) - (b.y - a.y) * (e.x - a.x);
      const d3 = (e.x - c.x) * (a.y - c.y) - (e.y - c.y) * (a.x - c.x), d4 = (e.x - c.x) * (b.y - c.y) - (e.y - c.y) * (b.x - c.x);
      return d1 * d2 < -1e-12 && d3 * d4 < -1e-12;
    };
    for (let h = 0; h < mine.length; h++) {
      const hole = mine[h];
      let mi = 0;
      hole.forEach((p, i) => { if (p.x > hole[mi].x) mi = i; });
      const m = hole[mi], rest = mine.slice(h + 1);
      const order = poly.map((p, i) => [Math.hypot(p.x - m.x, p.y - m.y), i] as [number, number]).sort((a, c) => a[0] - c[0]);
      let pick = order[0][1];
      for (const [, i] of order) {
        const v = poly[i];
        let ok = true;
        const edges: [Vec, Vec][] = [];
        for (let k = 0; k < poly.length; k++) edges.push([poly[k], poly[(k + 1) % poly.length]]);
        for (const r of [hole, ...rest]) for (let k = 0; k < r.length; k++) edges.push([r[k], r[(k + 1) % r.length]]);
        for (const [a, c] of edges) if (segCross(m, v, a, c)) { ok = false; break; }
        if (ok) { pick = i; break; }
      }
      const spliced = [...poly.slice(0, pick + 1), ...hole.slice(mi), ...hole.slice(0, mi + 1), poly[pick], ...poly.slice(pick + 1)];
      poly = spliced;
    }
    // Ear clipping (counterclockwise in the shoelace sense).
    const idx = poly.map((_, i) => i), cr = (a: Vec, b: Vec, c: Vec) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const inTri = (p: Vec, a: Vec, b: Vec, c: Vec) => cr(a, b, p) >= -1e-12 && cr(b, c, p) >= -1e-12 && cr(c, a, p) >= -1e-12;
    let guard = idx.length * idx.length + 10;
    while (idx.length > 3 && guard-- > 0) {
      let cut = false;
      for (let i = 0; i < idx.length; i++) {
        const a = poly[idx[(i + idx.length - 1) % idx.length]], b = poly[idx[i]], c = poly[idx[(i + 1) % idx.length]];
        if (cr(a, b, c) <= 1e-12) continue;
        let ear = true;
        for (const k of idx) { const p = poly[k]; if (p === a || p === b || p === c) continue; if ((p.x === a.x && p.y === a.y) || (p.x === b.x && p.y === b.y) || (p.x === c.x && p.y === c.y)) continue; if (inTri(p, a, b, c)) { ear = false; break; } }
        if (!ear) continue;
        out.push([a, b, c]); idx.splice(i, 1); cut = true; break;
      }
      if (!cut) { // a degenerate sliver: drop the flattest vertex
        let best = 0, bv = Infinity;
        idx.forEach((_, i) => { const v = Math.abs(cr(poly[idx[(i + idx.length - 1) % idx.length]], poly[idx[i]], poly[idx[(i + 1) % idx.length]])); if (v < bv) { bv = v; best = i; } });
        idx.splice(best, 1);
      }
    }
    if (idx.length === 3) out.push([poly[idx[0]], poly[idx[1]], poly[idx[2]]]);
  }
  return out;
}

/** Cells of the membrane's grid. */
const CELLS = 48;

function inflate(rings: Ring[], b: Builder, bounds: Rect, inf: Solid3DParams['inflate']) {
  const o = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  const size = Math.max(bounds.w, bounds.h), cell = size / CELLS;
  if (!(cell > 1e-9)) return;
  const nx = Math.max(1, Math.min(CELLS + 1, Math.ceil(bounds.w / cell))), ny = Math.max(1, Math.min(CELLS + 1, Math.ceil(bounds.h / cell))), W = nx + 1, H = ny + 1;
  const inside = (x: number, y: number) => { let c = 0; for (const r of rings) if (pointInRing({ x, y }, r.pts)) c++; return c % 2 === 1; };
  // The membrane: ∇²u = −1 inside, 0 on the outline (a circle of radius r puffs into a half sphere at 50 %).
  const u = new Float64Array(W * H), live = new Uint8Array(W * H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) live[j * W + i] = inside(bounds.x + i * cell, bounds.y + j * cell) ? 1 : 0;
  const w = 1.85;
  for (let it = 0; it < 900; it++) {
    let change = 0;
    for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
      const k = j * W + i;
      if (!live[k]) continue;
      const g = (u[k - 1] + u[k + 1] + u[k - W] + u[k + W] + cell * cell) / 4, nv = u[k] + w * (g - u[k]);
      change = Math.max(change, Math.abs(nv - u[k]));
      u[k] = nv;
    }
    if (change < 1e-6 * cell * cell) break;
  }
  let peak = 0;
  for (let k = 0; k < u.length; k++) peak = Math.max(peak, u[k]);
  const edges: [Vec, Vec][] = [];
  for (const r of rings) r.pts.forEach((p, i) => edges.push([p, r.pts[(i + 1) % r.pts.length]]));
  const edgeDist = (p: Vec) => {
    let best = Infinity;
    for (const [a, c] of edges) { const dx = c.x - a.x, dy = c.y - a.y, l2 = dx * dx + dy * dy, t = l2 < 1e-18 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)); best = Math.min(best, Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t)); }
    return best;
  };
  const scale = (2 * inf.volume) / 50;
  const heightAt = (p: Vec) => {
    const gx = (p.x - bounds.x) / cell, gy = (p.y - bounds.y) / cell, i = Math.min(W - 2, Math.max(0, Math.floor(gx))), j = Math.min(H - 2, Math.max(0, Math.floor(gy))), fx = gx - i, fy = gy - j;
    const v = u[j * W + i] * (1 - fx) * (1 - fy) + u[j * W + i + 1] * fx * (1 - fy) + u[(j + 1) * W + i] * (1 - fx) * fy + u[(j + 1) * W + i + 1] * fx * fy;
    // The grid's outline is stepped: the rim is brought down to the outline's own edge.
    return Math.sqrt(Math.max(0, v)) * scale * Math.min(1, edgeDist(p) / (0.9 * cell));
  };
  // The surface: the shape's triangles, cut until they are no bigger than a grid cell.
  let tris = triangulate(rings);
  const L = cell * 1.1;
  for (let pass = 0; pass < 5; pass++) {
    const mid = (a: Vec, c: Vec): Vec => ({ x: (a.x + c.x) / 2, y: (a.y + c.y) / 2 });
    const next: [Vec, Vec, Vec][] = [];
    let split = false;
    for (const [p, q, r] of tris) {
      if (Math.max(Math.hypot(p.x - q.x, p.y - q.y), Math.hypot(q.x - r.x, q.y - r.y), Math.hypot(r.x - p.x, r.y - p.y)) > L && next.length < MAX_FACES / 5) {
        const pq = mid(p, q), qr = mid(q, r), rp = mid(r, p);
        next.push([p, pq, rp], [pq, q, qr], [rp, qr, r], [pq, qr, rp]); split = true;
      } else next.push([p, q, r]);
    }
    tris = next;
    if (!split) break;
  }
  const hCache = new Map<string, number>();
  const hv = (p: Vec) => { const k = `${p.x.toFixed(4)},${p.y.toFixed(4)}`; let h = hCache.get(k); if (h === undefined) { h = heightAt(p); hCache.set(k, h); } return h; };
  const zFront = inf.depth / 2, zBack = -inf.depth / 2;
  const pos = (p: Vec, h: number, flip: boolean): V3 => [p.x - o.x, p.y - o.y, flip ? zBack - h : zFront + h];
  const closed = inf.cap || inf.bothSides;
  b.closed = closed; b.hidden = false;
  // Vertex normals from the surface's own slope (smooth shading).
  const normalOf = (p: Vec, flip: boolean): V3 => {
    const e = cell * 0.5, hx = (hv({ x: p.x + e, y: p.y }) - hv({ x: p.x - e, y: p.y })) / (2 * e), hy = (hv({ x: p.x, y: p.y + e }) - hv({ x: p.x, y: p.y - e })) / (2 * e);
    return unit([-hx, -hy, flip ? -1 : 1]);
  };
  for (const flip of inf.bothSides ? [false, true] : [false]) {
    for (const [p, q, r] of tris) {
      const a = pos(p, hv(p), flip), c = pos(q, hv(q), flip), e = pos(r, hv(r), flip);
      let n = unit(cross(sub(c, a), sub(e, a)));
      const hint = unit([0, 0, flip ? -1 : 1]);
      if (dot(n, hint) < 0) n = [-n[0], -n[1], -n[2]];
      const sm = normalOf({ x: (p.x + q.x + r.x) / 3, y: (p.y + q.y + r.y) / 3 }, flip);
      addFace(b, [[a, c, e]], n, { smooth: sm, surface: true });
    }
  }
  // The sides and a flat back.
  if (inf.depth > 0 || (!inf.bothSides && inf.cap)) {
    const slices = inf.twist !== 0 || inf.taper !== 1 ? Math.min(64, Math.max(8, Math.ceil(Math.abs(inf.twist) / 6))) : 1;
    const ringAt = (r: Ring, t: number): V3[] => { const turn = turnAt(o, inf.twist, inf.taper, t); return r.pts.map((p) => { const q = inf.bothSides ? p : turn(p); return [q.x - o.x, q.y - o.y, zFront - inf.depth * t] as V3; }); };
    if (inf.depth > 0) {
      for (const r of rings) {
        const es = smoothEdgeNormals(r), en = edgeNormals(r), n = r.pts.length;
        for (let s = 0; s < slices; s++) {
          const a = ringAt(r, s / slices), c = ringAt(r, (s + 1) / slices);
          for (let i = 0; i < n; i++) { bandFace(b, a, c, i, [en[i].x, en[i].y, 0], [es[i].x, es[i].y, 0]); }
        }
      }
    }
    if (inf.cap && !inf.bothSides) addFace(b, rings.map((r) => ringAt(r, 1)), [0, 0, -1], { end: 'back', last: true });
  }
}

// ───────────────────────── entry point ─────────────────────────

/**
 * The faces of a shape's 3D solid, drawn order first to last. `d` is the shape's path in its own coordinates and the
 * faces are in the same ones. Throws a SolidError for a shape too complex for the limits.
 */
export function buildSolid(d: PathData, params: Solid3DParams): Face3D[] {
  const p = sanitizeSolid3D(params), bounds = rectOf(d);
  if (!(bounds.w > 0 || bounds.h > 0)) return [];
  const size = Math.max(bounds.w, bounds.h, 1), tol = Math.max(0.1, size / 1500);
  const origin = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
  const depth = p.kind === 'extrude' ? p.extrude.depth : p.kind === 'inflate' ? p.inflate.depth + p.inflate.volume * size / 100 : 0;
  const half = Math.max(bounds.w / 2, bounds.h / 2, depth / 2, 1);
  if (p.kind === 'revolve') {
    const axisX = p.revolve.edge === 'left' ? bounds.x - p.revolve.offset : bounds.x + bounds.w + p.revolve.offset;
    const radius = Math.max(Math.abs(bounds.x - axisX), Math.abs(bounds.x + bounds.w - axisX));
    const cam = new Camera(p, { x: axisX, y: origin.y }, Math.max(radius, bounds.h, 1));
    const b: Builder = { cam, faces: [], closed: false, hidden: false };
    revolve(d, b, bounds, p.revolve, tol);
    return finish(b);
  }
  const cam = new Camera(p, origin, half);
  const b: Builder = { cam, faces: [], closed: false, hidden: false };
  const rings = shapeRings(d, p.kind === 'inflate' ? Math.max(tol, size / 400) : tol);
  if (!rings.length) return [];
  if (p.kind === 'plane') plane(rings, b, bounds);
  else if (p.kind === 'extrude') extrude(rings, b, bounds, p.extrude);
  else inflate(rings, b, bounds, p.inflate);
  return finish(b);
}
