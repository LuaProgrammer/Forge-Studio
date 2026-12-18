// Captions: SRT files in and out, and new tracks keeping their order.
import { describe, expect, it } from 'vitest';
import { fromSrt, toSrt } from '../src/captions';
import { addTrack, setTracks, TRACKS } from '../src/edit';

describe('SRT', () => {
  it('reads SRT and WebVTT, with the times and lines', () => {
    const c = fromSrt('1\r\n00:00:01,500 --> 00:00:03,000\r\nHello <i>there</i>\r\nsecond line\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,250\r\nBye\r\n', 10);
    expect(c.map((x) => [x.start, +(x.out - x.in).toFixed(3), x.text])).toEqual([[11.5, 1.5, 'Hello there\nsecond line'], [70, 2.25, 'Bye']]);
    expect(fromSrt('WEBVTT\n\n00:00:00.250 --> 00:00:01.000\nHi\n')[0].start).toBe(0.25);
  });
  it('writes captions in time order, skipping empty ones', () => {
    const c = fromSrt('2\n00:00:05,000 --> 00:00:06,000\nB\n\n1\n00:00:01,000 --> 00:00:02,500\nA\n');
    c.push({ ...c[0], id: 'x', text: '  ' });
    expect(toSrt(c)).toBe('1\n00:00:01,000 --> 00:00:02,500\nA\n\n2\n00:00:05,000 --> 00:00:06,000\nB\n');
  });
});
describe('tracks', () => {
  it('puts new video tracks under the captions, audio ones at the bottom, and saved ones come back', () => {
    setTracks(undefined); addTrack('video'); addTrack('audio');
    expect(TRACKS.map((t) => t.id)).toEqual(['T1', 'V3', 'V2', 'V1', 'A1', 'A2', 'A3']);
    setTracks(['A5']); expect(TRACKS.map((t) => t.id)).toEqual(['T1', 'V2', 'V1', 'A1', 'A2', 'A3', 'A4', 'A5']);
    setTracks(undefined);
  });
});
