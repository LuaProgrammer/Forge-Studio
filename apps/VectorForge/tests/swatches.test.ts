import { describe, expect, it } from 'vitest';
import { DEFAULT_COLORS, DEFAULT_GRADIENTS, DEFAULT_PINS, MAX_PINS, NONE_ID, withPin } from '../src/ui/swatch-lib';

describe('swatch library', () => {
  it('starts with 50 colors and 10 gradients, one of them a rainbow', () => {
    expect(DEFAULT_COLORS.length).toBe(50);
    expect(DEFAULT_GRADIENTS.length).toBe(10);
    expect(DEFAULT_GRADIENTS.some((g) => g.name === 'Rainbow')).toBe(true);
    expect(DEFAULT_GRADIENTS.every((g) => g.paint.type === 'linear' || g.paint.type === 'radial')).toBe(true);
    expect(new Set([...DEFAULT_COLORS, ...DEFAULT_GRADIENTS].map((s) => s.id)).size).toBe(60);
  });
  it('orders the colors like a gradient: grays white → black, then hues sweeping the wheel', () => {
    const lum = (c: string) => parseInt(c.slice(1, 3), 16);
    const grays = DEFAULT_COLORS.slice(0, 7).map((s) => (s.paint as { color: string }).color);
    expect(grays[0]).toBe('#ffffff'); expect(grays[6]).toBe('#000000');
    for (let i = 1; i < 7; i++) expect(lum(grays[i])).toBeLessThan(lum(grays[i - 1]));
    const hue = (c: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), d = mx - Math.min(r, g, b); const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360; };
    const hues = DEFAULT_COLORS.slice(7).map((s) => hue((s.paint as { color: string }).color));
    for (let i = 1; i < hues.length; i++) expect(hues[i]).toBeGreaterThan(hues[i - 1] - 0.5);
  });
  it('pins Full White and Pure Black by default', () => {
    expect(DEFAULT_PINS).toEqual(['full-white', 'pure-black']);
    expect(DEFAULT_COLORS.find((s) => s.id === 'full-white')!.name).toBe('Full White');
    expect(DEFAULT_COLORS.find((s) => s.id === 'pure-black')!.name).toBe('Pure Black');
  });
  it('holds up to ten pins; None is never in the list', () => {
    let pins: string[] = [];
    for (let i = 0; i < MAX_PINS; i++) pins = withPin(pins, `s${i}`, true)!;
    expect(pins.length).toBe(10);
    expect(withPin(pins, 'extra', true)).toBeNull();
    expect(withPin(pins, 's3', false)!.length).toBe(9);
    expect(withPin(pins, NONE_ID, true)).toEqual(pins);
    expect(withPin(pins, NONE_ID, false)).toEqual(pins);
  });
});
