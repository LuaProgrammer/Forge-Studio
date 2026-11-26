// Custom Pattern tiles: copies of objects laid out side by side (a row or a column, `gap` apart) and written as one
// SVG, built in a scratch document so the open one is never touched.
import { Store } from '../core/model/store';
import { placeNodes, type NodeBundle } from '../core/placement';
import { selectionBounds } from '../core/geometry/compute';
import { translateWorld } from '../core/commands';
import { exportSVG } from './svg-export';

/** Copies of objects laid out in a row or a column `gap` apart, as one SVG (null when they have no size). */
export function bundlesToSvg(bundles: NodeBundle[], gap = 0, dir: 'row' | 'column' = 'row'): string | null {
  if (!bundles.length) return null;
  const s = new Store();
  const all: string[] = [];
  let at = 0;
  for (const b of bundles) {
    const ids = placeNodes(s, b);
    const bb = selectionBounds(s, ids);
    if (!bb || !(bb.w > 0 || bb.h > 0)) continue;
    const dx = dir === 'row' ? at - bb.x : -bb.x, dy = dir === 'row' ? -bb.y : at - bb.y;
    for (const id of ids) translateWorld(s, id, dx, dy);
    at += (dir === 'row' ? bb.w : bb.h) + gap;
    all.push(...ids);
  }
  return all.length ? exportSVG(s, { ids: all, inkscape: false }) : null;
}
