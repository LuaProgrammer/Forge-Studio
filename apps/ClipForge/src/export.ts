// Export (spec step 5): the sequence, frame by frame, into a video file. It works from a copy of the timeline taken when
// it starts, so editing can go on meanwhile (the window stays usable: it yields between frames). Pictures are decoded at the
// export's size and encoded on the graphics card where the PC can (WebCodecs through Mediabunny); the sound is mixed in
// 30-second pieces as the pictures get there, so a long video never has to fit in memory. In the desktop app the file is
// written to the disk as it is made. Captions are burned into the picture, written beside it as an .srt, or both.
// Not yet: smart rendering (copying unchanged stretches without encoding them again).
import { AudioBufferSink, AudioBufferSource, BufferTarget, CanvasSink, CanvasSource, Mp4OutputFormat, Output, StreamTarget, WavOutputFormat, canEncodeAudio, canEncodeVideo, type WrappedCanvas } from 'mediabunny';
import { native } from '@forge/desktop';
import { drawCaptions, toSrt } from './captions';
import { endOf, TRACKS, type Clip } from './edit';
import { readerOf, sounds, type Media } from './media';
import { AUDIO_BITRATE, AUDIO_RATE, sizeOf, type CaptionWay, type Preset, type VideoCodec } from './presets';

export class Stopped extends Error { constructor() { super('Stopped'); } }
export interface ExportJob {
  preset: Preset; from: number; to: number; captions: CaptionWay;
  /** Where it goes: a path (the desktop app), or null for a download named `name`. */
  path: string | null; name: string;
  seq: { w: number; h: number; fps: number };
  clips: Clip[]; off: Set<string>; trackOrder: string[];
  find: (id: string) => Media | undefined;
}
export interface ExportResult { blob: Blob | null; size: number; ms: number; frames: number; video: string | null; hardware: boolean; audio: string | null; srt: string | null }

/** A copy of what an export needs, taken now (editing can go on). */
export function snapshot(clips: Clip[], off: Set<string>): Pick<ExportJob, 'clips' | 'off' | 'trackOrder'> {
  return { clips: clips.map((c) => ({ ...c, pos: c.pos ? [...c.pos] as [number, number] : undefined })), off: new Set(off), trackOrder: TRACKS.map((t) => t.id) };
}

/** The pictures of the sequence in time order: the clip on the highest visible video track at each frame. */
class Pictures {
  private seg: { clip: Clip; it: AsyncGenerator<WrappedCanvas, void, unknown>; cur: WrappedCanvas | null; next: WrappedCanvas | null; last: number } | null = null;
  private sinks = new Map<string, CanvasSink>();
  private video: string[];
  constructor(private j: ExportJob, private W: number, private H: number) {
    this.video = j.trackOrder.filter((id) => TRACKS.find((t) => t.id === id)?.kind === 'video' || id.startsWith('V'));
  }
  private top(t: number) {
    for (const tr of this.video) {
      if (this.j.off.has(tr)) continue;
      const c = this.j.clips.find((x) => x.track === tr && x.kind === 'video' && x.start <= t + 1e-6 && endOf(x) > t + 1e-6);
      const m = c && this.j.find(c.media), r = m && readerOf(m);
      if (c && r && (r.video || r.still)) return { c, m: m!, r };
    }
    return null;
  }
  private sink(m: Media) {
    let s = this.sinks.get(m.id);
    if (!s) { s = new CanvasSink(readerOf(m)!.video!, { width: this.W, height: this.H, fit: 'contain', poolSize: 3 }); this.sinks.set(m.id, s); }
    return s;
  }
  /** The picture at `t` (null: black). */
  async at(t: number): Promise<{ pic: CanvasImageSource & { width: number; height: number }; fitted: boolean } | null> {
    const hit = this.top(t); if (!hit) return null;
    const { c, m, r } = hit;
    if (r.still) return { pic: r.still, fitted: false };
    const src = c.in + (t - c.start);
    if (!this.seg || this.seg.clip !== c || src < this.seg.last - 1e-6) {
      void this.seg?.it.return(undefined);
      const it = this.sink(m).canvases(src, c.out);
      const first = await it.next();
      this.seg = { clip: c, it, cur: null, next: first.done ? null : (first.value as WrappedCanvas), last: src };
    }
    const s = this.seg; s.last = src;
    while (s.next && s.next.timestamp <= src + 1e-4) { s.cur = s.next; const n = await s.it.next(); s.next = n.done ? null : (n.value as WrappedCanvas); }
    const w = s.cur ?? s.next;
    return w ? { pic: w.canvas as HTMLCanvasElement, fitted: true } : null;
  }
  close() { void this.seg?.it.return(undefined); }
}

