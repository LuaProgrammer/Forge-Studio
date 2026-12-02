// Effect › 3D and Materials as live objects. A 3D solid is a group: it keeps the art it was made from and its 3D
// settings (`group.solid3d`), and its children are the shaded faces, rebuilt whenever a setting changes. Release 3D
// keeps the faces as plain shapes; Remove 3D puts the original art back.
import type { Store } from './model/store';
import { createNode, defaultStyle, none, solid, uid } from './model/factory';
import type { Anchor, GroupNode, Paint, PathData, PathNode, Style, VNode } from './model/types';
import { nodeGeometry } from './geometry/compute';
import { textOutlines } from './geometry/textoutline';
import { buildSolid, defaultSolid3D, SolidError, type Face3D, type Solid3DKind, type Solid3DParams } from './geometry/solid3d';
import { hexToRgb, paintColor, rgbToHex } from './renderer/paint';
import { indexInParent, topLevelSelection } from './commands';

/** The art a solid was made from, in its own coordinates. */
export interface Solid3DSource {
  d: PathData;
  rule: 'nonzero' | 'evenodd';
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  /** The original node's own kind and name, for Remove 3D. */
  name: string;
  /** The node the art came from, to put back as it was. */
  node: VNode;
}
export interface Solid3DState { p: Solid3DParams; src: Solid3DSource }

const SHAPES = new Set(['path', 'rect', 'ellipse', 'star', 'offset', 'boolean', 'text']);

/** The outline a node can have a 3D solid made from, in its own coordinates. */
export function solidGeometry(store: Store, id: string): PathData | null {
  const n = store.get(id);
  if (!n || !SHAPES.has(n.type)) return null;
  const d = n.type === 'text' ? textOutlines(n) : nodeGeometry(store, id);
  return d && d.some((sp) => sp.nodes.length > 1) ? d : null;
}

const anchor = (x: number, y: number): Anchor => ({ x, y, ix: x, iy: y, ox: x, oy: y });

const signed = (c: { x: number; y: number }[]) => c.reduce((s, p, i) => { const q = c[(i + 1) % c.length]; return s + p.x * q.y - q.x * p.y; }, 0);

/** The face shaded for one colour: each channel of the art's colour times the light it gets (highlights go toward white). */
function shaded(base: string, light: [number, number, number], quant = 64): string {
  const [r, g, b] = hexToRgb(base);
  const f = (c: number, l: number) => Math.round(Math.min(255, c * l) * (quant / 255)) * (255 / quant);
  return rgbToHex(f(r, light[0]), f(g, light[1]), f(b, light[2]));
}

interface Piece { name: string; contours: { x: number; y: number }[][]; fill: Paint; stroke: Paint; strokeWidth: number; rule: 'nonzero' | 'evenodd'; merge: boolean }

/** The faces as pieces to draw: runs of side faces of the same shade are one compound shape (far fewer objects). */
function pieces(faces: Face3D[], src: Solid3DSource, p: Solid3DParams): Piece[] {
  const filled = src.fill.type !== 'none';
  const base = paintColor(filled ? src.fill : src.stroke);
  const out: Piece[] = [];
  const bySurface = new Map<string, Piece>();
  for (const f of faces) {
    // The front keeps the art itself (its own paint and stroke) when it is not a plain colour (gradients, patterns).
    const ownFront = f.end === 'front' && (src.fill.type !== 'solid' || !p.shade);
    const color = shaded(base, f.light);
    if (f.end === 'front' || f.end === 'back') {
      out.push({ name: f.end === 'front' ? 'Front' : 'Back', contours: f.contours, rule: src.rule, merge: false,
        fill: ownFront ? src.fill : filled ? solid(color) : none(), stroke: f.end === 'front' ? src.stroke : none(), strokeWidth: f.end === 'front' ? src.strokeWidth : 0 });
      continue;
    }
    const fill = solid(color);
    if (f.surface) {
      // A height-field surface does not fold over itself: all of one shade is one compound shape.
      const same = bySurface.get(color), contours = f.contours.map((c) => (signed(c) < 0 ? c.slice().reverse() : c));
      if (same) same.contours.push(...contours);
      else { const pc: Piece = { name: 'Surface', contours, fill, stroke: solid(color), strokeWidth: 0.5, rule: 'nonzero', merge: false }; bySurface.set(color, pc); out.push(pc); }
      continue;
    }
    const prev = out[out.length - 1];
    // Same winding for every contour of a merged run, so overlaps are one shape under the non-zero rule.
    const contours = f.contours.map((c) => (signed(c) < 0 ? c.slice().reverse() : c));
    if (prev?.merge && prev.fill.type === 'solid' && prev.fill.color === color) prev.contours.push(...contours);
    else out.push({ name: 'Side', contours, fill, stroke: solid(color), strokeWidth: 0.5, rule: 'nonzero', merge: true });
  }
  return out;
}

