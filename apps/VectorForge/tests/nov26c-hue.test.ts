// Hue Changer math (shared with the extension color sliders).
import { describe, expect, it } from 'vitest';
import { channelTrack, hexToHsv, relativeStep, shiftHsv, withChannel } from '../src/ui/colormath';

describe('per-color HSV shift', () => {
  it('turns a darker red into a darker green, a lighter red into a lighter green', () => {
    const dark = shiftHsv('#801010', { h: 120 }), light = shiftHsv('#ff6060', { h: 120 });
    const d = hexToHsv(dark), l = hexToHsv(light);
    expect(Math.round(d.h)).toBe(120); expect(Math.round(l.h)).toBe(120);
    expect(d.v).toBeLessThan(l.v);
    expect(Math.abs(d.v - hexToHsv('#801010').v)).toBeLessThan(1);
  });
  it('moves saturation and brightness relatively, keeping their order', () => {
    expect(relativeStep(50, 50)).toBe(75);
    expect(relativeStep(50, -50)).toBe(25);
    expect(relativeStep(20, 100)).toBe(100);
    const a = hexToHsv(shiftHsv('#402020', { v: 40 })), b = hexToHsv(shiftHsv('#c08080', { v: 40 }));
    expect(a.v).toBeLessThan(b.v);
  });
  it('colorize sets the hue; grays keep none to turn', () => {
    expect(Math.round(hexToHsv(shiftHsv('#3366cc', { h: 30 }, true)).h)).toBe(30);
    expect(shiftHsv('#808080', { h: 90 })).toBe('#808080');
  });
  it('slider tracks are gradients of what each point gives', () => {
    expect(channelTrack('#ff0000', 'hue', true)).toMatch(/^linear-gradient\(90deg, #00ffff/);
    expect(withChannel('#ff0000', 'hue', 120, false)).toBe('#00ff00');
    expect(withChannel('#ff0000', 'value', 50, false)).toBe('#800000');
  });
});
