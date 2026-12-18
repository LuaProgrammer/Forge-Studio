// Video and GIF export, made to be quick: frames are drawn straight to a canvas and handed to the computer's own video
// encoder (the graphics card's when it has one), which works beside the drawing instead of after it. Nothing is turned into
// pictures or files in between. GIF frames are packed by several workers at once. (Mediabunny writes the MP4 and WebM files.)
import { MAX_SIDE } from '../core/limits';
import { P } from '@forge/motion/core/model/project';
import { native } from '@forge/desktop';
import { css } from '@forge/motion/core/color';
import { cx, mkCanvas, safeName } from '@forge/motion/core/util';
import { engineUrl } from '../engine';
import { makeZip } from '../engine/zip';
import { renderComp } from '@forge/motion/render/draw';
import { Play } from '../anim/playback';
import { hasSound, mixSounds } from '../audio/sound';
import { frames } from '../state/app-state';
import type { FileStream } from './files';
import { count, gifHeader, newHistogram, palette } from './gif-core';

export type VideoFormat = 'mp4' | 'hevc' | 'av1' | 'mov' | 'movpng' | 'webm' | 'webmav1' | 'webmvp8' | 'mkv' | 'gif' | 'webp' | 'apng' | 'png';
type Codec = 'avc' | 'hevc' | 'av1' | 'vp9' | 'vp8';
/** What each format is made of: a video encoder in a file, or whole pictures. */
export const KIND: Record<VideoFormat, { codec?: Codec; box?: 'mp4' | 'mov' | 'webm' | 'mkv'; alpha: boolean; still?: 'image/png' | 'image/webp'; mime: string }> = {
  mp4: { codec: 'avc', box: 'mp4', alpha: false, mime: 'video/mp4' }, hevc: { codec: 'hevc', box: 'mp4', alpha: false, mime: 'video/mp4' }, av1: { codec: 'av1', box: 'mp4', alpha: false, mime: 'video/mp4' },
  mov: { codec: 'avc', box: 'mov', alpha: false, mime: 'video/quicktime' }, movpng: { still: 'image/png', alpha: true, mime: 'video/quicktime' },
  webm: { codec: 'vp9', box: 'webm', alpha: true, mime: 'video/webm' }, webmav1: { codec: 'av1', box: 'webm', alpha: false, mime: 'video/webm' }, webmvp8: { codec: 'vp8', box: 'webm', alpha: true, mime: 'video/webm' },
  mkv: { codec: 'avc', box: 'mkv', alpha: false, mime: 'video/x-matroska' },
  gif: { alpha: true, mime: 'image/gif' }, webp: { still: 'image/webp', alpha: true, mime: 'image/webp' }, apng: { still: 'image/png', alpha: true, mime: 'image/png' }, png: { still: 'image/png', alpha: true, mime: 'application/zip' },
};
/** Formats that loop by themselves (they are written once through, whatever "Play it" says). */
export const LOOPS = new Set<VideoFormat>(['gif', 'webp', 'apng', 'png']);
/** The video formats this computer can make (asked once, at a usual size). */
let able: Promise<Set<VideoFormat>> | null = null;
export const ableFormats = () => (able ??= (async () => {
  const mb = await import('./video-file'), out = new Set<VideoFormat>(), seen = new Map<Codec, boolean>();
  for (const f in KIND) { const c = KIND[f as VideoFormat].codec; if (!c) { out.add(f as VideoFormat); continue; } if (!seen.has(c)) seen.set(c, await mb.canEncodeVideo(c, { width: 1280, height: 720, bitrate: 4e6 }).catch(() => false)); if (seen.get(c)) out.add(f as VideoFormat); }
  return out;
})());
export interface VideoOptions { format: VideoFormat; scale: number; /** 1 small … 3 best. */ quality: number; /** How many times the composition plays (videos). */ repeat: number; /** What see-through parts are drawn on; null keeps them (WebM and GIF). */ background: number[] | null; fps?: number; from?: number; to?: number }
export interface VideoResult { /** Null when it went straight to `file`. */ blob: Blob | null; size: number; ms: number; frames: number; hardware: boolean | null; /** The sound layers: in the file, left out (why), or none. */ sound?: 'in' | string }
export class Cancelled extends Error {}

