// Media in the project: what each file is and how to read it. Files are read where they are (nothing is copied) and
// decoded on the graphics card through WebCodecs (Mediabunny reads the containers: MP4, MOV, WebM, MKV, MP3, WAV, OGG,
// FLAC, AAC). What a PC can decode depends on it: HEVC needs hardware support, ProRes isn't supported at all; such a file
// still shows in the Bin, with what is wrong.
import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input, StreamSource, type InputAudioTrack, type InputVideoTrack, type Source } from 'mediabunny';
import { native } from '@forge/desktop';
import { drawMotion, loadMotion, parseMotion, type Motion, type MotionFile } from './motion';
import { proxyTrack } from './proxies';

export type MediaKind = 'video' | 'audio' | 'image' | 'motion' | 'other';
export interface Media {
  id: string; name: string; kind: MediaKind; size: number;
  /** Where it is read from: a file handed to the page (dropped, or picked in a browser), or a path on this computer (the
   *  desktop app's Import…, or a saved project), read piece by piece as it plays. Neither: offline until it is relinked. */
  file?: File; path?: string;
  /** Last change (ms since 1970): with the name and size, how a moved file is recognized when relinking. */
  modified?: number;
  /** Its file isn't where the project says (relink it: File › Find Missing Media). */
  offline?: boolean;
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
  /** Its proxy on the disk (step 9): a small, easy-to-decode copy used while editing, never for export. */
  proxy?: string;
  /** How far making its proxy has got (0…1), while it is made. */
  proxyProgress?: number;
  /** A MotionForge animation kept inside the project: one of ClipForge's presets, or a file dropped in without its place on
   *  the disk. One with a `path` is read from there instead (and followed). */
  motion?: MotionFile;
  /** Which of ClipForge's animated presets it is (Effects › Animations). */
  preset?: string;
}
/** Pictures of a clip at any moment: Mediabunny's CanvasSink for video files, a renderer for animations. */
export interface PictureSink {
  getCanvas(t: number): Promise<{ canvas: HTMLCanvasElement | OffscreenCanvas; timestamp: number; duration: number } | null>;
  canvases(from?: number, to?: number): AsyncGenerator<{ canvas: HTMLCanvasElement | OffscreenCanvas; timestamp: number; duration: number }, void, unknown>;
}
/** Sound of a clip in pieces (Mediabunny's AudioBufferSink, or an animation's one mixed sound). */
export interface SoundSink { buffers(from?: number, to?: number): AsyncGenerator<{ buffer: AudioBuffer; timestamp: number; duration: number }, void, unknown> }
/** How a clip is read: its tracks and decoders. Kept out of `Media` (which will be saved with projects). */
export interface Reader { input: Input | null; video: InputVideoTrack | null; audio: InputAudioTrack | null; still: ImageBitmap | null; motion?: Motion }
const readers = new Map<string, Reader>();
export const readerOf = (m: Media) => readers.get(m.id) ?? null;

