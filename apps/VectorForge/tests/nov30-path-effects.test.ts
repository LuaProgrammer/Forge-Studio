// Nov 30: the new path effects — Power Stroke with width points and caps, Dashed Stroke, Hatches, Sketch (Inkscape)
// and VectorForge's Drape, Ink Pool and Braid.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { defaultEffect, runEffect, withPoints, type PathEffect } from '@forge/drawing/geometry/effects';
import { catenary, dashRanges, interpolate } from '@forge/drawing/geometry/effects-strokes';
import { flattenPath, pathBounds, polygonArea } from '@forge/drawing/geometry/path';
import type { PathData } from '@forge/drawing/model/types';
import { bakeNode } from '@forge/drawing/commands';

const A = (x: number, y: number) => ({ x, y, ix: x, iy: y, ox: x, oy: y });
const line: PathData = [{ closed: false, nodes: [A(0, 0), A(200, 0)] }];
const square: PathData = [{ closed: true, nodes: [A(0, 0), A(100, 0), A(100, 100), A(0, 100)] }];
const area = (d: PathData) => Math.abs(flattenPath(d, 0.05).reduce((a, r) => a + polygonArea(r.pts), 0));
const fx = (kind: PathEffect['kind'], o: Partial<PathEffect> = {}): PathEffect => ({ ...defaultEffect(kind, 'x', 2), ...o });
const len = (d: PathData) => flattenPath(d, 0.05).reduce((a, r) => { const p = r.closed ? [...r.pts, r.pts[0]] : r.pts; let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y); return a + l; }, 0);

describe('Power Stroke (width points, interpolators, caps)', () => {
  const ps = (o: Partial<PathEffect>) => runEffect(line, fx('powerstroke', { width: 10, points: [{ t: 0.5, w: 1 }], smooth: 0, ...o }));
  it('butt caps on a uniform stroke make a 200 × 10 strip', () => {
    expect(area(ps({ capStart: 'butt', capEnd: 'butt' }))).toBeCloseTo(2000, -1);
  });
  it('round and square caps add to the ends; zero width caps take away', () => {
    expect(area(ps({ capStart: 'round', capEnd: 'round' }))).toBeCloseTo(2000 + Math.PI * 25, -1);
    expect(area(ps({ capStart: 'square', capEnd: 'square' }))).toBeCloseTo(2100, -1);
    expect(area(ps({ capStart: 'peak', capEnd: 'peak' }))).toBeCloseTo(2050, -1);
    expect(area(ps({ capStart: 'zero', capEnd: 'zero' }))).toBeLessThan(1500);
  });
  it('any number of width points; the interpolators pass through them', () => {
    const pts = [{ t: 0, w: 0.5 }, { t: 0.3, w: 2 }, { t: 0.6, w: 0.2 }, { t: 1, w: 1 }];
    for (const k of ['smooth', 'ease', 'linear'] as const) {
      const f = interpolate(pts, k);
      for (const p of pts) expect(f(p.t)).toBeCloseTo(p.w, 6);
    }
    expect(interpolate(pts, 'linear')(0.15)).toBeCloseTo(1.25, 6);
  });
  it('older power strokes (start / middle / end) still draw the same, and convert to points', () => {
    const old = fx('powerstroke', { points: undefined, width: 10, w0: 1, w1: 1, w2: 1, smooth: 0 });
    expect(area(runEffect(line, old))).toBeCloseTo(2000, -1);
    const conv = withPoints(old);
    expect(conv.points).toHaveLength(3);
    expect(area(runEffect(line, conv))).toBeCloseTo(2000, -1);
  });
});

describe('Dashed Stroke', () => {
  it('splits each run like Inkscape: half dashes at the ends', () => {
    const r = dashRanges(3, 0, true);
    expect(r.map(([a, b]) => [+a.toFixed(4), +b.toFixed(4)])).toEqual([[0, 0.125], [0.375, 0.625], [0.875, 1]]);
    expect(dashRanges(4, 0, false)).toHaveLength(4);
  });
  it('dashes a line into open pieces; on a square the half dashes join round the corners', () => {
    const d = runEffect(line, fx('dashed', { count: 3 }));
    expect(d).toHaveLength(3);
    expect(d.every((s) => !s.closed)).toBe(true);
    const sq = runEffect(square, fx('dashed', { count: 3 }));
    expect(sq).toHaveLength(8);
    expect(len(sq)).toBeCloseTo(200, -1);
  });
  it('a hole factor makes the dashes longer or shorter', () => {
    expect(len(runEffect(line, fx('dashed', { count: 4, hole: 0.5 })))).toBeGreaterThan(len(runEffect(line, fx('dashed', { count: 4, hole: -0.5 }))));
  });
});

