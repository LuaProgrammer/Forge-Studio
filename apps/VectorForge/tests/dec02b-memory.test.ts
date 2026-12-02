// Dec 2: the status bar's Memory item says what kind of memory it shows.
import { describe, expect, it } from 'vitest';
import { describeMemory, fmtMB } from '../src/ui/memory';

const base = { canvas: { w: 1000, h: 500, dpr: 2, layers: 1 }, assets: { stored: 2 * 1048576, decoded: 8 * 1048576, count: 2 }, undoSteps: 3 };

describe('memory readout', () => {
  it('formats sizes', () => { expect(fmtMB(1048576 * 148.4)).toBe('148 MB'); expect(fmtMB(1048576 * 1.25)).toBe('1.3 MB'); });
  it('names RAM and the canvas buffer in the bar', () => {
    const { text } = describeMemory({ ...base, heap: { used: 150 * 1048576, total: 200 * 1048576, limit: 4096 * 1048576 } });
    expect(text).toBe('RAM 150 MB · Canvas 1.9 MB');
  });
  it('the tooltip breaks it down and says VRAM is not reported', () => {
    const { title } = describeMemory({ ...base, heap: { used: 150 * 1048576, total: 200 * 1048576, limit: 4096 * 1048576 }, gpu: 'NVIDIA GeForce RTX', deviceGB: 8 });
    expect(title).toMatch(/script heap: 150 MB in use of 200 MB reserved/);
    expect(title).toMatch(/2 pictures/);
    expect(title).toMatch(/graphics memory \(VRAM\)/);
    expect(title).toMatch(/do not report how much VRAM/);
    expect(title).toMatch(/Undo history: 3 steps/);
    expect(title).toMatch(/8 GB or more/);
  });
  it('without a heap reading (Firefox, Safari) it still shows the canvas and says so', () => {
    const { text, title } = describeMemory(base);
    expect(text).toBe('Canvas 1.9 MB');
    expect(title).toMatch(/does not report it/);
  });
});
