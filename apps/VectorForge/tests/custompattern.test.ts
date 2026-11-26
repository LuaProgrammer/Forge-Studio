import { test, expect } from 'vitest';
import { Store } from '../src/core/model/store';
import { createNode } from '../src/core/model/factory';
import { captureNodes } from '../src/core/placement';
import { bundlesToSvg } from '../src/io/pattern-svg';
import { svgPattern } from '../src/core/paint/patterns';

const rectBundle = (w: number, h: number, x = 0, y = 0) => {
  const s = new Store();
  const r = createNode({ type: 'rect', name: 'R', w, h });
  r.transform = { ...r.transform, x, y };
  s.insert(r, s.insertionParent());
  return captureNodes(s, [r.id]);
};

test('custom pattern: objects side by side with a gap make one tile', () => {
  const a = rectBundle(20, 10, 300, 400), b = rectBundle(30, 30, -50, 7);
  const row = svgPattern(bundlesToSvg([a, b], 5)!, 'P')!;
  expect(row.w).toBe(55);
  expect(row.h).toBe(30);
  const col = svgPattern(bundlesToSvg([a, b], 5, 'column')!, 'P')!;
  expect(col.w).toBe(30);
  expect(col.h).toBe(45);
  expect(bundlesToSvg([])).toBe(null);
});
