// The light half of Intertwine (core/intertwine.ts): what the renderer and the exporters need to draw a group's members
// over one another, without pulling in the editing code.
import type { Store } from './model/store';
import type { GroupNode, VNode } from './model/types';
import type { Vec } from './math/matrix';

export const isIntertwine = (n: VNode | undefined): n is GroupNode => !!n && n.type === 'group' && !!n.intertwine;

/** The copies an Intertwine group draws over its members, in drawing order: tier by tier, members in their order within a tier. */
export function raisedCopies(s: Store, g: GroupNode): { id: string; rings: Vec[][]; tier: number }[] {
  const out: { id: string; rings: Vec[][]; tier: number }[] = [];
  g.children.forEach((c) => {
    const n = s.get(c);
    if (!n?.visible || !n.weave) return;
    n.weave.forEach((rings, k) => { if (rings.length) out.push({ id: c, rings, tier: k + 1 }); });
  });
  // Array sort is stable: within a tier the members keep their order.
  return out.sort((a, b) => a.tier - b.tier);
}

/** Closed rings as one path's data (M…L…Z per ring), for an SVG clip path. */
export const ringsToD = (rings: Vec[][], n6: (v: number) => string | number = (v) => +v.toFixed(3)) =>
  rings.map((r) => `M${r.map((p) => `${n6(p.x)} ${n6(p.y)}`).join('L')}Z`).join('');
