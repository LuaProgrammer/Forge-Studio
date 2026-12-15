// Intertwine (Illustrator's Object › Intertwine; the approach follows VectorCraft's): objects that pass over and under
// each other, non-destructively.
//
// An Intertwine group is a plain group (`GroupNode.intertwine`) whose members stay as they are, in their own stacking
// order. A member can be drawn over the others in part of the group, at a tier: `weave[0]` is the area where it is
// drawn at tier 1, `weave[1]` tier 2, and so on (rings in the group's own space). In each place the members are drawn
// by their tier there (0 outside their areas), members of one tier in their stacking order, so any order of the
// members can be set for each overlap area. The renderer and the exporters draw the members, then, tier by tier, a
// copy of each member with an area of that tier, clipped to it.
//
// Limits (Adobe's): no nested Intertwine groups, and an object already in one can't take part in another.
import type { Store } from '@forge/drawing/model/store';
import type { GroupNode, VNode } from '@forge/drawing/model/types';
import { createNode } from '@forge/drawing/model/factory';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import { artRegion } from './geometry/artregion';
import { polygonArea } from '@forge/drawing/geometry/path';
import { interiorPoint, pointInRings, splitComponents } from './tools/shape-builder';
import { apply, invert, type Vec } from '@forge/drawing/math/matrix';
import { byPaintOrder, indexInParent, topLevelSelection, wrapSelection } from '@forge/drawing/commands';

/** What a member's tiers hold: `weave[k]` is the area it is drawn at tier k + 1 in. */
export type Weave = Vec[][][];

/** Areas smaller than this (square units) are what a boolean leaves of an area taken from itself. */
const SLIVER = 1e-3;
/** How far a raised area reaches past its overlap into the parts only that member paints (see `raisedArea`). */
export const SEAM = 1.5;

const areaOf = (r: RingSet) => Math.abs(r.reduce((a, q) => a + polygonArea(q), 0));
const nonempty = (r: RingSet): RingSet => (areaOf(r) > SLIVER ? r : []);

import { isIntertwine } from '@forge/drawing/weave';
export { isIntertwine };

/** The Intertwine group `id` is (or lies inside): the innermost one. */
export function intertwineAround(s: Store, id: string): string | null {
  let cur: string | null = id;
  while (cur) {
    const n: VNode | undefined = s.get(cur);
    if (isIntertwine(n)) return cur;
    cur = n?.parent ?? null;
  }
  return null;
}

/** The Intertwine group the selection is in, or is (the first selected object that is in one). */
export function selectedIntertwine(s: Store): string | null {
  for (const id of s.selection) { const g = intertwineAround(s, id); if (g) return g; }
  return null;
}

/** Why `id` can't go into an Intertwine group, if it can't. */
export function refusedMember(s: Store, id: string): string | null {
  const n = s.get(id);
  if (!n) return 'it is gone';
  if (n.type === 'layer') return 'layers can’t be intertwined: select the objects in them';
  if (n.parent && intertwineAround(s, n.parent)) return 'an object already in an Intertwine group can’t be intertwined again';
  let inner = false;
  const walk = (x: string) => { const c = s.get(x); if (!c) return; if (isIntertwine(c)) inner = true; if ('children' in c) c.children.forEach(walk); };
  walk(id);
  return inner ? 'an Intertwine group can’t be nested in another' : null;
}

/** Object › Intertwine › Make: the selected objects into an Intertwine group (not committed). Null when it can't be done. */
export function makeIntertwine(s: Store, ids = byPaintOrder(s, topLevelSelection(s))): string | null {
  if (ids.length < 2) { s.emit('status', 'Select two or more overlapping objects to intertwine'); return null; }
  for (const id of ids) {
    const why = refusedMember(s, id);
    if (why) { s.emit('status', `Intertwine: ${why}`); s.emit('notice', `Intertwine: ${why}`); return null; }
  }
  const g = createNode({ type: 'group', name: 'Intertwine' }) as GroupNode;
  g.intertwine = true;
  return wrapSelection(s, g, ids);
}

