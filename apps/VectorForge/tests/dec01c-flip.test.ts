// Flip H / V go across the page's axes whatever the object's own rotation (Dec 1).
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { flip } from '@forge/drawing/commands';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { apply } from '@forge/drawing/math/matrix';

function one(rotation: number) {
  const s = new Store();
  // An L-ish path so a mirror is visible: its tip at local (100, 0).
  const p = createNode({ type: 'path', d: [{ closed: false, nodes: [{ x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }, { x: 100, y: 0, ix: 100, iy: 0, ox: 100, oy: 0 }, { x: 100, y: 20, ix: 100, iy: 20, ox: 100, oy: 20 }] }] as never });
  p.transform = { ...p.transform, x: 300, y: 200, rotation, pivotX: 50, pivotY: 10 };
  s.insert(p, s.insertionParent());
  s.setSelection([p.id]);
  return { s, id: p.id };
}
const tip = (s: Store, id: string) => apply(s.worldMatrix(id), { x: 100, y: 0 });

describe('flip across the page axes', () => {
  for (const rot of [0, 90, 37]) {
    it(`H mirrors left-right at ${rot}°, in place`, () => {
      const { s, id } = one(rot);
      const b0 = worldBounds(s, id)!, t0 = tip(s, id), cx = b0.x + b0.w / 2;
      flip(s, 'x');
      const b1 = worldBounds(s, id)!, t1 = tip(s, id);
      expect(b1.x).toBeCloseTo(b0.x); expect(b1.w).toBeCloseTo(b0.w); expect(b1.y).toBeCloseTo(b0.y);
      // The tip goes to the other side of the middle, at the same height.
      expect(t1.x).toBeCloseTo(2 * cx - t0.x); expect(t1.y).toBeCloseTo(t0.y);
    });
    it(`V mirrors top-bottom at ${rot}°`, () => {
      const { s, id } = one(rot);
      const b0 = worldBounds(s, id)!, t0 = tip(s, id), cy = b0.y + b0.h / 2;
      flip(s, 'y');
      const t1 = tip(s, id);
      expect(t1.y).toBeCloseTo(2 * cy - t0.y); expect(t1.x).toBeCloseTo(t0.x);
    });
  }
  it('a plain object keeps rotation 0 and just negates its width scale', () => {
    const { s, id } = one(0);
    flip(s, 'x');
    const t = s.get(id)!.transform;
    expect(t.rotation).toBeCloseTo(0); expect(t.scaleX).toBe(-1); expect(t.scaleY).toBe(1);
  });
  it('H then rotate 90° then H again still mirrors left-right', () => {
    const { s, id } = one(0);
    flip(s, 'x');
    s.update(id, { transform: { rotation: (s.get(id)!.transform.rotation + 90) % 360 } });
    const b0 = worldBounds(s, id)!, t0 = tip(s, id), cx = b0.x + b0.w / 2;
    flip(s, 'x');
    const t1 = tip(s, id);
    expect(t1.x).toBeCloseTo(2 * cx - t0.x); expect(t1.y).toBeCloseTo(t0.y);
  });
  it('several objects swap places across the selection’s middle', () => {
    const s = new Store();
    const a = createNode({ type: 'rect', w: 10, h: 10 }); a.transform = { ...a.transform, x: 0, y: 0, rotation: 30 };
    const b = createNode({ type: 'rect', w: 10, h: 10 }); b.transform = { ...b.transform, x: 100, y: 0 };
    s.insert(a, s.insertionParent()); s.insert(b, s.insertionParent());
    s.setSelection([a.id, b.id]);
    const all0 = [worldBounds(s, a.id)!, worldBounds(s, b.id)!];
    flip(s, 'x');
    const lo = Math.min(all0[0].x, all0[1].x), hi = Math.max(all0[0].x + all0[0].w, all0[1].x + all0[1].w);
    const ca = worldBounds(s, a.id)!;
    expect(ca.x + ca.w / 2).toBeCloseTo(lo + hi - (all0[0].x + all0[0].w / 2));
  });
});
