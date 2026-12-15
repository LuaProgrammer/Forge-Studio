import { describe, expect, it } from 'vitest';
import { apply, invert, matrixToTransform, movePivot, multiply, transformToMatrix } from '@forge/drawing/math/matrix';
import { parsePathData } from '@forge/drawing/geometry/svgpath';
import { ellipsePath, flattenPath, pathBounds, pathToSVG, polygonArea, rectPath, splitSegment } from '@forge/drawing/geometry/path';
import { decodeRings, encodeRings, jsEngine } from '@forge/drawing/geometry/boolean';
import { fitRing } from '@forge/drawing/geometry/fit';
import { radialAngles, wedgeGeometry } from '@forge/drawing/geometry/compute';
import { createNode } from '@forge/drawing/model/factory';

const sq = (x: number, y: number, s: number) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }];
const area = (rs: { x: number; y: number }[][]) => rs.reduce((a, r) => a + polygonArea(r), 0);

describe('matrix', () => {
  it('pivot stays fixed under rotation/scale', () => {
    const t = { x: 10, y: 20, rotation: 37, scaleX: 2, scaleY: 0.5, pivotX: 5, pivotY: 7 };
    const p = apply(transformToMatrix(t), { x: 5, y: 7 });
    expect(p.x).toBeCloseTo(15); expect(p.y).toBeCloseTo(27);
  });
  it('decompose round-trips', () => {
    const t = { x: -3, y: 4, rotation: -120, scaleX: 1.5, scaleY: -2, pivotX: 8, pivotY: -1 };
    const t2 = matrixToTransform(transformToMatrix(t), 8, -1);
    const a = transformToMatrix(t), b = transformToMatrix(t2);
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v));
  });
  it('movePivot does not move the node', () => {
    const t = { x: 1, y: 2, rotation: 30, scaleX: 2, scaleY: 3, pivotX: 0, pivotY: 0 };
    const a = transformToMatrix(t), b = transformToMatrix(movePivot(t, 10, 20));
    a.forEach((v, i) => expect(b[i]).toBeCloseTo(v));
  });
  it('invert', () => {
    const m = transformToMatrix({ x: 3, y: 4, rotation: 10, scaleX: 2, scaleY: 3, pivotX: 1, pivotY: 1 });
    const id = multiply(m, invert(m));
    [1, 0, 0, 1, 0, 0].forEach((v, i) => expect(id[i]).toBeCloseTo(v));
  });
});

describe('svg path parsing', () => {
  it('parses all commands incl. relative, arcs and packed flags', () => {
    const d = parsePathData('M10 10h20v20H10z m40 0 c10 0 10 10 0 10 s-10 -10 0 -10 Q70 0 80 10 T100 10 a10 10 0 01-20 0 L 60 40');
    expect(d.length).toBe(2);
    expect(d[0].closed).toBe(true);
    expect(d[0].nodes.length).toBe(4);
    const b = pathBounds(d)!;
    expect(b.x).toBeCloseTo(10);
    expect(b.y).toBeLessThan(10);
  });
  it('round-trips through pathToSVG', () => {
    const src = 'M0 0 L10 0 C15 0 20 5 20 10 L0 10 Z';
    const again = parsePathData(pathToSVG(parsePathData(src)));
    expect(pathToSVG(again)).toBe(pathToSVG(parsePathData(src)));
  });
  it('circle arc yields correct area', () => {
    const d = parsePathData('M0 50 A50 50 0 1 0 100 50 A50 50 0 1 0 0 50 Z');
    const rings = flattenPath(d, 0.01);
    expect(Math.abs(polygonArea(rings[0].pts))).toBeCloseTo(Math.PI * 2500, -1);
  });
});

describe('shapes', () => {
  it('rounded rect bounds & ellipse area', () => {
    expect(pathBounds(rectPath(100, 50, [10, 10, 10, 10]))).toEqual({ x: 0, y: 0, w: 100, h: 50 });
    const e = flattenPath(ellipsePath(100, 100), 0.01)[0].pts;
    expect(Math.abs(polygonArea(e))).toBeCloseTo(Math.PI * 2500, -1);
  });
  it('splitSegment keeps the curve', () => {
    const d = ellipsePath(100, 100);
    const before = flattenPath(d, 0.01)[0].pts;
    splitSegment(d[0], 0, 0.5);
    expect(d[0].nodes.length).toBe(5);
    const after = flattenPath(d, 0.01)[0].pts;
    expect(Math.abs(polygonArea(after))).toBeCloseTo(Math.abs(polygonArea(before)), 0);
  });
});

