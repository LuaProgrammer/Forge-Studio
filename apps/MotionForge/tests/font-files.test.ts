import { describe, expect, it } from 'vitest';
import { desktopFaces, styleScore } from '../src/io/font-files';

// (Reading the font files themselves is tested with the desktop side: packages/desktop/shell/src/fonts.rs.)
describe('fonts from the desktop side', () => {
  const face = { family: 'Toy Sans', style: 'Bold', path: 'C:\\toy.ttf', index: 0, collection: false, variable: true };
  const host = { fonts: async () => [face, { ...face, family: 'Pair', path: 'C:\\both.ttc', index: 1, collection: true, variable: false }], filesystem: { readBinaryFile: async (p: string) => new TextEncoder().encode(p).buffer as ArrayBuffer } };
  it('hands out the file of a single font and refuses a collection (its outlines cannot be read)', async () => {
    const [toy, pair] = await desktopFaces(host);
    expect(toy.variable).toBe(true);
    expect((await toy.load()).byteLength).toBe(face.path.length);
    await expect(pair.load()).rejects.toThrow('collection');
  });
});

describe('closest style', () => {
  const best = (weight: number, italic: boolean) => ['Regular', 'Italic', 'Bold', 'Bold Italic', 'Semibold', 'Light'].sort((a, b) => styleScore(a, weight, italic) - styleScore(b, weight, italic))[0];
  it('matches weight and slant', () => {
    expect(best(400, false)).toBe('Regular');
    expect(best(700, false)).toBe('Bold');
    expect(best(700, true)).toBe('Bold Italic');
    expect(best(400, true)).toBe('Italic');
    expect(best(600, false)).toBe('Semibold');
    expect(best(300, false)).toBe('Light');
  });
});
