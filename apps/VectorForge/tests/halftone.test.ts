import { describe, expect, it } from 'vitest';
import { drawHalftone, HALFTONE_ANGLES, HALFTONE_DEFAULT, type Halftone } from '../src/core/paint/halftone';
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
