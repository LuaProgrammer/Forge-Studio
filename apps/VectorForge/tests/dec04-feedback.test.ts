// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { held, modCombo, setBindingSource, toolKey } from '../src/core/bindings';
import { colorsOnly, defaultStyle, solid } from '@forge/drawing/model/factory';
import { NumberBox } from '../src/ui/components/numbox';
import { Slider } from '../src/ui/components/slider';
import { placeOnStrip } from '../src/ui/stripflow';

describe('modifier keys', () => {
  it('picks inside groups with Alt by default and follows a rebinding', () => {
    setBindingSource(() => ({}));
    expect(modCombo('sel.deep')).toBe('Alt');
    expect(held('sel.deep', { alt: true })).toBe(true);
    expect(held('sel.deep', { ctrl: true })).toBe(false);
    expect(held('node.delete', { ctrlKey: true, altKey: true })).toBe(true);
    setBindingSource(() => ({ modKeys: { 'sel.deep': 'Ctrl', 'sel.below': '' } }));
    expect(held('sel.deep', { ctrl: true })).toBe(true);
    expect(held('sel.below', { alt: true })).toBe(false);
    setBindingSource(() => ({}));
  });
  it('matches a tool key by its combination', () => {
    const ev = new KeyboardEvent('keydown', { key: 'C', shiftKey: true });
    expect(toolKey('node.cusp', ev)).toBe(true);
    setBindingSource(() => ({ keys: { 'node.cusp': ['Q'] } }));
    expect(toolKey('node.cusp', ev)).toBe(false);
    setBindingSource(() => ({}));
  });
});

describe('style for new objects', () => {
  it('keeps the two paints and nothing else', () => {
    const st = colorsOnly(defaultStyle({ fill: solid('#ff0000'), stroke: solid('#00ff00'), strokeWidth: 9, blur: 5, opacity: 0.2, strokeFx: [{ id: 'a', kind: 'blur', on: true }] }));
    expect(st).toEqual(defaultStyle({ fill: solid('#ff0000'), stroke: solid('#00ff00'), strokeWidth: 1 }));
  });
});

describe('whole-number inputs', () => {
  it('rounds a typed fraction', () => {
    let v = 3;
    const nb = new NumberBox({ get: () => v, set: (x) => { v = x; }, integer: true, min: 1, max: 20 });
    document.body.append(nb.el);
    nb.input.value = '7.6'; nb.input.dispatchEvent(new Event('change'));
    expect(v).toBe(8);
    expect(nb.input.value).toBe('8');
  });
  it('a slider keeps whole steps, also from the keyboard', () => {
    let v = 6;
    const sl = new Slider({ label: 'Slices', get: () => v, set: (x) => { v = x; }, min: 2, max: 24, integer: true });
    document.body.append(sl.el);
    sl.box.input.value = '3.22'; sl.box.input.dispatchEvent(new Event('change'));
    expect(v).toBe(3);
    sl.box.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(v).toBe(4);
  });
  it('shows a scaled value as whole percentages', () => {
    let v = 0.5;
    const sl = new Slider({ label: 'Size', get: () => v, set: (x) => { v = x; }, min: 0, max: 1, step: 0.01, scale: 100, suffix: '%' });
    sl.box.input.value = '33.4'; sl.box.input.dispatchEvent(new Event('change'));
    expect(v).toBeCloseTo(0.33, 10);
  });
});

describe('panel strip order', () => {
  it('moves a button and closes up around it', () => {
    expect(placeOnStrip(['a', 'b', 'c'], 'a', 3)).toEqual(['b', 'c', 'a']);
    expect(placeOnStrip(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(placeOnStrip(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'a', 'c']);
  });
  it('stays put just before or after itself', () => {
    expect(placeOnStrip(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'b', 'c']);
    expect(placeOnStrip(['a', 'b', 'c'], 'b', 2)).toEqual(['a', 'b', 'c']);
  });
  it('adds a new one where asked, never past the end', () => {
    expect(placeOnStrip(['a', 'b'], 'x', 1)).toEqual(['a', 'x', 'b']);
    expect(placeOnStrip(['a', 'b'], 'x', 9)).toEqual(['a', 'b', 'x']);
  });
});

describe('keep the stroke width', () => {
  it('is dropped by default and kept when asked', () => {
    const st = defaultStyle({ fill: solid('#ff0000'), stroke: solid('#00ff00'), strokeWidth: 7, blur: 3 });
    expect(colorsOnly(st).strokeWidth).toBe(1);
    expect(colorsOnly(st, true)).toEqual(defaultStyle({ fill: solid('#ff0000'), stroke: solid('#00ff00'), strokeWidth: 7 }));
  });
});
