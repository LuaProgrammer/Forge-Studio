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

// The Rust tracer (packages/wasm-geometry/src/trace.rs) through the app's engine loader: transparency, sampled colors,
// few nodes, stacked colors without gaps.
import { readFileSync } from 'node:fs';
import * as wasm from '../../../packages/wasm-geometry/pkg/wasm_geometry.js';
import { readTraceLayers, readTraceSubs } from '@forge/drawing/geometry/wasm-engine';
import { engine, jsEngine, setEngine, type GeometryEngine } from '@forge/drawing/geometry/boolean';
import { beforeAll } from 'vitest';
import { hasTransparency } from '../src/core/trace';

describe('Rust tracer', () => {
  let rust: GeometryEngine;
  beforeAll(async () => {
    await wasm.default({ module_or_path: readFileSync(new URL('../../../packages/wasm-geometry/pkg/wasm_geometry_bg.wasm', import.meta.url)) });
    rust = { ...jsEngine, name: 'wasm',
      traceBitmap: (p, w, h, pr) => readTraceLayers(wasm.trace_bitmap(p, w, h, pr)),
      traceField: (f, w, h, iso, c, s, sp) => readTraceSubs(wasm.trace_field(f, w, h, iso, c, s, sp), 0)[0] };
  });
  const run = <T>(f: () => T) => { const was = engine(); setEngine(rust); try { return f(); } finally { setEngine(was); } };
  // An anti-aliased (4× supersampled) icon: rounded square with a round hole, plus a disc.
  const icon = (rgb: [number, number, number]) => canvas(120, 80, (x, y) => {
    let c = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x + (sx + 0.5) / 4, py = y + (sy + 0.5) / 4;
      const qx = Math.max(Math.abs(px - 40) - 18, 0), qy = Math.max(Math.abs(py - 40) - 18, 0);
      const inSq = Math.hypot(qx, qy) < 12 && Math.hypot(px - 40, py - 40) > 12;
      if (inSq || Math.hypot(px - 95, py - 40) < 16) c++;
    }
    return [...rgb, Math.round((c / 16) * 255)] as [number, number, number, number];
  });
  const nodes = (ls: { d: { nodes: unknown[] }[] }[]) => ls.reduce((a, l) => a + l.d.reduce((b, s) => b + s.nodes.length, 0), 0);

  it('white artwork on transparency traces by alpha, filled white, with few nodes', () => {
    const px = icon([255, 255, 255]);
    expect(hasTransparency(px)).toBe(true);
    const ls = run(() => traceImage(px, 120, 80, { ...TRACE_DEFAULTS, mode: 'alpha' }));
    expect(ls.length).toBe(1);
    expect(ls[0].color).toBe('#ffffff');
    expect(ls[0].d.length).toBe(3); // outline, hole, disc
    const n = nodes(ls);
    expect(n).toBeGreaterThanOrEqual(12); expect(n).toBeLessThanOrEqual(24);
    // Never black: brightness on white-on-transparent finds nothing instead of tracing the transparency.
    expect(run(() => traceImage(px, 120, 80, { ...TRACE_DEFAULTS, mode: 'brightness' }))).toEqual([]);
  });
  it('black artwork traces the same shape, filled black', () => {
    const px = icon([0, 0, 0]);
    for (const mode of ['alpha', 'brightness'] as const) {
      const ls = run(() => traceImage(px, 120, 80, { ...TRACE_DEFAULTS, mode }));
      expect(ls.length).toBe(1); expect(ls[0].color).toBe('#000000'); expect(ls[0].d.length).toBe(3);
    }
  });
  it('the disc is a handful of smooth curves close to the true circle', () => {
    const ls = run(() => traceImage(icon([255, 255, 255]), 120, 80, { ...TRACE_DEFAULTS, mode: 'alpha' }));
    const disc = ls[0].d.find((s) => s.nodes.every((a) => a.x > 70))!;
    expect(disc.nodes.length).toBeGreaterThanOrEqual(3); expect(disc.nodes.length).toBeLessThanOrEqual(6);
    for (const a of disc.nodes) { expect(Math.abs(Math.hypot(a.x - 95, a.y - 40) - 16)).toBeLessThan(0.5); expect(a.smooth).toBe(true); }
  });
  it('colors keep their sampled values and stack: the lower layer reaches under the upper one', () => {
    const px = canvas(60, 40, (x, y) => (x < 4 || x >= 56 || y < 4 || y >= 36 ? W : x < 30 ? [220, 30, 30] : [30, 30, 220]));
    const ls = run(() => traceImage(px, 60, 40, { ...TRACE_DEFAULTS, mode: 'colors', scans: 4, stack: true, removeBackground: true }));
    expect(ls.map((l) => l.color)).toEqual(expect.arrayContaining(['#dc1e1e', '#1e1edc']));
    const xs = ls[0].d[0].nodes.map((a) => a.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(50); // the bottom color spans both halves
  });
  it('blurring transparent white artwork keeps it white (premultiplied)', () => {
    const ls = run(() => traceImage(icon([255, 255, 255]), 120, 80, { ...TRACE_DEFAULTS, mode: 'alpha', blur: 2 }));
    expect(ls[0].color).toBe('#ffffff');
  });
  it('the JS fallback handles alpha and samples colors too', () => {
    const ls = traceImage(icon([255, 255, 255]), 120, 80, { ...TRACE_DEFAULTS, mode: 'alpha', blur: 1 });
    expect(ls.length).toBe(1); expect(ls[0].color).toBe('#ffffff');
  });
});