/** Object › Intertwine › Release: the members back as they were (the areas let go), the group gone. */
export function releaseIntertwine(s: Store, gid: string): string[] {
  const g = s.get(gid);
  if (!isIntertwine(g)) return [];
  const parent = g.parent, out: string[] = [];
  let idx = indexInParent(s, gid);
  for (const c of [...g.children]) {
    s.update(c, { weave: undefined } as Partial<VNode>, true);
    s.move(c, parent, ++idx);
    out.push(c);
  }
  s.remove(gid);
  s.setSelection(out);
  return out;
}

/** An object leaves its Intertwine group (or goes into another): it keeps no areas from the old one. */
export function dropWeave(s: Store, id: string) {
  const n = s.get(id);
  if (n?.weave) s.update(id, { weave: undefined } as Partial<VNode>, true);
}

// ───────────── the overlap areas ─────────────

/** One overlap area: its outline (in the group's space), a point inside it, and the members (child indices) that paint there. */
export interface Face { rings: RingSet; inside: Vec; members: number[] }

/** What each member of group `gid` paints, in the group's own space (fills, strokes, text letters, pictures' boxes). */
export function memberRegions(s: Store, gid: string): RingSet[] {
  const g = s.get(gid);
  if (!isIntertwine(g)) return [];
  const inv = invert(s.worldMatrix(gid));
  return g.children.map((c) => artRegion(s, c).map((r) => r.map((p) => apply(inv, p))));
}

/** Every area where two or more of the regions overlap, split wherever a member's edge crosses it. */
export function facesOf(regions: RingSet[]): Face[] {
  const e = engine();
  let frags: { rings: RingSet; members: number[] }[] = [];
  let all: RingSet = [];
  regions.forEach((S, si) => {
    if (!S.length) return;
    const next: typeof frags = [];
    for (const f of frags) {
      const inter = nonempty(e.boolean('intersect', f.rings, 1, S, 1)), diff = nonempty(e.boolean('subtract', f.rings, 1, S, 1));
      if (inter.length) next.push({ rings: inter, members: [...f.members, si] });
      if (diff.length) next.push({ rings: diff, members: f.members });
    }
    const rest = nonempty(all.length ? e.boolean('subtract', S, 1, all, 1) : S);
    if (rest.length) next.push({ rings: rest, members: [si] });
    all = all.length ? e.boolean('union', all, 1, S, 1) : S;
    frags = next;
  });
  const out: Face[] = [];
  for (const f of frags) {
    if (f.members.length < 2) continue;
    for (const rings of (e.splitComponents ?? splitComponents)(f.rings)) {
      if (areaOf(rings) <= SLIVER) continue;
      const inside = interiorPoint(rings);
      if (inside) out.push({ rings, inside, members: f.members });
    }
  }
  return out;
}

export const faceAt = (faces: Face[], p: Vec): Face | null => {
  const f = faces.find((q) => pointInRings(p, q.rings));
  return f ? { ...f, inside: p } : null;
};
export const facesIn = (faces: Face[], lasso: Vec[]): Face[] => faces.filter((f) => pointInRings(f.inside, [lasso]));

// ───────────── tiers and order ─────────────

/** The tier member `n` is drawn at at `p` (its group's space): the highest tier whose area holds `p`; 0 when none does. */
export function tierAt(n: VNode | undefined, p: Vec): number {
  const w = n?.weave;
  if (!w) return 0;
  for (let k = w.length - 1; k >= 0; k--) if (w[k].length && pointInRings(p, w[k])) return k + 1;
  return 0;
}

/** The members of `face` in the order they are drawn there, bottom first: by tier there, members of one tier in the group's order. */
export function drawnOrder(s: Store, g: GroupNode, face: Face): number[] {
  const tier = (i: number) => tierAt(s.get(g.children[i]), face.inside);
  return [...face.members].sort((a, b) => tier(a) - tier(b) || a - b);
}

/** The tiers that draw members in `order` (bottom first): a member goes one tier above the one below it when it comes before it in the group's order. */
export function tiersFor(order: number[]): [number, number][] {
  let tier = 0, below: number | null = null;
  return order.map((i) => {
    if (below !== null && i < below) tier++;
    below = i;
    return [i, tier];
  });
}

