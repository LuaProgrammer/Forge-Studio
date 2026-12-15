import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { bendSegment } from '../src/core/tools/direct-tool';
import type { Anchor } from '@forge/drawing/model/types';

const at = (a: Anchor, b: Anchor, t: number) => {
  const u = 1 - t, f = (p0: number, p1: number, p2: number, p3: number) => u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
  return { x: f(a.x, a.ox, b.ix, b.x), y: f(a.y, a.oy, b.iy, b.y) };
};
const anchor = (x: number, y: number): Anchor => ({ x, y, ix: x, iy: y, ox: x, oy: y, smooth: false } as Anchor);

describe('canvas engine', () => {
  it('bending a segment moves the grabbed point exactly and keeps its ends', () => {
    for (const t of [0.1, 0.3, 0.5, 0.8]) {
      const a = anchor(0, 0), b = anchor(100, 0);
      a.ox = 20; a.oy = 30; b.ix = 70; b.iy = -10;
      const before = at(a, b, t);
      bendSegment(a, b, t, { x: 5, y: 40 });
      const after = at(a, b, t);
      expect(after.x).toBeCloseTo(before.x + 5, 6);
      expect(after.y).toBeCloseTo(before.y + 40, 6);
      expect([a.x, a.y, b.x, b.y]).toEqual([0, 0, 100, 0]);
    }
  });

  it('a straight segment becomes a curve through the dragged point', () => {
    const a = anchor(0, 0), b = anchor(90, 0);
    bendSegment(a, b, 0.5, { x: 0, y: 30 });
    expect(at(a, b, 0.5).y).toBeCloseTo(30, 6);
  });

  it('undo shares unchanged nodes between states and keeps their objects', () => {
    const s = new Store();
    const L = s.activeLayer!;
    const ids = Array.from({ length: 50 }, () => { const n = createNode({ type: 'rect' }); s.insert(n, L); return n.id; });
    s.commit('add');
    const keep = s.get(ids[1]);
    s.update(ids[0], { transform: { x: 42 } });
    s.commit('move');
    // Two states: the second shares 50 of its 51 node strings with the first.
    const one = JSON.stringify(s.get(ids[2])).length;
    expect(s.historyChars()).toBeLessThan(one * 60);
    s.undo();
    expect(s.get(ids[0])!.transform.x).toBe(0);
    expect(s.get(ids[1])).toBe(keep); // untouched: the same object, so caches stay warm
    s.redo();
    expect(s.get(ids[0])!.transform.x).toBe(42);
  });

  it('a change made in place without touch() is still caught by the full check', () => {
    const s = new Store();
    const n = createNode({ type: 'rect' }); s.insert(n, s.activeLayer); s.commit('add');
    (s.get(n.id) as { name: string }).name = 'Sneaky';
    // The fast commit misses it (no rev change)…
    s.commit('rename');
    expect(s.canUndo()).toBe(true);
    // …and the idle check folds it into the latest state, so undo/redo keep it.
    (s as unknown as { baseline: unknown; freeze: (p: unknown, v: boolean) => unknown }).baseline = (s as unknown as { freeze: (p: unknown, v: boolean) => unknown }).freeze((s as unknown as { baseline: unknown }).baseline, true);
    s.undo(); s.redo();
    expect(s.get(n.id)!.name).toBe('Sneaky');
  });

  it('world matrices are cached by identity and follow transform changes', () => {
    const s = new Store();
    const g = createNode({ type: 'group' }); s.insert(g, s.activeLayer);
    const r = createNode({ type: 'rect' }); s.insert(r, g.id);
    const m1 = s.worldMatrix(r.id);
    expect(s.worldMatrix(r.id)).toBe(m1);
    s.update(g.id, { transform: { x: 10 } });
    expect(s.worldMatrix(r.id)[4]).toBe(10);
  });
});
