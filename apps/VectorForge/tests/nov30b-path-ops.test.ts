// Nov 30 (b): path operations keep the shapes' own curves (no re-fitting that puffs small shapes up), and flipping
// several objects flips them together.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { createBoolean, flip } from '@forge/drawing/commands';
import { division, pathfinder } from '../src/core/pathfinder';
import { regionOf, worldBounds } from '@forge/drawing/geometry/compute';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import { CurveSource, rebuildRing, subCubic } from '@forge/drawing/geometry/curve-keep';
import { flattenPath } from '@forge/drawing/geometry/path';
import type { Anchor, PathData } from '@forge/drawing/model/types';
import type { Vec } from '@forge/drawing/math/matrix';

const A = (x: number, y: number, ix = x, iy = y, ox = x, oy = y): Anchor => ({ x, y, ix, iy, ox, oy });
const segDist = (p: Vec, a: Vec, b: Vec) => { const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)); return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t); };
/** Largest distance from any point of A's outline to B's outline, both ways. */
const deviation = (P: RingSet, Q: RingSet) => {
  const one = (X: RingSet, Y: RingSet) => { let m = 0; for (const r of X) for (const p of r) { let d = Infinity; for (const q of Y) for (let i = 0; i < q.length; i++) d = Math.min(d, segDist(p, q[i], q[(i + 1) % q.length])); m = Math.max(m, d); } return m; };
  return Math.max(one(P, Q), one(Q, P));
};
const region = (s: Store, id: string) => regionOf(s, id, s.parentWorld(id), 0.005);
const union = (s: Store, ids: string[]) => ids.map((id) => region(s, id)).reduce((a, b) => engine().boolean('union', a, 1, b, 1));

/** Half of a small bottle (about 10 × 40 px), like the shapes that puffed up. */
const half = (): PathData => [{ closed: true, nodes: [A(5, 0, 5, 0, 2, 0), A(0, 20, 0, 8, 0, 34), A(5, 40, 1, 40, 5, 40), A(5.6, 20)] }];

