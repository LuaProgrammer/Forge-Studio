// @vitest-environment happy-dom
// Dec 10: resizing never stretches a stroke (the size goes into the geometry), stroke orders, and custom markers.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { scaleNodes } from '../src/core/scale';
import { markerFromObjects, markerFromPath } from '../src/core/markermake';
import { markerParts } from '@forge/drawing/geometry/markers';
import { parsePaintOrder, strokeUnder, withStrokeUnder } from '@forge/drawing/model/paintorder';
import { resizeSelection } from '../src/ui/controlbar';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { svgToDocument } from '../src/io/svg-import';
import { parsePathData } from '@forge/drawing/geometry/svgpath';
import type { PathNode, VNode } from '@forge/drawing/model/types';

const OFF = { stroke: false, corners: false };
const make = (d = 'M0 0L100 100', patch: Partial<PathNode> = {}) => {
  const s = new Store(), layer = s.insertionParent();
  const p = createNode({ type: 'path', d: parsePathData(d), ...patch } as never) as PathNode;
  p.style = { ...p.style, stroke: { type: 'solid', color: '#000000', alpha: 1 }, strokeWidth: 10 };
  s.insert(p, layer);
  s.commit('make');
  return { s, id: p.id, layer };
};
const unitScale = (n: VNode) => Math.abs(Math.abs(n.transform.scaleX) - 1) < 1e-9 && Math.abs(Math.abs(n.transform.scaleY) - 1) < 1e-9;
const end = (s: Store, id: string) => { const n = s.get<PathNode>(id)!, m = s.worldMatrix(id), a = n.d[0].nodes[1]; return [m[0] * a.x + m[2] * a.y + m[4], m[1] * a.x + m[3] * a.y + m[5]]; };

describe('resizing keeps the stroke as it was', () => {
  it('uneven resize goes into the nodes; the width stays', () => {
    const { s, id } = make();
    scaleNodes(s, [id], [3, 0, 0, 0.5, 0, 0], OFF);
    const n = s.get<PathNode>(id)!;
    expect(unitScale(n)).toBe(true);
    expect(n.style.strokeWidth).toBeCloseTo(10);
    expect(end(s, id)[0]).toBeCloseTo(300);
    expect(end(s, id)[1]).toBeCloseTo(50);
  });
  it('with “Scale stroke width” on, the width scales evenly', () => {
    const { s, id } = make();
    scaleNodes(s, [id], [2, 0, 0, 2, 0, 0], { stroke: true, corners: false });
    expect(s.get(id)!.style.strokeWidth).toBeCloseTo(20);
    expect(unitScale(s.get(id)!)).toBe(true);
  });
  it('W box, and a group with a turned child', () => {
    const { s, id } = make();
    resizeSelection(s, [id], 'w', 250, false);
    expect(unitScale(s.get(id)!)).toBe(true);
    expect(s.get(id)!.style.strokeWidth).toBeCloseTo(10);
    const g = createNode({ type: 'group' }) as Extract<VNode, { type: 'group' }>;
    const t = make('M0 0L100 0', { transform: { x: 0, y: 0, rotation: 30, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 } });
    t.s.insert(g, t.layer); t.s.move(t.id, g.id);
    const before = end(t.s, t.id);
    scaleNodes(t.s, [g.id], [2, 0, 0, 1, 0, 0], OFF);
    expect(end(t.s, t.id)[0]).toBeCloseTo(before[0] * 2);
    expect(end(t.s, t.id)[1]).toBeCloseTo(before[1]);
    expect(unitScale(t.s.get(g.id)!) && unitScale(t.s.get(t.id)!)).toBe(true);
    expect(t.s.get(t.id)!.style.strokeWidth).toBeCloseTo(10);
  });
  it('a document with a stretched path is settled as it opens', () => {
    const { s, id } = make('M0 0L100 100', { transform: { x: 5, y: 5, rotation: 0, scaleX: 4, scaleY: 1, pivotX: 50, pivotY: 50 } });
    const before = end(s, id), s2 = new Store();
    s2.load(JSON.parse(JSON.stringify(s.doc)));
    expect(unitScale(s2.get(id)!)).toBe(true);
    expect(s2.get(id)!.style.strokeWidth).toBeCloseTo(20);
    expect(end(s2, id)[0]).toBeCloseTo(before[0]);
    expect(end(s2, id)[1]).toBeCloseTo(before[1]);
  });
});

describe('stroke order and markers', () => {
  it('paint-order values', () => {
    expect(parsePaintOrder('stroke fill markers')).toBe('stroke');
    expect(parsePaintOrder('markers')).toBe('markers');
    expect(parsePaintOrder('normal')).toBeUndefined();
    expect(strokeUnder('markers stroke')).toBe(true);
    expect(withStrokeUnder('fill markers', true)).toBe('stroke markers');
  });
  it('objects and path data become markers, 5 stroke widths across', () => {
    const { s, id } = make('M0 0L40 20L0 40Z');
    s.update(id, { style: { stroke: { type: 'none' }, fill: { type: 'solid', color: '#ff0000', alpha: 1 } } } as never);
    const k = markerFromObjects(s, [id])!;
    expect(markerParts(k)[0].color).toBeNull();
    const k2 = markerFromPath(s, '<path d="M0 0L10 5L0 10Z"/>')!;
    expect(markerParts(k2)[0].d).toContain('2.5');
    expect(markerFromPath(s, '')).toBeNull();
  });
  it('markers and stroke order survive SVG save and open', () => {
    const { s, id } = make();
    const custom = markerFromPath(s, 'M0 0L10 5L0 10Z')!;
    s.update(id, { style: { markerStart: 'concave', markerEnd: custom, markerScale: 1.5, paintOrder: 'markers' } } as never);
    const svg = exportSVG(s, {});
    expect(svg).toContain('paint-order="markers"');
    const style = (Object.values(svgToDocument(svg).nodes) as VNode[]).find((n) => n.type === 'path')!.style;
    expect(style).toMatchObject({ markerStart: 'concave', markerEnd: custom, markerScale: 1.5, paintOrder: 'markers' });
  });
});
