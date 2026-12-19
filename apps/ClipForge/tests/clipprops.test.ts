// Step 6 without the screen: keyframed values, speed edits, what shows during a transition, how loud a clip is.
import { beforeEach, describe, expect, it, vi } from 'vitest';
// The MotionForge renderer needs a page (canvases): these tests draw nothing.
vi.mock('../src/motion', () => ({ drawMotion: () => undefined, loadMotion: async () => null, parseMotion: () => null }));
import { at, setAt, toggleKey, type Prop } from '../src/clipprops';
import { Cut, endOf, srcAt, type Clip } from '../src/edit';
import { shownAt } from '../src/scene';
import { levelAt } from '../src/audio';

const mk = (id: string, track: string, start: number, inn: number, out: number, more: Partial<Clip> = {}): Clip => ({ id, media: 'a', kind: track.startsWith('A') ? 'audio' : 'video', track, start, in: inn, out, ...more });

describe('keyframes', () => {
  it('a value is one number until the ◆ makes it keyframed', () => {
    const h: Record<string, Prop> = {};
    setAt(h, 'opacity', 100, 0, 50);
    expect(at(h.opacity, 100, 3)).toBe(50);
    expect(toggleKey(h, 'opacity', 100, 0)).toBe(true);
    setAt(h, 'opacity', 100, 2, 0);
    expect(h.opacity.k!.map((k) => [k.t, k.v])).toEqual([[0, 50], [2, 0]]);
    expect(at(h.opacity, 100, 1)).toBe(25);
    expect(at(h.opacity, 100, -1)).toBe(50);
    expect(at(h.opacity, 100, 9)).toBe(0);
  });
  it('eased and held keys', () => {
    expect(at({ v: 0, k: [{ t: 0, v: 0, e: 'ease' }, { t: 1, v: 1 }] }, 0, 0.25)).toBeCloseTo(0.15625);
    expect(at({ v: 0, k: [{ t: 0, v: 0, e: 'hold' }, { t: 1, v: 1 }] }, 0, 0.9)).toBe(0);
  });
  it('taking the last key away keeps its value and stops keyframing', () => {
    const h: Record<string, Prop> = {};
    toggleKey(h, 'posX', 0.5, 0); setAt(h, 'posX', 0.5, 0, 0.75);
    expect(toggleKey(h, 'posX', 0.5, 0)).toBe(false);
    expect(h.posX).toEqual({ v: 0.75 });
  });
});

describe('speed', () => {
  let k: Cut;
  beforeEach(() => { k = new Cut({ source: () => 10, frame: () => 0.1 }); });
  it('200 % halves a clip, its source runs twice as fast, and what follows closes up', () => {
    k.run('t', () => k.place([mk('a', 'V1', 0, 1, 3), mk('b', 'V1', 2, 0, 1)]));
    k.run('speed', () => k.setSpeed(['a'], 2, true));
    const a = k.byId('a')!, b = k.byId('b')!;
    expect(endOf(a)).toBeCloseTo(1);
    expect(srcAt(a, 0.5)).toBeCloseTo(2);
    expect(b.start).toBeCloseTo(1);
    k.undo();
    expect(endOf(k.byId('a')!)).toBeCloseTo(2);
  });
  it('cutting a sped-up clip keeps the source in step on both halves', () => {
    k.run('t', () => k.place([mk('a', 'V1', 0, 0, 4, { speed: 2 })]));
    k.run('cut', () => k.razor(0.5));
    const [l, r] = k.onTrack('V1');
    expect([l.in, l.out, r.start, r.in, r.out].map((x) => +x.toFixed(3))).toEqual([0, 1, 0.5, 1, 4]);
  });
});

describe('transitions', () => {
  const scene = (clips: Clip[]) => ({ clips, trackOrder: ['T1', 'V2', 'V1', 'A1'], off: new Set<string>(), find: () => undefined });
  it('a cross dissolve is centered on the cut: halfway it shows both, the next at half', () => {
    const s = scene([mk('a', 'V1', 0, 0, 2), mk('b', 'V1', 2, 0, 2, { tin: { kind: 'dissolve', dur: 1 } })]);
    expect(shownAt(s, 1.4).map((x) => x.clip.id)).toEqual(['a']);
    const mid = shownAt(s, 2);
    expect(mid.map((x) => x.clip.id)).toEqual(['a', 'b']);
    expect(mid[1].mix?.opacity).toBeCloseTo(0.5);
    expect(shownAt(s, 2.6).map((x) => x.clip.id)).toEqual(['b']);
  });
  it('a transition at a clip’s end with nothing after fades it out; V2 covers V1', () => {
    const s = scene([mk('a', 'V1', 0, 0, 2, { tout: { kind: 'dissolve', dur: 1 } }), mk('t', 'V2', 0, 0, 3, { kind: 'title' })]);
    const x = shownAt(s, 1.75);
    expect(x.map((y) => y.clip.id)).toEqual(['a', 't']);
    expect(x[0].mix?.opacity).toBeCloseTo(0.25);
  });
});

describe('sound', () => {
  it('volume in percent, fades and pan', () => {
    const c = mk('s', 'A1', 1, 0, 4, { p: { volume: { v: 50 }, pan: { v: -100 } }, fadeIn: 1, fadeOut: 2 });
    expect(levelAt(c, 1.5)).toEqual([0.25, -1]);
    expect(levelAt(c, 3)[0]).toBeCloseTo(0.5);
    expect(levelAt(c, 4.5)[0]).toBeCloseTo(0.125);
  });
});