export const videoSize = (o: VideoOptions) => { const w = Math.max(1, Math.round(P.w * o.scale)), h = Math.max(1, Math.round(P.h * o.scale)); return !KIND[o.format].codec ? [w, h] : [w + (w & 1), h + (h & 1)]; };
/** The largest side offered: what browsers manage, and more in MotionForge.exe (the encoder has the last word). */
export const maxVideoSide = (f: VideoFormat) => (f === 'png' ? MAX_SIDE : LOOPS.has(f) ? (native() ? 8192 : 2048) : native() ? 8192 : 4096);
/** Bits per second: enough for flat artwork and particles to stay clean at each quality. */
export const videoBitrate = (W: number, H: number, fps: number, quality: number, codec: string = 'avc') => Math.round(Math.max(4e5, W * H * Math.sqrt(fps * 30) * [0.07, 0.16, 0.36][quality - 1] * (codec === 'av1' ? 0.6 : codec === 'hevc' ? 0.7 : 1)));

export async function exportVideo(o: VideoOptions, progress: (done: number, total: number) => void, cancelled: () => boolean, file?: FileStream): Promise<VideoResult> {
  Play.stop();
  const t0 = performance.now(), [W, H] = videoSize(o), first = o.from ?? 0, N = Math.max(1, (o.to ?? frames()) - first), seen = P;
  const c = mkCanvas(W, H), x = c.getContext('2d', { alpha: !o.background || !KIND[o.format].codec, willReadFrequently: o.format === 'gif' })!, base = new DOMMatrix([W / P.w, 0, 0, H / P.h, 0, 0]);
  const draw = (t: number) => { x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1; if (o.background) { x.fillStyle = css([...o.background.slice(0, 3), 1]); x.fillRect(0, 0, W, H); } else x.clearRect(0, 0, W, H); renderComp(x, t, base); };
  let breath = performance.now();
  /** Let the window draw and take clicks now and then; most frames don't wait for it. */
  const rest = async (done: number, total: number) => { if (cancelled() || P !== seen) throw new Cancelled(); if (performance.now() - breath > 120) { progress(done, total); await new Promise((r) => setTimeout(r, 0)); breath = performance.now(); } };
  if (KIND[o.format].still) { const blob = await stills(o, W, H, first, N, draw, c, rest); return { blob, size: blob.size, ms: performance.now() - t0, frames: N, hardware: null }; }
  if (o.format === 'gif') { const blob = await gif(o, W, H, first, N, draw, cx(c), rest); return { blob, size: blob.size, ms: performance.now() - t0, frames: N, hardware: null }; }

  const mb = await import('./video-file'), kind = KIND[o.format], codec = kind.codec!, alpha = kind.alpha && !o.background ? 'keep' : 'discard', fps = P.fps, bitrate = videoBitrate(W, H, fps, o.quality, codec);
  const can = (hardwareAcceleration: 'prefer-hardware' | 'no-preference') => mb.canEncodeVideo(codec, { width: W, height: H, bitrate, hardwareAcceleration });
  // Transparency is a second picture only the software encoder takes reliably.
  const hardware = alpha === 'discard' && await can('prefer-hardware');
  if (!hardware && !await can('no-preference')) throw new Error(`This computer can’t encode ${{ avc: 'H.264', hevc: 'H.265', av1: 'AV1', vp9: 'VP9', vp8: 'VP8' }[codec]} at this size. Try a smaller size, or another format: MP4 (H.264) and WebM (VP9) work on nearly every computer.`);
  // Straight to the disk where that's possible (the index at the front is kept room for), so a long video takes no memory.
  let size = 0;
  const target = file ? new mb.StreamTarget(new WritableStream({ write: async (w) => { size = Math.max(size, w.position + w.data.length); await file.write(w.position, w.data); } }), { chunked: true, chunkSize: 8 << 20 }) : new mb.BufferTarget();
  const fastStart = file ? 'reserve' as const : 'in-memory' as const, out = new mb.Output({ format: kind.box === 'mp4' ? new mb.Mp4OutputFormat({ fastStart }) : kind.box === 'mov' ? new mb.MovOutputFormat({ fastStart }) : kind.box === 'mkv' ? new mb.MkvOutputFormat() : new mb.WebMOutputFormat(), target });
  const src = new mb.VideoSampleSource({ codec, bitrate, alpha, latencyMode: 'quality', keyFrameInterval: 2, hardwareAcceleration: hardware ? 'prefer-hardware' : 'no-preference' });
  out.addVideoTrack(src, { frameRate: fps, maximumPacketCount: N * o.repeat + 8 });
  // Sound layers, mixed into one stereo track (AAC, or Opus in WebM), as many times as the picture repeats.
  let sound: VideoResult['sound'], mix: AudioBuffer | null = null, track: InstanceType<typeof mb.AudioBufferSource> | null = null;
  if (hasSound()) {
    mix = await mixSounds(first / fps, (first + N) / fps);
    const ac = kind.box === 'webm' ? 'opus' : 'aac';
    if (mix && await mb.canEncodeAudio(ac, { numberOfChannels: 2, sampleRate: mix.sampleRate, bitrate: 192e3 }).catch(() => false)) { track = new mb.AudioBufferSource({ codec: ac, bitrate: 192e3 }); out.addAudioTrack(track); sound = 'in'; }
    else if (mix) sound = `this computer can’t encode ${ac === 'aac' ? 'AAC' : 'Opus'} sound`;
  }
  const total = N * o.repeat, kept: ImageBitmap[] = [], keep = o.repeat > 1 && N * W * H * 4 < 3e8;
  try {
    await out.start();
    if (track && mix) { for (let r = 0; r < o.repeat; r++) await track.add(mix); track.close(); }
    for (let i = 0; i < total; i++) {
      const f = i % N, pic = kept[f]; if (!pic) draw((first + f) / fps);
      // A repeat reuses the pictures of the first time through.
      if (keep && i < N) kept.push(await createImageBitmap(c));
      const s = new mb.VideoSample(pic ?? c, { timestamp: i / fps, duration: 1 / fps });
      // Waits only when the encoder has fallen behind.
      await src.add(s); s.close();
      await rest(i + 1, total);
    }
    src.close(); await out.finalize();
  } catch (e) { await out.cancel().catch(() => {}); await file?.cancel(); throw e; } finally { for (const b of kept) b.close(); }
  if (file) { await file.done(); return { blob: null, size, ms: performance.now() - t0, frames: total, hardware, sound }; }
  const blob = new Blob([(target as InstanceType<typeof mb.BufferTarget>).buffer!], { type: kind.mime });
  return { blob, size: blob.size, ms: performance.now() - t0, frames: total, hardware, sound };
}

