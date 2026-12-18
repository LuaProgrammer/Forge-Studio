// The edits of step 4 without the screen: overwrite, insert, razor, lift, ripple delete, gaps, trims, slip, slide,
// moving, linked clips, markers and undo. A frame is 0.1 s here so the numbers stay readable.
import { beforeEach, describe, expect, it } from 'vitest';
import { Cut, endOf, type Clip } from '../src/edit';

const SRC: Record<string, number> = { a: 10, b: 10, still: Infinity };
let k: Cut;
const mk = (id: string, track: string, start: number, inn: number, out: number, more: Partial<Clip> = {}): Clip => ({ id, media: more.media ?? 'a', kind: track.startsWith('A') ? 'audio' : 'video', track, start, in: inn, out, ...more });
/** A video clip with its sound, linked. */
const pair = (id: string, start: number, inn: number, out: number) => [mk(id, 'V1', start, inn, out, { link: id }), mk(`${id}s`, 'A1', start, inn, out, { link: id })];
const spans = (track: string) => k.onTrack(track).map((c) => `${c.id}:${+c.start.toFixed(3)}-${+endOf(c).toFixed(3)}@${+c.in.toFixed(3)}`);
beforeEach(() => { k = new Cut({ source: (c) => SRC[c.media] ?? 10, frame: () => 0.1 }); });

describe('placing', () => {
  it('overwrites what is under a clip: cuts back, splits, removes', () => {
    k.place([mk('x', 'V1', 0, 0, 10)]);
    k.place([mk('y', 'V1', 2, 0, 3)]);
    expect(spans('V1').length).toBe(3);
    expect(spans('V1')[0]).toBe('x:0-2@0'); expect(spans('V1')[1]).toBe('y:2-5@0');
    expect(spans('V1')[2]).toMatch(/:5-10@5$/);
    k.place([mk('z', 'V1', 1, 0, 6)]);
    expect(spans('V1').map((s) => s.split(':')[1])).toEqual(['0-1@0', '1-7@0', '7-10@7']);
  });
  it('inserts: everything after moves later on every track', () => {
    k.place([...pair('p', 0, 0, 4), mk('t', 'V2', 3, 0, 2)]);
    k.insert([mk('n', 'V1', 2, 0, 1)]);
    expect(spans('V1').map((s) => s.split(':')[1])).toEqual(['0-2@0', '2-3@0', '3-5@2']);
    expect(spans('A1').map((s) => s.split(':')[1])).toEqual(['0-2@0', '3-5@2']);   // its sound is cut and moved too
    expect(spans('V2')).toEqual(['t:4-6@0']);
  });
});

describe('cutting', () => {
  it('the razor cuts linked clips together and keeps the halves linked', () => {
    k.place(pair('p', 0, 0, 4));
    expect(k.razor(1.5, null, new Set(['p']))).toBe(2);
    const right = k.clips.filter((c) => c.start === 1.5);
    expect(right.length).toBe(2); expect(right[0].link).toBe(right[1].link); expect(right[0].link).not.toBe('p');
    expect(k.linked([right[0].id]).size).toBe(2);
  });
  it('lift leaves the gap, ripple delete closes it', () => {
    k.place([...pair('a', 0, 0, 2), ...pair('b', 2, 0, 3), ...pair('c', 5, 0, 1)]);
    k.lift(['b']); expect(spans('V1').map((s) => s.split(':')[1])).toEqual(['0-2@0', '5-6@0']);
    k = new Cut(k.lim); k.place([...pair('a', 0, 0, 2), ...pair('b', 2, 0, 3), ...pair('c', 5, 0, 1)]);
    expect(k.rippleDelete(['b'])).toBe(true);
    expect(spans('V1')).toEqual(['a:0-2@0', 'c:2-3@0']); expect(spans('A1')).toEqual(['as:0-2@0', 'cs:2-3@0']);
  });
  it('ripple delete closes only as far as other tracks have room', () => {
    // V2: u (2.5–4) stays where it is, w (6–7) has to move with c and may only come back to where u ends.
    k.place([mk('a', 'V1', 0, 0, 2), mk('b', 'V1', 2, 0, 3), mk('c', 'V1', 5, 0, 1), mk('u', 'V2', 2.5, 0, 1.5), mk('w', 'V2', 6, 0, 1)]);
    expect(k.rippleDelete(['b'])).toBe(false);
    expect(spans('V1')).toEqual(['a:0-2@0', 'c:3-4@0']); expect(spans('V2')).toEqual(['u:2.5-4@0', 'w:4-5@0']);
  });
  it('closes a gap, and every gap of the sequence', () => {
    k.place([mk('a', 'V1', 1, 0, 1), mk('b', 'V1', 4, 0, 1), mk('c', 'A1', 4.5, 0, 1)]);
    const g = k.gapAt('V1', 3)!; expect(g).toEqual({ track: 'V1', a: 2, b: 4 });
    expect(k.closeGap(g)).toBe(true); expect(spans('V1')).toEqual(['a:1-2@0', 'b:2-3@0']); expect(spans('A1')).toEqual(['c:2.5-3.5@0']);
    expect(k.closeAllGaps()).toBe(1); expect(spans('V1')).toEqual(['a:0-1@0', 'b:1-2@0']);
  });
});

