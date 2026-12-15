// Nov 30 (c): live basic shapes (Shapes tool) and snapping to shape / rotation centers.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { liveShape, BUILTIN_SHAPE_KINDS as SHAPE_KINDS, shapeNode, shapeParams, SHAPES } from '@forge/drawing/geometry/shapes';
import { applyLiveCorners } from '@forge/drawing/geometry/corners';
import { flattenPath, pathBounds, polygonArea } from '@forge/drawing/geometry/path';
import { normalizeScale, createBoolean } from '@forge/drawing/commands';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { Snapper } from '../src/core/snapping/snapper';
import type { PathNode } from '@forge/drawing/model/types';

const area = (d: ReturnType<typeof applyLiveCorners>) => Math.abs(flattenPath(d, 0.05).reduce((a, r) => a + polygonArea(r.pts), 0));

describe('live basic shapes', () => {
  it('every shape fills its box and has area, with any of its settings at either end', () => {
    for (const k of SHAPE_KINDS) {
      for (const pick of ['def', 'min', 'max'] as const) {
        const p: Record<string, number> = {};
        for (const q of SHAPES[k].params) p[q.key] = pick === 'def' ? q.def : pick === 'min' ? q.min : Math.min(q.max, q.key === 'round' ? 10 : q.max);
        const d = applyLiveCorners(shapeNode(k, 120, 80, p).d);
        const b = pathBounds(d)!;
        expect(b.x, `${k} ${pick}`).toBeGreaterThanOrEqual(-0.01); expect(b.y, `${k} ${pick}`).toBeGreaterThanOrEqual(-0.01);
        expect(b.x + b.w, `${k} ${pick}`).toBeLessThanOrEqual(120.01); expect(b.y + b.h, `${k} ${pick}`).toBeLessThanOrEqual(80.01);
        expect(area(d), `${k} ${pick}`).toBeGreaterThan(pick === "min" ? 0.1 : 10);
        expect(d.every((sp) => sp.nodes.every((a) => [a.x, a.y, a.ix, a.iy, a.ox, a.oy].every(Number.isFinite))), `${k} ${pick}`).toBe(true);
      }
    }
  });
  it('a ring is a band: outer minus inner', () => {
    const d = shapeNode('ring', 100, 100, { thick: 50 }).d;
    expect(area(d)).toBeCloseTo(Math.PI * (50 * 50 - 25 * 25), -1);
  });
  it('stays live until its nodes are edited; settings rebuild it', () => {
    const s = new Store();
    const n = createNode({ type: 'path', ...shapeNode('arrow', 100, 40, {}) } as never) as PathNode;
    s.insert(n, s.insertionParent());
    expect(liveShape(s.get(n.id))?.kind).toBe('arrow');
    const before = area(nodeGeometry(s, n.id)!);
    s.update(n.id, shapeNode('arrow', 100, 40, { ...liveShape(s.get(n.id))!.p, shaft: 80 }) as never);
    expect(area(nodeGeometry(s, n.id)!)).toBeGreaterThan(before);
    const d = structuredClone(s.get<PathNode>(n.id)!.d); d[0].nodes[0].x += 5;
    s.update(n.id, { d } as never);
    expect(liveShape(s.get(n.id))).toBeNull();
  });
  it('resizing rebuilds it at the new size: corners and heads keep their pixel size, no scale left over', () => {
    const s = new Store();
    const n = createNode({ type: 'path', ...shapeNode('triangle', 100, 50, { round: 6 }), transform: { x: 0, y: 0, rotation: 0, scaleX: 2, scaleY: 3, pivotX: 0, pivotY: 0 } } as never) as PathNode;
    s.insert(n, s.insertionParent());
    normalizeScale(s, n.id);
    const ls = liveShape(s.get(n.id))!;
    expect(ls.w).toBeCloseTo(200); expect(ls.h).toBeCloseTo(150); expect(ls.p.round).toBe(6);
    expect(s.get(n.id)!.transform.scaleX).toBe(1);
  });
  it('settings are clamped to their ranges', () => {
    expect(shapeParams('gear', { teeth: 1000, depth: -5 })).toMatchObject({ teeth: 120, depth: 1 });
  });
  it('live shapes work with path operations', () => {
    const s = new Store(), p = s.insertionParent();
    const a = createNode({ type: 'path', ...shapeNode('heart', 60, 60, {}) } as never), b = createNode({ type: 'path', ...shapeNode('gear', 60, 60, {}), transform: { x: 30, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 30, pivotY: 30 } } as never);
    s.insert(a, p); s.insert(b, p); s.setSelection([a.id, b.id]);
    createBoolean(s, 'union');
    expect(s.get(s.selection[0])!.type).toBe('path');
  });
});

describe('snapping to shape and rotation centers', () => {
  it('a star snaps at its real center, not its box center', () => {
    const s = new Store();
    const st = createNode({ type: 'star', points: 5, outer: 50, inner: 20, star: true, transform: { x: 200, y: 200, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 } } as never);
    s.insert(st, s.insertionParent());
    const sn = new Snapper(s);
    sn.prepare([], { x: 0, y: 0, w: 1000, h: 1000 });
    const r = sn.snapPoint({ x: 201, y: 202 }, 1, false, 'point');
    expect(r.p.x).toBeCloseTo(200, 6); expect(r.p.y).toBeCloseTo(200, 6);
    expect(r.hint?.text.toLowerCase()).toMatch(/shape center|rotation center/);
    sn.settings.shapeCenters = false;
    sn.prepare([], { x: 0, y: 0, w: 1000, h: 1000 });
    const r2 = sn.snapPoint({ x: 201, y: 202 }, 1, false, 'point');
    expect(Math.hypot(r2.p.x - 200, r2.p.y - 200)).toBeGreaterThan(0.5);
  });
});
