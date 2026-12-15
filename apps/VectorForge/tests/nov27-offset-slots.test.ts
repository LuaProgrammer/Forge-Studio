// @vitest-environment happy-dom
// Inset / Outset keep the path's own nodes (a 1px Outset of a rectangle used to turn it into a blob), and the
// paint slots the gradient tool edits (the main fill / stroke or one of the extra ones).
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { offsetSelection } from '@forge/drawing/commands';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { fitRing } from '@forge/drawing/geometry/fit';
import { offsetPathStructural } from '@forge/drawing/geometry/pathoffset';
import { hasSlot, slotName, slotPaint, slotPatch } from '../src/core/paint/paintslot';
import type { PathNode, Style } from '@forge/drawing/model/types';

function one(type: 'rect' | 'ellipse' | 'star' | 'path', extra: Record<string, unknown> = {}) {
  const s = new Store();
  const n = createNode({ type, w: 176, h: 174, ...extra } as never);
  s.insert(n, s.insertionParent());
  s.setSelection([n.id]);
  return s;
}
const sel = (s: Store) => s.get(s.selection[0]) as PathNode;
const near = (b: { x: number; y: number; w: number; h: number } | null, x: number, y: number, w: number, h: number, tol = 0.01) => {
  expect(b).toBeTruthy();
  expect(Math.abs(b!.x - x)).toBeLessThan(tol); expect(Math.abs(b!.y - y)).toBeLessThan(tol);
  expect(Math.abs(b!.w - w)).toBeLessThan(tol); expect(Math.abs(b!.h - h)).toBeLessThan(tol);
};

describe('Inset / Outset', () => {
  it('a rectangle stays a 4-node rectangle, 1px bigger each side', () => {
    const s = one('rect');
    offsetSelection(s, 1);
    expect(sel(s).d[0].nodes.length).toBe(4);
    near(worldBounds(s, sel(s).id), -1, -1, 178, 176);
    offsetSelection(s, 1); offsetSelection(s, -2);
    near(worldBounds(s, sel(s).id), 0, 0, 176, 174);
    // Every segment is still a straight line.
    for (const a of sel(s).d[0].nodes) { expect(a.ix).toBe(a.x); expect(a.ox).toBe(a.x); }
  });
  it('an ellipse keeps its 4 nodes and grows evenly', () => {
    const s = one('ellipse');
    const b0 = worldBounds(s, s.selection[0])!;
    offsetSelection(s, 5);
    expect(sel(s).d[0].nodes.length).toBe(4);
    near(worldBounds(s, sel(s).id), b0.x - 5, b0.y - 5, b0.w + 10, b0.h + 10, 0.5);
  });
  it('rounded corners stay rounded and do not wobble', () => {
    const s = one('rect', { radius: [20, 20, 20, 20] });
    offsetSelection(s, 1);
    near(worldBounds(s, sel(s).id), -1, -1, 178, 176, 0.05);
  });
  it('a hand-drawn path grows by about the distance, without bulges', () => {
    const pts = Array.from({ length: 400 }, (_, i) => {
      const t = (i / 400) * 4;
      return t < 1 ? { x: t * 176, y: Math.sin(t * 3) * 3 } : t < 2 ? { x: 176 + Math.sin(t * 5) * 6, y: (t - 1) * 174 } : t < 3 ? { x: (3 - t) * 176, y: 174 + Math.sin(t * 2) } : { x: Math.sin(t) * 2, y: (4 - t) * 174 };
    });
    const s = one('path', { d: [fitRing(pts, true, 0.5)] });
    const b0 = worldBounds(s, s.selection[0])!;
    offsetSelection(s, 1);
    const b1 = worldBounds(s, sel(s).id)!;
    expect(Math.abs(b1.w - b0.w - 2)).toBeLessThan(0.6); expect(Math.abs(b1.h - b0.h - 2)).toBeLessThan(0.6);
    // A big inset (past what the curves allow) still shrinks it, never grows it.
    offsetSelection(s, -30);
    const b2 = worldBounds(s, sel(s).id)!;
    expect(b2.x).toBeGreaterThan(b1.x + 20); expect(b2.y).toBeGreaterThan(b1.y + 20);
    expect(b2.x + b2.w).toBeLessThan(b1.x + b1.w - 20); expect(b2.y + b2.h).toBeLessThan(b1.y + b1.h - 20);
  });
  it('holes shrink when the shape grows', () => {
    const sq = (x: number, y: number, w: number, cw: boolean) => {
      const p = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + w }, { x, y: y + w }];
      return { closed: true, nodes: (cw ? p : p.reverse()).map((q) => ({ ...q, ix: q.x, iy: q.y, ox: q.x, oy: q.y })) };
    };
    const out = offsetPathStructural([sq(0, 0, 100, true), sq(30, 30, 40, true)], 2)!;
    expect(out).toBeTruthy();
    const xs = (i: number) => out[i].nodes.map((a) => a.x);
    expect(Math.min(...xs(0))).toBeCloseTo(-2); expect(Math.min(...xs(1))).toBeCloseTo(32);
  });
});

describe('paint slots', () => {
  const st = { fill: { type: 'solid', color: '#ff0000', alpha: 1 }, fills: [{ paint: { type: 'solid', color: '#00ff00', alpha: 1 } }], stroke: { type: 'none' } } as unknown as Style;
  it('reads and writes the main or an extra paint', () => {
    expect(slotPaint(st, 'fill', -1)).toEqual(st.fill);
    expect(slotPaint(st, 'fill', 0)).toEqual(st.fills![0].paint);
    // A row the object doesn't have: the main one.
    expect(slotPaint(st, 'fill', 3)).toEqual(st.fill);
    expect(hasSlot(st, 'fill', 0)).toBe(true); expect(hasSlot(st, 'stroke', 0)).toBe(false);
    const g = { type: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, stops: [] } as never;
    expect(slotPatch(st, 'fill', 0, g)).toEqual({ fills: [{ paint: g }] });
    expect(slotPatch(st, 'fill', -1, g)).toEqual({ fill: g });
    expect(slotName('fill', 0)).toBe('Fill 2'); expect(slotName('stroke', -1)).toBe('Stroke');
  });
});
