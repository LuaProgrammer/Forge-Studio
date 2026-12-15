// Snapping for dragged points (construction guides, perpendicular, handles, gradient stops), kept measurements as
// snap targets, and the notification time limits.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { Snapper } from '../src/core/snapping/snapper';
import { notifyLife } from '../src/ui/notify';
import { PREFS } from '../src/ui/prefs';

const setup = () => {
  const s = new Store();
  const a = createNode({ type: 'rect', w: 100, h: 50 });
  a.transform.x = 200; a.transform.y = 100;
  s.insert(a, s.doc.root[0]);
  const sn = new Snapper(s);
  sn.settings.pixel = false;
  sn.prepare([], { x: -1000, y: -1000, w: 3000, h: 3000 });
  return { s, sn };
};

describe('snapDrag', () => {
  it('lands on a construction guide through the point it leaves from', () => {
    const { sn } = setup();
    // 45° from (600, 600): a point a little off the diagonal lands on it.
    const r = sn.snapDrag({ x: 703, y: 499 }, 1, { from: { x: 600, y: 600 } });
    expect(r.p.x - 600).toBeCloseTo(600 - r.p.y, 5);
    expect(r.hint?.text).toMatch(/45° guide/);
    expect(r.hint?.rays?.length).toBe(1);
  });
  it('slides along the guide to an object edge', () => {
    const { sn } = setup();
    // The horizontal ray from (-200, 300) meets x = 200 (the rectangle's left edge).
    const r = sn.snapDrag({ x: 202, y: 302 }, 1, { from: { x: -200, y: 300 } });
    expect(r.p.y).toBeCloseTo(300); expect(r.p.x).toBeCloseTo(200);
  });
  it('drops square onto a path (perpendicular)', () => {
    const { sn } = setup();
    // From (250, 400), straight up to the rectangle's bottom edge (y = 150) at x = 250.
    const r = sn.snapDrag({ x: 253, y: 152 }, 1, { from: { x: 250, y: 400 } });
    expect(r.p.x).toBeCloseTo(250); expect(r.p.y).toBeCloseTo(150);
  });
  it('prefers the caller’s own points, and turns off for handles or with Alt', () => {
    const { sn } = setup();
    expect(sn.snapDrag({ x: 802, y: 801 }, 1, { extra: [{ p: { x: 800, y: 800 }, text: 'Mesh point' }] }).p).toEqual({ x: 800, y: 800 });
    sn.settings.handles = false;
    expect(sn.snapDrag({ x: 201, y: 101 }, 1, { handle: true }).p).toEqual({ x: 201, y: 101 });
    sn.settings.handles = true;
    expect(sn.snapDrag({ x: 201, y: 101 }, 1, { handle: true }).p).toEqual({ x: 200, y: 100 });
    expect(sn.snapDrag({ x: 201, y: 101 }, 1, { bypass: true }).p).toEqual({ x: 201, y: 101 });
  });
  it('snaps a value along a line (gradient stops)', () => {
    expect(Snapper.snapValue(0.48, [{ v: 0.5, text: '50 %' }, { v: 0.25, text: '25 %' }], 0.03)).toEqual({ v: 0.5, text: '50 %' });
    expect(Snapper.snapValue(0.4, [{ v: 0.5, text: '50 %' }], 0.03)).toBeNull();
  });
});

describe('measurements', () => {
  it('are snap targets (ends and middle), except the one being dragged', () => {
    const { s, sn } = setup();
    s.doc.measures = [{ id: 'm1', name: 'Measurement 1', a: { x: 1000, y: 1000 }, b: { x: 1200, y: 1000 } }];
    sn.prepare([], { x: -1000, y: -1000, w: 3000, h: 3000 });
    expect(sn.snapPoint({ x: 1102, y: 1003 }, 1).p).toEqual({ x: 1100, y: 1000 });
    expect(sn.snapPoint({ x: 1198, y: 998 }, 1).hint?.text).toMatch(/measurement end/i);
    sn.prepare(['__ms:m1'], { x: -1000, y: -1000, w: 3000, h: 3000 });
    expect(sn.snapPoint({ x: 1102, y: 1003 }, 1).p).toEqual({ x: 1102, y: 1003 });
  });
});

describe('notifications', () => {
  it('keep every time between the preferences’ shortest and longest', () => {
    PREFS.notifyMin = 3; PREFS.notifyMax = 10;
    expect(notifyLife('hi', 'info', false)).toBe(4000);
    expect(notifyLife('hi', 'info', false, 500)).toBe(3000);
    expect(notifyLife('x'.repeat(400), 'info', false)).toBe(10000);
    expect(notifyLife('hi', 'info', false, 60000)).toBe(10000);
    PREFS.notifyMin = 8;
    expect(notifyLife('hi', 'info', false)).toBe(8000);
    delete PREFS.notifyMin; delete PREFS.notifyMax;
  });
});