/** The sequence's sound from `a` to `b`, mixed to 48 kHz stereo (muted tracks left out). */
async function mixSound(j: ExportJob, a: number, b: number): Promise<AudioBuffer> {
  const oc = new OfflineAudioContext(2, Math.max(1, Math.round((b - a) * AUDIO_RATE)), AUDIO_RATE);
  for (const c of j.clips) {
    if (c.kind !== 'audio' || j.off.has(c.track) || endOf(c) <= a || c.start >= b) continue;
    const m = j.find(c.media), sink: AudioBufferSink | null = m ? sounds(m) : null; if (!sink) continue;
    const x = Math.max(c.start, a), y = Math.min(endOf(c), b), s0 = c.in + (x - c.start), s1 = c.in + (y - c.start);
    for await (const { buffer, timestamp } of sink.buffers(s0, s1)) {
      const off = Math.max(0, s0 - timestamp), len = Math.min(buffer.duration - off, s1 - (timestamp + off));
      if (len <= 0) continue;
      const n = oc.createBufferSource(); n.buffer = buffer; n.connect(oc.destination); n.start(Math.max(0, c.start + (timestamp + off - c.in) - a), off, len);
    }
  }
  return oc.startRendering();
}

/** Where the file goes: straight to the disk in the desktop app, into memory (then a download) in a browser. */
async function targetFor(path: string | null) {
  if (!path) { const t = new BufferTarget(); return { target: t, done: async () => new Blob([t.buffer!]), size: () => t.buffer?.byteLength ?? 0, streaming: false }; }
  const fs = native()!.filesystem;
  await fs.writeBinaryFile(path, new Uint8Array(0));
  let size = 0;
  const t = new StreamTarget(new WritableStream({ write: async (w: { data: Uint8Array; position: number }) => { size = Math.max(size, w.position + w.data.length); await fs.writeAt(path, w.position, w.data); } }), { chunked: true, chunkSize: 8 << 20 });
  return { target: t, done: async () => null, size: () => size, streaming: true };
}

