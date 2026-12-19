// Step 9 without a page: which files get proxies on their own, and how the frame cache keeps to its size.
import { describe, expect, it, vi } from 'vitest';
vi.mock('../src/motion', () => ({ drawMotion: () => undefined, loadMotion: async () => null, parseMotion: () => null }));
import { isHeavy } from '../src/proxies';
import { FrameCache } from '../src/framecache';
import type { Media } from '../src/media';

const vid = (w: number, h: number, fps: number, vcodec = 'avc1.640028'): Media => ({ id: 'm', name: 'x.mp4', kind: 'video', size: 1, w, h, fps, vcodec });
describe('proxies on their own', () => {
  it('for 4K, high frame rates above full HD, and HEVC / AV1 / VP9 above full HD', () => {
    expect(isHeavy(vid(1920, 1080, 30))).toBe(false);
    expect(isHeavy(vid(1920, 1080, 60))).toBe(false);
    expect(isHeavy(vid(1920, 1080, 120))).toBe(true);
    expect(isHeavy(vid(3840, 2160, 30))).toBe(true);
    expect(isHeavy(vid(2560, 1440, 60, 'hvc1.1.6.L150'))).toBe(true);
    expect(isHeavy(vid(1920, 1080, 30, 'hvc1.1.6.L120'))).toBe(false);
    expect(isHeavy({ ...vid(3840, 2160, 30), kind: 'audio' })).toBe(false);
  });
});
describe('frame cache', () => {
  const bmp = () => ({ width: 100, height: 100, close: vi.fn() }) as unknown as ImageBitmap;
  it('keeps to its size, letting the frames furthest from the playhead go', () => {
    const c = new FrameCache(100 * 100 * 4 * 10);
    for (let f = 0; f < 20; f++) c.put(c.key(f, 100, 100, 'w'), bmp(), f, 5);
    expect(c.used).toBeLessThanOrEqual(100 * 100 * 4 * 10);
    expect(c.has(c.key(5, 100, 100, 'w'))).toBe(true);
    expect(c.has(c.key(19, 100, 100, 'w'))).toBe(false);
  });
  it('an edit empties it (the new keys are for the new state)', () => {
    const c = new FrameCache(); const b = bmp(); c.put(c.key(1, 10, 10, 'w'), b, 1, 1);
    c.changed();
    expect(c.size).toBe(0); expect((b as unknown as { close: () => void }).close).toHaveBeenCalled(); expect(c.has(c.key(1, 10, 10, 'w'))).toBe(false);
  });
});
