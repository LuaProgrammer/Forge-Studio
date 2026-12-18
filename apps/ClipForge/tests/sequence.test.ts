// Sequences: starters, timecode and aspect ratios; and the Premiere keys every command starts with.
import { describe, expect, it } from 'vitest';
import { aspect, STARTERS, timecode, vertical } from '../src/sequence';
import { PREMIERE } from '../src/keys';

describe('sequences', () => {
  it('has the long-form starters and a vertical one', () => {
    expect(STARTERS.map((s) => `${s.w}x${s.h}@${s.fps}`)).toEqual(['1920x1080@60', '2560x1440@60', '3840x2160@60', '1080x1920@30']);
    expect(STARTERS.filter(vertical).map((s) => s.id)).toEqual(['short']);
  });
  it('writes timecode at the sequence’s frame rate', () => {
    expect(timecode(0, 60)).toBe('00:00:00:00');
    expect(timecode(61.5, 60)).toBe('00:01:01:30');
    expect(timecode(3600 + 1 / 30, 30)).toBe('01:00:00:01');
  });
  it('gives aspect ratios', () => { expect(aspect({ w: 1920, h: 1080 })).toBe('16:9'); expect(aspect({ w: 1080, h: 1920 })).toBe('9:16'); });
});
describe('Premiere keys', () => {
  it('has Premiere’s editing keys', () => {
    expect(PREMIERE['clip.rippleDelete']).toEqual(['Shift+Delete']);
    expect(PREMIERE['tool.razor']).toEqual(['C']);
    expect([PREMIERE['play.back'], PREMIERE['play.stop'], PREMIERE['play.fwd']].flat()).toEqual(['J', 'K', 'L']);
    expect(PREMIERE['clip.addEdit']).toEqual(['Ctrl+K']);
  });
  it('gives no key to two commands', () => {
    const seen = new Map<string, string>();
    for (const [id, ks] of Object.entries(PREMIERE)) for (const k of ks) { expect(seen.get(k), `${k}: ${seen.get(k)} and ${id}`).toBeUndefined(); seen.set(k, id); }
  });
});
