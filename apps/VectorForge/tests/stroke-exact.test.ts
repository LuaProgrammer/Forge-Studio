// @vitest-environment happy-dom
// Stroke to Path looks exactly like the stroke: its edge stays half the width from the shape, on its own curves,
// at any size (it used to be re-fitted loosely and came out puffy and uneven).
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { strokeToPath } from '../src/core/pathfinder';
import { anchor, ellipsePath, flattenPath } from '@forge/drawing/geometry/path';
import type { PathData, PathNode, Style } from '@forge/drawing/model/types';

function convert(d: PathData, style: Partial<Style>) {
  const s = new Store();
  const n = createNode({ type: 'path', name: 'p', d });
  n.style = { ...n.style, fill: { type: 'none' }, stroke: { type: 'solid', color: '#000000', alpha: 1 }, lineJoin: 'miter', lineCap: 'butt', miterLimit: 4, dash: [], ...style };
  s.insert(n, s.insertionParent());
  s.setSelection([n.id]);
  strokeToPath(s);
  const out = Object.values(s.doc.nodes).find((x) => x.type === 'path') as PathNode;
  return { out, rings: flattenPath(out.d, 1e-4, s.worldMatrix(out.id)).map((r) => r.pts), nodes: out.d.reduce((t, sp) => t + sp.nodes.length, 0) };
}
/** How far the converted edge strays from a distance function of the true stroke. */
const worst = (rings: { x: number; y: number }[][], dist: (p: { x: number; y: number }) => number) => Math.max(...rings.flat().map((p) => Math.abs(dist(p))));

describe('Stroke to Path comes out identical', () => {
  // A line with round caps: every edge point is half the width from the segment.
  for (const size of [0.1, 1, 100]) {
    it(`a capsule stays a capsule (size ${size})`, () => {
      const { rings, nodes } = convert([{ closed: false, nodes: [anchor(3 * size, 3 * size), anchor(3 * size, 12.4 * size)] }], { strokeWidth: 6 * size, lineCap: 'round' });
      const d = (p: { x: number; y: number }) => Math.hypot(p.x - 3 * size, p.y - Math.max(3 * size, Math.min(12.4 * size, p.y))) - 3 * size;
      expect(worst(rings, d)).toBeLessThan(6 * size * 0.0015);
      expect(nodes).toBeLessThanOrEqual(6);
    });
  }
  it('a ring keeps one width all round, with few nodes', () => {
    const { rings, nodes } = convert(ellipsePath(4, 4), { strokeWidth: 1 });
    expect(rings).toHaveLength(2);
    expect(worst(rings, (p) => Math.abs(Math.hypot(p.x - 2, p.y - 2) - 2) - 0.5)).toBeLessThan(0.003);
    expect(nodes).toBeLessThanOrEqual(12);
  });
  it('round corners stay round on a small square', () => {
    const { rings } = convert([{ closed: true, nodes: [anchor(0, 0), anchor(20, 0), anchor(20, 20), anchor(0, 20)] }], { strokeWidth: 3, lineJoin: 'round' });
    const box = (p: { x: number; y: number }) => {
      const dx = Math.max(-p.x, 0, p.x - 20), dy = Math.max(-p.y, 0, p.y - 20);
      return dx || dy ? Math.hypot(dx, dy) : Math.min(p.x, 20 - p.x, p.y, 20 - p.y);
    };
    expect(worst(rings, (p) => box(p) - 1.5)).toBeLessThan(0.006);
  });
  it('a miter past the limit is beveled, as drawn', () => {
    const { rings } = convert([{ closed: false, nodes: [anchor(0, 0), anchor(100, 0), anchor(0, 8)] }], { strokeWidth: 10 });
    expect(Math.max(...rings.flat().map((p) => p.x))).toBeLessThan(105.01);
  });
  it('markers come along', () => {
    const { rings } = convert([{ closed: false, nodes: [anchor(0, 0), anchor(100, 0)] }], { strokeWidth: 4, markerEnd: 'arrow' });
    expect(Math.max(...rings.flat().map((p) => p.y))).toBeCloseTo(9.6, 1);
  });
});