describe('JS boolean engine', () => {
  const a = [sq(0, 0, 10)], b = [sq(5, 5, 10)];
  it('ops', () => {
    expect(Math.abs(area(jsEngine.boolean('union', a, 0, b, 0)))).toBeCloseTo(175);
    expect(Math.abs(area(jsEngine.boolean('subtract', a, 0, b, 0)))).toBeCloseTo(75);
    expect(Math.abs(area(jsEngine.boolean('intersect', a, 0, b, 0)))).toBeCloseTo(25);
  });
  it('xor has two pieces', () => {
    expect(jsEngine.boolean('exclude', a, 0, b, 0).length).toBeGreaterThanOrEqual(2);
  });
  it('offset', () => {
    const out = jsEngine.offset(a, 0, 1);
    const inn = jsEngine.offset(a, 0, -1);
    expect(Math.abs(area(out))).toBeGreaterThan(140);
    expect(Math.abs(area(inn))).toBeCloseTo(64, 0);
  });
  it('alpha bleed fills colour only', () => {
    const px = new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0]);
    jsEngine.alphaBleed(px, 3, 1);
    expect([...px]).toEqual([255, 0, 0, 255, 255, 0, 0, 0, 255, 0, 0, 0]);
  });
  it('wire encoding round-trips', () => {
    const rs = [sq(0, 0, 1), sq(2, 2, 3)];
    expect(decodeRings(encodeRings(rs))).toEqual(rs);
  });
});

describe('curve fitting', () => {
  it('square polygon stays 4 corner nodes', () => {
    const sp = fitRing(sq(0, 0, 100), true);
    expect(sp.nodes.length).toBe(4);
  });
  it('flattened circle fits to few smooth nodes with same area', () => {
    const pts = flattenPath(ellipsePath(200, 200), 0.05)[0].pts;
    const sp = fitRing(pts, true, 0.3);
    expect(sp.nodes.length).toBeLessThanOrEqual(12);
    const back = flattenPath([sp], 0.05)[0].pts;
    expect(Math.abs(polygonArea(back))).toBeCloseTo(Math.PI * 10000, -2);
  });
});

describe('radial generator', () => {
  it('wedge angles tile the sweep', () => {
    const n = createNode({ type: 'radial' });
    n.params = { ...n.params, mode: 'wedge', count: 4, sweep: 360, startAngle: 0 };
    expect(radialAngles(n.params)).toEqual([45, 135, 225, 315]);
    expect(wedgeGeometry(n).length).toBe(4);
  });
  it('clone mode with partial sweep includes both ends', () => {
    const n = createNode({ type: 'radial' });
    n.params = { ...n.params, mode: 'clone', count: 3, sweep: 90, startAngle: -45 };
    expect(radialAngles(n.params)).toEqual([-45, 0, 45]);
  });
  it('wedge gap produces parallel edges', () => {
    const n = createNode({ type: 'radial' });
    n.params = { ...n.params, mode: 'wedge', count: 2, sweep: 360, startAngle: 0, innerRadius: 50, outerRadius: 100, gap: 10 };
    const b = pathBounds(wedgeGeometry(n))!;
    expect(b.w).toBeLessThanOrEqual(200);
  });
});

import { Store } from '@forge/drawing/model/store';
import { Snapper } from '../src/core/snapping/snapper';
import { SpatialIndex } from '../src/core/snapping/spatial-index';

describe('snapping', () => {
  const setup = () => {
    const s = new Store();
    const a = createNode({ type: 'rect', w: 100, h: 50 });
    a.transform.x = 200; a.transform.y = 100;
    s.insert(a, s.doc.root[0]);
    const sn = new Snapper(s);
    sn.prepare([], { x: -1000, y: -1000, w: 3000, h: 3000 });
    return sn;
  };
  it('snaps edges to other objects within threshold and reports guides + distances', () => {
    const sn = setup();
    const r = sn.snapRect({ x: 203.4, y: 180.2, w: 40, h: 40 }, 1);
    expect(r.dx).toBeCloseTo(-3.4);
    expect(r.lines.some((l) => l.axis === 'x' && l.pos === 200)).toBe(true);
    expect(r.distances.some((d) => Math.abs(d.value - 30) < 0.5)).toBe(true);
  });
  it('snaps points to the symmetry center and mirror lines (extra targets)', () => {
    const sn = setup();
    sn.extra = () => ({ points: [{ x: 600, y: 600 }], lines: [[{ x: 500, y: -1000 }, { x: 500, y: 3000 }]], name: 'Symmetry' });
    expect(sn.snapPoint({ x: 602, y: 603 }, 1).p).toEqual({ x: 600, y: 600 });
    const q = sn.snapPoint({ x: 503.5, y: 900.3 }, 1);
    expect(q.p.x).toBeCloseTo(500); expect(q.p.y).toBeCloseTo(900.3);
    expect(q.hint?.text).toMatch(/symmetry line/);
  });
  it('falls back to the integer pixel grid, Alt bypasses', () => {
    const sn = setup();
    const r = sn.snapRect({ x: 600.4, y: 700.7, w: 10, h: 10 }, 1);
    expect(r.dx).toBeCloseTo(-0.4); expect(r.dy).toBeCloseTo(0.3);
    expect(sn.snapRect({ x: 600.4, y: 700.7, w: 10, h: 10 }, 1, true)).toMatchObject({ dx: 0, dy: 0 });
  });
  it('spatial index queries', () => {
    const ix = new SpatialIndex<string>(64);
    ix.insert('a', { x: 0, y: 0, w: 10, h: 10 });
    ix.insert('b', { x: 500, y: 500, w: 10, h: 10 });
    expect([...ix.query({ x: -5, y: -5, w: 20, h: 20 }).keys()]).toEqual(['a']);
    expect(ix.query({ x: -1e6, y: -1e6, w: 2e6, h: 2e6 }).size).toBe(2);
  });
});
