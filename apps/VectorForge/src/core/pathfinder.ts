import { apply, invert, multiply, type Mat, type Vec } from '@forge/drawing/math/matrix';
import type { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { PathData, PathNode, Style, VNode } from '@forge/drawing/model/types';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import { nodeGeometry, regionOf } from '@forge/drawing/geometry/compute';
import { worldCurves, type CurveSource } from '@forge/drawing/geometry/curve-keep';
import { clonePath, flattenPath, transformPath } from '@forge/drawing/geometry/path';
import { fitRing } from '@forge/drawing/geometry/fit';
import { strokePath } from './geometry/stroke-curves';
import { fillLayers, strokeLayers } from '@forge/drawing/renderer/paint';
import { fxChangesGeometry, fxGeometry, type PaintFx } from '@forge/drawing/paint/paintfx';
import { applyLiveCorners } from '@forge/drawing/geometry/corners';
import { bakeNode, booleanBlocked, byPaintOrder, centerPivot, indexInParent, normalizePathOrigin, ringsToFittedPath, topLevelSelection } from '@forge/drawing/commands';
import { splitComponents } from './tools/shape-builder';

/** Filled region of a node in world space. */
export const worldRegion = (s: Store, id: string): RingSet => regionOf(s, id, s.parentWorld(id));

/**
 * Create a path from world-space rings at a given place in the tree. With `src` (the operands' world curves) the
 * pieces keep the operands' own curves; without it curves are fitted to the rings.
 */
export function pathFromWorld(s: Store, rings: RingSet, parent: string | null, index: number, style: Style, name = 'Path', src?: CurveSource | null): string | null {
  if (!rings.length) return null;
  const toLocal = invert(s.worldMatrix(parent));
  const d = src ? transformPath(ringsToFittedPath(rings, src), toLocal) : ringsToFittedPath(rings.map((r) => r.map((p) => apply(toLocal, p))));
  const node = createNode({ type: 'path', name, d, style: JSON.parse(JSON.stringify(style)) });
  node.style.fillRule = 'evenodd';
  s.insert(node, parent, index);
  normalizePathOrigin(s, node.id);
  return node.id;
}

/** Like pathFromWorld, for a path whose curves are already made. */
function curvesFromWorld(s: Store, world: PathData, parent: string | null, index: number, style: Style, name: string): string | null {
  if (!world.length) return null;
  const node = createNode({ type: 'path', name, d: transformPath(world, invert(s.worldMatrix(parent))), style: JSON.parse(JSON.stringify(style)) });
  node.style.fillRule = 'evenodd';
  s.insert(node, parent, index);
  normalizePathOrigin(s, node.id);
  return node.id;
}

const area = (rs: RingSet) => {
  let a = 0;
  for (const r of rs) for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y);
  return Math.abs(a / 2);
};

/** Pathfinder operations (Illustrator Pathfinder panel). All are destructive like in Illustrator. */
export type PathfinderOp = 'divide' | 'trim' | 'merge' | 'crop' | 'minusBack' | 'outline';

