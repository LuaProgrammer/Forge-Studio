// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '../src/core/model/store';
import { createNode } from '../src/core/model/factory';
import { newFrame, resizeFrame, SAFE_ZONES, zonesOf } from '../src/core/frames';
import { applyLayout, layoutLua } from '../src/core/autolayout';
import { scaleNodes } from '../src/core/scale';
import { childBounds } from '../src/core/geometry/compute';
import type { AutoLayout, GroupNode, LayoutItem, VNode } from '../src/core/model/types';

const sc = (s: Store, ids: string[], M: [number, number, number, number, number, number]) => scaleNodes(s, ids, M, { stroke: false, corners: false });
function setup(w: number, h: number, layout: Partial<AutoLayout>, kids: { w: number; h: number; item?: LayoutItem }[]) {
  const s = new Store(), L = s.doc.root[0];
  const f = newFrame(s, { x: 100, y: 100, w, h }, L);
  const ids = kids.map((k, i) => { const r = createNode({ type: 'rect', w: k.w, h: k.h }); r.transform.x = 3 + i * 7; r.transform.y = 5; if (k.item) r.layoutItem = k.item; s.insert(r, f.id); return r.id; });
  s.update(f.id, { layout: { dir: 'row', gap: 10, pad: [10, 10, 10, 10], align: 'start', kind: 'stack', ...layout } } as Partial<VNode>);
  applyLayout(s, f.id);
  return { s, f: () => s.get(f.id) as GroupNode, ids };
}
const box = (s: Store, id: string) => { const b = childBounds(s, id)!; return [b.x, b.y, b.w, b.h].map((v) => Math.round(v * 100) / 100); };

describe('auto layout on frames', () => {
  it('stack: in order with the gap and padding; Fill takes the room left; Space between spreads them', () => {
    const { s, ids } = setup(400, 100, {}, [{ w: 50, h: 30 }, { w: 60, h: 40, item: { w: 'fill' } }, { w: 70, h: 20 }]);
    expect(box(s, ids[0])).toEqual([10, 10, 50, 30]);
    expect(box(s, ids[1])).toEqual([70, 10, 400 - 20 - 50 - 70 - 20, 40]);
    expect(box(s, ids[2])[0]).toBeCloseTo(400 - 10 - 70, 6);
    const b = setup(400, 100, { justify: 'between', align: 'center' }, [{ w: 50, h: 30 }, { w: 60, h: 40 }, { w: 70, h: 20 }]);
    expect(box(b.s, b.ids[0])).toEqual([10, 35, 50, 30]);
    expect(box(b.s, b.ids[2])[0]).toBeCloseTo(320, 6);
  });
  it('hug: the frame fits its contents; min / max and a locked aspect hold', () => {
    const { f, ids } = setup(999, 999, { hugW: true, hugH: true }, [{ w: 50, h: 30 }, { w: 60, h: 40 }]);
    expect([f().frame!.w, f().frame!.h]).toEqual([10 + 50 + 10 + 60 + 10, 10 + 40 + 10]);
    const m = setup(400, 200, { dir: 'column' }, [{ w: 100, h: 50, item: { h: 'fill', maxH: 90 } }, { w: 80, h: 40, item: { w: 'fill', aspect: 2 } }]);
    expect(box(m.s, m.ids[0])[3]).toBeCloseTo(90, 6);
    const r = box(m.s, m.ids[1]);
    expect(r[2]).toBeCloseTo(380, 6); expect(r[3]).toBeCloseTo(190, 6);
    void ids;
  });
  it('wrap: a new line when the next one would not fit', () => {
    const { s, ids } = setup(200, 300, { kind: 'wrap', gapCross: 5 }, [{ w: 80, h: 30 }, { w: 80, h: 40 }, { w: 80, h: 30 }]);
    expect(box(s, ids[0]).slice(0, 2)).toEqual([10, 10]);
    expect(box(s, ids[1]).slice(0, 2)).toEqual([100, 10]);
    expect(box(s, ids[2]).slice(0, 2)).toEqual([10, 10 + 40 + 5]);
  });
  it('grid: equal cells, columns across, the frame hugs its height', () => {
    const { s, f, ids } = setup(340, 10, { kind: 'grid', cols: 3 }, [{ w: 20, h: 20 }, { w: 30, h: 10 }, { w: 5, h: 5 }, { w: 40, h: 40 }]);
    expect(box(s, ids[0])).toEqual([10, 10, 100, 100]);
    expect(box(s, ids[3])).toEqual([10, 120, 100, 100]);
    expect(f().frame!.h).toBeCloseTo(10 + 100 + 10 + 100 + 10, 6);
  });
  it('tiles: Windows 10 sizes packed first-fit on a unit grid', () => {
    const { s, ids } = setup(10 + 6 * 50 + 5 * 10 + 10, 10, { kind: 'tiles', cols: 6 }, [
      { w: 10, h: 10, item: { tile: 'wide' } }, { w: 10, h: 10 }, { w: 10, h: 10, item: { tile: 'small' } }, { w: 10, h: 10, item: { tile: 'small' } }, { w: 10, h: 10, item: { tile: 'large' } }]);
    expect(box(s, ids[0])).toEqual([10, 10, 230, 110]);
    expect(box(s, ids[1])).toEqual([250, 10, 110, 110]);
    expect(box(s, ids[2])).toEqual([10, 130, 50, 50]);
    expect(box(s, ids[3])).toEqual([70, 130, 50, 50]);
    expect(box(s, ids[4])).toEqual([130, 130, 230, 230]);
  });
  it('resizing a laid-out frame re-lays it out (Fill grows) and stops hugging that side', () => {
    const { s, f, ids } = setup(300, 60, { hugW: true }, [{ w: 50, h: 30 }, { w: 60, h: 30, item: { w: 'fill' } }]);
    resizeFrame(s, f().id, 500, 60, sc);
    expect(f().layout!.hugW).toBe(false);
    expect(f().frame!.w).toBeCloseTo(500, 6);
    expect(box(s, ids[1])[2]).toBeCloseTo(500 - 20 - 50 - 10, 6);
    expect(layoutLua(s, f().id)).toContain('UIFlexItem');
  });
  it('safe areas: the top bar buttons are 44 px squares 12 px apart in the 58 px bar', () => {
    const z = SAFE_ZONES.find((x) => x.id === 'buttons')!.shapes({ w: 1920, h: 1080, clip: true });
    expect(z.map((b) => [b.x, b.y, b.w])).toEqual([[12, 7, 44], [68, 7, 44], [124, 7, 44]]);
    expect(zonesOf({ w: 1, h: 1, clip: true, device: 'phone' })).toEqual(['topbar', 'buttons']);
    expect(zonesOf({ w: 1, h: 1, clip: true, device: 'phone', topbar: false })).toEqual([]);
  });
});