export async function runExport(j: ExportJob, progress: (done: number, total: number, what: string) => void, stopped: () => boolean): Promise<ExportResult> {
  const t0 = performance.now(), p = j.preset, fps = j.seq.fps, N = Math.max(1, Math.round((j.to - j.from) * fps)), { w: W, h: H } = sizeOf(p, j.seq);
  const hasSound = j.clips.some((c) => c.kind === 'audio' && !j.off.has(c.track) && endOf(c) > j.from && c.start < j.to);
  const srt = j.captions === 'srt' || j.captions === 'both' ? toSrt(j.clips.filter((c) => c.kind === 'caption' && !j.off.has(c.track) && endOf(c) > j.from && c.start < j.to).map((c) => ({ ...c, start: c.start - j.from }))) || null : null;
  let breath = performance.now();
  const rest = async (done: number, total: number, what: string) => { if (stopped()) throw new Stopped(); if (performance.now() - breath > 60) { progress(done, total, what); await new Promise((r) => setTimeout(r, 0)); breath = performance.now(); } };
  const { target, done, size, streaming } = await targetFor(j.path);

  // Sound only: a WAV file.
  if (!p.video) {
    const out = new Output({ format: new WavOutputFormat(), target }), src = new AudioBufferSource({ codec: 'pcm-s16' });
    out.addAudioTrack(src);
    try {
      await out.start();
      for (let a = j.from; a < j.to; a += 30) { await src.add(await mixSound(j, a, Math.min(j.to, a + 30))); await rest(a - j.from, j.to - j.from, 'sound'); }
      src.close(); await out.finalize();
    } catch (e) { await out.cancel().catch(() => {}); throw e; }
    const blob = await done();
    return { blob, size: blob?.size ?? size(), ms: performance.now() - t0, frames: 0, video: null, hardware: false, audio: 'WAV', srt };
  }

  // Which codec this PC can encode, on the graphics card if it can.
  const bitrate = p.bitrate(W, H, fps);
  let codec: VideoCodec | null = null, hardware = false;
  for (const c of p.video) {
    if (await canEncodeVideo(c, { width: W, height: H, bitrate, hardwareAcceleration: 'prefer-hardware' }).catch(() => false)) { codec = c; hardware = true; break; }
    if (await canEncodeVideo(c, { width: W, height: H, bitrate }).catch(() => false)) { codec = c; break; }
  }
  if (!codec) throw new Error(`This PC can’t encode ${p.video.map((c) => ({ avc: 'H.264', hevc: 'HEVC', av1: 'AV1' })[c]).join(' or ')} at ${W} × ${H}. Try a smaller preset.`);
  const audioCodec = !hasSound ? null : (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: AUDIO_RATE, bitrate: AUDIO_BITRATE }).catch(() => false)) ? 'aac' as const : (await canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: AUDIO_RATE, bitrate: AUDIO_BITRATE }).catch(() => false)) ? 'opus' as const : null;

  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d', { alpha: false })!;
  const out = new Output({ format: new Mp4OutputFormat({ fastStart: streaming ? 'reserve' : 'in-memory' }), target });
  // A closed GOP of half the frame rate, as YouTube asks.
  const video = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 0.5, latencyMode: 'quality', hardwareAcceleration: hardware ? 'prefer-hardware' : 'no-preference' });
  out.addVideoTrack(video, { frameRate: fps, maximumPacketCount: N + 16 });
  const audio = audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: AUDIO_BITRATE }) : null;
  if (audio) out.addAudioTrack(audio, { maximumPacketCount: Math.ceil(((j.to - j.from) * AUDIO_RATE) / 960) + 64 });
  const pics = new Pictures(j, W, H), burn = j.captions === 'burn' || j.captions === 'both';
  try {
    await out.start();
    let heard = j.from;
    for (let i = 0; i < N; i++) {
      const t = j.from + i / fps;
      // The sound a little ahead of the pictures, in 30-second pieces.
      while (audio && heard < Math.min(j.to, t + 2)) { const b = Math.min(j.to, heard + 30); await audio.add(await mixSound(j, heard, b)); heard = b; }
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      const pic = await pics.at(t);
      if (pic) {
        if (pic.fitted) g.drawImage(pic.pic, 0, 0, W, H);
        else { const k = Math.min(W / pic.pic.width, H / pic.pic.height), w = pic.pic.width * k, h = pic.pic.height * k; g.imageSmoothingQuality = 'high'; g.drawImage(pic.pic, (W - w) / 2, (H - h) / 2, w, h); }
      }
      if (burn) drawCaptions(g, W, H, t, j.clips, j.off);
      await video.add(i / fps, 1 / fps);
      await rest(i + 1, N, 'frames');
    }
    while (audio && heard < j.to - 1e-6) { const b = Math.min(j.to, heard + 30); await audio.add(await mixSound(j, heard, b)); heard = b; }
    audio?.close(); video.close();
    progress(N, N, 'finishing');
    await out.finalize();
  } catch (e) { await out.cancel().catch(() => {}); throw e; } finally { pics.close(); }
  const blob = await done();
  return { blob, size: blob?.size ?? size(), ms: performance.now() - t0, frames: N, video: { avc: 'H.264', hevc: 'HEVC', av1: 'AV1' }[codec], hardware, audio: audioCodec ? audioCodec.toUpperCase() : null, srt };
}
