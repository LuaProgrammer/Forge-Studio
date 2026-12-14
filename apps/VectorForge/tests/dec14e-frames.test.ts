// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '../src/core/model/store';
import { createNode } from '../src/core/model/factory';
import { newFrame, resizeFrame, robloxPlacement, frameSelection, constrainAxis } from '../src/core/frames';
import { scaleNodes } from '../src/core/scale';
import { worldBounds } from '../src/core/geometry/compute';
import { exportSVG } from '../src/io/svg-export';
import { svgToDocument } from '../src/io/svg-import';
import type { Constraints, GroupNode, VNode } from '../src/core/model/types';

const sc = (s: Store, ids: string[], M: [number, number, number, number, number, number]) => scaleNodes(s, ids, M, { stroke: false, corners: false });
function setup() {
  const s = new Store(), L = s.doc.root[0];
  const f = newFrame(s, { x: 100, y: 50, w: 400, h: 200 }, L, 'desktop');
  const kid = (x: number, y: number, w: number, h: number, c: Constraints) => {
    const r = createNode({ type: 'rect', w, h }); r.transform.x = x; r.transform.y = y; r.constraints = c; s.insert(r, f.id); return r.id;
  };
  return { s, f, kid };
}
const wb = (s: Store, id: string) => { const b = worldBounds(s, id)!; return [b.x, b.y, b.w, b.h].map((v) => Math.round(v * 100) / 100); };

describe('frames and constraints', () => {
  it('axis rules', () => {
    expect(constrainAxis('left', 10, 20, 100, 200)).toEqual([10, 20]);
    expect(constrainAxis('right', 70, 20, 100, 200)).toEqual([170, 20]);
    expect(constrainAxis('leftRight', 10, 80, 100, 200)).toEqual([10, 180]);
    expect(constrainAxis('center', 40, 20, 100, 200)).toEqual([90, 20]);
    expect(constrainAxis('scale', 10, 20, 100, 200)).toEqual([20, 40]);
  });
  it('resizing a frame moves and sizes the children by their constraints, never stretching the frame', () => {
    const { s, f, kid } = setup();
    const a = kid(10, 10, 50, 30, { h: 'left', v: 'top' });
    const b = kid(340, 160, 50, 30, { h: 'right', v: 'bottom' });
    const c = kid(20, 80, 360, 40, { h: 'leftRight', v: 'center' });
    const d = kid(100, 50, 100, 50, { h: 'scale', v: 'scale' });
    resizeFrame(s, f.id, 800, 400, sc);
    const F = s.get<GroupNode>(f.id)!;
    expect([F.frame!.w, F.frame!.h]).toEqual([800, 400]);
    expect(F.transform.scaleX).toBe(1);
    expect(wb(s, f.id)).toEqual([100, 50, 800, 400]);
    expect(wb(s, a)).toEqual([110, 60, 50, 30]);
    expect(wb(s, b)).toEqual([100 + 740, 50 + 360, 50, 30]);
    expect(wb(s, c)).toEqual([120, 50 + 180, 760, 40]);
    expect(wb(s, d)).toEqual([100 + 200, 50 + 100, 200, 100]);
  });
  it('dragging a frame handle (a scale on the selection) resizes it the same way', () => {
    const { s, f, kid } = setup();
    const b = kid(340, 160, 50, 30, { h: 'right', v: 'top' });
    sc(s, [f.id], [1.5, 0, 0, 1, 100 - 1.5 * 100, 0]);
    expect(s.get<GroupNode>(f.id)!.frame!.w).toBeCloseTo(600, 6);
    expect(wb(s, b)).toEqual([100 + 540, 50 + 160, 50, 30]);
  });
  it('gives each child its Roblox AnchorPoint, Position and Size (scale + offset)', () => {
    const { s, kid } = setup();
    const b = kid(340, 160, 50, 30, { h: 'right', v: 'bottom' });
    expect(robloxPlacement(s, b)).toEqual({ anchor: [1, 1], pos: [[1, -10], [1, -10]], size: [[0, 50], [0, 30]] });
    const c = kid(20, 80, 360, 40, { h: 'leftRight', v: 'center' });
    expect(robloxPlacement(s, c)).toEqual({ anchor: [0, 0.5], pos: [[0, 20], [0.5, 0]], size: [[1, -40], [0, 40]] });
    const d = kid(100, 50, 100, 50, { h: 'scale', v: 'scale' });
    expect(robloxPlacement(s, d)).toEqual({ anchor: [0, 0], pos: [[0.25, 0], [0.25, 0]], size: [[0.25, 0], [0.25, 0]] });
  });
  it('Frame Selection wraps objects in a frame that fits them; SVG keeps frames and constraints', () => {
    const s = new Store(), L = s.doc.root[0];
    const r = createNode({ type: 'rect', w: 40, h: 40 }); r.transform.x = 30; r.transform.y = 20; s.insert(r, L);
    s.setSelection([r.id]);
    const fid = frameSelection(s)!;
    expect(wb(s, fid)).toEqual([30, 20, 40, 40]);
    expect(wb(s, r.id)).toEqual([30, 20, 40, 40]);
    s.update(r.id, { constraints: { h: 'center', v: 'scale' } } as Partial<VNode>);
    s.update(fid, { frame: { ...s.get<GroupNode>(fid)!.frame!, clip: true, radius: 6 } } as Partial<VNode>);
    const back = new Store(svgToDocument(exportSVG(s), 'x'));
    const g = Object.values(back.doc.nodes).find((n) => n.type === 'group' && n.frame) as GroupNode;
    expect(g.frame).toMatchObject({ w: 40, h: 40, clip: true, radius: 6 });
    expect(g.children.length).toBe(1);
    expect(back.get(g.children[0])!.constraints).toEqual({ h: 'center', v: 'scale' });
  });
});

describe('frames made too small', () => {
  it('a Left & Right child squeezed below nothing comes back exactly', () => {
    const s = new Store(), L = s.doc.root[0];
    const f = newFrame(s, { x: 0, y: 0, w: 1920, h: 1080 }, L, 'desktop');
    const r = createNode({ type: 'rect', w: 800, h: 50 }); r.transform.x = 560; r.transform.y = 960; r.constraints = { h: 'leftRight', v: 'bottom' }; s.insert(r, f.id);
    resizeFrame(s, f.id, 844, 390, sc);
    expect(worldBounds(s, r.id)!.w).toBeCloseTo(1, 6);
    expect(s.get(r.id)!.frameSize?.w).toBeCloseTo(-276, 6);
    resizeFrame(s, f.id, 1920, 1080, sc);
    const b = worldBounds(s, r.id)!;
    expect([b.x, b.y, b.w, b.h].map((v) => Math.round(v * 1000) / 1000)).toEqual([560, 960, 800, 50]);
    expect(s.get(r.id)!.frameSize).toBeUndefined();
  });
});