export function pathfinder(s: Store, op: PathfinderOp): boolean {
  const ids = byPaintOrder(s, topLevelSelection(s)).filter((id) => { const t = s.get(id)?.type; return t !== 'text' && t !== 'image' && t !== 'layer'; });
  if (ids.length < (op === 'outline' ? 1 : 2)) { s.emit('status', 'Select two or more shapes'); return false; }
  const why = booleanBlocked(s, topLevelSelection(s));
  if (why) { s.emit('status', why); s.emit('notice', why); return false; }
  const e = engine();
  const top = ids[ids.length - 1];
  const parent = s.get(top)!.parent;
  let index = indexInParent(s, top) + 1;
  const regions = ids.map((id) => worldRegion(s, id));
  const styles = ids.map((id) => s.get(id)!.style);
  const out: string[] = [];
  // Outline makes new edges (a band round each shape); the other operations only cut the shapes' own curves.
  const src = op === 'outline' ? null : worldCurves(s, ids);
  const emit = (rings: RingSet, style: Style, split = true) => {
    const parts = split ? splitComponents(rings) : [rings];
    for (const p of parts) if (area(p) > 0.01) { const id = pathFromWorld(s, p, parent, index++, style, 'Path', src); if (id) out.push(id); }
  };
  const noStroke = (st: Style): Style => ({ ...st, stroke: { type: 'none' } });

  switch (op) {
    case 'divide': {
      // Every overlap becomes its own piece, colored by the topmost shape covering it.
      let frags: { rings: RingSet; top: number }[] = [];
      let all: RingSet = [];
      regions.forEach((S, si) => {
        const next: typeof frags = [];
        for (const f of frags) {
          const inter = e.boolean('intersect', f.rings, 1, S, 1), diff = e.boolean('subtract', f.rings, 1, S, 1);
          if (inter.length) next.push({ rings: inter, top: si });
          if (diff.length) next.push({ rings: diff, top: f.top });
        }
        const rest = e.boolean('subtract', S, 1, all, 1);
        if (rest.length) next.push({ rings: rest, top: si });
        all = e.boolean('union', all, 1, S, 1);
        frags = next;
      });
      for (const f of frags) emit(f.rings, noStroke(styles[f.top]));
      break;
    }
    case 'trim': case 'merge': {
      // Remove the hidden part of every object; Merge also unites touching pieces of the same fill.
      const visible = regions.map((r, i) => {
        let above: RingSet = [];
        for (let j = i + 1; j < regions.length; j++) above = e.boolean('union', above, 1, regions[j], 1);
        return e.boolean('subtract', r, 1, above, 1);
      });
      if (op === 'merge') {
        const groups = new Map<string, RingSet>();
        const styleOf = new Map<string, Style>();
        visible.forEach((v, i) => { const k = JSON.stringify(styles[i].fill); groups.set(k, e.boolean('union', groups.get(k) ?? [], 1, v, 1)); styleOf.set(k, styles[i]); });
        for (const [k, rings] of groups) emit(rings, noStroke(styleOf.get(k)!));
      } else visible.forEach((v, i) => emit(v, noStroke(styles[i])));
      break;
    }
    case 'crop': {
      // The top object crops everything below it, then disappears.
      const cutter = regions[regions.length - 1];
      for (let i = 0; i < regions.length - 1; i++) emit(e.boolean('intersect', regions[i], 1, cutter, 1), noStroke(styles[i]));
      break;
    }
    case 'minusBack': {
      let back: RingSet = [];
      for (let i = 0; i < regions.length - 1; i++) back = e.boolean('union', back, 1, regions[i], 1);
      emit(e.boolean('subtract', regions[regions.length - 1], 1, back, 1), styles[styles.length - 1], false);
      break;
    }
    case 'outline': {
      // Each object's outline (stroke-to-path of the fill edge), colored with its fill.
      ids.forEach((_id, i) => {
        const w = Math.max(0.5, styles[i].stroke.type !== 'none' ? styles[i].strokeWidth : 1);
        const band = e.boolean('subtract', e.offset(regions[i], 1, w / 2), 1, e.offset(regions[i], 1, -w / 2), 1);
        const fill = styles[i].fill.type !== 'none' ? styles[i].fill : styles[i].stroke;
        emit(band, { ...noStroke(styles[i]), fill }, false);
      });
      break;
    }
  }
  for (const id of ids) s.remove(id);
  s.setSelection(out);
  s.commit(`Pathfinder ${op}`);
  return true;
}

