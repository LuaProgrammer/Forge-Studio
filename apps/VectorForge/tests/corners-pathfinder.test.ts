import { describe, expect, it } from 'vitest';
import { applyLiveCorners, cornerInfo, starPath } from '@forge/drawing/geometry/corners';
import { anchor, flattenPath, pathBounds, polygonArea, rectPath } from '@forge/drawing/geometry/path';
import { rectGeometry, worldBounds } from '@forge/drawing/geometry/compute';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { pathfinder, transformDestructive } from '../src/core/pathfinder';
import { bakeNode, breakAt, joinEndpoints, reversePaths } from '@forge/drawing/commands';
import type { PathNode } from '@forge/drawing/model/types';
import { comboOf, INKSCAPE, ILLUSTRATOR } from '../src/ui/keymap';

const area = (d: ReturnType<typeof rectPath>) => Math.abs(flattenPath(d, 0.01).reduce((a, r) => a + polygonArea(r.pts), 0));

describe('live corners', () => {
  it('round corners on a rect match the classic rounded rectangle', () => {
    expect(area(rectGeometry(100, 60, [10, 10, 10, 10]))).toBeCloseTo(area(rectPath(100, 60, [10, 10, 10, 10])), 0);
    expect(area(rectGeometry(100, 60, [10, 10, 10, 10]))).toBeCloseTo(6000 - 4 * (100 - 25 * Math.PI), 0);
  });
  it('chamfer and inverted styles remove the expected area', () => {
    const r = 10;
    expect(area(rectGeometry(100, 100, [r, r, r, r], 'chamfer'))).toBeCloseTo(10000 - 4 * (r * r) / 2, 0);
    expect(area(rectGeometry(100, 100, [r, r, r, r], 'inverted'))).toBeCloseTo(10000 - 4 * (Math.PI * r * r) / 4, 0);
  });
  it('a square with all corners at half its side becomes a circle, not a diamond', () => {
    expect(area(rectGeometry(100, 100, [50, 50, 50, 50]))).toBeCloseTo(Math.PI * 2500, -1);
    expect(area(rectGeometry(100, 100, [80, 80, 80, 80]))).toBeCloseTo(Math.PI * 2500, -1);
  });
  it('per-corner radii are independent and clamped to fit', () => {
    const d = rectGeometry(100, 40, [0, 500, 0, 0]);
    const b = pathBounds(d)!;
    expect(b.w).toBeCloseTo(100); expect(b.h).toBeCloseTo(40);
    expect(d[0].nodes.length).toBe(5);
  });
  it('works on any path corner (triangle)', () => {
    const tri = [{ closed: true, nodes: [anchor(0, 0), anchor(100, 0), anchor(50, 80)] }];
    tri[0].nodes[2].r = 10;
    const info = cornerInfo(tri[0], 2)!;
    expect(info.theta).toBeGreaterThan(0.5);
    const rounded = applyLiveCorners(tri);
    expect(rounded[0].nodes.length).toBe(4);
    expect(area(rounded)).toBeLessThan(area(tri));
  });
  it('star / polygon live shapes', () => {
    expect(starPath(5, 50, 25, true)[0].nodes.length).toBe(10);
    expect(starPath(6, 50, 25, false)[0].nodes.length).toBe(6);
    expect(starPath(6, 50, 25, false, 5)[0].nodes.length).toBe(12);
    const b = pathBounds(starPath(4, 50, 0, false))!;
    expect(b.h).toBeCloseTo(100);
  });
});

describe('pathfinder & path commands', () => {
  const setup = () => {
    const s = new Store();
    const L = s.doc.root[0];
    const a = createNode({ type: 'rect', w: 100, h: 100 });
    const b = createNode({ type: 'rect', w: 100, h: 100 });
    b.transform.x = 50;
    b.style = { ...b.style, fill: { type: 'solid', color: '#ff0000', alpha: 1 } };
    s.insert(a, L); s.insert(b, L);
    s.setSelection([a.id, b.id]);
    return { s, a, b };
  };
  const totalArea = (s: Store) => s.selection.reduce((acc, id) => { const n = s.get<PathNode>(id)!; return acc + area(n.d); }, 0);
  it('divide makes three pieces covering the union', () => {
    const { s } = setup();
    pathfinder(s, 'divide');
    expect(s.selection.length).toBe(3);
    expect(totalArea(s)).toBeCloseTo(15000, -1);
  });
  it('trim keeps visible parts; crop keeps the overlap; minus back cuts the top', () => {
    let t = setup(); pathfinder(t.s, 'trim'); expect(totalArea(t.s)).toBeCloseTo(15000, -1);
    t = setup(); pathfinder(t.s, 'crop'); expect(totalArea(t.s)).toBeCloseTo(5000, -1);
    t = setup(); pathfinder(t.s, 'minusBack'); expect(totalArea(t.s)).toBeCloseTo(5000, -1);
    t = setup(); pathfinder(t.s, 'merge'); expect(t.s.selection.length).toBe(2);
  });
  it('shear bakes into paths and keeps area', () => {
    const { s, a } = setup();
    transformDestructive(s, [a.id], [1, 0, 0.5, 1, 0, 0]);
    expect(s.get(a.id)!.type).toBe('path');
    expect(area((s.get(a.id) as PathNode).d)).toBeCloseTo(10000, -1);
    const wb = worldBounds(s, a.id)!;
    expect(wb.w).toBeCloseTo(150, 0);
  });
  it('rect → path keeps live corners editable', () => {
    const { s, a } = setup();
    s.update(a.id, { radius: [8, 8, 8, 8] } as never);
    bakeNode(s, a.id);
    const p = s.get<PathNode>(a.id)!;
    expect(p.d[0].nodes.length).toBe(4);
    expect(p.d[0].nodes.every((n) => n.r === 8)).toBe(true);
  });
  it('break, join and reverse', () => {
    const s = new Store();
    const p = createNode({ type: 'path', d: [{ closed: false, nodes: [anchor(0, 0), anchor(10, 0), anchor(20, 0)] }] });
    s.insert(p, s.doc.root[0]);
    expect(breakAt(s, p.id, 0, 1)).toBe(true);
    expect(s.get<PathNode>(p.id)!.d.length).toBe(2);
    expect(joinEndpoints(s, [p.id, 0, 1], [p.id, 1, 0])).toBe(true);
    expect(s.get<PathNode>(p.id)!.d.length).toBe(1);
    s.setSelection([p.id]);
    reversePaths(s);
    expect(s.get<PathNode>(p.id)!.d[0].nodes[0].x).toBe(20);
  });
});

describe('keymap', () => {
  const ev = (key: string, mods: Partial<KeyboardEvent> = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods } as KeyboardEvent);
  it('builds combos like the schemes', () => {
    expect(comboOf(ev('k', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+K');
    expect(comboOf(ev('+', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl++');
    expect(comboOf(ev('*', { shiftKey: true }))).toBe('*');
    expect(comboOf(ev('F2'))).toBe('F2');
    expect(comboOf(ev('Tab', { shiftKey: true }))).toBe('Shift+Tab');
  });
  it('Inkscape defaults use Inkscape tool keys; Illustrator scheme differs', () => {
    expect(INKSCAPE['tool.select']).toContain('S');
    expect(INKSCAPE['tool.direct']).toContain('N');
    expect(INKSCAPE['path.toPath']).toContain('Ctrl+Shift+C');
    expect(ILLUSTRATOR['tool.select']).toContain('V');
    expect(ILLUSTRATOR['tool.direct']).toContain('A');
  });
});
