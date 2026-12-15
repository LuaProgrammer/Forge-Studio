// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { GroupNode } from '@forge/drawing/model/types';
import { arrange, drawnOrder, facesOf, intertwineAround, makeIntertwine, memberRegions, moved, raisedCopies, refusedMember, releaseIntertwine, tierAt, tiersFor } from '../src/core/intertwine';
import { exportSVG } from '@forge/drawing/io/svg-export';

/** A page with squares of 100 at the given x, one behind the other (the first is the bottom one). */
const squares = (...xs: number[]) => {
  const s = new Store();
  const L = s.doc.root[0];
  const ids = xs.map((x) => { const r = createNode({ type: 'rect', w: 100, h: 100 }); s.insert(r, L); s.update(r.id, { transform: { x, y: 0 } }, true); return r.id; });
  return { s, L, ids };
};
const make = (s: Store, ids: string[]) => { s.setSelection(ids); const g = makeIntertwine(s)!; return s.get(g) as GroupNode; };

describe('Intertwine', () => {
  it('Make puts the selected objects in an Intertwine group, in their order; Release gives them back', () => {
    const { s, L, ids } = squares(0, 50);
    const g = make(s, ids);
    expect(g.intertwine).toBe(true);
    expect(g.children).toEqual(ids);
    expect(g.parent).toBe(L);
    expect(releaseIntertwine(s, g.id)).toEqual(ids);
    expect(s.get(g.id)).toBeUndefined();
    expect((s.get(L) as GroupNode).children).toEqual(ids);
  });

  it('needs two objects, and refuses nested or already-intertwined ones', () => {
    const { s, ids } = squares(0, 50, 200);
    s.setSelection([ids[0]]);
    expect(makeIntertwine(s)).toBeNull();
    const g = make(s, [ids[0], ids[1]]);
    expect(intertwineAround(s, ids[0])).toBe(g.id);
    expect(refusedMember(s, ids[0])).toMatch(/already in an Intertwine group/);
    expect(refusedMember(s, g.id)).toMatch(/nested/);
    s.setSelection([g.id, ids[2]]);
    expect(makeIntertwine(s)).toBeNull();
  });

  it('finds the overlap area of two squares, and none for a third one apart', () => {
    const { s, ids } = squares(0, 50, 300);
    const g = make(s, ids);
    const faces = facesOf(memberRegions(s, g.id));
    expect(faces.length).toBe(1);
    expect(faces[0].members).toEqual([0, 1]);
    expect(faces[0].inside.x).toBeGreaterThan(50);
    expect(faces[0].inside.x).toBeLessThan(100);
  });

  it('a click swaps who is on top there, and again swaps back', () => {
    const { s, ids } = squares(0, 50);
    const g = make(s, ids);
    const regions = memberRegions(s, g.id), faces = facesOf(regions);
    expect(drawnOrder(s, g, faces[0])).toEqual([0, 1]);
    expect(arrange(s, g.id, faces, regions, 'toggle').count).toBe(1);
    expect(drawnOrder(s, g, faces[0])).toEqual([1, 0]);
    expect(tierAt(s.get(ids[0]), faces[0].inside)).toBe(1);
    expect(tierAt(s.get(ids[0]), { x: 10, y: 50 })).toBe(0);
    // The bottom square is drawn again over the top one, clipped to the overlap.
    const copies = raisedCopies(s, s.get(g.id) as GroupNode);
    expect(copies.map((c) => c.id)).toEqual([ids[0]]);
    arrange(s, g.id, faces, regions, 'toggle');
    expect(drawnOrder(s, g, faces[0])).toEqual([0, 1]);
    expect(raisedCopies(s, s.get(g.id) as GroupNode)).toEqual([]);
    expect(s.get(ids[0])!.weave).toBeUndefined();
  });

  it('keeps the order of an area it is not asked to change, and does nothing when already in that order', () => {
    const { s, ids } = squares(0, 50, 100);
    const g = make(s, ids);
    const regions = memberRegions(s, g.id), faces = facesOf(regions);
    const ab = faces.find((f) => f.members.join() === '0,1')!, bc = faces.find((f) => f.members.join() === '1,2')!;
    expect(arrange(s, g.id, [ab], regions, 'toggle').count).toBe(1);
    expect(drawnOrder(s, g, ab)).toEqual([1, 0]);
    expect(drawnOrder(s, g, bc)).toEqual([1, 2]);
    // Send the top object of that area to the back; sending it there again changes nothing.
    expect(arrange(s, g.id, [bc], regions, 'back', 2).count).toBe(1);
    expect(drawnOrder(s, g, bc)).toEqual([2, 1]);
    expect(arrange(s, g.id, [bc], regions, 'back', 2).count).toBe(0);
  });

  it('three overlapping objects take any order, one object at a time', () => {
    const { s, ids } = squares(0, 20, 40);
    const g = make(s, ids);
    const regions = memberRegions(s, g.id), faces = facesOf(regions);
    const all = faces.find((f) => f.members.length === 3)!;
    expect(drawnOrder(s, g, all)).toEqual([0, 1, 2]);
    arrange(s, g.id, [all], regions, 'front', 0);
    expect(drawnOrder(s, g, all)).toEqual([1, 2, 0]);
    arrange(s, g.id, [all], regions, 'back', 2);
    expect(drawnOrder(s, g, all)).toEqual([2, 1, 0]);
    arrange(s, g.id, [all], regions, 'forward', 2);
    expect(drawnOrder(s, g, all)).toEqual([1, 2, 0]);
    arrange(s, g.id, [all], regions, 'backward', 0);
    expect(drawnOrder(s, g, all)).toEqual([1, 0, 2]);
  });

  it('order helpers: moved and tiers', () => {
    expect(moved([0, 1, 2], 0, 'front')).toEqual([1, 2, 0]);
    expect(moved([0, 1, 2], 2, 'back')).toEqual([2, 0, 1]);
    expect(moved([0, 1, 2], 1, 'forward')).toEqual([0, 2, 1]);
    expect(moved([0, 1, 2], 1, 'backward')).toEqual([1, 0, 2]);
    expect(moved([0, 1, 2], 2, 'forward')).toEqual([0, 1, 2]);
    expect(tiersFor([0, 1, 2])).toEqual([[0, 0], [1, 0], [2, 0]]);
    expect(tiersFor([2, 1, 0])).toEqual([[2, 0], [1, 1], [0, 2]]);
  });

  it('an object that leaves the group keeps none of its areas', () => {
    const { s, L, ids } = squares(0, 50);
    const g = make(s, ids);
    const regions = memberRegions(s, g.id);
    arrange(s, g.id, facesOf(regions), regions, 'toggle');
    expect(s.get(ids[0])!.weave).toBeDefined();
    s.move(ids[0], L);
    expect(s.get(ids[0])!.weave).toBeUndefined();
  });

  it('exports each raised copy once, clipped to its area, without repeating ids', () => {
    const { s, ids } = squares(0, 50);
    const g = make(s, ids);
    const regions = memberRegions(s, g.id);
    arrange(s, g.id, facesOf(regions), regions, 'toggle');
    const svg = exportSVG(s);
    expect(svg).toContain('data-vf-intertwine="1"');
    expect((svg.match(/<clipPath id="vfweave/g) ?? []).length).toBe(1);
    expect((svg.match(new RegExp(`id="${ids[0]}"`, 'g')) ?? []).length).toBe(1);
    expect(svg).toContain('clip-path="url(#vfweave');
  });
});
