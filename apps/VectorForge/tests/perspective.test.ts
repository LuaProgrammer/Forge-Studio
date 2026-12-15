// Perspective Warp: the quad surface and the live path effect.
import { describe, expect, it } from 'vitest';
import { convexQuad, flatQuad, perspectivePath, perspectiveSurface } from '@forge/drawing/geometry/perspective';
import { runEffect } from '@forge/drawing/geometry/effects';
import type { PathData } from '@forge/drawing/model/types';

const square: PathData = [{ closed: true, nodes: [[0, 0], [100, 0], [100, 100], [0, 100]].map(([x, y]) => ({ x, y, ix: x, iy: y, ox: x, oy: y })) }];
const quad = [{ x: 20, y: 0 }, { x: 80, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
const D = [0.01, 0, 0, 0.01, 0, 0] as [number, number, number, number, number, number];

describe('perspective warp', () => {
  it('puts the square’s corners on the quad', () => {
    const at = perspectiveSurface(quad);
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([u, v], i) => { expect(at(u, v).p.x).toBeCloseTo(quad[i].x, 6); expect(at(u, v).p.y).toBeCloseTo(quad[i].y, 6); });
  });
  it('keeps straight lines straight and adds no points to them', () => {
    const out = perspectivePath(square, D, quad);
    expect(out[0].nodes.length).toBe(4);
    expect(out[0].nodes.map((n) => [Math.round(n.x), Math.round(n.y)])).toEqual([[20, 0], [80, 0], [100, 100], [0, 100]]);
    for (const n of out[0].nodes) { expect(n.ox).toBeCloseTo(n.x, 6); expect(n.iy).toBeCloseTo(n.y, 6); }
    // The middle of the square lands above the middle of the quad: the far (narrow) half looks shorter.
    expect(perspectiveSurface(quad)(0.5, 0.5).p.y).toBeLessThan(50);
  });
  it('does nothing over the flat box', () => {
    const out = perspectivePath(square, D, flatQuad({ x: 0, y: 0, w: 100, h: 100 }));
    expect(out[0].nodes.map((n) => [n.x, n.y])).toEqual([[0, 0], [100, 0], [100, 100], [0, 100]]);
  });
  it('runs as a live effect that can be switched off', () => {
    const fx = { id: 'p', kind: 'perspective' as const, on: true, persp: { D: [...D], quad } };
    expect(runEffect(square, fx)[0].nodes[0].x).toBeCloseTo(20, 6);
    expect(runEffect(square, { ...fx, on: false })).toBe(square);
  });
  it('refuses quads that fold over', () => {
    expect(convexQuad(quad)).toBe(true);
    expect(convexQuad([{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 0 }, { x: 0, y: 100 }])).toBe(false);
    expect(convexQuad([{ x: 90, y: 90 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }])).toBe(false);
  });
});