/** Area `old` with `face` added or taken out. */
function withFace(old: RingSet, face: RingSet, add: boolean): RingSet {
  const e = engine();
  if (!old.length) return add ? nonempty(face) : [];
  return nonempty(e.boolean(add ? 'union' : 'subtract', old, 1, face, 1));
}

/** Draw a member at `tier` in `face` (0: in its own order): the face joins its area of that tier and leaves its areas of the others. */
export function setTier(weave: Weave | undefined, face: RingSet, tier: number): Weave | undefined {
  const areas: RingSet[] = (weave ?? []).map((a) => a.map((r) => r.slice()));
  while (areas.length < tier) areas.push([]);
  const out = areas.map((a, k) => withFace(a, face, k + 1 === tier));
  while (out.length && !out[out.length - 1].length) out.pop();
  return out.length ? out : undefined;
}

/**
 * The area member `i` is raised in for `face`: the face, and the parts within SEAM of it where only `i` paints. Drawing
 * `i` again there changes nothing, and the edge of the area then lies inside `i`, not on the edge of a member it passes
 * over (where both anti-aliased edges would let what is below show through as a hairline).
 */
export function raisedArea(face: RingSet, i: number, regions: RingSet[]): RingSet {
  const e = engine(), own = regions[i];
  if (!own?.length) return face;
  let only = e.boolean('intersect', e.offset(face, 1, SEAM), 1, own, 1);
  regions.forEach((r, k) => { if (k !== i && r.length && only.length) only = e.boolean('subtract', only, 1, r, 1); });
  if (!nonempty(only).length) return face;
  return nonempty(e.boolean('union', face, 1, only, 1)) || face;
}

export type Order = 'toggle' | 'front' | 'forward' | 'backward' | 'back';

/** `drawn` (an area's members, bottom first) with member `x` moved as `order` says. */
export function moved(drawn: number[], x: number, order: Order): number[] {
  const out = [...drawn], at = out.indexOf(x);
  if (at < 0) return out;
  if (order === 'toggle' || order === 'front') { out.splice(at, 1); out.push(x); }
  else if (order === 'back') { out.splice(at, 1); out.unshift(x); }
  else if (order === 'forward' && at + 1 < out.length) [out[at], out[at + 1]] = [out[at + 1], out[at]];
  else if (order === 'backward' && at > 0) [out[at - 1], out[at]] = [out[at], out[at - 1]];
  return out;
}

/**
 * Change who is drawn on top in `faces` of group `gid`. `member` (a child index) is the object to move (Bring to Front…);
 * without one, front / forward / toggle move the object right below the top, back / backward the top one. An area already
 * in that order is left alone. Returns how many areas changed (and the id on top in each); nothing is committed.
 */
export function arrange(s: Store, gid: string, faces: Face[], regions: RingSet[], order: Order, member?: number): { count: number; top: string[] } {
  const g = s.get(gid);
  if (!isIntertwine(g)) return { count: 0, top: [] };
  const plans: { face: Face; order: number[] }[] = [];
  for (const face of faces) {
    if (member !== undefined && !face.members.includes(member)) continue;
    const drawn = drawnOrder(s, g, face);
    const x = member ?? (order === 'back' || order === 'backward' ? drawn[drawn.length - 1] : drawn[drawn.length - 2]);
    if (x === undefined) continue;
    const next = moved(drawn, x, order);
    if (next.some((v, k) => v !== drawn[k])) plans.push({ face, order: next });
  }
  if (!plans.length) return { count: 0, top: [] };
  const weaves = new Map<number, Weave | undefined>();
  const cur = (i: number) => (weaves.has(i) ? weaves.get(i) : s.get(g.children[i])?.weave);
  for (const { face, order: ord } of plans) {
    for (const [i, tier] of tiersFor(ord)) {
      // A member drawn in its own order there with no areas has nothing to change.
      if (tier === 0 && !cur(i)) continue;
      weaves.set(i, setTier(cur(i), raisedArea(face.rings, i, regions), tier));
    }
  }
  for (const [i, w] of weaves) s.update(g.children[i], { weave: w } as Partial<VNode>, true);
  s.emit('change');
  return { count: plans.length, top: plans.map((p) => g.children[p.order[p.order.length - 1]]) };
}

export { raisedCopies } from '@forge/drawing/weave';