/** Inkscape "Division" (Ctrl+/): the top path cuts every object below it into pieces. */
export function division(s: Store) {
  const ids = byPaintOrder(s, topLevelSelection(s));
  if (ids.length < 2) return;
  const why = booleanBlocked(s, ids);
  if (why) { s.emit('status', why); s.emit('notice', why); return; }
  const e = engine();
  const cutterId = ids[ids.length - 1];
  const cutter = worldRegion(s, cutterId);
  const out: string[] = [], src = worldCurves(s, ids);
  for (const id of ids.slice(0, -1)) {
    const n = s.get(id)!;
    const R = worldRegion(s, id);
    let index = indexInParent(s, id) + 1;
    for (const part of [e.boolean('intersect', R, 1, cutter, 1), e.boolean('subtract', R, 1, cutter, 1)])
      for (const comp of splitComponents(part)) { const nid = pathFromWorld(s, comp, n.parent, index++, n.style, 'Path', src); if (nid) out.push(nid); }
    s.remove(id);
  }
  s.remove(cutterId);
  s.setSelection(out);
  s.commit('Division');
}

/** Cut a world-space region out of the given shapes, splitting them into separate pieces (knife / eraser). */
export function cutRegionFrom(s: Store, ids: string[], region: RingSet, label: string) {
  const e = engine();
  const out: string[] = [];
  for (const id of ids) {
    const n = s.get(id);
    if (!n) continue;
    const R = worldRegion(s, id);
    const hit = e.boolean('intersect', R, 1, region, 1);
    if (!hit.length) { out.push(id); continue; }
    let index = indexInParent(s, id) + 1;
    const src = worldCurves(s, [id]);
    for (const comp of splitComponents(e.boolean('subtract', R, 1, region, 1))) {
      if (area(comp) < 0.05) continue;
      const nid = pathFromWorld(s, comp, n.parent, index++, n.style, n.name, src);
      if (nid) out.push(nid);
    }
    s.remove(id);
  }
  s.setSelection(out.filter((id) => s.get(id)));
  s.commit(label);
}

/** Round-capped buffer around polylines (world space) — used by the eraser, knife and stroke-to-path. */
export function bufferPolyline(pts: Vec[], r: number, closed = false): RingSet {
  const pieces: Vec[][] = [];
  const disc = (c: Vec) => { const n = Math.max(10, Math.min(40, Math.ceil(r * 1.5))); const ring: Vec[] = []; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; ring.push({ x: c.x + Math.cos(a) * r, y: c.y + Math.sin(a) * r }); } return ring; };
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L < 1e-9) continue;
    const nx = (-(b.y - a.y) / L) * r, ny = ((b.x - a.x) / L) * r;
    pieces.push([{ x: a.x - nx, y: a.y - ny }, { x: b.x - nx, y: b.y - ny }, { x: b.x + nx, y: b.y + ny }, { x: a.x + nx, y: a.y + ny }]);
  }
  for (const p of pts) pieces.push(disc(p));
  if (!pieces.length) return [];
  // Make every piece wind the same way so a non-zero normalize is a union.
  const oriented = pieces.map((ring) => { let a = 0; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j].x + ring[i].x) * (ring[j].y - ring[i].y); return a < 0 ? [...ring].reverse() : ring; });
  return engine().normalize(oriented, 0);
}

/**
 * Inkscape Stroke to Path (Ctrl+Alt+C), with everything the stroke is drawn with: each stroke (the main one and the
 * extra ones) becomes a filled shape with its paint, its own width, display (inside / outside), caps, corners, miter
 * limit, dashes and variable width — on the outline its own effects make (Offset Path, Transform, Roughen, Warp…), as
 * the canvas draws it. Its blur and shadow stay on as effects. The fill stays a fill; fills whose effects change
 * their outline are baked the same way. Like Inkscape 1.x, an object with a fill and a stroke becomes a group (Fill
 * below, Stroke above, strokes set under the fill below it); with only a stroke it becomes the one path.
 * So a stroke offset inwards, made a path, can be cut out of the object under it.
 */
