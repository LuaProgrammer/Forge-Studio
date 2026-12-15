import { test, expect } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { shownText } from '@forge/drawing/geometry/richtext';
import { textLayout } from '@forge/drawing/geometry/compute';
import { exportSVG } from '@forge/drawing/io/svg-export';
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
  expect(svg).toContain('data-vf-paints="1,2"');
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

import { packState, unpackState } from '@forge/drawing/model/store';
test('unloaded tabs: pack and unpack keep the document, history and selection', () => {
  const s = new Store();
  const r = createNode({ type: 'rect', w: 10, h: 10 });
  s.insert(r, s.insertionParent()); s.commit('Add rect');
  s.update(r.id, { w: 20 } as never); s.commit('Width 20');
  s.setSelection([r.id]);
  const p = packState(s.getState());
  expect(typeof p.doc).toBe('string');
  const s2 = new Store();
  s2.setState(unpackState(p));
  expect((s2.get(r.id) as { w: number }).w).toBe(20);
  expect(s2.historyList().labels).toEqual(['Add rect', 'Width 20']);
  expect(s2.selection).toEqual([r.id]);
  s2.undo();
  expect((s2.get(r.id) as { w: number }).w).toBe(10);
  // Shared node strings are kept once.
  expect(JSON.parse(p.rest).t.length).toBeLessThan(10);
});

test('multiple fills: SVG writes every fill, then the strokes', () => {
  const s = new Store();
  const r = createNode({ type: 'rect', w: 10, h: 10 });
  r.style = { ...r.style, fill: { type: 'solid', color: '#111111', alpha: 1 }, fills: [{ paint: { type: 'solid', color: '#222222', alpha: 0.5 } }], stroke: { type: 'solid', color: '#333333', alpha: 1 }, strokeWidth: 2 };
  s.insert(r, s.insertionParent());
  const svg = exportSVG(s);
  expect(svg).toContain('data-vf-paints="2,1"');
  const i1 = svg.indexOf('#111111'), i2 = svg.indexOf('#222222'), i3 = svg.indexOf('stroke="#333333"');
  expect(i1).toBeGreaterThan(0); expect(i2).toBeGreaterThan(i1); expect(i3).toBeGreaterThan(i2);
});

import { fxGeometry, fxReach } from '@forge/drawing/paint/paintfx';
import { encodeBMP, encodeTIFF } from '../src/io/formats';
test('paint effects: transform moves the paint outline, reach grows', () => {
  const sq = [{ closed: true, nodes: [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => ({ x, y, ix: x, iy: y, ox: x, oy: y })) }];
  const moved = fxGeometry(sq, [{ id: 'a', kind: 'transform', on: true, dx: 5, dy: -2, scale: 100, rotate: 0 }]);
  expect(moved[0].nodes[0]).toMatchObject({ x: 5, y: -2 });
  expect(fxGeometry(sq, [{ id: 'a', kind: 'transform', on: false, dx: 5 }])[0].nodes[0].x).toBe(0);
  expect(fxReach([{ id: 'o', kind: 'offset', on: true, distance: 8 }, { id: 'b', kind: 'blur', on: true, radius: 2 }])).toBe(14);
});
test('BMP and TIFF headers', async () => {
  const px = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 128]);
  const bmp = new Uint8Array(await encodeBMP(px, 2, 1).arrayBuffer());
  expect(String.fromCharCode(bmp[0], bmp[1])).toBe('BM');
  expect(bmp[122 + 2]).toBe(255); // first pixel's red in BGRA
  const tif = new Uint8Array(await encodeTIFF(px, 2, 1).arrayBuffer());
  expect(String.fromCharCode(tif[0], tif[1])).toBe('II');
  expect(tif[8 + 7]).toBe(128);
});
