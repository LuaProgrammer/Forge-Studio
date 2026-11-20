// Trace Bitmap's modes (core/trace.ts): center lines, pixel art, edge detection, color quantization, removing only
// the background that reaches the edges, snapping curves to lines.
import { describe, expect, it } from 'vitest';
import { traceImage, TRACE_DEFAULTS, TRACE_PRESETS, snapToLines } from '../src/core/trace';

const canvas = (w: number, h: number, paint: (x: number, y: number) => [number, number, number, number?]) => {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b, a = 255] = paint(x, y); px.set([r, g, b, a], (y * w + x) * 4); }
  return px;
};
const W: [number, number, number] = [255, 255, 255], K: [number, number, number] = [0, 0, 0];

describe('trace modes', () => {
  it('center lines: a 3 px line becomes one stroked open path about 3 px wide', () => {
    const px = canvas(80, 40, (x, y) => (x >= 10 && x < 70 && y >= 19 && y < 22 ? K : W));
    const ls = traceImage(px, 80, 40, { ...TRACE_DEFAULTS, mode: 'centerline' });
    const lines = ls.find((l) => l.stroke);
    expect(lines).toBeTruthy();
    expect(lines!.d.length).toBe(1);
    expect(lines!.d[0].closed).toBe(false);
    expect(lines!.stroke!).toBeGreaterThan(1.5); expect(lines!.stroke!).toBeLessThan(5);
    const xs = lines!.d[0].nodes.map((n) => n.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(50);
  });
  it('pixel art: one layer per color, every pixel corner kept (straight nodes only)', () => {
    const px = canvas(10, 10, (x, y) => (x >= 1 && x < 5 && y >= 1 && y < 5 ? [255, 0, 0] : x >= 5 && x < 9 && y >= 5 && y < 9 ? [0, 0, 255] : W));
    const ls = traceImage(px, 10, 10, { ...TRACE_DEFAULTS, mode: 'pixel' });
    expect(ls.map((l) => l.color).sort()).toEqual(['#0000ff', '#ff0000']); // white (corners) is the background
    for (const l of ls) for (const sp of l.d) for (const n of sp.nodes) { expect(n.ox).toBe(n.x); expect(n.ix).toBe(n.x); expect(Number.isInteger(n.x)).toBe(true); }
  });
  it('edge detection traces the outline of a square', () => {
    const px = canvas(60, 60, (x, y) => (x >= 15 && x < 45 && y >= 15 && y < 45 ? K : W));
    const ls = traceImage(px, 60, 60, { ...TRACE_DEFAULTS, mode: 'edges', speckles: 2 });
    expect(ls[0].d.length).toBeGreaterThanOrEqual(2); // an outer and an inner ring
  });
  it('removes only the background that reaches the edges', () => {
    // White paper, a black ring, white inside it.
    const px = canvas(60, 60, (x, y) => { const d = Math.hypot(x - 30, y - 30); return d < 20 && d > 10 ? K : W; });
    const all = traceImage(px, 60, 60, { ...TRACE_DEFAULTS, mode: 'colors', scans: 2, stack: false, removeBackground: true });
    const edge = traceImage(px, 60, 60, { ...TRACE_DEFAULTS, mode: 'colors', scans: 2, stack: false, removeBackground: true, edgeBackground: true });
    expect(all.some((l) => l.color === '#ffffff')).toBe(false);
    expect(edge.some((l) => l.color === '#ffffff')).toBe(true);
  });
  it('snap curves to lines straightens a slight curve and levels it', () => {
    const d = snapToLines([{ closed: false, nodes: [{ x: 0, y: 0, ix: 0, iy: 0, ox: 10, oy: 0.2 }, { x: 30, y: 0.5, ix: 20, iy: 0.4, ox: 30, oy: 0.5 }] }]);
    const [a, b] = d[0].nodes;
    expect(a.ox).toBe(a.x); expect(b.ix).toBe(b.x); expect(a.y).toBeCloseTo(b.y);
  });
  it('every preset traces', () => {
    const px = canvas(40, 40, (x, y) => (x > 10 && x < 30 && y > 10 && y < 30 ? [200, 30, 30] : W));
    for (const p of TRACE_PRESETS) expect(() => traceImage(px, 40, 40, { ...TRACE_DEFAULTS, ...p.o })).not.toThrow();
  });
});