export function strokeToPath(s: Store) {
  const out: string[] = [];
  const pixelOnly = (fx?: PaintFx[]) => fx?.filter((f) => f.on && (f.kind === 'blur' || f.kind === 'shadow' || f.kind === 'glow'));
  // Text: its letters become paths first (Object to Path), then their strokes are outlined like any path's.
  const ids: string[] = [];
  for (const id of topLevelSelection(s)) {
    if (s.get(id)?.type !== 'text') { ids.push(id); continue; }
    const sel0 = s.selection;
    s.setSelection([id], false);
    if (!bakeNode(s, id)) { s.setSelection(sel0, false); ids.push(id); continue; }
    const now = s.selection[0], b = s.get(now);
    ids.push(...(b?.type === 'group' ? [...b.children] : [now]));
    s.setSelection(sel0.map((x) => (x === id ? now : x)), false);
  }
  for (const id of ids) {
    const n = s.get(id);
    const d0 = n && nodeGeometry(s, id);
    const strokes = n ? strokeLayers(n.style).filter((L) => L.paint.type !== 'none' && (L.width ?? 0) > 0) : [];
    if (!n || !d0 || !strokes.length) { out.push(id); continue; }
    const st = n.style, m = s.worldMatrix(id), evenOdd = n.type === 'boolean' || st.fillRule === 'evenodd';
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const geom = (fx?: PaintFx[]) => (fxChangesGeometry(fx) ? fxGeometry(d0, fx, evenOdd, { fit: false }) : d0);
    const index = indexInParent(s, id);
    const base: Style = { ...st, stroke: { type: 'none' }, strokes: undefined, strokeFx: undefined, dash: [], widthProfile: undefined, markerStart: undefined, markerMid: undefined, markerEnd: undefined };
    // Each stroke as drawn, on its own curves, in page space. Markers are drawn with the topmost stroke.
    const marked = st.markerStart || st.markerMid || st.markerEnd
      ? { start: st.markerStart, mid: st.markerMid, end: st.markerEnd, width: st.strokeWidth * (st.markerScale ?? 1), adjust: st.markerAdjust } : undefined;
    const strokeParts = strokes.map((L, i) => {
      const W = L.width ?? st.strokeWidth;
      const local = strokePath(geom(L.fx), { ...st, strokeWidth: W, lineCap: L.cap ?? st.lineCap, lineJoin: L.join ?? st.lineJoin, miterLimit: L.miter ?? st.miterLimit, strokeAlign: L.align ?? st.strokeAlign, markers: i === strokes.length - 1 ? marked : undefined }, k);
      const world = transformPath(local, m);
      const style: Style = { ...base, fill: L.paint, fills: undefined, fillFx: pixelOnly(L.fx) };
      return { world, style, under: !!L.under, name: strokes.length > 1 ? `Stroke ${i + 1}` : 'Stroke' };
    });
    const fills = fillLayers(st).filter((L) => L.paint.type !== 'none');
    if (fills.length) {
      // Fill and strokes in one group, in the order they were drawn.
      const g = createNode({ type: 'group', name: n.name });
      s.insert(g, n.parent, index + 1);
      for (const sp of strokeParts.filter((x) => x.under)) curvesFromWorld(s, sp.world, g.id, s.childrenOf(g.id).length, sp.style, sp.name);
      if (fills.some((L) => fxChangesGeometry(L.fx))) {
        // Fills with outline effects: each baked into its own path.
        fills.forEach((L, i) => {
          const rings = flattenPath(geom(L.fx), Math.min(0.1 / k, 0.25), m).filter((r) => r.pts.length >= 3).map((r) => r.pts);
          pathFromWorld(s, engine().normalize(rings, evenOdd ? 1 : 0), g.id, s.childrenOf(g.id).length, { ...base, fill: L.paint, fills: undefined, fillFx: pixelOnly(L.fx) }, fills.length > 1 ? `Fill ${i + 1}` : 'Fill');
        });
        s.remove(id);
      } else {
        s.move(id, g.id, s.childrenOf(g.id).length);
        s.update(id, { name: 'Fill', style: { stroke: { type: 'none' }, strokes: undefined, strokeFx: undefined, widthProfile: undefined, markerStart: undefined, markerMid: undefined, markerEnd: undefined } }, true);
      }
      for (const sp of strokeParts.filter((x) => !x.under)) curvesFromWorld(s, sp.world, g.id, s.childrenOf(g.id).length, sp.style, sp.name);
      centerPivot(s, g.id);
      out.push(g.id);
    } else {
      let at = index + 1;
      const made = strokeParts.map((sp) => curvesFromWorld(s, sp.world, n.parent, at++, sp.style, strokeParts.length > 1 ? sp.name : n.name)).filter((x): x is string => !!x);
      s.remove(id);
      if (made.length > 1) {
        const g = createNode({ type: 'group', name: n.name });
        s.insert(g, n.parent, s.childrenOf(n.parent).indexOf(made[0]));
        for (const x of made) s.move(x, g.id);
        centerPivot(s, g.id);
        out.push(g.id);
      } else out.push(...made);
    }
  }
  s.setSelection(out.filter((id) => s.get(id)));
  s.commit('Stroke to path');
}

