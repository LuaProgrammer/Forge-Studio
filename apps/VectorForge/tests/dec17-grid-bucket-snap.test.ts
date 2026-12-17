// Dec 17: the grid in use: snapping goes to it before alignment, the Paint Bucket fills and cuts its cells.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { gridCell } from '@forge/drawing/grid';
import { flattenPath, polygonArea } from '@forge/drawing/geometry/path';
import { Snapper } from '../src/core/snapping/snapper';
import { bucketCell } from '../src/core/tools/ink-tools';
import { patchGrid, shownGrid } from '../src/core/docgrid';

const setup = () => { const s = new Store(); s.doc.width = s.doc.height = 256; patchGrid(s.doc, { type: 'rect', spacing: 16, show: true }); return s; };
const all = { x: 0, y: 0, w: 256, h: 256 };
const rect = (s: Store, x: number, y: number, w: number, h: number) => { const n = createNode({ type: 'rect', w, h }); n.transform.x = x; n.transform.y = y; s.insert(n, s.insertionParent()); return n.id; };
const area = (r: { x: number; y: number }[][]) => Math.abs(r.reduce((a, q) => a + polygonArea(q), 0));

describe('grid snapping', () => {
  it('a point always lands on a crossing, also next to an object it would line up with', () => {
    const s = setup(); rect(s, 37, 100, 20, 20);
    const sn = new Snapper(s); sn.prepare([], all);
    const r = sn.snapPoint({ x: 38, y: 39 }, 2);
    expect(r.p).toEqual({ x: 32, y: 32 }); expect(r.hint?.text).toContain('grid');
  });
  it('nearby only: a crossing, then a line, then nothing', () => {
    const s = setup(), sn = new Snapper(s); sn.settings.gridAlways = false; sn.settings.pixel = false; sn.settings.artboard = false; sn.prepare([], all);
    expect(sn.snapPoint({ x: 35, y: 34 }, 2).p).toEqual({ x: 32, y: 32 });
    expect(sn.snapPoint({ x: 33, y: 40 }, 2).p).toEqual({ x: 32, y: 40 });
    expect(sn.snapPoint({ x: 40, y: 40.5 }, 2).p).toEqual({ x: 40, y: 40.5 });
  });
  it('a hidden grid does nothing; a closer node wins', () => {
    const s = setup(); rect(s, 33.5, 33.5, 60, 60);
    const sn = new Snapper(s); sn.prepare([], all);
    expect(sn.snapPoint({ x: 33.4, y: 33.4 }, 4).p).toEqual({ x: 33.5, y: 33.5 });
    s.doc.grid!.show = false;
    expect(sn.snapPoint({ x: 70.2, y: 220.4 }, 4).hint?.text ?? '').not.toContain('grid');
  });
  it('a moved box puts a corner on a crossing, and guides land on lines', () => {
    const s = setup(), id = rect(s, 3, 5, 40, 24), sn = new Snapper(s); sn.prepare([id], all);
    const r = sn.snapRect({ x: 50, y: 61, w: 40, h: 24 }, 2);
    expect([50 + r.dx, 61 + r.dy].concat([90 + r.dx, 85 + r.dy]).some((v) => Math.abs(v % 16) < 1e-6)).toBe(true);
    expect(sn.snapAxis('x', 71, 2, { x: 71, y: 9 })).toBe(64);
  });
});

describe('Paint Bucket on the grid', () => {
  it('an empty cell comes out whole; objects cut it', () => {
    const s = setup(), g = shownGrid(s.doc, 3, 600)!;
    const whole = bucketCell(s, { x: 40, y: 40 }, gridCell(g, { x: 40, y: 40 })!, 0.02)!;
    expect(whole.whole).toBe(true); expect(area(whole.rings)).toBeCloseTo(256, 3);
    rect(s, 32, 32, 8, 40);
    const cut = bucketCell(s, { x: 45, y: 40 }, gridCell(g, { x: 45, y: 40 })!, 0.02)!;
    expect(cut.whole).toBe(false); expect(area(cut.rings)).toBeCloseTo(128, 2); expect(cut.covering).toEqual([]);
    const inside = bucketCell(s, { x: 35, y: 40 }, gridCell(g, { x: 35, y: 40 })!, 0.02)!;
    expect(area(inside.rings)).toBeCloseTo(128, 2); expect(inside.covering.length).toBe(1);
  });
  it('ring cells keep their curves', () => {
    const s = setup(); patchGrid(s.doc, { type: 'polar', spacing: 20, spokes: 8 });
    const c = gridCell(shownGrid(s.doc, 3, 600)!, { x: 178, y: 128 })!;
    expect(area(flattenPath(c, 0.001).map((r) => r.pts))).toBeCloseTo((Math.PI * (60 ** 2 - 40 ** 2)) / 8, 1);
  });
});
