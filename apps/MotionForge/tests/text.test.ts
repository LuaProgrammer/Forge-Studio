import { describe, expect, it } from 'vitest';
import { addKern, fontUses, setLayerText, styleWhole, wholeHas } from '@forge/motion/core/text';
import { styleWeight, tableAt } from '../src/io/font-files';

const layer = (more: any = {}): any => ({ type: 'text', text: 'AVATAR wave', weight: 700, ...more });

describe('letters keep their style and kerning through edits', () => {
  it('moves them with text typed before them', () => {
    const L = layer({ runs: [{ s: 7, e: 11, italic: true }], kerns: { 1: -40 } });
    setLayerText(L, 'X' + L.text);
    expect(L.runs).toEqual([{ s: 8, e: 12, italic: true }]);
    expect(L.kerns).toEqual({ 2: -40 });
  });
  it('drops the kerning of a pair that was typed apart', () => {
    const L = layer({ kerns: { 1: -40, 8: 20 } });
    setLayerText(L, 'A-VATAR wave');
    expect(L.kerns).toEqual({ 9: 20 });
  });
  it('adds up kerning, and forgets a gap that comes back to 0', () => {
    const L = layer();
    addKern(L, [1, 0, 99], -20);
    addKern(L, [1], -20);
    expect(L.kerns).toEqual({ 1: -40 });
    addKern(L, [1], 40);
    expect('kerns' in L).toBe(false);
  });
});

describe('styling the whole text', () => {
  it('sets the text’s own bold and clears the letters’ values of it', () => {
    const L = layer({ runs: [{ s: 0, e: 3, bold: false, color: '#ff0000' }] });
    expect(wholeHas(L, 'bold')).toBe(false);
    styleWhole(L, 'bold', true);
    expect(L.weight).toBe(700);
    expect(L.runs).toEqual([{ s: 0, e: 3, color: '#ff0000' }]);
    expect(wholeHas(L, 'bold')).toBe(true);
  });
  it('underlines every letter', () => {
    const L = layer();
    styleWhole(L, 'under', true);
    expect(wholeHas(L, 'under')).toBe(true);
    styleWhole(L, 'under', false);
    expect('runs' in L).toBe(false);
  });
});

describe('the fonts a project needs', () => {
  it('lists each weight and slant its letters use', () => {
    const uses = fontUses([layer({ font: 'Toy', weight: 400, runs: [{ s: 0, e: 2, bold: true }, { s: 3, e: 4, italic: true }] }), { type: 'shape' }], (L) => L.font);
    expect(uses).toEqual([{ family: 'Toy', weight: 400, italic: false }, { family: 'Toy', weight: 700, italic: false }, { family: 'Toy', weight: 400, italic: true }]);
  });
  it('reads weights from style names', () => {
    expect(['Regular', 'Bold Italic', 'SemiBold', 'Extra Light', 'Heavy', 'Italic', 'Condensed'].map(styleWeight)).toEqual([400, 700, 600, 200, 900, 400, null]);
  });
  it('finds a table in a font’s directory', () => {
    const d = new DataView(new ArrayBuffer(44));
    d.setUint16(4, 2);
    d.setUint32(12, 0x6e616d65); // name
    d.setUint32(28, 0x66766172); // fvar
    expect([tableAt(d, 'name'), tableAt(d, 'fvar'), tableAt(d, 'glyf')]).toEqual([12, 28, null]);
  });
});
