// Several fills and strokes, corner rounding, and bringing in VectorForge drawings.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cornerStyleIndex, expandCorners } from '@forge/motion/core/geometry/corners';
import { addPaint, copyPaints, fillsOf, movePaint, parseDash, removePaint, strokesOf } from '@forge/motion/core/model/paints';
import { newLayer } from '@forge/motion/core/model/project';
import { convertVforge, parseVforge } from '../src/io/vforge-convert';

const values = (L: any) => Object.fromEntries(Object.entries(L.props).map(([k, p]: any) => [k, p.v]));

describe('fills and strokes', () => {
  const layer = () => {
    const L: any = newLayer('shape', { kind: 'rect' });
    L.props.stroke.v = { ...L.props.stroke.v, type: 'solid' };
    return L;
  };

  it('numbers extra paints from 2, each with its own properties', () => {
    const L = layer();
    expect(addPaint(L, 'fill').id).toBe(2);
    expect(addPaint(L, 'stroke', undefined, 9).id).toBe(2);
    expect(addPaint(L, 'stroke').id).toBe(3);
    expect(L.props.fill2).toBeDefined();
    expect(L.props.strokeWidth2.v).toBe(9);
    removePaint(L, 'stroke', 2);
    expect(L.props.stroke2).toBeUndefined();
    expect(L.strokes.map((x: any) => x.id)).toEqual([3]);
    removePaint(L, 'stroke', 3);
    expect(L.strokes).toBeUndefined();
  });

  it('lists what is drawn, bottom first, with unset settings following the main stroke', () => {
    const L = layer();
    L.cap = 'square'; L.strokeAlign = 'inside';
    addPaint(L, 'fill');
    const a = addPaint(L, 'stroke', undefined, 3), b = addPaint(L, 'stroke', undefined, 5);
    a.hidden = true;
    b.align = 'outside';
    const ev = values(L);
    expect(fillsOf(L, ev).map((f) => f.id)).toEqual([undefined, 2]);
    const strokes = strokesOf(L, ev);
    expect(strokes.map((s) => s.id)).toEqual([undefined, 3]);
    expect(strokes[1]).toMatchObject({ width: 5, align: 'outside', cap: 'square' });
    expect(movePaint(L, 'stroke', 3, -1)).toBe(true);
    expect(movePaint(L, 'stroke', 3, -1)).toBe(false);
  });

  it('copies paints to another layer', () => {
    const L = layer(), T = newLayer('path') as any;
    addPaint(L, 'stroke', undefined, 7);
    L.dash = [4, 2];
    copyPaints(L, T, () => 'k');
    expect(T.strokes).toEqual(L.strokes);
    expect(T.strokes).not.toBe(L.strokes);
    expect(T.props.strokeWidth2.v).toBe(7);
    expect(T.dash).toEqual([4, 2]);
  });

  it('reads a dash pattern', () => {
    expect(parseDash('12, 6')).toEqual([12, 6]);
    expect(parseDash('0 0')).toEqual([]);
    expect(parseDash('')).toEqual([]);
  });
});

describe('corners', () => {
  const square = (r: number, style = 0) => [{ c: true, p: [[0, 0], [100, 0], [100, 100], [0, 100]].map(([x, y]) => [x, y, 0, 0, 0, 0, r, style]) }];

  it('leaves sharp paths as they are', () => {
    const s = square(0);
    expect(expandCorners(s)).toBe(s);
  });

  it('cuts each corner in two', () => {
    for (const style of ['round', 'inverted', 'chamfer']) {
      const out = expandCorners(square(20, cornerStyleIndex(style)));
      expect(out[0].p.length).toBe(8);
      expect(out[0].p.every((v: number[]) => !(v[0] === 0 && v[1] === 0))).toBe(true);
    }
  });
});

describe('VectorForge drawings', () => {
  const doc = () => parseVforge(readFileSync(new URL('./fixtures/sample.vforge', import.meta.url), 'utf8'));
  const named = (v: ReturnType<typeof convertVforge>, name: string) => v.layers.find((l) => l.name === name);

  it('refuses other files', () => {
    expect(() => parseVforge('{"layers": []}')).toThrow('Not a VectorForge project');
    expect(() => parseVforge('nonsense')).toThrow('Not a VectorForge project');
  });

  it('keeps the page, guides, groups, names and color tags', () => {
    const v = convertVforge(doc(), 'sample.vforge');
    expect([v.name, v.w, v.h]).toEqual(['sample', 800, 600]);
    expect(v.guides).toEqual([{ a: 'x', v: 400 }, { a: 'y', v: 520 }]);
    expect(v.background).toEqual([32, 36, 44, 1]);
    const top = v.layers.filter((l) => !l.parent);
    expect(top.map((l) => [l.name, l.type])).toEqual([['Layer 1', 'null']]);
    expect(top[0].tag).toBeTruthy();
    const badge = named(v, 'Badge');
    expect(badge.tag).toBe('#ff9f43');
    expect(named(v, 'Blob').parent).toBe(badge.id);
  });

  it('lists layers top first, every group followed by what is in it', () => {
    const v = convertVforge(doc(), 'sample.vforge');
    const at = (name: string) => v.layers.findIndex((l) => l.name === name);
    expect(at('Tapered stroke')).toBeLessThan(at('Chamfer rect'));
    const open: string[] = [];
    for (const L of v.layers) {
      while (open.length && open[open.length - 1] !== L.parent) open.pop();
      expect(L.parent ? open[open.length - 1] : null).toBe(L.parent);
      if (L.type === 'null') open.push(L.id);
    }
  });

  it('keeps shapes editable and brings their paints along', () => {
    const v = convertVforge(doc(), 'sample.vforge');
    const rect = named(v, 'Chamfer rect');
    expect([rect.type, rect.kind, rect.cornerStyle]).toEqual(['shape', 'rect', 'chamfer']);
    expect(rect.props.size.v).toEqual([200, 120]);
    expect(rect.props.position.v).toEqual([60, 60]);
    expect(rect.props.anchor.v).toEqual([-100, -60]);
    expect(rect.props.fill.v.type).toBe('linear');
    expect(rect.props.fill.v.p1).toEqual([100, -60]);
    expect(rect.strokes).toEqual([{ id: 2, trim: true, under: true }]);
    expect(rect.props.strokeWidth2.v).toBe(16);
    expect(named(v, 'Star').kind).toBe('star');
    expect(named(v, 'Rotated ellipse').dash).toEqual([12, 6]);
    expect(named(v, 'Arrow').arrowEnd).toBe('stealth');
  });

  it('turns clips into masks, and bakes what has no equivalent', () => {
    const v = convertVforge(doc(), 'sample.vforge');
    const mask = named(v, 'Clip shape'), clipped = named(v, 'Clipped');
    expect(mask.visible).toBe(false);
    expect(clipped.matte).toBe(mask.id);
    expect(named(v, 'Stripes').parent).toBe(clipped.id);
    expect(named(v, 'Cut').type).toBe('path');
    expect(named(v, 'Hello').text).toBe('Hello VectorForge\nsecond line');
    expect(v.images.map((i) => i.name)).toEqual(['Pic']);
    expect(v.notes).toContain('Variable-width strokes became filled outlines');
  });
});
