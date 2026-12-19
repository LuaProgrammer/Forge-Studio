// Export presets: one small file, so a platform's new numbers are one edit here (look them up again before changing them).
// Checked Dec 18, 2026 against YouTube's "Recommended upload encoding settings" (support.google.com/youtube/answer/1722171):
// MP4 with the index at the front, H.264 High, closed GOP of half the frame rate, 4:2:0, the frame rate it was recorded at;
// SDR bitrates 1080p 8 / 12 Mbps, 1440p 16 / 24 Mbps, 2160p 35–45 / 53–68 Mbps (up to 30 fps / 48–60 fps); audio AAC-LC or
// Opus, 48 kHz, 384 kbps stereo. TikTok, YouTube Shorts and Instagram / Facebook Reels: 1080 × 1920 (9:16), MP4, H.264 with
// AAC, 23–60 fps (Sprout Social's social media video specs, Oct–Nov 2026); they re-encode what they get, so the vertical
// preset uses YouTube's 1080p rates, well inside every platform's limits.
// Captions (the user's choice, Dec 18): long form gets a separate .srt beside the video (viewers can switch it off);
// vertical platforms don't take .srt uploads, so their captions are burned into the picture.

export type VideoCodec = 'avc' | 'hevc' | 'av1';
export type CaptionWay = 'srt' | 'burn' | 'both' | 'none';
export interface Preset {
  id: string; name: string; desc: string;
  /** The picture's size; null: the sequence's own. */
  w: number | null; h: number | null;
  /** Codecs to try in order (the first this PC can encode is used). Null: no picture (sound only). */
  video: VideoCodec[] | null;
  /** Bits per second for the picture, at this size and frame rate. */
  bitrate: (w: number, h: number, fps: number) => number;
  /** Sound: AAC (Opus in the same MP4 when this PC has no AAC encoder: YouTube takes both), or a WAV file. */
  audio: 'aac' | 'wav';
  ext: 'mp4' | 'wav';
  captions: CaptionWay;
}
const high = (fps: number) => fps > 30.5;
/** Picture bits per pixel, for sizes no platform names (High quality master). */
const perPixel = (w: number, h: number, fps: number, bpp: number) => Math.round(w * h * fps * bpp);

export const PRESETS: Preset[] = [
  { id: 'youtube1080', name: 'YouTube 1080p', desc: '1920 × 1080, H.264, 8 Mbps (12 at 48–60 fps), AAC 384 kbps', w: 1920, h: 1080, video: ['avc'], bitrate: (_w, _h, f) => (high(f) ? 12e6 : 8e6), audio: 'aac', ext: 'mp4', captions: 'srt' },
  { id: 'youtube1440', name: 'YouTube 1440p', desc: '2560 × 1440, H.264, 16 Mbps (24 at 48–60 fps), AAC 384 kbps', w: 2560, h: 1440, video: ['avc'], bitrate: (_w, _h, f) => (high(f) ? 24e6 : 16e6), audio: 'aac', ext: 'mp4', captions: 'srt' },
  { id: 'youtube4k', name: 'YouTube 4K', desc: '3840 × 2160, H.264 (HEVC where H.264 can’t), 45 Mbps (68 at 48–60 fps), AAC 384 kbps', w: 3840, h: 2160, video: ['avc', 'hevc'], bitrate: (_w, _h, f) => (high(f) ? 68e6 : 45e6), audio: 'aac', ext: 'mp4', captions: 'srt' },
  { id: 'shorts', name: 'Shorts / TikTok / Reels', desc: '1080 × 1920 vertical, H.264, 8 Mbps (12 at 48–60 fps), AAC 384 kbps, captions burned in', w: 1080, h: 1920, video: ['avc'], bitrate: (_w, _h, f) => (high(f) ? 12e6 : 8e6), audio: 'aac', ext: 'mp4', captions: 'burn' },
  { id: 'master', name: 'High quality master', desc: 'The sequence’s own size, HEVC (H.264 where it can’t), a high bitrate: for keeping, not uploading', w: null, h: null, video: ['hevc', 'avc'], bitrate: (w, h, f) => perPixel(w, h, f, 0.25), audio: 'aac', ext: 'mp4', captions: 'srt' },
  { id: 'source', name: 'Same as the footage (fastest)', desc: 'The sequence’s own size in the footage’s own codec: plain cuts of matching files are copied without encoding again (smart rendering), anything else is encoded in H.264 at a high bitrate', w: null, h: null, video: ['avc', 'hevc', 'av1'], bitrate: (w, h, f) => perPixel(w, h, f, 0.15), audio: 'aac', ext: 'mp4', captions: 'srt' },
  { id: 'audio', name: 'Sound only (WAV)', desc: 'The sequence’s sound, 48 kHz stereo, uncompressed', w: null, h: null, video: null, bitrate: () => 0, audio: 'wav', ext: 'wav', captions: 'none' },
];
export const presetOf = (id: string | undefined) => PRESETS.find((p) => p.id === id) ?? PRESETS[0];
export const AUDIO_RATE = 48000, AUDIO_BITRATE = 384e3;
/** The picture size an export makes: the preset's, or the sequence's (even numbers: encoders need them). */
export function sizeOf(p: Preset, seq: { w: number; h: number }) { const w = p.w ?? seq.w, h = p.h ?? seq.h; return { w: w + (w & 1), h: h + (h & 1) }; }
export const mbps = (b: number) => `${Math.round(b / 1e5) / 10} Mbps`;