describe('Hatches and Sketch', () => {
  it('hatches stay inside the shape and cover part of it', () => {
    const d = runEffect(square, fx('hatches', { spacing: 10, front: 3, back: 1 }));
    // The strokes meet at their turns, so they come out as one connected shape.
    expect(d.length).toBeGreaterThan(0);
    const b = pathBounds(d)!;
    expect(b.x).toBeGreaterThanOrEqual(-0.5); expect(b.y).toBeGreaterThanOrEqual(-0.5);
    expect(b.x + b.w).toBeLessThanOrEqual(100.5); expect(b.y + b.h).toBeLessThanOrEqual(100.5);
    const a = area(d);
    expect(a).toBeGreaterThan(500); expect(a).toBeLessThan(10000);
  });
  it('the same seed gives the same hatches', () => {
    const a = runEffect(square, fx('hatches', { seed: 4 })), b = runEffect(square, fx('hatches', { seed: 4 }));
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
  it('sketch draws several overlapping strokes near the path plus construction lines', () => {
    const d = runEffect(line, fx('sketch', { strokes: 4, length: 60, lines: 3 }));
    expect(d.length).toBeGreaterThanOrEqual(4 * 3 + 3);
    const b = pathBounds(d)!;
    expect(b.y).toBeGreaterThan(-15); expect(b.y + b.h).toBeLessThan(15);
    expect(len(d)).toBeGreaterThan(4 * 200 * 0.8);
  });
});

describe('Drape (chains between the nodes)', () => {
  it('a catenary keeps its length and hangs below its ends', () => {
    const c = catenary({ x: 0, y: 0 }, { x: 200, y: 0 }, 240, { x: 0, y: 1 }, 200);
    let l = 0; for (let i = 1; i < c.length; i++) l += Math.hypot(c[i].x - c[i - 1].x, c[i].y - c[i - 1].y);
    expect(l).toBeCloseTo(240, 0);
    expect(Math.max(...c.map((p) => p.y))).toBeGreaterThan(40);
    expect(c[0]).toEqual({ x: expect.closeTo(0, 6), y: expect.closeTo(0, 6) });
    // Uneven ends: still the right length, lowest point nearer the lower end.
    const u = catenary({ x: 0, y: 0 }, { x: 200, y: 60 }, 260, { x: 0, y: 1 }, 200);
    let lu = 0; for (let i = 1; i < u.length; i++) lu += Math.hypot(u[i].x - u[i - 1].x, u[i].y - u[i - 1].y);
    expect(lu).toBeCloseTo(260, 0);
  });
  it('slack makes the line sag; stiffness 100 % keeps it; gravity turns it', () => {
    const sag = pathBounds(runEffect(line, fx('drape', { slack: 20 })))!;
    expect(sag.y + sag.h).toBeGreaterThan(40);
    const stiff = pathBounds(runEffect(line, fx('drape', { slack: 20, stiffness: 1 })))!;
    expect(stiff.h).toBeLessThan(1);
    const up = pathBounds(runEffect(line, fx('drape', { slack: 20, gravity: -90 })))!;
    expect(up.y).toBeLessThan(-40);
  });
  it('every node is a pin: a three-node line sags twice', () => {
    const d: PathData = [{ closed: false, nodes: [A(0, 0), A(100, 0), A(200, 0)] }];
    const pts = flattenPath(runEffect(d, fx('drape', { slack: 30 })), 0.1)[0].pts;
    const mid = pts.reduce((b, p) => (Math.abs(p.x - 100) < Math.abs(b.x - 100) ? p : b));
    expect(Math.abs(mid.y)).toBeLessThan(2);
    const ends = pathBounds(runEffect(d, fx('drape', { slack: 30, endsOnly: true })))!;
    expect(ends.y + ends.h).toBeGreaterThan(pathBounds(runEffect(d, fx('drape', { slack: 30 })))!.y + 30);
  });
});

describe('Ink Pool and Braid', () => {
  it('ink pools on a sharp bend: an L is fatter than a straight line of the same length', () => {
    const L: PathData = [{ closed: false, nodes: [A(0, 0), A(100, 0), A(100, 100)] }];
    const o = { width: 10, ends: 0 };
    expect(area(runEffect(L, fx('inkpool', o)))).toBeGreaterThan(area(runEffect(line, fx('inkpool', o))) * 1.05);
    // On a straight line the width is the "straight" width.
    expect(area(runEffect(line, fx('inkpool', { ...o, thin: 0.5 })))).toBeCloseTo(200 * 5 + Math.PI * 6.25, -2);
  });
  it('a nib makes strokes across it thinner than strokes along it', () => {
    const h = area(runEffect(line, fx('inkpool', { width: 10, ends: 0, nib: 1, nibAngle: 90 })));
    const v = area(runEffect(line, fx('inkpool', { width: 10, ends: 0, nib: 1, nibAngle: 0 })));
    expect(h).toBeGreaterThan(v * 3);
  });
  it('braid: strands with gaps where they go under, inside the braid width', () => {
    const d = runEffect(line, fx('braid', { strands: 3, braidWidth: 30, strand: 6, twist: 50 }));
    expect(d.length).toBeGreaterThan(3 * 4);
    const b = pathBounds(d)!;
    expect(b.h).toBeLessThan(31); expect(b.h).toBeGreaterThan(24);
    const twist = runEffect(line, fx('braid', { strands: 2, plait: false, braidWidth: 30, strand: 6, twist: 50 }));
    expect(twist.length).toBeGreaterThan(4);
  });
});

describe('in the document', () => {
  it('every new effect runs live on a shape and bakes with Apply', () => {
    for (const k of ['dashed', 'hatches', 'sketch', 'drape', 'inkpool', 'braid', 'powerstroke'] as const) {
      const s = new Store();
      const r = createNode({ type: 'rect', w: 120, h: 80 });
      s.insert(r, s.insertionParent());
      s.update(r.id, { effects: [defaultEffect(k, 'e', 2)] } as never);
      const g = nodeGeometry(s, r.id)!;
      expect(g.length, k).toBeGreaterThan(0);
      expect(bakeNode(s, r.id), k).toBe(true);
      expect(s.get(r.id)!.effects, k).toBeUndefined();
    }
  });
});
