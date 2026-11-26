import { test, expect } from 'vitest';
import { Store } from '../src/core/model/store';
import { createNode } from '../src/core/model/factory';
import { shownText } from '../src/core/geometry/richtext';
import { textLayout } from '../src/core/geometry/compute';
import { exportSVG } from '../src/io/svg-export';
import { rasterLimit, RASTER_MAX_PIXELS, RASTER_MAX_SIDE } from '../src/io/rasterlimits';

// No canvas in Node: letters measure 0.55 × font size (10 px → 5.5 px a letter).
test('text box: lines wrap at spaces, offsets kept, Enter still breaks', () => {
  const t = createNode({ type: 'text', text: 'aaaa bbbb cccc\ndd', fontSize: 10, boxWidth: 60 });
  const w = shownText(t);
  expect(w.length).toBe(t.text.length);
  expect(w.split('\n')).toEqual(['aaaa bbbb', 'cccc', 'dd']);
  expect(textLayout(t).width).toBe(60);
  expect(shownText({ ...t, boxWidth: undefined })).toBe(t.text);
  // A word longer than the box keeps its own line.
  expect(shownText(createNode({ type: 'text', text: 'abcdefghijklmnop x', fontSize: 10, boxWidth: 20 })).split('\n')).toEqual(['abcdefghijklmnop', 'x']);
});

test('history: jump to any step and back', () => {
  const s = new Store();
  const r = createNode({ type: 'rect', w: 10, h: 10 });
  s.insert(r, s.insertionParent()); s.commit('Add rect');
  s.update(r.id, { w: 20 } as never); s.commit('Width 20');
  s.update(r.id, { w: 30 } as never); s.commit('Width 30');
  expect(s.historyList()).toEqual({ labels: ['Add rect', 'Width 20', 'Width 30'], index: 3 });
  s.historyTo(1);
  expect((s.get(r.id) as { w: number }).w).toBe(10);
  expect(s.historyList().index).toBe(1);
  s.historyTo(3);
  expect((s.get(r.id) as { w: number }).w).toBe(30);
  s.historyTo(0);
  expect(s.get(r.id)).toBeUndefined();
  s.redo();
  expect((s.get(r.id) as { w: number }).w).toBe(10);
  s.clearHistory();
  expect(s.historyList()).toEqual({ labels: [], index: 0 });
});

test('multiple strokes: SVG gets a stroke-only copy per extra stroke', () => {
  const s = new Store();
  const r = createNode({ type: 'rect', w: 10, h: 10 });
  r.style = { ...r.style, stroke: { type: 'solid', color: '#ff0000', alpha: 1 }, strokeWidth: 4, strokes: [{ paint: { type: 'solid', color: '#00ff00', alpha: 1 } }, { paint: { type: 'solid', color: '#0000ff', alpha: 1 }, hidden: true }] };
  s.insert(r, s.insertionParent());
  const svg = exportSVG(s);
  expect(svg).toContain('data-vf-strokes="2"');
  expect(svg).toContain('stroke="#00ff00"');
  expect(svg).not.toContain('#0000ff');
  expect(svg.split(`id="${r.id}"`).length).toBe(2);
  // The node's own style is untouched afterwards.
  expect(s.get(r.id)!.style.strokes?.length).toBe(2);
});

test('export limits: 32768 px a side, 2^28 pixels', () => {
  expect(RASTER_MAX_SIDE).toBe(32768);
  expect(RASTER_MAX_PIXELS).toBe(268435456);
  expect(rasterLimit(32768, 8192)).toBeNull();
  expect(rasterLimit(32769, 10)).toMatch(/32768 px a side/);
  expect(rasterLimit(20000, 20000)).toMatch(/megapixels/);
});