export const STILL_LENGTH = 5;
const EXT_VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|mts|m2ts|wmv|flv)$/i, EXT_AUDIO = /\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|wma|aif|aiff)$/i;
export function kindOf(f: File): MediaKind {
  if (f.type.startsWith('image/')) return 'image';
  if (f.type.startsWith('video/') || EXT_VIDEO.test(f.name)) return 'video';
  if (f.type.startsWith('audio/') || EXT_AUDIO.test(f.name)) return 'audio';
  if (/\.mfproj$/i.test(f.name)) return 'motion';
  return /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(f.name) ? 'image' : 'other';
}
export const newMediaId = () => `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export function newMedia(f: File): Media {
  return { id: newMediaId(), name: f.name, kind: kindOf(f), size: f.size, file: f, modified: f.lastModified };
}
/** A file on this computer by its path (the desktop app): nothing is read until it is probed. */
export function mediaAt(path: string, size: number, modified: number): Media {
  const name = path.split(/[\\/]/).pop() || path;
  return { id: newMediaId(), name, kind: kindOf({ name, type: '' } as File), size, path, modified };
}
/** Whether a file is the one a media item points to (same name and size). */
export const sameFile = (m: Media, f: { name: string; size: number }) => m.name.toLowerCase() === f.name.toLowerCase() && m.size === f.size;
/** Read the file at a path in pieces, as Mediabunny asks for them (a long video never has to fit in memory). */
export function pathSource(path: string, size: number): Source {
  const fs = native()!.filesystem;
  return new StreamSource({ getSize: () => size, read: async (start, end) => new Uint8Array(await fs.readBinaryFile(path, { pos: start, size: end - start })), prefetchProfile: 'fileSystem', maxCacheSize: 32 << 20 });
}
export const sourceOf = (m: Media): Source | null => (m.file ? new BlobSource(m.file) : m.path && native() ? pathSource(m.path, m.size) : null);
/** A picture's bytes. */
const blobOf = async (m: Media): Promise<Blob | null> => (m.file ? m.file : m.path && native() ? native()!.filesystem.readBlob(m.path) : null);

/** Read what a file holds: length, size, frame rate, codecs, and a first picture for the Bin. */
export async function probe(m: Media): Promise<void> {
  forget(m); m.problem = undefined; m.ready = false;
  if (!m.file && !m.path && !m.motion) { m.offline = true; m.problem = 'Offline: File › Find Missing Media… points it to the file'; return; }
  if (m.path && !m.file) {
    const st = await native()?.filesystem.getStats(m.path).catch(() => null);
    if (!st?.isFile) { m.offline = true; m.problem = `Offline: nothing at ${m.path} (File › Find Missing Media…)`; return; }
    m.size = st.size; if (st.modified) m.modified = st.modified;
  }
  m.offline = false;
  try {
    if (m.kind === 'image') {
      const still = await createImageBitmap((await blobOf(m))!);
      readers.set(m.id, { input: null, video: null, audio: null, still });
      Object.assign(m, { w: still.width, h: still.height, duration: STILL_LENGTH, fps: 30, ready: true, thumb: thumbOf(still, still.width, still.height) });
      return;
    }
    if (m.kind === 'motion') { await probeMotion(m); return; }
    if (m.kind === 'other') { m.problem = 'Not a video, sound or picture file'; return; }
    const input = new Input({ source: sourceOf(m)!, formats: ALL_FORMATS });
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
/** A MotionForge animation: read (from its file, or the copy kept in the project), its size, length and sound. */
async function probeMotion(m: Media) {
  const o = m.path || m.file ? parseMotion(await (await blobOf(m))!.text()) : m.motion!;
  if (!m.path) m.motion = o;   // kept in the project: nowhere else to read it from next time
  const mo = await loadMotion(o);
  readers.set(m.id, { input: null, video: null, audio: null, still: null, motion: mo });
  Object.assign(m, { w: mo.w, h: mo.h, fps: mo.fps, duration: mo.duration, vcodec: 'MotionForge', acodec: mo.sound ? 'MotionForge sound layers' : undefined, channels: mo.sound ? 2 : undefined, rate: mo.sound ? 48000 : undefined });
  if (!mo.sound) { delete m.acodec; delete m.channels; delete m.rate; }
  const c = document.createElement('canvas'), k = 192 / Math.max(1, mo.w);
  drawMotion(mo, mo.duration / 2, 192, Math.max(1, Math.round(mo.h * k)), c);
  // A dark card under it, so white words on nothing still show in the Bin.
  const t = document.createElement('canvas'); t.width = c.width; t.height = c.height;
  const g = t.getContext('2d')!; g.fillStyle = '#1b1b1d'; g.fillRect(0, 0, t.width, t.height); g.drawImage(c, 0, 0);
  m.thumb = t.toDataURL('image/jpeg', 0.72);
  if (mo.missing.length) m.problem = `ClipForge can’t show ${mo.missing.join(', ')} in it yet: the rest plays`;
  m.ready = true;
}
/** An animation's pictures, drawn at `width` px wide when asked for (frames at its own rate when played in order). */
function motionPictures(mo: Motion, width: number): PictureSink {
  const w = Math.max(16, Math.round(width)), h = Math.max(16, Math.round((mo.h * w) / Math.max(1, mo.w))), step = 1 / mo.fps;
  const pool = [0, 1, 2].map(() => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; });
  let n = 0;
  const draw = (t: number) => { const c = pool[n++ % pool.length]; const q = Math.floor(t / step + 1e-6) * step; drawMotion(mo, q, w, h, c); return { canvas: c, timestamp: q, duration: step }; };
  return {
    getCanvas: async (t) => (t > mo.duration + 1e-6 ? null : draw(Math.max(0, t))),
    async *canvases(from = 0, to = mo.duration) { for (let t = Math.floor(from / step + 1e-6) * step; t < Math.min(to, mo.duration) - 1e-6; t += step) { yield draw(t); await new Promise((r) => setTimeout(r, 0)); } },
  };
}
function thumbOf(src: CanvasImageSource, w: number, h: number) {
  const c = document.createElement('canvas'); c.width = 192; c.height = Math.max(1, Math.round((192 * h) / Math.max(1, w)));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

/** Pictures of a clip at any time, `width` px wide at most (the player asks for its own size). */
export function pictures(m: Media, width: number, proxy = false): PictureSink | null {
  const r = readerOf(m); if (r?.motion) return motionPictures(r.motion, width);
  const px = proxy ? proxyTrack(m) : null; if (px) return new CanvasSink(px, { width: Math.min(width, px.displayWidth), fit: 'contain', poolSize: 2 });
  if (!r?.video) return null;
  const w = Math.min(m.w ?? width, Math.max(64, Math.round(width)));
  return new CanvasSink(r.video, { width: w, fit: 'contain', poolSize: 3 });
}
export function sounds(m: Media): SoundSink | null {
  const r = readerOf(m), mix = r?.motion?.sound;
  if (mix) return { async *buffers() { yield { buffer: mix, timestamp: 0, duration: mix.duration }; } };
  return r?.audio ? new AudioBufferSink(r.audio) : null;
}
/** Whether a clip has pictures to show (a video's decodable picture, a still, an animation). */
export const hasPictures = (m: Media) => { const r = readerOf(m); return !!(r?.video || r?.still || r?.motion); };
export function forget(m: Media) { const r = readers.get(m.id); r?.input?.dispose(); r?.still?.close(); readers.delete(m.id); }
