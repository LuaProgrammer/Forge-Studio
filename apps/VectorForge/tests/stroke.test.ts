import { describe, expect, it } from 'vitest';
import { strokeOutline, dashPolyline } from '../src/core/geometry/stroke';
import { anchor, ellipsePath } from '@forge/drawing/geometry/path';
import type { PathData, Style } from '@forge/drawing/model/types';

const area = (rs: { x: number; y: number }[][]) => rs.reduce((t, r) => { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x + r[i].x) * (r[j].y - r[i].y); return t + a / 2; }, 0);
const st = (o: Partial<Style> = {}) => ({ strokeWidth: 10, lineJoin: 'miter' as CanvasLineJoin, lineCap: 'butt' as CanvasLineCap, miterLimit: 4, dash: [], fillRule: 'nonzero' as CanvasFillRule, ...o });
const line: PathData = [{ closed: false, nodes: [anchor(0, 0), anchor(100, 0)] }];
const square: PathData = [{ closed: true, nodes: [anchor(0, 0), anchor(100, 0), anchor(100, 100), anchor(0, 100)] }];
const A = (d: PathData, o: Partial<Style> = {}) => Math.abs(area(strokeOutline(d, st(o), 0.05)));

describe('stroke to path (Inkscape outline)', () => {
  it('caps: butt, square, round', () => {
    expect(A(line)).toBeCloseTo(1000, 0);
    expect(A(line, { lineCap: 'square' })).toBeCloseTo(1100, 0);
    expect(A(line, { lineCap: 'round' })).toBeCloseTo(1000 + Math.PI * 25, -1);
  });
  it('joins: miter, bevel, round on a square', () => {
    expect(A(square)).toBeCloseTo(110 * 110 - 90 * 90, 0);
    expect(A(square, { lineJoin: 'bevel' })).toBeCloseTo(4000 - 4 * 12.5, 0);
    expect(A(square, { lineJoin: 'round' })).toBeCloseTo(4000 - 4 * (25 - Math.PI * 25 / 4), -1);
  });
  it('miter falls back to bevel past the limit', () => {
    expect(A(square, { miterLimit: 1.2 })).toBeCloseTo(4000 - 4 * 12.5, 0);
  });
  it('inside and outside alignment', () => {
    expect(A(square, { strokeAlign: 'inside' })).toBeCloseTo(100 * 100 - 80 * 80, 0);
    expect(A(square, { strokeAlign: 'outside' })).toBeCloseTo(120 * 120 - 100 * 100, 0);
  });
  it('curves keep their width all round (circle ring)', () => {
    expect(A(ellipsePath(100, 100))).toBeCloseTo(Math.PI * 20 * 50, -1);
  });
  it('a path crossing itself has no hole where it overlaps', () => {
    const x: PathData = [{ closed: false, nodes: [anchor(0, 0), anchor(100, 100), anchor(100, 0), anchor(0, 100)] }];
    const len = 100 * Math.SQRT2 * 2 + 100;
    expect(A(x)).toBeGreaterThan(len * 10 - 2 * 10 * 10 * Math.SQRT2 - 60);
  });
  it('dashes', () => {
    expect(dashPolyline([{ x: 0, y: 0 }, { x: 100, y: 0 }], false, [10, 10]).length).toBe(5);
    expect(A(line, { dash: [10, 10] })).toBeCloseTo(500, 0);
  });
});