/** Formats made of whole pictures: PNG or WebP frames packed by several workers at once, then put in one file. */
async function stills(o: VideoOptions, W: number, H: number, first: number, N: number, draw: (t: number) => void, c: HTMLCanvasElement, rest: (d: number, t: number) => Promise<void>): Promise<Blob> {
  const type = KIND[o.format].still!, rate = o.format === 'webp' || o.format === 'apng' ? Math.min(P.fps, o.fps || P.fps) : P.fps, M = Math.max(1, Math.round((N / P.fps) * rate)), again = o.format === 'movpng' ? o.repeat : 1;
  const pool = Array.from({ length: Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1)) }, () => new Worker(new URL('./stills-worker.ts', import.meta.url), { type: 'module' }));
  const parts: Uint8Array[] = new Array(M), waiting: (() => void)[] = []; let busy = 0, failed: Error | null = null;
  const next = () => { busy--; waiting.shift()?.(); };
  for (const w of pool) { w.onmessage = (e) => { if (e.data.error) failed = new Error(e.data.error); else parts[e.data.i] = new Uint8Array(e.data.b); next(); }; w.onerror = (e) => { failed = new Error(e.message || 'The picture worker stopped'); next(); }; }
  try {
    for (let i = 0; i < M; i++) {
      draw((first + Math.min(N - 1, Math.floor((i * P.fps) / rate + 1e-6))) / P.fps);
      const pic = await createImageBitmap(c);
      while (busy >= pool.length * 2) await new Promise<void>((r) => waiting.push(r));
      if (failed) throw failed;
      busy++; pool[i % pool.length].postMessage({ i, pic, type, quality: type === 'image/webp' ? [0.6, 0.82, 1][o.quality - 1] : undefined }, [pic]);
      await rest(i + 1, M);
    }
    while (busy > 0) await new Promise<void>((r) => waiting.push(r));
    if (failed) throw failed;
  } finally { for (const w of pool) w.terminate(); }
  const files = await import('./anim-files');
  if (o.format === 'webp') return files.animatedWebP(parts, W, H, parts.map((_, i) => Math.round(((i + 1) * 1000) / rate) - Math.round((i * 1000) / rate)));
  if (o.format === 'apng') return files.animatedPNG(parts, W, H, rate);
  if (o.format === 'movpng') return files.movPNG(Array.from({ length: again }, () => parts).flat(), W, H, P.fps);
  const digits = Math.max(4, String(M).length);
  return makeZip(parts.map((data, i) => ({ name: `${safeName(P.name)}_${String(i + 1).padStart(digits, '0')}.png`, data })));
}