function nodeOf(pc: Piece): PathNode {
  const d: PathData = pc.contours.filter((c) => c.length >= 3).map((c) => ({ closed: true, nodes: c.map((q) => anchor(q.x, q.y)) }));
  const style: Style = defaultStyle({ fill: pc.fill, stroke: pc.stroke, strokeWidth: pc.strokeWidth, fillRule: pc.rule, lineJoin: 'round' });
  const n = createNode({ type: 'path', name: pc.name, d, style });
  n.generated = 'solid3d';
  return n;
}

/** Compute the faces for a state: the pieces or an error message (too complex a shape). */
export function solidPieces(st: Solid3DState): { pieces: Piece[] } | { error: string } {
  try { return { pieces: pieces(buildSolid(st.src.d, st.p), st.src, st.p) }; } catch (e) { if (e instanceof SolidError) return { error: e.message }; throw e; }
}

/** Rebuild a solid's faces from its settings. Returns an error message when the shape is too complex (faces kept as they were). */
export function rebuildSolid3D(store: Store, id: string): string | null {
  const g = store.get<GroupNode>(id);
  if (!g || g.type !== 'group' || !g.solid3d) return null;
  const r = solidPieces(g.solid3d);
  if ('error' in r) return r.error;
  for (const c of [...g.children]) store.remove(c);
  for (const pc of r.pieces) store.insert(nodeOf(pc), id);
  store.changed(id);
  return null;
}

/** Change a solid's settings and redraw it (silent: the caller commits when the change is final). */
export function updateSolid3D(store: Store, id: string, change: (p: Solid3DParams) => void): string | null {
  const g = store.get<GroupNode>(id);
  if (!g?.solid3d) return null;
  const p: Solid3DParams = JSON.parse(JSON.stringify(g.solid3d.p));
  change(p);
  const prev = g.solid3d;
  store.update<GroupNode>(id, { solid3d: { ...prev, p } } as Partial<GroupNode>, true);
  const err = rebuildSolid3D(store, id);
  if (err) store.update<GroupNode>(id, { solid3d: prev } as Partial<GroupNode>, true);
  return err;
}

/** The solid the object is part of: itself, or the 3D group its face belongs to. */
export function solidOf(store: Store, id: string): string | null {
  let cur: string | null = id;
  while (cur) { const n: VNode | undefined = store.get(cur); if (!n) return null; if (n.type === 'group' && n.solid3d) return n.id; cur = n.parent; }
  return null;
}

/** Make a 3D solid of an object (the art goes into the solid; the object is replaced by it). Returns the solid's id. */
export function makeSolid3D(store: Store, id: string, kind: Solid3DKind, p: Solid3DParams = defaultSolid3D(kind)): { id: string } | { error: string } {
  const n: VNode | undefined = store.get(id), d = solidGeometry(store, id);
  if (!n || !d) return { error: 'Select a shape or text to give it a 3D effect' };
  const g = createNode({ type: 'group', name: `3D ${{ plane: 'Rotate', extrude: 'Extrude', revolve: 'Revolve', inflate: 'Inflate' }[kind]}: ${n.name}` });
  g.solid3d = {
    p: { ...p, kind },
    src: { d: JSON.parse(JSON.stringify(d)), rule: n.style.fillRule === 'evenodd' ? 'evenodd' : 'nonzero', fill: JSON.parse(JSON.stringify(n.style.fill)), stroke: JSON.parse(JSON.stringify(n.style.stroke)), strokeWidth: n.style.strokeWidth, name: n.name, node: JSON.parse(JSON.stringify(n)) },
  };
  g.transform = { ...n.transform };
  g.style = { ...g.style, opacity: n.style.opacity, blendMode: n.style.blendMode };
  const parent = n.parent, at = indexInParent(store, id);
  store.insert(g, parent, at + 1);
  const err = rebuildSolid3D(store, g.id);
  if (err) { store.remove(g.id); return { error: err }; }
  store.remove(id);
  return { id: g.id };
}

/** Release 3D: the faces stay as plain shapes. */
export function releaseSolid3D(store: Store, id: string) {
  const g = store.get<GroupNode>(id);
  if (!g?.solid3d) return;
  store.update<GroupNode>(id, { solid3d: undefined } as Partial<GroupNode>, true);
  for (const c of g.children) store.update(c, { generated: undefined } as Partial<VNode>, true);
  store.changed(id);
}

/** Remove 3D: the original art back in its place. */
export function removeSolid3D(store: Store, id: string): string | null {
  const g = store.get<GroupNode>(id);
  if (!g?.solid3d) return null;
  const src = g.solid3d.src.node, parent = g.parent, at = indexInParent(store, id);
  const back = JSON.parse(JSON.stringify(src)) as VNode;
  back.id = uid();
  back.parent = null;
  back.transform = { ...g.transform };
  store.insert(back, parent, at + 1);
  store.remove(id);
  return back.id;
}

/** The solids of the selection: a solid, or any of its faces. */
export function selectedSolids(store: Store): string[] {
  const out = new Set<string>();
  for (const id of topLevelSelection(store)) { const s = solidOf(store, id); if (s) out.add(s); }
  return [...out];
}