/**
 * Apply an arbitrary world-space matrix (shear, non-uniform scale of rotated objects…) destructively:
 * shapes become paths with the transform baked into their anchors. Text and images take the closest
 * skew-free transform.
 */
export function transformDestructive(s: Store, ids: string[], M: Mat) {
  const leaves: string[] = [];
  const walk = (id: string) => { const n = s.get(id)!; if (n.type === 'group' || n.type === 'layer') n.children.forEach(walk); else leaves.push(id); };
  ids.forEach(walk);
  for (const id of leaves) {
    const n = s.get(id)!;
    const W = s.worldMatrix(id);
    const d = n.type === 'path' ? n.d : nodeGeometry(s, id);
    if (!d || n.type === 'text' || n.type === 'image' || n.type === 'radial' && n.params.mode === 'clone') { s.setWorldMatrix(id, multiply(M, W)); continue; }
    const parentInv = invert(s.parentWorld(id));
    const local: PathData = transformPath(n.type === 'path' ? clonePath(d) : d, multiply(parentInv, multiply(M, W)));
    const path: PathNode = {
      id, type: 'path', name: n.name, parent: n.parent, visible: n.visible, locked: n.locked,
      transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 }, style: { ...n.style, fillRule: n.type === 'boolean' ? 'evenodd' : n.style.fillRule }, rev: n.rev, d: local, slice: n.slice,
    };
    for (const c of [...s.childrenOf(id)]) s.remove(c);
    s.doc.nodes[id] = path as VNode;
    s.changed(id);
    normalizePathOrigin(s, id);
  }
  s.emit('structure');
  s.emit('change');
}

/** Bake live corners into real anchors (Object › Expand corners). */
export function expandCorners(d: PathData): PathData { return applyLiveCorners(d).map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map(({ r: _r, cs: _c, ...a }) => a) })); }


const shapeLike = (s: Store, id: string) => { const t = s.get(id)?.type; return !!t && t !== 'text' && t !== 'image' && t !== 'layer' && t !== 'group'; };

/** Inkscape Split Path: each separate part of a path (with its own holes) becomes its own path. */
export function splitPath(s: Store) {
  const out: string[] = [];
  for (const id of byPaintOrder(s, topLevelSelection(s))) {
    if (!shapeLike(s, id)) { out.push(id); continue; }
    const n = s.get(id)!;
    const parts = splitComponents(worldRegion(s, id)).filter((p) => area(p) > 0.01);
    if (parts.length < 2) { out.push(id); continue; }
    let index = indexInParent(s, id) + 1;
    const src = worldCurves(s, [id]);
    for (const p of parts) { const nid = pathFromWorld(s, p, n.parent, index++, n.style, n.name, src); if (nid) out.push(nid); }
    s.remove(id);
  }
  s.setSelection(out.filter((id) => s.get(id)));
  s.commit('Split path');
}