/** GIF frame rates are hundredths of a second, and viewers slow down anything above 50 a second. */
export const gifRate = (fps: number) => Math.min(50, Math.max(1, fps));
async function gif(o: VideoOptions, W: number, H: number, first: number, N: number, draw: (t: number) => void, x: CanvasRenderingContext2D, rest: (d: number, t: number) => Promise<void>): Promise<Blob> {
  const rate = gifRate(o.fps ?? P.fps), span = N / P.fps, M = Math.max(1, Math.round(span * rate)), at = (i: number) => (first + Math.min(N - 1, Math.floor(i * P.fps / rate + 1e-6))) / P.fps;
  // The colors come from frames spread over the whole animation.
  const H0 = newHistogram(), looks = Math.min(M, 10);
  for (let k = 0; k < looks; k++) { draw(at(Math.floor((k + 0.5) * M / looks))); count(H0, x.getImageData(0, 0, W, H).data, W * H > 4e5 ? 3 : 1); await rest(0, M); }
  const pal = palette(H0, [64, 128, 255][o.quality - 1]), n = pal.length / 3, bits = Math.max(1, Math.ceil(Math.log2(n + 1))), seeThrough = !o.background && !P.bg;
  const pool = Array.from({ length: Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1)) }, () => new Worker(new URL('./gif-worker.ts', import.meta.url), { type: 'module' }));
  const parts: Uint8Array[] = new Array(M), waiting: (() => void)[] = []; let busy = 0, failed: Error | null = null;
  for (const w of pool) {
    w.postMessage({ engine: engineUrl(), pal, o: { W, H, clear: n, bits, dither: n < 250 && o.quality === 1 ? 10 : 14, seeThrough } });
    w.onmessage = (e) => { if (e.data.error) failed = new Error(e.data.error); else parts[e.data.i] = e.data.b; busy--; waiting.shift()?.(); };
    w.onerror = (e) => { failed = new Error(e.message || 'The GIF worker stopped'); busy--; waiting.shift()?.(); };
  }
  try {
    let prev: ArrayBuffer | null = null;
    for (let i = 0; i < M; i++) {
      draw(at(i)); const px = x.getImageData(0, 0, W, H).data.buffer as ArrayBuffer, own = seeThrough ? null : px.slice(0);
      while (busy >= pool.length * 2) await new Promise<void>((r) => waiting.push(r));
      if (failed) throw failed;
      // Delays are rounded so they add up to the right length.
      const delay = Math.max(2, Math.round((i + 1) * 100 / rate) - Math.round(i * 100 / rate));
      busy++; pool[i % pool.length].postMessage({ i, px, prev, delay }, prev ? [px, prev] : [px]); prev = own;
      await rest(i + 1, M);
    }
    while (busy > 0) await new Promise<void>((r) => waiting.push(r));
    if (failed) throw failed;
  } finally { for (const w of pool) w.terminate(); }
  return new Blob([gifHeader(W, H, pal, bits, 0), ...parts, new Uint8Array([0x3b])] as BlobPart[], { type: 'image/gif' });
}
