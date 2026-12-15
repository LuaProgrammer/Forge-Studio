import { describe, expect, it } from 'vitest';
import { ADDABLE, defaultEffect, runEffect, type EffectKind, type PathEffect } from '@forge/drawing/geometry/effects';
import { flattenPath, pathBounds } from '@forge/drawing/geometry/path';
import type { Anchor, PathData } from '@forge/drawing/model/types';

const A = (x: number, y: number): Anchor => ({ x, y, ix: x, iy: y, ox: x, oy: y });
const open = (...p: [number, number][]): PathData => [{ closed: false, nodes: p.map(([x, y]) => A(x, y)) }];
const closed = (...p: [number, number][]): PathData => [{ closed: true, nodes: p.map(([x, y]) => A(x, y)) }];
const run = (k: EffectKind, d: PathData, o: Partial<PathEffect> = {}, src?: PathData) => runEffect(d, { ...defaultEffect(k, 'x', 2), ...o }, src);
const finite = (d: PathData) => d.every((sp) => sp.nodes.every((n) => [n.x, n.y, n.ix, n.iy, n.ox, n.oy].every(Number.isFinite)));
const near = (a: number, b: number, t = 0.5) => Math.abs(a - b) < t;

describe('Inkscape path effects (batch 2)', () => {
  it('every addable effect runs on a plain path without NaN', () => {
    const d: PathData = [...open([0, 0], [40, 30], [80, 0], [120, 40], [160, 10]), ...closed([0, 60], [60, 60], [60, 100], [0, 100])];
    for (const [k] of ADDABLE) { if (k === 'pattern') continue; const out = run(k, d); expect(finite(out), k).toBe(true); }
  });
  it('Stitch Sub-Paths: count stitches between two guides, a straight line by default', () => {
    const out = run('stitch', [...open([0, 0], [100, 0]), ...open([0, 50], [100, 50])], { count: 6 });
    expect(out.length).toBe(6);
    expect(near(out[0].nodes[0].y, 0) && near(out[0].nodes[out[0].nodes.length - 1].y, 50)).toBe(true);
    // A picked stitch shape (a zig-zag) is stretched across.
    const z = run('stitch', [...open([0, 0], [100, 0]), ...open([0, 50], [100, 50])], { count: 3 }, open([0, 0], [5, 3], [10, 0]));
    expect(z.length).toBe(3);
    expect(z[0].nodes.length).toBe(3);
  });
  it('Interpolate Sub-Paths: steps blended shapes, ends kept', () => {
    const out = run('interpolate', [...closed([0, 0], [10, 0], [10, 10], [0, 10]), ...closed([100, 0], [140, 0], [140, 40], [100, 40])], { steps: 4 });
    expect(out.length).toBe(4);
    const mid = pathBounds([out[1]])!;
    expect(mid.x > 10 && mid.x < 100).toBe(true);
  });
  it('Rotate Copies: n copies around the centre; Fuse melts them', () => {
    const petal = closed([45, 0], [55, 0], [55, 40], [45, 40]);
    expect(run('rotatecopies', petal, { copies: 4, rotAngle: 90, oy: 30 }).length).toBe(4);
    const fused = run('rotatecopies', petal, { copies: 4, rotAngle: 90, oy: 15, fuse: true });
    expect(fused.length).toBe(1);
  });
  it('Mirror Symmetry: the mirror image across the vertical midline; fused halves make one shape', () => {
    const tri = closed([0, 0], [40, 20], [0, 40]);
    const out = run('mirror', tri, { axisOffset: 20 });
    expect(out.length).toBe(2);
    const b = pathBounds(out)!;
    expect(near(b.x, 0) && near(b.w, 80)).toBe(true);
    expect(run('mirror', closed([0, 0], [60, 0], [60, 20], [0, 20]), { fuse: true, axisOffset: 0 }).length).toBe(1);
  });
  it('Knot: a self-crossing path is cut at the crossing', () => {
    const x = open([0, 0], [100, 100], [100, 0], [0, 100]);
    const out = run('knot', x, { gap: 10 });
    expect(out.length).toBe(2);
  });
  it('Von Koch: the Koch generator multiplies the segments by 4 each generation', () => {
    const out = run('vonkoch', open([0, 0], [90, 0]), { generations: 2 });
    expect(out.length).toBe(16);
    expect(run('vonkoch', open([0, 0], [90, 0]), { generations: 2, drawAll: true }).length).toBe(1 + 4 + 16);
  });
  it('Construct Grid, Ruler, Bounding Box, Show Handles', () => {
    expect(run('grid', open([0, 0], [0, 10], [10, 10]), { nx: 3, ny: 2 }).length).toBe(4 + 3);
    const r = run('ruler', open([0, 0], [100, 0]), { markDistance: 10, border: 'none' });
    expect(r.length).toBe(1 + 11);
    expect(pathBounds(run('bbox', closed([0, 0], [50, 10], [20, 70])))).toEqual({ x: 0, y: 0, w: 50, h: 70 });
    expect(run('handles', open([0, 0], [50, 0], [50, 50]), { showHandles: false }).length).toBe(1 + 3);
  });
  it('BSpline and Interpolate Points smooth the path; Simplify cuts nodes', () => {
    const z = open([0, 0], [30, 60], [60, 0], [90, 60]);
    const bs = run('bspline', z);
    expect(bs[0].nodes.length).toBe(4);
    expect(near(bs[0].nodes[1].x, 30) && bs[0].nodes[1].y < 60).toBe(true);
    const ip = run('interppoints', z);
    expect(ip[0].nodes[1].x).toBe(30);
    expect(ip[0].nodes[1].ox).not.toBe(30);
    const many = open(...Array.from({ length: 200 }, (_, i) => [i, Math.sin(i / 20) * 20] as [number, number]));
    expect(run('simplify', many)[0].nodes.length).toBeLessThan(40);
  });
  it('Extrude: the path, its moved copy and the joining lines', () => {
    const out = run('extrude', closed([0, 0], [40, 0], [40, 40], [0, 40]), { dx: 10, dy: -10 });
    expect(out.length).toBe(2 + 2);
  });
  it('Gears: one gear per centre, sized from the third node', () => {
    const out = run('gears', open([20, 0], [20, 20], [20, 40], [80, 40]), { teeth: 10, phi: 20 });
    expect(out.length).toBe(2);
    const b = pathBounds([out[0]])!;
    expect(near(b.w / 2, 20 + 4, 2.5)).toBe(true);
  });
  it('Circles and ellipses through points', () => {
    const c = pathBounds(run('circle3', open([0, 0], [20, 20], [40, 0])))!;
    expect(near(c.w, 40, 0.2) && near(c.h, 40, 0.2)).toBe(true);
    const r = pathBounds(run('circleradius', open([50, 50], [80, 50])))!;
    expect(near(r.w, 60, 0.2)).toBe(true);
    // Five points on the ellipse x²/50² + y²/20² = 1.
    const P = [0, 1.1, 2.3, 3.6, 5].map((t) => [50 * Math.cos(t), 20 * Math.sin(t)] as [number, number]);
    const e = pathBounds(run('ellipse5', open(...P)))!;
    expect(near(e.w, 100, 0.5) && near(e.h, 40, 0.5)).toBe(true);
    const fit = pathBounds(run('pts2ellipse', open(...P), { method: 'circle' }))!;
    expect(near(fit.w, fit.h, 0.1)).toBe(true);
    const st = flattenPath(run('pts2ellipse', open([0, 0], [60, 0], [30, 50]), { method: 'steiner' }), 0.05)[0].pts;
    // The Steiner ellipse passes through the three vertices.
    const seg = (v: number[], p: { x: number; y: number }, q: { x: number; y: number }) => { const dx = q.x - p.x, dy = q.y - p.y, t = Math.max(0, Math.min(1, ((v[0] - p.x) * dx + (v[1] - p.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p.x + dx * t - v[0], p.y + dy * t - v[1]); };
    for (const v of [[0, 0], [60, 0], [30, 50]]) expect(Math.min(...st.map((p, i) => seg(v, p, st[(i + 1) % st.length])))).toBeLessThan(0.2);
  });
});
