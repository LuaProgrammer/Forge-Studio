import { apply, invert, multiply, type Mat, type Vec } from './math/matrix';
import type { Store } from './model/store';
import { createNode } from './model/factory';
import type { PathData, PathNode, Style, VNode } from './model/types';
import { engine, type RingSet } from './geometry/boolean';
import { nodeGeometry, regionOf } from './geometry/compute';
import { clonePath, flattenPath, transformPath } from './geometry/path';
import { applyLiveCorners } from './geometry/corners';
import { byPaintOrder, indexInParent, normalizePathOrigin, ringsToFittedPath, topLevelSelection } from './commands';
import { splitComponents } from './tools/shape-builder';

/** Filled region of a node in world space. */
export const worldRegion = (s: Store, id: string): RingSet => regionOf(s, id, s.parentWorld(id));

/** Create a fitted path from world-space rings at a given place in the tree. */
export function pathFromWorld(s: Store, rings: RingSet, parent: string | null, index: number, style: Style, name = 'Path'): string | null {
  if (!rings.length) return null;
  const toLocal = invert(s.worldMatrix(parent));
  const local = rings.map((r) => r.map((p) => apply(toLocal, p)));
  const node = createNode({ type: 'path', name, d: ringsToFittedPath(local), style: JSON.parse(JSON.stringify(style)) });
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
  const e = engine();
  const top = ids[ids.length - 1];
  const parent = s.get(top)!.parent;
  let index = indexInParent(s, top) + 1;
  const regions = ids.map((id) => worldRegion(s, id));
  const styles = ids.map((id) => s.get(id)!.style);
  const out: string[] = [];
  const emit = (rings: RingSet, style: Style, split = true) => {
    const parts = split ? splitComponents(rings) : [rings];
    for (const p of parts) if (area(p) > 0.01) { const id = pathFromWorld(s, p, parent, index++, style); if (id) out.push(id); }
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
  const e = engine();
  const cutterId = ids[ids.length - 1];
  const cutter = worldRegion(s, cutterId);
  const out: string[] = [];
  for (const id of ids.slice(0, -1)) {
    const n = s.get(id)!;
    const R = worldRegion(s, id);
    let index = indexInParent(s, id) + 1;
    for (const part of [e.boolean('intersect', R, 1, cutter, 1), e.boolean('subtract', R, 1, cutter, 1)])
      for (const comp of splitComponents(part)) { const nid = pathFromWorld(s, comp, n.parent, index++, n.style); if (nid) out.push(nid); }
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
    for (const comp of splitComponents(e.boolean('subtract', R, 1, region, 1))) {
      if (area(comp) < 0.05) continue;
      const nid = pathFromWorld(s, comp, n.parent, index++, n.style, n.name);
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

/** Inkscape Stroke to Path (Ctrl+Alt+C): the stroke becomes a filled shape. */
export function strokeToPath(s: Store) {
  const out: string[] = [];
  for (const id of topLevelSelection(s)) {
    const n = s.get(id);
    const d = n && nodeGeometry(s, id);
    if (!n || !d || n.style.stroke.type === 'none' || n.style.strokeWidth <= 0) { out.push(id); continue; }
    const m = s.worldMatrix(id);
    const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    let band: RingSet = [];
    for (const ring of flattenPath(d, 0.1, m)) band = engine().boolean('union', band, 1, bufferPolyline(ring.pts, (n.style.strokeWidth / 2) * k, ring.closed), 1);
    const index = indexInParent(s, id) + 1;
    const nid = pathFromWorld(s, band, n.parent, index, { ...n.style, fill: n.style.stroke, stroke: { type: 'none' } }, `${n.name} stroke`);
    if (nid) out.push(nid);
    // Keep the fill as its own object (Inkscape keeps it too since 1.0).
    if (n.style.fill.type !== 'none') s.update(id, { style: { stroke: { type: 'none' } } }, true);
    else s.remove(id);
    if (s.get(id)) out.push(id);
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

