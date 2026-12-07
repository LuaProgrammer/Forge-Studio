import { describe, expect, it } from 'vitest';
import { clipCells, clipName, defaultLoop, flagFrames, holdOf, keepFrames, luaClips, pixelSig, playList, removeFlagged, type FrameOpts } from '../src/sheet/frame-plan';

const opts = (o: Partial<FrameOpts> = {}): FrameOpts => ({ skip: [], hold: {}, clips: [], ...o });

describe('skipping and holding', () => {
  it('drops skipped frames and keeps the order', () => expect(keepFrames([0, 1, 2, 3, 4], [1, 3])).toEqual([0, 2, 4]));
  it('repeats a held frame in the play list', () => expect(playList([0, 1, 2], { hold: { 1: 3 } })).toEqual([0, 1, 1, 1, 2]));
  it('limits the play list to a clip', () => expect(playList([0, 1, 2, 3], { hold: { 2: 2 } }, [2, 3])).toEqual([2, 2, 3]));
  it('treats a missing or silly hold as 1', () => { expect(holdOf({ hold: {} }, 4)).toBe(1); expect(holdOf({ hold: { 4: 0 } }, 4)).toBe(1); expect(holdOf({ hold: { 4: 999 } }, 4)).toBe(32); });
});

describe('clips', () => {
  it('maps source frames to cells, even when frames were skipped', () => {
    expect(clipCells({ start: 4, end: 7 }, [0, 1, 2, 4, 5, 7, 9])).toEqual([3, 5]);
    expect(clipCells({ start: 7, end: 4 }, [4, 5, 7])).toEqual([0, 2]);
    expect(clipCells({ start: 20, end: 30 }, [0, 1])).toBeNull();
  });
  it('loops idle and hover, plays click once', () => { expect(defaultLoop('idle')).toBe(true); expect(defaultLoop('hover')).toBe(true); expect(defaultLoop('click')).toBe(false); });
  it('makes names Lua can use and keeps them unique', () => {
    expect(clipName('my clip!', [])).toBe('my_clip');
    expect(clipName('idle', ['idle'])).toBe('idle_2');
    expect(clipName('   ', [])).toBe('clip');
  });
  it('writes the clip table with 0-based cells', () => {
    const { lines, names } = luaClips([{ name: 'idle', start: 0, end: 3, loop: true }, { name: 'click', start: 4, end: 6, loop: false }, { name: 'gone', start: 90, end: 99, loop: true }], [0, 1, 2, 3, 4, 5, 6]);
    expect(names).toEqual(['idle', 'click']);
    expect(lines[0]).toContain('["idle"] = { first = 0, last = 3, loop = true }');
    expect(lines[1]).toContain('["click"] = { first = 4, last = 6, loop = false, after = "idle" }');
  });
  it('has no "after" when there is no idle clip', () => {
    const { lines } = luaClips([{ name: 'click', start: 0, end: 1, loop: false }], [0, 1]);
    expect(lines[0]).not.toContain('after');
  });
});

describe('empty and repeated frames', () => {
  it('flags empty frames and repeats of the first match', () => {
    const f = flagFrames(['a', null, 'b', 'a', 'a']);
    expect(f.get(1)).toEqual({ kind: 'empty' });
    expect(f.get(3)).toEqual({ kind: 'same', as: 0 });
    expect(f.get(4)).toEqual({ kind: 'same', as: 0 });
    expect(f.has(0) || f.has(2)).toBe(false);
  });
  it('sees a blank picture as empty and ignores colour hidden under clear pixels', () => {
    expect(pixelSig([9, 9, 9, 0, 1, 2, 3, 0])).toBeNull();
    expect(pixelSig([255, 0, 0, 255, 9, 9, 9, 0])).toBe(pixelSig([255, 0, 0, 255, 1, 1, 1, 0]));
    expect(pixelSig([255, 0, 0, 255])).not.toBe(pixelSig([254, 0, 0, 255]));
  });
  it('skips empty frames', () => {
    const all = [0, 1, 2, 3], flags = flagFrames(['a', null, 'b', null]);
    expect(removeFlagged(all, flags, opts(), { empty: true })).toMatchObject({ skip: [1, 3], removed: 2, hold: {} });
  });
  it('removes repeats outright', () => {
    const all = [0, 1, 2, 3], flags = flagFrames(['a', 'a', 'b', 'a']);
    expect(removeFlagged(all, flags, opts(), { same: true })).toMatchObject({ skip: [1, 3], removed: 2 });
  });
  it('folds repeats that follow their twin into a hold, so timing is kept', () => {
    const all = [0, 1, 2, 3, 4], flags = flagFrames(['a', 'a', 'a', 'b', 'a']);
    const r = removeFlagged(all, flags, opts(), { same: true, keepTiming: true });
    expect(r.skip).toEqual([1, 2]);
    expect(r.hold).toEqual({ 0: 3 });
    expect(r.removed).toBe(2); // the last "a" is not next to its twin, so it stays
  });
  it('never touches a frame that is already skipped', () => {
    const r = removeFlagged([0, 1], flagFrames(['a', 'a']), opts({ skip: [1] }), { same: true });
    expect(r).toMatchObject({ skip: [1], removed: 0 });
  });
});

describe('rectangular sheet pages', () => {
  it('takes the height from max when an older project only has a square page', async () => {
    const { sheetMax } = await import('../src/sheet/sheet-layout');
    expect(sheetMax({ max: 1024 })).toEqual([1024, 1024]);
    expect(sheetMax({ max: 2048, maxH: 512 })).toEqual([2048, 512]);
  });
  it('fits frames to a wide page', async () => {
    const { fitFrameSize } = await import('../src/sheet/sheet-layout');
    const [fw, fh] = fitFrameSize(32, 100, 100, 2048, 1, 256);
    expect(Math.floor(2048 / (fw + 2)) * Math.floor(256 / (fh + 2))).toBeGreaterThanOrEqual(32);
  });
});
