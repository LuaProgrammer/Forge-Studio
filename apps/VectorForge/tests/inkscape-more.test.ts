// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { cloneSelection, deleteSelection, unlinkSelection } from '@forge/drawing/commands';
import { exportSVG } from '@forge/drawing/io/svg-export';

function storeWithRect(x = 0, y = 0, w = 100, h = 100) {
  const s = new Store();
  const r = createNode({ type: 'rect', w, h });
  r.transform = { ...r.transform, x, y };
  s.insert(r, s.insertionParent());
  return { s, r };
}

describe('clones (Alt+D)', () => {
  it('follow the original, move on their own, unlink, and survive deleting the original', () => {
    const { s, r } = storeWithRect(10, 10, 100, 50);
    s.setSelection([r.id]);
    cloneSelection(s);
    const c = s.selection[0];
    expect(s.get(c)?.type).toBe('clone');
    expect(worldBounds(s, c)).toEqual({ x: 10, y: 10, w: 100, h: 50 });
    s.update(c, { transform: { ...s.get(c)!.transform, x: 200 } });
    s.update(r.id, { w: 80 } as never);
    expect(worldBounds(s, c)).toEqual({ x: 200, y: 10, w: 80, h: 50 });
    expect(exportSVG(s)).toContain(`xlink:href="#${r.id}"`);
    // Deleting the original leaves a plain copy where the clone was.
    s.setSelection([r.id]);
    deleteSelection(s);
    const left = Object.values(s.doc.nodes).filter((n) => n.type !== 'layer');
    expect(left.map((n) => n.type)).toEqual(['rect']);
    expect(worldBounds(s, left[0].id)).toEqual({ x: 200, y: 10, w: 80, h: 50 });
  });
  it('unlink gives a plain copy', () => {
    const { s, r } = storeWithRect();
    s.setSelection([r.id]);
    cloneSelection(s);
    unlinkSelection(s);
    expect(s.get(s.selection[0])?.type).toBe('rect');
    expect(Object.values(s.doc.nodes).filter((n) => n.type === 'rect').length).toBe(2);
  });
});

import { arrangeCircle, arrangeGrid } from '../src/core/arrange';
describe('Object › Arrange', () => {
  it('puts objects on a grid and on a circle', () => {
    const s = new Store();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) { const r = createNode({ type: 'rect', w: 20, h: 20 }); r.transform = { ...r.transform, x: i * 7, y: i * 3 }; s.insert(r, s.insertionParent()); ids.push(r.id); }
    s.setSelection(ids);
    arrangeGrid(s, { rows: 2, cols: 2, gapX: 10, gapY: 5, alignX: 0, alignY: 0, equalSize: false, byRows: true });
    const pos = ids.map((id) => worldBounds(s, id)!).map((b) => [b.x, b.y]);
    expect(pos).toEqual([[0, 0], [30, 0], [0, 25], [30, 25]]);
    arrangeCircle(s, { rx: 100, ry: 100, start: 0, end: 360, rotate: false, cx: 0, cy: 0 });
    const c = ids.map((id) => worldBounds(s, id)!).map((b) => [Math.round(b.x + b.w / 2) + 0, Math.round(b.y + b.h / 2) + 0]);
    expect(c).toEqual([[100, 0], [0, 100], [-100, 0], [0, -100]]);
  });
});

import { objectsToSymbol, placeSymbol, symbolList, deleteSymbol } from '../src/core/symbols';
describe('symbols', () => {
  it('objects become a symbol with a clone in place; more can be placed; deleting the symbol keeps them as objects', () => {
    const { s, r } = storeWithRect(40, 60, 20, 10);
    s.setSelection([r.id]);
    const c = objectsToSymbol(s)!;
    expect(s.get(c)?.type).toBe('clone');
    expect(worldBounds(s, c)).toEqual({ x: 40, y: 60, w: 20, h: 10 });
    const master = symbolList(s)[0].id;
    expect(s.doc.root.includes(master)).toBe(false);
    const c2 = placeSymbol(s, master, 0, 0)!;
    expect(worldBounds(s, c2)).toEqual({ x: -10, y: -5, w: 20, h: 10 });
    deleteSymbol(s, master);
    expect(symbolList(s).length).toBe(0);
    expect(Object.values(s.doc.nodes).filter((n) => n.type === 'clone').length).toBe(0);
    expect(Object.values(s.doc.nodes).filter((n) => n.type === 'rect').length).toBe(2);
  });
});

