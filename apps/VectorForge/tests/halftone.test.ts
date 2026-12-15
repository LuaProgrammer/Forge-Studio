import { describe, expect, it } from 'vitest';
import { drawHalftone, HALFTONE_ANGLES, HALFTONE_DEFAULT, type Halftone } from '@forge/drawing/paint/halftone';
const CMYK: Halftone = { ...HALFTONE_DEFAULT, mode: 'cmyk', angles: HALFTONE_ANGLES.cmyk };

/** A stand-in 2D context that counts the dots drawn per ink. */
function fakeCtx() {
  const dots: Record<string, number> = {};
  let style = '';
  let n = 0;
  const ctx = {
    save() {}, restore() {}, setTransform() {}, fillRect() {}, beginPath() { n = 0; }, closePath() {},
    moveTo() { n++; }, lineTo() {}, arc() {},
    fill() { dots[style] = (dots[style] ?? 0) + n; },
    set fillStyle(v: string) { style = v; }, get fillStyle() { return style; },
    globalCompositeOperation: 'source-over',
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, dots };
}
const solid = (w: number, h: number, r: number, g: number, b: number, a = 255) => { const px = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) px.set([r, g, b, a], i * 4); return px; };

describe('Color Halftone', () => {
  it('pure red is magenta and yellow dots only (no cyan, no black)', () => {
    const { ctx, dots } = fakeCtx();
    drawHalftone(ctx, solid(80, 80, 255, 0, 0), 80, 80, CMYK, 4);
    expect(dots['#00ffff'] ?? 0).toBe(0);
    expect(dots['#000000'] ?? 0).toBe(0);
    expect(dots['#ff00ff']).toBeGreaterThan(20);
    expect(dots['#ffff00']).toBeGreaterThan(20);
  });
  it('white has no dots; gray is mostly black, with even C, M and Y under it', () => {
    const a = fakeCtx(); drawHalftone(a.ctx, solid(60, 60, 255, 255, 255), 60, 60, CMYK, 4);
    expect(Object.values(a.dots).reduce((x, y) => x + y, 0)).toBe(0);
    const b = fakeCtx(); drawHalftone(b.ctx, solid(60, 60, 128, 128, 128), 60, 60, CMYK, 4);
    expect(Math.abs((b.dots['#00ffff'] ?? 0) - (b.dots['#ff00ff'] ?? 0))).toBeLessThan(6);
    expect(b.dots['#000000']).toBeGreaterThan(10);
  });
  it('transparent pixels get no dots', () => {
    const { ctx, dots } = fakeCtx();
    drawHalftone(ctx, solid(60, 60, 0, 0, 0, 0), 60, 60, HALFTONE_DEFAULT, 4);
    expect(Object.values(dots).reduce((x, y) => x + y, 0)).toBe(0);
  });
  it('is mono by default: black dots only', () => {
    const { ctx, dots } = fakeCtx();
    drawHalftone(ctx, solid(60, 60, 255, 0, 0), 60, 60, HALFTONE_DEFAULT, 4);
    expect(Object.keys(dots)).toEqual(['#000000']);
  });
  it('transparency does not fade the effect: a half-transparent color gets the same dots', () => {
    const a = fakeCtx(), b = fakeCtx();
    drawHalftone(a.ctx, solid(60, 60, 90, 90, 90, 255), 60, 60, HALFTONE_DEFAULT, 4);
    drawHalftone(b.ctx, solid(60, 60, 90, 90, 90, 60), 60, 60, HALFTONE_DEFAULT, 4);
    expect(b.dots['#000000']).toBe(a.dots['#000000']);
  });
});

import { halftoneDots, halftonePaths, toneInk, HALFTONE_PRESETS } from '@forge/drawing/paint/halftone';
describe('Halftone, more', () => {
  const gray = solid(60, 60, 128, 128, 128);
  it('every dot shape draws one outline per dot', () => {
    for (const shape of ['round', 'square', 'diamond', 'ellipse', 'line', 'cross', 'triangle', 'hexagon', 'star'] as const) {
      const { ctx, dots } = fakeCtx();
      drawHalftone(ctx, gray, 60, 60, { ...HALFTONE_DEFAULT, shape, contrast: 1 }, 4);
      expect(dots['#000000']).toBe(halftoneDots(gray, 60, 60, { ...HALFTONE_DEFAULT, shape, contrast: 1 }, 4).length);
    }
  });
  it('tone: invert, smallest dot, contrast', () => {
    expect(toneInk(0.2, { ...HALFTONE_DEFAULT, invert: true })).toBeCloseTo(0.8);
    expect(toneInk(0.05, { ...HALFTONE_DEFAULT, minDot: 10 })).toBe(0);
    expect(toneInk(0.7, { ...HALFTONE_DEFAULT, contrast: 50 })).toBeGreaterThan(0.7);
    expect(toneInk(0.5, { ...HALFTONE_DEFAULT, gain: 20 })).toBeGreaterThan(0.5);
  });
  it('mono ink color and color dots', () => {
    const a = fakeCtx(); drawHalftone(a.ctx, gray, 60, 60, { ...HALFTONE_DEFAULT, inkColor: '#ff0066' }, 4);
    expect(Object.keys(a.dots)).toEqual(['#ff0066']);
    const b = fakeCtx(); drawHalftone(b.ctx, solid(60, 60, 200, 40, 40), 60, 60, { ...HALFTONE_DEFAULT, mode: 'color' }, 4);
    expect(Object.keys(b.dots)).toEqual(['#c82828']);
  });
  it('stochastic screens give more dots where it is darker; jitter is seeded', () => {
    const fm = { ...HALFTONE_DEFAULT, screen: 'fm' as const };
    expect(halftoneDots(solid(60, 60, 40, 40, 40), 60, 60, fm, 4).length).toBeGreaterThan(halftoneDots(solid(60, 60, 220, 220, 220), 60, 60, fm, 4).length * 2);
    const j = { ...HALFTONE_DEFAULT, jitter: 50, seed: 3 };
    expect(halftoneDots(gray, 60, 60, j, 4)).toEqual(halftoneDots(gray, 60, 60, j, 4));
  });
  it('expands to closed vector outlines per ink, and the presets are valid', () => {
    const p = halftonePaths(gray, 60, 60, { ...HALFTONE_DEFAULT, mode: 'cmyk', angles: [108, 162, 90, 45], contrast: 1 }, 4);
    expect(p.map((x) => x.color)).toEqual(['#00ffff', '#ff00ff', '#ffff00', '#000000']);
    expect(p[3].subs[0].nodes).toHaveLength(4); // a Bézier circle
    expect(p[3].subs.every((s) => s.closed)).toBe(true);
    for (const pr of HALFTONE_PRESETS) expect(halftoneDots(gray, 40, 40, { ...HALFTONE_DEFAULT, ...pr.ht }, 4).length).toBeGreaterThan(0);
  });
});
