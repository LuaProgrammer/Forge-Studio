// Lorem Ipsum and the CMYK Checker's color conversion.
import { describe, expect, it } from 'vitest';
import { lorem, textStats, CICERO } from '../src/core/lorem';
import { loadFogra39, rgbToCmykLut, rgbToCmykNaive } from '../src/core/color/cmyk';

describe('lorem ipsum', () => {
  it('starts with the classic opening and gives the asked amount', () => {
    const t = lorem({ unit: 'words', count: 12 });
    expect(t.startsWith('Lorem ipsum dolor sit amet consectetur adipiscing elit')).toBe(true);
    expect(textStats(t).words).toBe(12);
    expect(textStats(lorem({ unit: 'sentences', count: 5 })).sentences).toBe(5);
    expect(textStats(lorem({ unit: 'paragraphs', count: 3 })).paragraphs).toBe(3);
  });
  it('is the same for the same seed and different for another', () => {
    const o = { unit: 'paragraphs' as const, count: 2, seed: 42 };
    expect(lorem(o)).toBe(lorem(o));
    expect(lorem(o)).not.toBe(lorem({ ...o, seed: 43 }));
  });
  it('reads Cicero in order and honors case and punctuation', () => {
    expect(lorem({ unit: 'words', count: 4, style: 'cicero' })).toBe('Sed ut perspiciatis unde.');
    expect(CICERO.startsWith('Sed ut perspiciatis')).toBe(true);
    expect(lorem({ unit: 'sentences', count: 2, case: 'upper', noPunctuation: true })).toMatch(/^[A-Z ,]+$/);
    expect(lorem({ unit: 'words', count: 0 })).toBe('');
  });
});

describe('CMYK through Coated FOGRA39', () => {
  let lut: Uint8Array = new Uint8Array(0);
  it('loads', async () => { lut = (await loadFogra39()).lut; });
  const at = (r: number, g: number, b: number) => { const v = rgbToCmykLut(lut, 33, r, g, b); return [v.c, v.m, v.y, v.k]; };
  // Little CMS (sRGB → FOGRA39L, relative colorimetric + black point compensation) for comparison.
  const ref: [number[], number[]][] = [
    [[255, 0, 0], [0, 96.9, 98.4, 0]], [[0, 255, 0], [64.7, 0, 96.5, 0]], [[0, 0, 255], [92.9, 84.7, 0, 0]],
    [[255, 255, 255], [0, 0, 0, 0]], [[0, 0, 0], [85.5, 79.2, 53.7, 98]], [[128, 128, 128], [50.6, 41.2, 40.8, 16.9]],
    [[255, 128, 0], [0, 58.8, 94.5, 0.8]], [[30, 144, 255], [70.2, 39.6, 0, 0]],
  ];
  it('matches the color engine within a percent', () => {
    expect(lut.length).toBe(33 ** 3 * 4);
    for (const [rgb, want] of ref) at(rgb[0], rgb[1], rgb[2]).forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(1));
  });
  it('is nothing like the naive formula for saturated colors', () => {
    expect(rgbToCmykNaive(255, 0, 0)).toEqual({ c: 0, m: 100, y: 100, k: 0 });
    expect(at(0, 0, 0)[3]).toBeGreaterThan(95);
    expect(at(0, 0, 0)[0]).toBeGreaterThan(50); // rich black
  });
});
