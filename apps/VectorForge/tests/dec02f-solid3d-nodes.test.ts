// Dec 2: 3D objects as live groups: make, change, release, remove.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { makeSolid3D, releaseSolid3D, removeSolid3D, selectedSolids, solidOf, updateSolid3D } from '@forge/drawing/solid3d';
import type { GroupNode } from '@forge/drawing/model/types';

const make = () => {
  const s = new Store(), layer = s.insertionParent();
  const r = createNode({ type: 'rect', w: 100, h: 60 });
  r.style = { ...r.style, fill: { type: 'solid', color: '#3366cc', alpha: 1 } };
  s.insert(r, layer);
  return { s, id: r.id, layer };
};
const ok = (r: { id: string } | { error: string }) => { if ('error' in r) throw new Error(r.error); return r.id; };

describe('3D objects', () => {
  it('make replaces the shape with a group of faces', () => {
    const { s, id } = make();
    const g = ok(makeSolid3D(s, id, 'extrude'));
    expect(s.get(id)).toBeUndefined();
    const grp = s.get<GroupNode>(g)!;
    expect(grp.solid3d?.p.kind).toBe('extrude');
    expect(grp.children.length).toBeGreaterThan(1);
    expect(grp.children.every((c) => s.get(c)?.generated === 'solid3d')).toBe(true);
  });
  it('a face belongs to its solid', () => {
    const { s, id } = make();
    const g = ok(makeSolid3D(s, id, 'extrude'));
    const face = s.get<GroupNode>(g)!.children[0];
    expect(solidOf(s, face)).toBe(g);
    s.setSelection([face]);
    expect(selectedSolids(s)).toEqual([g]);
  });
  it('changing the type or depth redraws the faces', () => {
    const { s, id } = make();
    const g = ok(makeSolid3D(s, id, 'extrude'));
    const before = s.get<GroupNode>(g)!.children.join();
    expect(updateSolid3D(s, g, (p) => { p.extrude.depth = 10; })).toBeNull();
    expect(s.get<GroupNode>(g)!.solid3d!.p.extrude.depth).toBe(10);
    expect(s.get<GroupNode>(g)!.children.join()).not.toBe(before);
    expect(updateSolid3D(s, g, (p) => { p.kind = 'inflate'; })).toBeNull();
    expect(s.get<GroupNode>(g)!.solid3d!.p.kind).toBe('inflate');
  });
  it('release keeps plain shapes', () => {
    const { s, id } = make();
    const g = ok(makeSolid3D(s, id, 'extrude'));
    const kids = [...s.get<GroupNode>(g)!.children];
    releaseSolid3D(s, g);
    expect(s.get<GroupNode>(g)!.solid3d).toBeUndefined();
    expect(kids.every((c) => s.get(c) && !s.get(c)!.generated)).toBe(true);
  });
  it('remove puts the original art back', () => {
    const { s, id } = make();
    const g = ok(makeSolid3D(s, id, 'revolve'));
    const back = removeSolid3D(s, g)!;
    expect(s.get(g)).toBeUndefined();
    const n = s.get(back)!;
    expect(n.type).toBe('rect');
    expect(n.style.fill).toEqual({ type: 'solid', color: '#3366cc', alpha: 1 });
  });
  it('refuses what is not a shape', () => {
    const { s, layer } = make();
    expect('error' in makeSolid3D(s, layer!, 'extrude')).toBe(true);
  });
});