describe('trimming', () => {
  beforeEach(() => k.place([mk('a', 'V1', 0, 2, 5), mk('b', 'V1', 3, 1, 4), mk('c', 'V1', 8, 0, 1)]));
  it('a regular trim stops at the neighbor and at the source', () => {
    expect(k.trim(['b'], 'head', -5, 'trim')).toBeCloseTo(-0); // touches a: can't grow left
    expect(k.trim(['b'], 'tail', 9, 'trim')).toBeCloseTo(2);   // up to c at 8
    expect(k.trim(['a'], 'head', -9, 'trim')).toBeCloseTo(-0); // starts at 0
    expect(k.trim(['b'], 'tail', -9, 'trim')).toBeCloseTo(-4.9);   // one frame stays
  });
  it('a ripple trim moves what comes after', () => {
    expect(k.trim(['a'], 'tail', -1, 'ripple')).toBeCloseTo(-1);
    expect(spans('V1')).toEqual(['a:0-2@2', 'b:2-5@1', 'c:7-8@0']);
    expect(k.trim(['b'], 'head', 0.5, 'ripple')).toBeCloseTo(0.5);
    expect(spans('V1')).toEqual(['a:0-2@2', 'b:2-4.5@1.5', 'c:6.5-7.5@0']);
  });
  it('a rolling edit moves the cut between two clips', () => {
    expect(k.trim(['a'], 'tail', 1, 'roll')).toBeCloseTo(1);
    expect(spans('V1')).toEqual(['a:0-4@2', 'b:4-6@2', 'c:8-9@0']);
    expect(k.trim(['a'], 'tail', 9, 'roll')).toBeCloseTo(1.9);   // b keeps one frame
  });
  it('slip shows another part of the source, slide moves between neighbors', () => {
    expect(k.slip(['b'], 9)).toBeCloseTo(6); expect(spans('V1')[1]).toBe('b:3-6@7');
    expect(k.slide(['b'], 1)).toBeCloseTo(1);
    expect(spans('V1')).toEqual(['a:0-4@2', 'b:4-7@7', 'c:8-9@0']);   // a got longer, b moved, the gap before c shrank
    expect(k.slide(['b'], 5)).toBeCloseTo(1);
  });
  it('moves clips over what is there, never before 0', () => {
    expect(k.move(new Set(['c']), -6)).toBeCloseTo(-6);
    expect(spans('V1')).toEqual(['a:0-2@2', 'c:2-3@0', 'b:3-6@1']);
    expect(k.move(new Set(['a']), -5)).toBeCloseTo(0);
  });
});

describe('undo and markers', () => {
  it('undoes and redoes edits, and a drag is one step', () => {
    k.run('Place', () => k.place([mk('a', 'V1', 0, 0, 4)]));
    k.run('Cut', () => k.razor(2));
    expect(k.clips.length).toBe(2);
    expect(k.undo()).toBe('Cut'); expect(k.clips.length).toBe(1);
    expect(k.redo()).toBe('Cut'); expect(k.clips.length).toBe(2);
    k.begin(); for (const d of [0.1, 0.5, 1]) k.live(() => k.move(new Set([k.clips[1].id]), d)); k.finish('Move');
    expect(k.onTrack('V1')[1].start).toBeCloseTo(3);
    k.undo(); expect(k.onTrack('V1')[1].start).toBeCloseTo(2);
    k.undo(); k.undo(); expect(k.clips.length).toBe(0); expect(k.canUndo()).toBe(false);
  });
  it('markers toggle and move with ripple edits', () => {
    k.place([mk('a', 'V1', 0, 0, 2), mk('b', 'V1', 2, 0, 2)]);
    k.toggleMarker(3); k.toggleMarker(1);
    expect(k.markers).toEqual([1, 3]);
    k.rippleDelete(['a']); expect(k.markers).toEqual([1, 1]);
    k.toggleMarker(1.02); expect(k.markers).toEqual([1]);
  });
});
