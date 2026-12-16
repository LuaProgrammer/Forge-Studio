// A gradient's smoothness: the colors ease into and out of each stop, in the drawing code, in SVG, and through a change of kind.
import { describe, expect, it } from 'vitest';
import { easedStops, stopColorAt } from '@forge/drawing/paint/gradops';
import { sampler, type LinearPaint } from '@forge/drawing/paint/gradx';
import { convertGradient } from '@forge/drawing/paint/gradconvert';
import { gradientKey } from '../src/core/paint/docgradients';

const stops = [{ offset: 0, color: '#000000', alpha: 1 }, { offset: 1, color: '#ffffff', alpha: 0 }];
const red = (hex: string) => parseInt(hex.slice(1, 3), 16);
describe('gradient smoothness', () => {
  it('leaves a plain gradient as it is', () => { expect(easedStops(stops, 0)).toBe(stops); expect(easedStops(stops)).toBe(stops); });
  it('eases color and opacity, keeping the stops themselves', () => {
    const e = easedStops(stops, 1), q = stopColorAt(stops, 0.25, 1);
    expect(e[0]).toEqual(stops[0]); expect(e[e.length - 1]).toEqual(stops[1]); expect(e.length).toBeGreaterThan(8);
    expect(red(q.color)).toBeCloseTo(255 * 0.15625, -0.5); expect(q.alpha).toBeCloseTo(1 - 0.15625, 3);
    expect(Math.abs(red(stopColorAt(e, 0.25).color) - red(q.color))).toBeLessThan(4);
    expect(stopColorAt(stops, 0.5, 1).color).toBe('#808080');
  });
  it('shows in the kinds drawn by gradx, survives a change of kind and tells gradients apart', () => {
    const g: LinearPaint = { type: 'linear', kind: 'conic', x1: 0, y1: 0, x2: 100, y2: 0, stops: [stops[0], { ...stops[1], alpha: 1 }] };
    const at = (p: LinearPaint) => sampler(p)(0, 100, 0, 0)[0];   // a quarter of the way around
    expect(at(g)).toBeGreaterThan(60); expect(at({ ...g, smooth: 1 })).toBeLessThan(45);
    const b = { x: 0, y: 0, w: 100, h: 100 };
    for (const k of ['radial', 'linear', 'diamond'] as const) expect(convertGradient({ ...g, smooth: 0.5 }, k, b)).toMatchObject({ smooth: 0.5 });
    expect(gradientKey({ ...g, smooth: 0.5 })).not.toBe(gradientKey(g));
  });
});
