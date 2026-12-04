// Corner rounding on any node (v[6] = radius, v[7] = style), built by VectorForge's own live-corner code so shapes
// round exactly as they do there. The node itself stays sharp and editable.
import { applyLiveCorners } from '../../vforge/core/geometry/corners';

export const CORNER_STYLES = ['round', 'inverted', 'chamfer'] as const;
export const CORNER_LABELS = ['Round', 'Inverted round', 'Chamfer'];
export const cornerStyleIndex = (name: string) => Math.max(0, CORNER_STYLES.indexOf(name as 'round'));

/** A path value as VectorForge's path data (absolute handles). */
export function toVF(subs) {
  return subs.map((s) => ({
    closed: !!s.c,
    nodes: s.p.map((v) => {
      const a: any = { x: v[0], y: v[1], ix: v[0] + v[2], iy: v[1] + v[3], ox: v[0] + v[4], oy: v[1] + v[5] };
      if (v[6] > 0.01) { a.r = v[6]; a.cs = CORNER_STYLES[Math.round(v[7] || 0)] || 'round'; }
      return a;
    }),
  }));
}

export function expandCorners(subs) {
  if (!subs || !subs.some((s) => s.p.some((v) => v[6] > 0.01))) return subs;
  return applyLiveCorners(toVF(subs)).map((s) => ({ c: s.closed, p: s.nodes.map((n) => [n.x, n.y, n.ix - n.x, n.iy - n.y, n.ox - n.x, n.oy - n.y]) }));
}
