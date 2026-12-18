import { describe, expect, it } from 'vitest';
import { cssFont, primaryFamily } from '@forge/motion/core/css-font';

describe('a text layer’s font list as CSS', () => {
  it('quotes family names, so one with a number in it works', () => {
    expect(cssFont('Exo 2')).toBe('"Exo 2"');
    expect(cssFont('Source Sans 3, sans-serif')).toBe('"Source Sans 3", sans-serif');
  });
  it('leaves generic families unquoted (a quoted system-ui is not the system font)', () => {
    expect(cssFont('system-ui, sans-serif')).toBe('system-ui, sans-serif');
    expect(cssFont('"Impact", "system-ui", sans-serif')).toBe('"Impact", system-ui, sans-serif');
    expect(cssFont(undefined)).toBe('system-ui, sans-serif');
  });
  it('gives the first family for the font box', () => {
    expect(primaryFamily('"Baloo 2", sans-serif')).toBe('Baloo 2');
    expect(primaryFamily('')).toBe('system-ui');
  });
});
