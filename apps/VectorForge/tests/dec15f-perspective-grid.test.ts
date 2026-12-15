// @vitest-environment happy-dom
// Perspective Grid: the camera from the vanishing points (orthogonal directions), plane homographies that land on
// their vanishing points and aren't mirrored, objects put on a plane and following a move, release.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { attachToPlane, camera, defaultGrid, followPlanes, hmap, planeFrame, releaseFromPlane, setGrid, unmap, attached } from '../src/core/perspgrid';
import type { VNode } from '@forge/drawing/model/types';

const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const page = { x: 0, y: 0, w: 800, h: 600 };

describe('perspective grid', () => {
  it('makes orthogonal directions for 1, 2 and 3 points', () => {
    for (const m of [1, 2, 3] as const) {
      const c = camera(defaultGrid(page, m))!;
      expect(c).toBeTruthy();
      expect(Math.abs(dot(c.dL, c.dR))).toBeLessThan(1e-9);
      expect(Math.abs(dot(c.dL, c.up))).toBeLessThan(1e-9);
      expect(Math.abs(dot(c.dR, c.up))).toBeLessThan(1e-9);
    }
  });
  it('walls recede to their vanishing points, not mirrored, and points map back', () => {
    const g = defaultGrid(page, 2), c = camera(g)!;
    for (const p of ['L', 'R', 'F'] as const) {
      const { H, Hi } = planeFrame(c, p);
      const o = hmap(H, { x: 0, y: 0 })!, x = hmap(H, { x: 1, y: 0 })!, y = hmap(H, { x: 0, y: 1 })!;
      expect((x.x - o.x) * (y.y - o.y) - (x.y - o.y) * (y.x - o.x)).toBeGreaterThan(0);
      const q = hmap(H, { x: 37, y: 12 })!, back = unmap(H, Hi, q)!;
      expect(Math.abs(back.x - 37) + Math.abs(back.y - 12)).toBeLessThan(1e-6);
    }
    // Far along the left wall the points approach the left vanishing point.
    const { H } = planeFrame(c, 'L');
    const far = [hmap(H, { x: 1e7, y: 0 }), hmap(H, { x: -1e7, y: 0 })].filter(Boolean)[0]!;
    expect(Math.hypot(far.x - g.vl, far.y - g.horizon)).toBeLessThan(1);
  });
  it('puts objects on a plane, follows a move, follows the grid, releases', () => {
    const s = new Store();
    s.doc.perspective = defaultGrid(page, 2);
    const r = createNode({ type: 'rect', w: 100, h: 80 });
    r.transform = { ...r.transform, x: 250, y: 250 };
    s.insert(r, s.insertionParent());
    expect(attachToPlane(s, [r.id], 'L')).toBe(1);
    const a0 = s.get(r.id)!.persp!;
    expect(s.get(r.id)!.effects?.some((e) => e.kind === 'perspective')).toBe(true);
    expect(attached(s)).toEqual([r.id]);
    // A move of the flat object becomes a move on the plane.
    s.update(r.id, { transform: { ...s.get(r.id)!.transform, x: 220 } } as Partial<VNode>);
    expect(followPlanes(s)).toBe(true);
    const a1 = s.get(r.id)!.persp!;
    expect(a1.x).not.toBeCloseTo(a0.x, 3);
    expect(a1.w).toBeCloseTo(a0.w, 6);
    // The grid changing redraws it (its corners move with the plane).
    const q0 = JSON.stringify(s.get(r.id)!.effects![0]);
    setGrid(s, { vr: s.doc.perspective!.vr - 150 });
    expect(JSON.stringify(s.get(r.id)!.effects![0])).not.toBe(q0);
    expect(releaseFromPlane(s, [r.id])).toBe(1);
    expect(s.get(r.id)!.persp).toBeUndefined();
    expect(s.get(r.id)!.effects?.some((e) => e.kind === 'perspective') ?? false).toBe(false);
  });
});
