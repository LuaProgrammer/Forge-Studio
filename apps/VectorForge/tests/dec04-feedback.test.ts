// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { held, modCombo, setBindingSource, toolKey } from '../src/core/bindings';
import { colorsOnly, defaultStyle, solid } from '../src/core/model/factory';
import { NumberBox } from '../src/ui/components/numbox';
import { Slider } from '../src/ui/components/slider';
import { liftFromStrip, placeOnStrip, tidyStrip } from '../src/ui/stripflow';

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

describe('panel strip blocks', () => {
  const strip = ['a', 'b', '-', 'c'];
  it('leaves the old place empty', () => {
    expect(placeOnStrip(strip, 'a', { kind: 'end', blocks: 0 })).toEqual(['_', 'b', '-', 'c', 'a']);
    expect(placeOnStrip(strip, 'a', { kind: 'end', blocks: 2 })).toEqual(['_', 'b', '-', 'c', '_', '_', 'a']);
    expect(liftFromStrip(strip, 'b')).toEqual(['a', '_', '-', 'c']);
    expect(liftFromStrip(strip, 'c')).toEqual(['a', 'b']);
  });
  it('fills an empty block, moves between buttons, and stays put beside itself', () => {
    expect(placeOnStrip(['_', 'b', 'c'], 'c', { kind: 'gap', idx: 0 })).toEqual(['c', 'b']);
    expect(placeOnStrip(['a', 'b', 'c'], 'c', { kind: 'side', idx: 0, after: false })).toEqual(['c', 'a', 'b']);
    expect(placeOnStrip(['a', 'b', 'c'], 'a', { kind: 'side', idx: 1, after: false })).toEqual(['a', 'b', 'c']);
    expect(placeOnStrip(['a', 'b', 'c'], 'b', { kind: 'side', idx: 0, after: true })).toEqual(['a', 'b', 'c']);
    expect(placeOnStrip(['a', 'b'], 'x', { kind: 'side', idx: 0, after: true })).toEqual(['a', 'x', 'b']);
  });
  it('drops doubled separators and trailing blocks', () => {
    expect(tidyStrip(['-', 'a', '-', '-', 'b', '_', '-'])).toEqual(['a', '-', 'b']);
  });
});
