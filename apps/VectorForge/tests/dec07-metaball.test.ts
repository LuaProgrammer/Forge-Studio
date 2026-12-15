import { describe, expect, it } from 'vitest';
import { metaballRings } from '@forge/drawing/geometry/metaball';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import { ellipsePath, polygonArea, translatePath } from '@forge/drawing/geometry/path';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { metaballStyle, nodeGeometry } from '@forge/drawing/geometry/compute';
import { defaultEffect, runEffect } from '@forge/drawing/geometry/effects';
import { bakeNode } from '@forge/drawing/commands';
import type { PathNode } from '@forge/drawing/model/types';

const circle = (cx: number, cy: number, r: number, n = 128): RingSet =>
  engine().normalize([Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos((i / n) * Math.PI * 2), y: cy + r * Math.sin((i / n) * Math.PI * 2) }))], 0);
const area = (rs: RingSet) => rs.reduce((a, r) => a + polygonArea(r), 0);
const pieces = (rs: RingSet) => engine().splitComponents?.(rs).length ?? rs.length;

describe('metaball', () => {
  it('joins two shapes only when the gap is within the blend', () => {
    const a = circle(0, 0, 50), b = circle(110, 0, 50); // 10 px apart
    expect(metaballRings([a, b], 20).length).toBe(1);
    expect(metaballRings([a, b], 5).length).toBe(2);
  });
  it('melts round as well as liquid, and a blend of 0 is the plain union', () => {
    const a = circle(0, 0, 50), b = circle(110, 0, 50);
    expect(metaballRings([a, b], 20, 'normal', 'round').length).toBe(1);
    expect(metaballRings([a, b], 5, 'draft', 'round').length).toBe(2);
    expect(metaballRings([a, b], 0).length).toBe(2);
  });
  it('keeps the shapes as they are away from each other', () => {
    const a = circle(0, 0, 50), b = circle(500, 0, 50);
    const r = metaballRings([a, b], 30);
    expect(Math.abs(Math.abs(area(r)) - Math.abs(area([...a, ...b]))) / Math.abs(area([...a, ...b]))).toBeLessThan(0.002);
  });
  it('adds a bridge, not more, when they touch', () => {
    const a = circle(0, 0, 50), b = circle(90, 0, 50);
    const plain = Math.abs(area(engine().boolean('union', a, 1, b, 1)));
    const blob = Math.abs(area(metaballRings([a, b], 30)));
    expect(blob).toBeGreaterThan(plain);
    expect(blob).toBeLessThan(plain * 1.15);
    expect(pieces(metaballRings([a, b], 30))).toBe(1);
  });
  it('stays fast when the shapes nearly touch', () => {
    const bodies = [circle(0, 0, 100), circle(201, 0, 100), circle(100, 175, 100), circle(300, 175, 100)];
    metaballRings(bodies, 60);
    const t0 = performance.now();
    for (let i = 0; i < 10; i++) metaballRings(bodies.map((b, j) => b.map((r) => r.map((p) => ({ x: p.x + j * i * 0.3, y: p.y })))), 60);
    const ms = (performance.now() - t0) / 10;
    console.log('metaball ms', ms.toFixed(2));
    expect(ms).toBeLessThan(40);
  });
});

describe('metaball group', () => {
  const setup = (gap: number) => {
    const s = new Store();
    const L = s.doc.root[0];
    const g = createNode({ type: 'group' });
    s.insert(g, L);
    const a = createNode({ type: 'ellipse', w: 100, h: 100 });
    const b = createNode({ type: 'ellipse', w: 100, h: 100 });
    b.transform.x = 100 + gap;
    a.style = { ...a.style, fill: { type: 'solid', color: '#ff0000', alpha: 1 } };
    s.insert(a, g.id); s.insert(b, g.id);
    s.update(g.id, { effects: [{ ...defaultEffect('metaball', 'fx1', 1), blend: 20 }] } as never);
    return { s, g, a, b };
  };
  it('is one shape while the gap is within the blend, and follows its shapes live', () => {
    const { s, g, b } = setup(10);
    expect(nodeGeometry(s, g.id)!.length).toBe(1);
    s.update(b.id, { transform: { ...s.get(b.id)!.transform, x: 300 } });
    expect(nodeGeometry(s, g.id)!.length).toBe(2);
  });
  it('paints like its bottom shape and bakes to one path with that paint', () => {
    const { s, g } = setup(10);
    expect(metaballStyle(s, g.id).fill).toMatchObject({ color: '#ff0000' });
    expect(bakeNode(s, g.id)).toBe(true);
    const p = s.get(g.id)!;
    expect(p.type).toBe('path');
    expect(p.style.fill).toMatchObject({ color: '#ff0000' });
    expect((p as PathNode).d.length).toBe(1);
  });
  it('a compound path melts its own parts', () => {
    const d = [...ellipsePath(100, 100), ...translatePath(ellipsePath(100, 100), 108, 0)];
    expect(runEffect(d, { ...defaultEffect('metaball', 'x', 1), blend: 20 }).length).toBe(1);
  });
});
