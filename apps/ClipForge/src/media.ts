// Media in the project: what each file is and how to read it. Files are read where they are (nothing is copied) and
// decoded on the graphics card through WebCodecs (Mediabunny reads the containers: MP4, MOV, WebM, MKV, MP3, WAV, OGG,
// FLAC, AAC). What a PC can decode depends on it: HEVC needs hardware support, ProRes isn't supported at all; such a file
// still shows in the Bin, with what is wrong.
import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input, type InputAudioTrack, type InputVideoTrack } from 'mediabunny';

export type MediaKind = 'video' | 'audio' | 'image' | 'other';
export interface Media {
  id: string; name: string; kind: MediaKind; size: number; file: File;
  /** Seconds; a picture gets 5 (Premiere's default still length). */
  duration?: number;
  w?: number; h?: number; fps?: number;
  vcodec?: string; acodec?: string; channels?: number; rate?: number;
  /** A small picture for the Bin. */
  thumb?: string;
  /** Read and ready to play. */
  ready?: boolean;
  /** Why it can't play (shown in the Bin and the player). */
  problem?: string;
  /** In and Out set in Source, kept with the clip (as Premiere does). */
  markIn?: number | null; markOut?: number | null;
  /** Where Source's playhead was. */
  at?: number;
}
/** How a clip is read: its tracks and decoders. Kept out of `Media` (which will be saved with projects). */
export interface Reader { input: Input | null; video: InputVideoTrack | null; audio: InputAudioTrack | null; still: ImageBitmap | null }
const readers = new Map<string, Reader>();
export const readerOf = (m: Media) => readers.get(m.id) ?? null;

export const STILL_LENGTH = 5;
const EXT_VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|mts|m2ts|wmv|flv)$/i, EXT_AUDIO = /\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|wma|aif|aiff)$/i;
export function kindOf(f: File): MediaKind {
  if (f.type.startsWith('image/')) return 'image';
  if (f.type.startsWith('video/') || EXT_VIDEO.test(f.name)) return 'video';
  if (f.type.startsWith('audio/') || EXT_AUDIO.test(f.name)) return 'audio';
  return /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(f.name) ? 'image' : 'other';
}
export function newMedia(f: File): Media {
  return { id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: f.name, kind: kindOf(f), size: f.size, file: f };
}

/** Read what a file holds: length, size, frame rate, codecs, and a first picture for the Bin. */
export async function probe(m: Media): Promise<void> {
  try {
    if (m.kind === 'image') {
      const still = await createImageBitmap(m.file);
      readers.set(m.id, { input: null, video: null, audio: null, still });
      Object.assign(m, { w: still.width, h: still.height, duration: STILL_LENGTH, fps: 30, ready: true, thumb: thumbOf(still, still.width, still.height) });
      return;
    }
    if (m.kind === 'other') { m.problem = 'Not a video, sound or picture file'; return; }
    const input = new Input({ source: new BlobSource(m.file), formats: ALL_FORMATS });
    if (!(await input.canRead().catch(() => false))) { m.problem = 'ClipForge can’t read this kind of file yet'; input.dispose(); return; }
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) { m.problem = 'No picture or sound in this file'; input.dispose(); return; }
    m.kind = video ? 'video' : 'audio';
    m.duration = await input.computeDuration();
    const okV = video ? await video.canDecode() : false, okA = audio ? await audio.canDecode() : false;
    if (video) {
      m.w = video.displayWidth; m.h = video.displayHeight; m.vcodec = video.codec ?? (await video.getCodecParameterString()) ?? 'unknown';
      const stats = await video.computePacketStats(90).catch(() => null);
      m.fps = stats && stats.averagePacketRate > 0 ? Math.round(stats.averagePacketRate * 1000) / 1000 : 30;
    }
    if (audio) { m.acodec = audio.codec ?? 'unknown'; m.channels = audio.numberOfChannels; m.rate = audio.sampleRate; }
    readers.set(m.id, { input, video: okV ? video : null, audio: okA ? audio : null, still: null });
    if (video && !okV) m.problem = `This PC can’t decode its picture (${m.vcodec?.toUpperCase()})${okA ? ': only the sound plays' : ''}`;
    else if (!video && !okA) m.problem = `This PC can’t decode its sound (${m.acodec?.toUpperCase()})`;
    else if (audio && !okA) m.problem = `This PC can’t decode its sound (${m.acodec?.toUpperCase()}): only the picture plays`;
    if (okV) {
      const sink = new CanvasSink(video!, { width: 192, fit: 'contain', poolSize: 1 });
      const pic = await sink.getCanvas(Math.min((m.duration ?? 0) / 3, 1)).catch(() => null);
      if (pic) m.thumb = thumbOf(pic.canvas, pic.canvas.width, pic.canvas.height);
    }
    m.ready = okV || okA;   // after its picture, so the Bin and the Timeline show it at once
  } catch (e) {
    m.problem = `Couldn’t read it: ${(e as Error).message ?? e}`;
  }
}
function thumbOf(src: CanvasImageSource, w: number, h: number) {
  const c = document.createElement('canvas'); c.width = 192; c.height = Math.max(1, Math.round((192 * h) / Math.max(1, w)));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

/** Pictures of a clip at any time, `width` px wide at most (the player asks for its own size). */
export function pictures(m: Media, width: number): CanvasSink | null {
  const r = readerOf(m); if (!r?.video) return null;
  const w = Math.min(m.w ?? width, Math.max(64, Math.round(width)));
  return new CanvasSink(r.video, { width: w, fit: 'contain', poolSize: 3 });
}
export function sounds(m: Media): AudioBufferSink | null { const r = readerOf(m); return r?.audio ? new AudioBufferSink(r.audio) : null; }
export function forget(m: Media) { const r = readers.get(m.id); r?.input?.dispose(); r?.still?.close(); readers.delete(m.id); }
