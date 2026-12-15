// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { markerMatrix, markerShift } from '@forge/drawing/geometry/markers';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { svgToDocument } from '../src/io/svg-import';

describe('marker turn and offset', () => {
  it('turns the marker and moves it along (outward) and across its direction', () => {
    const spot = { x: 10, y: 20, a: 0, at: 'end' as const };
    const m = markerMatrix(spot, 2, { rotate: 90, along: 5, across: 3 });
    expect(m[0]).toBeCloseTo(0, 6); expect(m[1]).toBeCloseTo(2, 6);
    expect(m[4]).toBeCloseTo(15, 6); expect(m[5]).toBeCloseTo(23, 6);
    // The start spot points backwards: along moves it out past the start.
    const s = markerMatrix({ x: 0, y: 0, a: Math.PI, at: 'start' }, 1, { along: 4 });
    expect(s[4]).toBeCloseTo(-4, 6);
    expect(markerShift({ end: { along: 3, across: 4 } })).toBeCloseTo(5, 6);
  });
  it('goes out to SVG and comes back', () => {
    const s = new Store(), L = s.doc.root[0];
    const p = createNode({ type: 'path' });
    p.d = [{ closed: false, nodes: [{ x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }, { x: 100, y: 0, ix: 100, iy: 0, ox: 100, oy: 0 }] }];
    p.style = { ...p.style, fill: { type: 'none' }, stroke: { type: 'solid', color: '#000000', alpha: 1 }, strokeWidth: 2, markerEnd: 'arrow', markerAdjust: { end: { rotate: 45, along: 6 } } };
    s.insert(p, L);
    const svg = exportSVG(s);
    expect(svg).toContain('rotate(45)');
    expect(svg).toContain('translate(3 0)');
    const back = new Store(svgToDocument(svg, 'x'));
    const q = Object.values(back.doc.nodes).find((n) => n.type === 'path')!;
    expect(q.style.markerAdjust?.end).toEqual({ rotate: 45, along: 6 });
  });
});