/** Inkscape Fracture: every overlapping area becomes its own piece (keeps all of them). */
export const fracture = (s: Store) => pathfinder(s, 'divide') && s.commit('Fracture');
/** Inkscape Flatten: hidden parts of lower objects are removed so nothing overlaps. */
export const flatten = (s: Store) => pathfinder(s, 'trim') && s.commit('Flatten');

/** Where segment ab crosses segment cd: parameter along ab (0…1) or null. */
function crossT(a: Vec, b: Vec, c: Vec, d: Vec): number | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, q = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * q.y - r.y * q.x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * q.y - (c.y - a.y) * q.x) / den, u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  return t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 ? t : null;
}

/**
 * Inkscape Cut Path: the top path's outline cuts the outlines of the paths below into open pieces (their fill
 * becomes the stroke color). The top path is used up.
 */
export function cutPath(s: Store) {
  const ids = byPaintOrder(s, topLevelSelection(s)).filter((id) => shapeLike(s, id));
  if (ids.length < 2) { s.emit('status', 'Select a cutting path on top of the paths to cut'); return false; }
  const cutter = ids[ids.length - 1];
  const cg = nodeGeometry(s, cutter);
  if (!cg) return false;
  const segs: [Vec, Vec][] = [];
  for (const r of flattenPath(cg, 0.1, s.worldMatrix(cutter))) {
    const p = r.pts;
    for (let i = 0; i + 1 < p.length; i++) segs.push([p[i], p[i + 1]]);
    if (r.closed && p.length > 2) segs.push([p[p.length - 1], p[0]]);
  }
  const out: string[] = [];
  for (const id of ids.slice(0, -1)) {
    const n = s.get(id)!, d = nodeGeometry(s, id);
    if (!d) continue;
    const pieces: Vec[][] = [];
    let cutAny = false;
    for (const r of flattenPath(d, 0.1, s.worldMatrix(id))) {
      const pts = r.closed ? [...r.pts, r.pts[0]] : r.pts;
      const runs: Vec[][] = [[pts[0]]];
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i], b = pts[i + 1];
        const ts = segs.map(([c, e]) => crossT(a, b, c, e)).filter((t): t is number => t !== null).sort((x, y) => x - y);
        for (const t of ts) { const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; runs[runs.length - 1].push(p); runs.push([p]); cutAny = true; }
        runs[runs.length - 1].push(b);
      }
      // A closed outline cut k times gives k pieces: the last run continues into the first.
      if (r.closed && runs.length > 1) { const last = runs.pop()!; runs[0] = [...last, ...runs[0].slice(1)]; }
      pieces.push(...runs.filter((p) => p.length > 1));
    }
    if (!cutAny) { out.push(id); continue; }
    const toLocal = invert(s.worldMatrix(n.parent));
    const color = n.style.stroke.type !== 'none' ? n.style.stroke : n.style.fill;
    let index = indexInParent(s, id) + 1;
    for (const p of pieces) {
      const local = p.map((q) => apply(toLocal, q));
      const node = createNode({ type: 'path', name: `${n.name} piece`, d: [fitRing(local, false, 0.25)], style: { ...JSON.parse(JSON.stringify(n.style)), fill: { type: 'none' }, stroke: JSON.parse(JSON.stringify(color)), strokeWidth: Math.max(1, n.style.strokeWidth) } });
      s.insert(node, n.parent, index++);
      normalizePathOrigin(s, node.id);
      out.push(node.id);
    }
    s.remove(id);
  }
  s.remove(cutter);
  s.setSelection(out.filter((id) => s.get(id)));
  s.commit('Cut path');
  return true;
}