import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { defaultEffect } from '@forge/drawing/geometry/effects';
import { bakeNode } from '@forge/drawing/commands';
import { flattenPath, polygonArea } from '@forge/drawing/geometry/path';
describe('path effects', () => {
  const line = () => {
    const s = new Store();
    const p = createNode({ type: 'path', d: [{ closed: false, nodes: [{ x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }, { x: 200, y: 0, ix: 200, iy: 0, ox: 200, oy: 0 }] }] });
    s.insert(p, s.insertionParent());
    return { s, p };
  };
  const area = (d: ReturnType<typeof nodeGeometry>) => Math.abs(flattenPath(d!, 0.05).reduce((a, r) => a + polygonArea(r.pts), 0));
  it('taper and power stroke turn a line into a filled outline', () => {
    const { s, p } = line();
    s.update(p.id, { effects: [{ ...defaultEffect('taper', 'a', 2), width: 10, start: 0.25, end: 0.25 }] } as never);
    const a = area(nodeGeometry(s, p.id));
    expect(a).toBeGreaterThan(200 * 10 * 0.6);
    expect(a).toBeLessThan(200 * 10);
    s.update(p.id, { effects: [{ ...defaultEffect('powerstroke', 'b', 2), points: undefined, width: 10, w0: 1, w1: 1, w2: 1 }] } as never);
    expect(area(nodeGeometry(s, p.id))).toBeCloseTo(2000, -2);
  });
  it('pattern along path stretches another shape along it; Apply bakes it', () => {
    const { s, p } = line();
    const r = createNode({ type: 'rect', w: 10, h: 4 });
    s.insert(r, s.insertionParent());
    s.update(p.id, { effects: [{ ...defaultEffect('pattern', 'c', 1), source: r.id }] } as never);
    expect(area(nodeGeometry(s, p.id))).toBeCloseTo(800, -1);
    s.update(r.id, { h: 8 } as never);
    expect(area(nodeGeometry(s, p.id))).toBeCloseTo(1600, -1);
    expect(bakeNode(s, p.id)).toBe(true);
    expect(s.get(p.id)!.effects).toBeUndefined();
    expect(area(nodeGeometry(s, p.id))).toBeCloseTo(1600, -1);
  });
});

import { alignSelection, distributeSelection, exchangePositions, removeOverlaps, ALIGN_DEFAULTS } from '../src/core/align';
import { deg360 } from '@forge/drawing/units';
describe('align & distribute (Inkscape)', () => {
  const three = () => {
    const s = new Store();
    const ids = [[0, 0, 10, 10], [50, 20, 30, 30], [200, 5, 20, 20]].map(([x, y, w, h]) => { const r = createNode({ type: 'rect', w, h }); r.transform = { ...r.transform, x, y }; s.insert(r, s.insertionParent()); return r.id; });
    s.setSelection(ids);
    return { s, ids };
  };
  it('aligns to the last selected / biggest object, which stays put', () => {
    const { s, ids } = three();
    alignSelection(s, 'left', { ...ALIGN_DEFAULTS, to: 'last' });
    expect(ids.map((id) => worldBounds(s, id)!.x)).toEqual([200, 200, 200]);
    alignSelection(s, 'leftOut', { ...ALIGN_DEFAULTS, to: 'biggest' });
    expect(worldBounds(s, ids[0])!.x + 10).toBe(worldBounds(s, ids[1])!.x);
  });
  it('makes fixed gaps, exchanges positions, removes overlaps', () => {
    const { s, ids } = three();
    distributeSelection(s, 'hgap', { ...ALIGN_DEFAULTS, gap: 5 }, true);
    expect(ids.map((id) => worldBounds(s, id)!.x)).toEqual([0, 15, 50]);
    const before = ids.map((id) => worldBounds(s, id)!.y);
    exchangePositions(s);
    expect(worldBounds(s, ids[0])!.y).not.toBe(before[0]);
    for (const id of ids) s.update(id, { transform: { ...s.get(id)!.transform, x: 0, y: 0 } });
    removeOverlaps(s, { ...ALIGN_DEFAULTS, gap: 2 });
    const bs = ids.map((id) => worldBounds(s, id)!);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) {
      const a = bs[i], b = bs[j];
      expect(a.x + a.w <= b.x + 0.01 || b.x + b.w <= a.x + 0.01 || a.y + a.h <= b.y + 0.01 || b.y + b.h <= a.y + 0.01).toBe(true);
    }
  });
  it('angles wrap to 0–360', () => { expect([deg360(400), deg360(-30), deg360(360), deg360(720.5)]).toEqual([40, 330, 0, 0.5]); });
});
