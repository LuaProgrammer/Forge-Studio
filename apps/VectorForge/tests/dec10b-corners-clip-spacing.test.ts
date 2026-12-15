// Dec 10 (b): a turned shape resized into a parallelogram keeps its rounded corners and path effects; copied objects
// come back whole when pasted in another window or document; equal-spacing snapping (Inkscape's distribution snap).
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { scaleNodes } from '../src/core/scale';
import { about, multiply, rotate, scale } from '@forge/drawing/math/matrix';
import { captureNodes, embedBundle, extractBundle, placeNodes } from '@forge/drawing/placement';
import { Snapper } from '../src/core/snapping/snapper';
import { translatePath, anchor } from '@forge/drawing/geometry/path';
import type { PathNode, RectNode, VNode } from '@forge/drawing/model/types';

function turnedRect(extra: Partial<RectNode> = {}) {
  const s = new Store();
  const r = createNode({ type: 'rect', w: 100, h: 40, radius: [20, 20, 20, 20], ...extra } as never) as RectNode;
  s.insert(r, s.insertionParent()); s.commit('make');
  s.setWorldMatrix(r.id, multiply(about(rotate(35), { x: 50, y: 20 }), s.worldMatrix(r.id))); s.commit('turn');
  return { s, id: r.id };
}
const corners = (n: VNode | undefined) => (n as PathNode).d.flatMap((sp) => sp.nodes.map((a) => [a.r, a.cs]));

describe('resizing a turned shape', () => {
  it('keeps a rectangle’s rounded corners as live corners', () => {
    const { s, id } = turnedRect({ cornerStyles: ['round', 'chamfer', 'round', 'inverted'] } as Partial<RectNode>);
    scaleNodes(s, [id], scale(1.3, 0.8), { stroke: false, corners: false });
    expect(s.get(id)!.type).toBe('path');
    expect(corners(s.get(id))).toEqual([[20, 'round'], [20, 'chamfer'], [20, 'round'], [20, 'inverted']]);
  });
  it('keeps path effects, tag and data', () => {
    const fx = [{ kind: 'roughen', on: true, params: {} }] as never;
    const { s, id } = turnedRect({ effects: fx, tag: '#f00', data: { a: 1 } } as Partial<RectNode>);
    scaleNodes(s, [id], scale(0.7, 1.4), { stroke: false, corners: false });
    const n = s.get<PathNode>(id)!;
    expect(n.effects).toEqual(fx);
    expect(n.tag).toBe('#f00');
    expect(n.data).toEqual({ a: 1 });
    expect(corners(n).every(([r]) => r === 20)).toBe(true);
  });
  it('keeps a path’s live corners, resize after resize', () => {
    const { s, id } = turnedRect();
    scaleNodes(s, [id], scale(1.3, 0.8), { stroke: false, corners: false });
    s.setWorldMatrix(id, multiply(rotate(20), s.worldMatrix(id)));
    scaleNodes(s, [id], scale(0.6, 1.2), { stroke: false, corners: false });
    expect(corners(s.get(id)).every(([r, cs]) => r === 20 && cs === 'round')).toBe(true);
  });
  it('moving a path keeps its corners', () => {
    const a = anchor(0, 0); a.r = 5; a.cs = 'chamfer';
    expect(translatePath([{ closed: true, nodes: [a] }], 3, 4)[0].nodes[0]).toMatchObject({ x: 3, y: 4, r: 5, cs: 'chamfer' });
  });
});

describe('copy and paste between documents', () => {
  it('brings objects back whole from the copied SVG', () => {
    const a = new Store();
    const r = createNode({ type: 'rect', w: 60, h: 30, radius: [8, 0, 8, 0], cornerStyle: 'custom:zz', effects: [{ kind: 'roughen', on: true, params: {} }] } as never) as RectNode;
    r.style.strokeWidth = 7; r.transform.rotation = 30;
    a.insert(r, a.insertionParent());
    a.doc.customCorners = { zz: { name: 'Zig', pts: [[1, 0], [0.5, 0.5], [0, 1]] } };
    const svg = embedBundle('<svg xmlns="http://www.w3.org/2000/svg"><rect width="60" height="30"/></svg>', captureNodes(a, [r.id]));
    // Windows' clipboard turns line ends into CRLF; the objects still come back.
    const b = new Store();
    const bundle = extractBundle(svg.replace(/\n/g, '\r\n'));
    expect(bundle).not.toBeNull();
    const [id] = placeNodes(b, bundle!);
    const n = b.get<RectNode>(id)!;
    expect(n.radius).toEqual([8, 0, 8, 0]);
    expect(n.cornerStyle).toBe('custom:zz');
    expect(n.style.strokeWidth).toBe(7);
    expect(n.effects?.length).toBe(1);
    expect(n.transform.rotation).toBeCloseTo(30);
    expect(b.doc.customCorners?.zz?.name).toBe('Zig');
  });
  it('plain SVG from elsewhere carries no objects', () => {
    expect(extractBundle('<svg><rect/></svg>')).toBeNull();
  });
});

describe('equal spacing snap', () => {
  function row() {
    const s = new Store();
    for (const x of [0, 60]) { const r = createNode({ type: 'rect', w: 40, h: 20, radius: [0, 0, 0, 0] } as never); r.transform.x = x; s.insert(r, s.insertionParent()); }
    const sn = new Snapper(s);
    sn.settings = { ...sn.settings, point: false, smooth: false, midpoints: false, paths: false, intersections: false, bboxCorners: false, centers: false, shapeCenters: false, pixel: false, smart: false, artboard: false };
    sn.prepare([], { x: -1000, y: -1000, w: 3000, h: 3000 });
    return sn;
  }
  it('lines a third object up at the gap between the last two', () => {
    // Gap between the two is 20; a box starting at 117 (gap 17) snaps to 120.
    const res = row().snapRect({ x: 117, y: 3, w: 30, h: 20 }, 1);
    expect(res.dx).toBeCloseTo(3);
    const eq = res.distances.filter((d) => d.equal);
    expect(eq.length).toBe(2);
    expect(eq.every((d) => Math.abs(d.value - 20) < 1e-6)).toBe(true);
    expect(res.hint?.text).toMatch(/Equal spacing/);
  });
  it('works on the other side too', () => {
    const res = row().snapRect({ x: -48, y: 0, w: 30, h: 20 }, 1);
    expect(res.dx).toBeCloseTo(-2); // right edge at -20: a gap of 20 before the first
  });
  it('lets go when the gap is far off', () => {
    const res = row().snapRect({ x: 140, y: 0, w: 30, h: 20 }, 1);
    expect(res.distances.some((d) => d.equal)).toBe(false);
  });
});
