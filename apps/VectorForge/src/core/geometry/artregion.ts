// Page-space regions of artwork and the shape operations built on them (the extension API's vf.path.boolean /
// offset / sweep, and the extensions that use them: Sticker Outline, Long Shadow / Extrude).
import { apply, invert, type Vec } from '@forge/drawing/math/matrix';
import type { Store } from '@forge/drawing/model/store';
import type { Style, TextNode, VNode } from '@forge/drawing/model/types';
import { createNode } from '@forge/drawing/model/factory';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import { nodeGeometry, regionOf } from '@forge/drawing/geometry/compute';
import { flattenPath, polygonArea } from '@forge/drawing/geometry/path';
import { strokeOutline } from './stroke';
import { textOutlines } from '@forge/drawing/geometry/textoutline';
import { normalizePathOrigin, ringsToFittedPath } from '@forge/drawing/commands';

/**
 * Everything an object paints, as one page-space region: fills, (optionally) strokes, text letters and pictures' boxes,
 * of the object and everything inside it.
 */
export function artRegion(store: Store, ids: string | string[], o: { stroke?: boolean } = {}): RingSet {
  const e = engine(), tol = 0.15, withStroke = o.stroke !== false;
  const parts: RingSet[] = [];
  const walk = (id: string) => {
    const n = store.get(id) as VNode | undefined;
    if (!n || !n.visible) return;
    if (n.type === 'group' || n.type === 'layer') {
      // A clip group paints only inside its clip.
      if (n.type === 'group' && n.clip && n.children.length) {
        const clip = n.children[n.children.length - 1];
        const inner = artRegion(store, n.children.slice(0, -1), o);
        parts.push(e.boolean('intersect', inner, 1, regionOf(store, clip, store.parentWorld(clip), tol), 1));
        return;
      }
      n.children.forEach(walk);
      return;
    }
    const W = store.worldMatrix(id);
    if (n.type === 'text') {
      const d = textOutlines(n as TextNode);
      parts.push(e.normalize(flattenPath(d, tol, W).filter((r) => r.pts.length >= 3).map((r) => r.pts), 0));
      return;
    }
    if (n.style.fill.type !== 'none' || n.type === 'image' || n.type === 'clone' || n.type === 'radial') parts.push(regionOf(store, id, store.parentWorld(id), tol));
    if (withStroke && n.type !== 'image' && n.style.stroke.type !== 'none' && n.style.strokeWidth > 0) {
      const d = nodeGeometry(store, id);
      if (d) {
        const k = Math.sqrt(Math.abs(W[0] * W[3] - W[1] * W[2])) || 1;
        const local = strokeOutline(d, n.style, Math.min(0.1 / k, n.style.strokeWidth / 40));
        parts.push(e.normalize(local.map((r) => r.map((p) => apply(W, p))), 0));
      }
    }
  };
  (Array.isArray(ids) ? ids : [ids]).forEach(walk);
  let out: RingSet = [];
  for (const p of parts) if (p.length) out = out.length ? e.boolean('union', out, 1, p, 1) : p;
  return out;
}

/**
 * The region swept when `R` slides along (dx, dy) (its Minkowski sum with that segment): the region, its moved copy
 * and the band each edge draws on the way. Long shadows and extrusions are made of it.
 */
export function sweepRegion(R: RingSet, dx: number, dy: number): RingSet {
  const e = engine();
  if (!R.length || (!dx && !dy)) return R;
  const quads: RingSet = [];
  for (const r of R) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[j], b = r[i];
    const q: Vec[] = [a, b, { x: b.x + dx, y: b.y + dy }, { x: a.x + dx, y: a.y + dy }];
    // All bands the same way round, so the nonzero rule unites them.
    if (polygonArea(q) < 0) q.reverse();
    if (Math.abs(polygonArea(q)) > 1e-9) quads.push(q);
  }
  const moved = R.map((r) => r.map((p) => ({ x: p.x + dx, y: p.y + dy })));
  const bands = e.normalize(quads, 0);
  return e.boolean('union', e.boolean('union', R, 1, moved, 1), 1, bands, 1);
}

/** A new path from a page-space region, in `parent` at `index`, with `style` (not committed). Null when empty. */
export function pathFromRegion(store: Store, rings: RingSet, parent: string | null, index: number | undefined, style: Style, name = 'Path'): string | null {
  if (!rings.length) return null;
  const toLocal = invert(store.worldMatrix(parent));
  const d = ringsToFittedPath(rings.map((r) => r.map((p) => apply(toLocal, p))));
  if (!d.length) return null;
  const node = createNode({ type: 'path', name, d });
  node.style = { ...JSON.parse(JSON.stringify(style)), fillRule: 'evenodd' };
  store.insert(node, parent, index);
  normalizePathOrigin(store, node.id);
  return node.id;
}
