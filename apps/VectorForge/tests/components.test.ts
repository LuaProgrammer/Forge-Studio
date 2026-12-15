import { evalMath } from '@forge/controls/mathfield';
import { test, expect } from 'vitest';
test('math', () => {
  expect(evalMath('120/3+4')).toBe(44);
  expect(evalMath('45deg')).toBe(45);
  expect(evalMath('50%')).toBe(50);
  expect(evalMath('7%3')).toBe(1);
  expect(evalMath('2^4')).toBe(16);
  const r = (n: string | null, p: string) => (n === 'Rect' && p === 'rotation' ? 30 : n === 'Rect 2' && p === 'w' ? 100 : null);
  expect(evalMath('Rect.rotation', r)).toBe(30);
  expect(evalMath('Rect.rotation + 15', r)).toBe(45);
  expect(evalMath('[Rect 2].w / 2', r)).toBe(50);
  expect(evalMath('"Rect 2".w*2', r)).toBe(200);
  expect(evalMath('Foo.x', r)).toBe(null);
  expect(evalMath('1,5')).toBe(1.5);
});

import { formatColor, readColor } from '../src/ui/components/colorfmt';
import { applyFx, pixelate, posterLevels } from '@forge/drawing/paint/imagefx';
import { patternCell, patternOrigin, presetPattern, svgPattern } from '@forge/drawing/paint/patterns';
import { imagePlacement } from '@forge/drawing/renderer/paint';

test('color formats round-trip', () => {
  expect(formatColor('#d32424', 'hex')).toBe('D32424');
  expect(formatColor('#d32424', 'rgb')).toBe('211 36 36');
  expect(formatColor('#ff0000', 'hsv')).toBe('0° 100% 100%');
  expect(formatColor('#ff0000', 'hsl')).toBe('0° 100% 50%');
  expect(formatColor('#ff0000', 'cmyk')).toBe('0 100 100 0');
  expect(readColor('0° 100% 100%', 'hsv')?.color).toBe('#ff0000');
  expect(readColor('211, 36, 36', 'rgb')?.color).toBe('#d32424');
  expect(readColor('#0f0', 'hsv')?.color).toBe('#00ff00');
  expect(readColor('D32424', 'hex')?.color).toBe('#d32424');
  expect(readColor('0 100 100 0', 'cmyk')?.cmyk).toEqual([0, 100, 100, 0]);
  expect(readColor('red', 'hsv')?.color).toBe('#ff0000');
  expect(readColor('nonsense words', 'hsv')).toBe(null);
});

test('image adjustments', () => {
  const px = new Uint8ClampedArray([200, 100, 50, 255]);
  applyFx(px, 1, 1, { grayscale: 100 });
  expect(px[0]).toBe(px[1]); expect(px[1]).toBe(px[2]);
  const inv = new Uint8ClampedArray([10, 20, 30, 255]); applyFx(inv, 1, 1, { invert: 100 });
  expect([...inv.slice(0, 3)]).toEqual([245, 235, 225]);
  const same = new Uint8ClampedArray([10, 20, 30, 255]); applyFx(same, 1, 1, {});
  expect([...same]).toEqual([10, 20, 30, 255]);
  const blk = new Uint8ClampedArray([0, 0, 0, 255, 100, 100, 100, 255]); pixelate(blk, 2, 1, 2);
  expect(blk[0]).toBe(50); expect(blk[4]).toBe(50);
  expect(posterLevels(100)).toBe(2);
});

test('patterns: presets, copies, layout', () => {
  const p = presetPattern('dots', '#ff0000', 'none');
  expect(p.svg).toContain('#ff0000'); expect(p.preset?.id).toBe('dots');
  const c = patternCell({ ...p, scale: 200, spacingX: 50, spacingY: 0 });
  expect(c).toEqual({ tw: 40, th: 40, cw: 60, ch: 40 });
  expect(patternOrigin(4, { x: 0, y: 0, w: 100, h: 100 }, 20, 20)).toEqual({ x: 40, y: 40 });
  expect(patternOrigin(8, { x: 0, y: 0, w: 100, h: 100 }, 20, 20)).toEqual({ x: 80, y: 80 });
  const s = svgPattern('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="30" height="10" viewBox="0 0 30 10"><rect width="30" height="10"/></svg>', 'Group 1');
  expect(s?.w).toBe(30); expect(s?.h).toBe(10); expect(s?.svg.startsWith('<svg')).toBe(true);
});

test('image fill placement', () => {
  const b = { x: 0, y: 0, w: 200, h: 100 };
  const base = { type: 'image' as const, asset: 'a', crop: { x: 0, y: 0, w: 1, h: 1 }, fx: {}, scale: 100 };
  expect(imagePlacement({ ...base, mode: 'fill' }, b, 100, 100, 1).m).toEqual([2, 2, 0, -50]);
  expect(imagePlacement({ ...base, mode: 'fit' }, b, 100, 100, 1).m).toEqual([1, 1, 50, 0]);
  expect(imagePlacement({ ...base, mode: 'crop' }, b, 100, 100, 1).m).toEqual([2, 1, 0, 0]);
  expect(imagePlacement({ ...base, mode: 'tile', scale: 50 }, b, 100, 100, 1)).toEqual({ m: [0.5, 0.5, 0, 0], repeat: true });
});

import { smoothStops } from '@forge/drawing/renderer/paint';
import { editedAgo } from '../src/io/recents';
test('hard gradient stops are spread over one screen pixel', () => {
  const s = smoothStops([{ offset: 0, color: '#fff', alpha: 1 }, { offset: 0.46, color: '#fff', alpha: 1 }, { offset: 0.46, color: '#fff', alpha: 0.5 }, { offset: 0.46, color: '#fff', alpha: 0.2 }, { offset: 1, color: '#fff', alpha: 0 }], 1000);
  expect(s.map((x) => +x.offset.toFixed(4))).toEqual([0, 0.459, 0.46, 0.461, 1]);
  expect(smoothStops([{ offset: 0.5, color: '#000', alpha: 1 }, { offset: 0.5, color: '#fff', alpha: 1 }], 0.5).map((x) => x.offset)).toEqual([0.5, 0.5]);
});
test('edited ago', () => {
  const now = 1e12;
  expect(editedAgo(now - 10e3, now)).toBe('Edited just now');
  expect(editedAgo(now - 2 * 60e3, now)).toBe('Edited 2 minutes ago');
  expect(editedAgo(now - 16 * 60e3, now)).toBe('Edited 16 minutes ago');
  expect(editedAgo(now - 3 * 3600e3, now)).toBe('Edited 3 hours ago');
});
