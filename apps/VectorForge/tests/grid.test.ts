// The shared canvas grid (packages/drawing/src/grid.ts): crossings, lines, cells and how it adapts to the zoom.
import { describe, expect, it } from 'vitest';
import { fullGrid, gridAxis, gridCell, gridLinePoint, gridPoint, gridSnap, gridView, GRID_TYPES, type GridType } from '@forge/drawing/grid';
import { flattenPath } from '@forge/drawing/geometry/path';

const page = { w: 256, h: 256 };
const view = (type: GridType, o = {}, zoom = 4) => gridView(fullGrid({ type, spacing: 16, show: true, ...o }), page, zoom);
const ring = (d: ReturnType<typeof gridCell>) => flattenPath(d!, 0.005)[0].pts;
const area = (p: { x: number; y: number }[]) => Math.abs(p.reduce((a, q, i) => { const n = p[(i + 1) % p.length]; return a + q.x * n.y - n.x * q.y; }, 0) / 2);
const inside = (p: { x: number; y: number }, r: { x: number; y: number }[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i].y > p.y) !== (r[j].y > p.y) && p.x < ((r[j].x - r[i].x) * (p.y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c; return c; };
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

describe('grid', () => {
  for (const [type] of GRID_TYPES) for (const rotation of [0, 23]) it(`${type}${rotation ? ', turned' : ''}: the cell holds the point, its corners are crossings, its sides are lines`, () => {
    const v = view(type, { rotation, x: 3, y: -5 });
    for (let i = 0; i < 60; i++) {
      const p = { x: rnd() * 250 + 3, y: rnd() * 250 + 3 }, d = gridCell(v, p)!;
      expect(d).toBeTruthy();
      const r = ring(d);
      expect(inside(p, r)).toBe(true);
      for (const n of d[0].nodes) if (!n.smooth) { const q = gridPoint(v, n); expect(Math.hypot(q.x - n.x, q.y - n.y)).toBeLessThan(1e-3); }
      for (const q of r) { const l = gridLinePoint(v, q); expect(Math.hypot(l.x - q.x, l.y - q.y)).toBeLessThan(0.03); }
      // No line runs through the cell: the nearest line from a point inside is on its edge.
      const l = gridLinePoint(v, p), near = Math.min(...r.map((a, k) => { const b = r[(k + 1) % r.length], dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y); }));
      // (a spiral's line is measured along the ray from its middle, which is a little longer)
      expect(Math.hypot(l.x - p.x, l.y - p.y)).toBeGreaterThan(near - 0.05);
    }
  });
  it('known cell sizes', () => {
    const c = (t: GridType, o = {}) => area(ring(gridCell(view(t, o), { x: 101, y: 91 })));
    expect(c('rect')).toBeCloseTo(256, 3);
    expect(c('rectangle', { spacingY: 8 })).toBeCloseTo(128, 3);
    expect(c('diagonal')).toBeCloseTo(256, 3);
    expect(c('iso30')).toBeCloseTo(256 * Math.sin(Math.PI / 3), 3);
    expect(c('tri')).toBeCloseTo((256 * Math.sqrt(3)) / 4, 3);
    expect(c('hex')).toBeCloseTo((256 * 3 * Math.sqrt(3)) / 2, 3);
    expect(c('thirds')).toBeCloseTo((256 / 3) ** 2, 3);
  });
  it('stays seen at any zoom, and wider cells keep the crossings of the fine ones', () => {
    for (const [type] of GRID_TYPES) for (const z of [0.002, 0.05, 0.4, 1, 30, 900]) {
      const v = view(type, {}, z), a = gridCell(v, { x: 60, y: 70 })!, r = ring(a), w = Math.max(...r.map((p) => p.x)) - Math.min(...r.map((p) => p.x));
      if (type !== 'thirds' && type !== 'golden' && type !== 'polar' && type !== 'spiral') { expect(w * z).toBeGreaterThan(5); expect(w * z).toBeLessThan(type === 'uneven' ? 4000 : 2200); }
    }
    const p = gridPoint(view('rect', {}, 0.1), { x: 333, y: 500 });
    expect(Math.abs(p.x % 16)).toBe(0); expect(Math.abs(p.y % 16)).toBe(0);
  });
  it('snaps to a crossing first, then to a line, and always when told to', () => {
    const v = view('rect');
    expect(gridSnap(v, { x: 33, y: 31 }, 2)).toEqual({ p: { x: 32, y: 32 }, on: 'crossing' });
    expect(gridSnap(v, { x: 33, y: 40 }, 2)).toEqual({ p: { x: 32, y: 40 }, on: 'line' });
    expect(gridSnap(v, { x: 39, y: 40.5 }, 2)).toBeNull();
    expect(gridSnap(v, { x: 39, y: 41 }, 2, true)).toEqual({ p: { x: 32, y: 48 }, on: 'crossing' });
  });
  it('guides land on lines running their way, or through a crossing', () => {
    expect(gridAxis(view('rect'), { x: 30, y: 5 }, 'x')).toBe(32);
    expect(gridAxis(view('rect'), { x: 30, y: 5 }, 'y')).toBe(0);
    const iso = view('iso30'), c = gridPoint(iso, { x: 50, y: 50 });
    expect(gridAxis(iso, { x: 50, y: 50 }, 'x')).toBeCloseTo(c.x, 6);
  });
  it('fills in what is missing and keeps numbers sane', () => {
    const g = fullGrid({ type: 'nope' as GridType, spacing: -4, show: true, cols: [0, NaN, 5] }, { color: '#123456' });
    expect(g.type).toBe('rect'); expect(g.spacing).toBe(0.01); expect(g.cols).toEqual([5]); expect(g.color).toBe('#123456');
  });
});