describe('path operations keep the original curves', () => {
  it('Union of a small shape and its mirror image matches their outline exactly', () => {
    const s = new Store(), p = s.insertionParent();
    const a = createNode({ type: 'path', d: half() }), b = createNode({ type: 'path', d: half(), transform: { x: 10.4, y: 0, rotation: 0, scaleX: -1, scaleY: 1, pivotX: 0, pivotY: 0 } });
    s.insert(a, p); s.insert(b, p);
    const truth = union(s, [a.id, b.id]);
    s.setSelection([a.id, b.id]);
    createBoolean(s, 'union');
    const r = s.get(s.selection[0])!;
    expect(r.type).toBe('path');
    expect(deviation(region(s, r.id), truth)).toBeLessThan(0.02);
    // The original curves, not a fitted chain of many little ones.
    expect((r as { d: PathData }).d[0].nodes.length).toBeLessThanOrEqual(8);
  });
  it('Difference of an ellipse keeps its arcs; Pathfinder and Division too', () => {
    for (const op of ['difference', 'minusBack', 'crop', 'division'] as const) {
      const s = new Store(), p = s.insertionParent();
      const e = createNode({ type: 'ellipse', w: 30, h: 18 }), r = createNode({ type: 'rect', w: 14, h: 30, transform: { x: 20, y: -5, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 } });
      s.insert(e, p); s.insert(r, p);
      const E = region(s, e.id), R = region(s, r.id), eng = engine();
      s.setSelection([e.id, r.id]);
      let truth: RingSet;
      if (op === 'difference') { truth = eng.boolean('subtract', E, 1, R, 1); createBoolean(s, 'subtract'); }
      else if (op === 'minusBack') { truth = eng.boolean('subtract', R, 1, E, 1); pathfinder(s, 'minusBack'); }
      else if (op === 'crop') { truth = eng.boolean('intersect', E, 1, R, 1); pathfinder(s, 'crop'); }
      else { truth = eng.boolean('subtract', E, 1, R, 1); division(s); }
      const out = s.selection.map((id) => region(s, id)).reduce((a, b) => eng.boolean('union', a, 1, b, 1), [] as RingSet);
      if (op === 'division') truth = eng.boolean('union', truth, 1, eng.boolean('intersect', E, 1, R, 1), 1);
      expect(deviation(out, truth), op).toBeLessThan(0.02);
      for (const id of s.selection) expect((s.get(id) as { d: PathData }).d.reduce((a, sp) => a + sp.nodes.length, 0), op).toBeLessThanOrEqual(8);
    }
  });
  it('a cubic piece is the exact part of the curve', () => {
    const c = { p0: { x: 0, y: 0 }, c1: { x: 10, y: 30 }, c2: { x: 40, y: -20 }, p3: { x: 50, y: 10 } };
    const q = subCubic(c, 0.2, 0.7), at = (b: Vec[], t: number) => { const u = 1 - t; return { x: u * u * u * b[0].x + 3 * u * u * t * b[1].x + 3 * u * t * t * b[2].x + t * t * t * b[3].x, y: u * u * u * b[0].y + 3 * u * u * t * b[1].y + 3 * u * t * t * b[2].y + t * t * t * b[3].y }; };
    const full = [c.p0, c.c1, c.c2, c.p3];
    for (const f of [0, 0.3, 0.5, 1]) { const a = at(q, f), b = at(full, 0.2 + 0.5 * f); expect(a.x).toBeCloseTo(b.x, 9); expect(a.y).toBeCloseTo(b.y, 9); }
    const r = subCubic(c, 0.7, 0.2);
    expect(r[0].x).toBeCloseTo(q[3].x, 9);
  });
  it('a ring that does not come from the sources is left to the curve fitter', () => {
    const src = new CurveSource([[{ closed: true, nodes: [A(0, 0), A(10, 0), A(10, 10)] }]]);
    expect(rebuildRing([{ x: 100, y: 100 }, { x: 120, y: 100 }, { x: 110, y: 130 }], src)).toBeNull();
    // A square's own ring comes straight back as its four corners.
    const sq: PathData = [{ closed: true, nodes: [A(0, 0), A(20, 0), A(20, 20), A(0, 20)] }];
    const ring = flattenPath(sq, 0.1)[0].pts;
    const back = rebuildRing(ring, new CurveSource([sq]))!;
    expect(back.nodes.map((n) => [Math.round(n.x), Math.round(n.y)]).sort()).toEqual([[0, 0], [0, 20], [20, 0], [20, 20]]);
  });
});

describe('flip several objects together', () => {
  it('H flips the selection as one: the objects swap sides', () => {
    const s = new Store(), p = s.insertionParent();
    const a = createNode({ type: 'rect', w: 10, h: 10 }), b = createNode({ type: 'rect', w: 20, h: 10, transform: { x: 50, y: 30, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 } });
    s.insert(a, p); s.insert(b, p);
    s.setSelection([a.id, b.id]);
    flip(s, 'x');
    const ba = worldBounds(s, a.id)!, bb = worldBounds(s, b.id)!;
    expect(ba.x).toBeCloseTo(60, 6); expect(ba.y).toBeCloseTo(0, 6);
    expect(bb.x).toBeCloseTo(0, 6); expect(bb.y).toBeCloseTo(30, 6);
    flip(s, 'y');
    expect(worldBounds(s, a.id)!.y).toBeCloseTo(30, 6);
    expect(worldBounds(s, b.id)!.y).toBeCloseTo(0, 6);
  });
  it('one object still flips in place', () => {
    const s = new Store(), p = s.insertionParent();
    const a = createNode({ type: 'rect', w: 10, h: 10, transform: { x: 40, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 5, pivotY: 5 } });
    s.insert(a, p); s.setSelection([a.id]);
    flip(s, 'x');
    expect(s.get(a.id)!.transform.scaleX).toBe(-1);
    expect(worldBounds(s, a.id)!.x).toBeCloseTo(40, 6);
  });
});
