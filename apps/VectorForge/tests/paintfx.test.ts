// Appearance effects: Offset Path stays true to the outline (no swelling), and every effect (VectorCraft's too) runs.
import { describe, it, test, expect } from 'vitest';
import { fxGeometry, PAINT_FX, defaultPaintFx } from '@forge/drawing/paint/paintfx';
import { flattenPath } from '@forge/drawing/geometry/path';
test('offset not swollen', () => {
  const a = (x: number, y: number) => ({ x, y, ix: x, iy: y, ox: x, oy: y });
  const d = [{ closed: true, nodes: [a(0, 0), a(400, 0), a(400, 440), a(0, 440)] }];
  for (const dist of [1.5, 10, -5]) {
    const o = fxGeometry(d, [{ id: 'x', kind: 'offset', on: true, distance: dist }]);
    const pts = flattenPath(o, 0.05).flatMap((r) => r.pts);
    // Distance to the rectangle outline should be ~|dist| everywhere.
    let worst = 0;
    for (const p of pts) {
      const dx = Math.max(-p.x, 0, p.x - 400), dy = Math.max(-p.y, 0, p.y - 440);
      const outside = dx > 0 || dy > 0;
      const dd = outside ? Math.hypot(dx, dy) : -Math.min(p.x, 400 - p.x, p.y, 440 - p.y);
      worst = Math.max(worst, Math.abs(dd - dist));
    }
    expect(worst).toBeLessThan(0.3);
  }
});

import { WARP_STYLES } from '@forge/drawing/paint/fxshapes';
import { pathBounds } from '@forge/drawing/geometry/path';
const pt = (x: number, y: number) => ({ x, y, ix: x, iy: y, ox: x, oy: y });
const d = [{ closed: true, nodes: [pt(0, 0), pt(100, 0), pt(100, 60), pt(0, 60)] }];
test('all fx run', () => {
  for (const [k] of PAINT_FX) {
    const o = fxGeometry(d, [defaultPaintFx(k, 'x')]);
    const b = pathBounds(o)!;
    expect(Number.isFinite(b.w)).toBe(true);
  }
  for (const [st] of WARP_STYLES) { const b = pathBounds(fxGeometry(d, [{ ...defaultPaintFx('warp', 'w'), style: st }]))!; expect(Number.isFinite(b.w)).toBe(true); }
});

describe('pattern placement', () => {
  it('adds the offset and rotation to where align puts the tiles, and stretches height with scaleY', async () => {
    const { patternCell, patternPlacement } = await import('@forge/drawing/paint/patterns');
    const p = { type: 'pattern', svg: '', w: 20, h: 10, name: 't', tile: 'grid', scale: 200, scaleY: 50, spacingX: 0, spacingY: 0, align: 0, dx: 5, dy: -3, rotation: 90 } as const;
    const c = patternCell(p as never);
    expect([c.tw, c.th]).toEqual([40, 5]);
    const pl = patternPlacement(p as never, { x: 10, y: 20, w: 100, h: 100 });
    expect(pl.x).toBe(15); expect(pl.y).toBe(17); expect(pl.angle).toBeCloseTo(Math.PI / 2);
  });
});
