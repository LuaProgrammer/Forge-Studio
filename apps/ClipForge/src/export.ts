// Export (spec step 5): the sequence, frame by frame, into a video file. It works from a copy of the timeline taken when
// it starts, so editing can go on meanwhile (the window stays usable: it yields between frames). Pictures are decoded at the
// export's size and encoded on the graphics card where the PC can (WebCodecs through Mediabunny); the sound is mixed in
// 30-second pieces as the pictures get there, so a long video never has to fit in memory. In the desktop app the file is
// written to the disk as it is made. Captions are burned into the picture, written beside it as an .srt, or both.
// Not yet: smart rendering (copying unchanged stretches without encoding them again).
import { AudioBufferSource, BufferTarget, CanvasSource, EncodedVideoPacketSource, Mp4OutputFormat, Output, StreamTarget, WavOutputFormat, canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { copyPictures, copyPlan } from './smartrender';
import { clipOutput, playPiece } from './audio';
import { noiseFinder, readyFor } from './soundinfo';
import { Compositor } from './compositor';
import { drawTitle, Feed, shownAt } from './scene';
import { frameX } from './vertical';
import { native } from '@forge/desktop';
import { drawCaptions, toSrt } from './captions';
import { endOf, srcAt, TRACKS, type Clip, type Vertical } from './edit';
import { sounds, type Media, type SoundSink } from './media';
import { AUDIO_BITRATE, AUDIO_RATE, sizeOf, type CaptionWay, type Preset, type VideoCodec } from './presets';

export class Stopped extends Error { constructor() { super('Stopped'); } }
export interface ExportJob {
  preset: Preset; from: number; to: number; captions: CaptionWay;
  /** Where it goes: a path (the desktop app), or null for a download named `name`. */
  path: string | null; name: string;
  seq: { w: number; h: number; fps: number };
  clips: Clip[]; off: Set<string>; trackOrder: string[];
  find: (id: string) => Media | undefined;
  /** The sequence's vertical copy (used when a wide sequence goes to a vertical preset). */
  vertical?: Vertical | null;
}
export interface ExportResult { blob: Blob | null; size: number; ms: number; frames: number; video: string | null; hardware: boolean; audio: string | null; srt: string | null; /** Smart rendered (true), or why not. */ smart?: true | string }

/** A copy of what an export needs, taken now (editing can go on). */
export function snapshot(clips: Clip[], off: Set<string>, vertical: Vertical | null = null): Pick<ExportJob, 'clips' | 'off' | 'trackOrder' | 'vertical'> {
  return { clips: clips.map((c) => structuredClone(c)), off: new Set(off), trackOrder: TRACKS.map((t) => t.id), vertical: vertical ? structuredClone(vertical) : null };
}

/** The sequence's sound from `a` to `b`, mixed to 48 kHz stereo (muted tracks left out; noise removal, EQ, volume, pan,
 *  fades and speed in). Mixed from a little before `a` and that part dropped, so effects that hold sound back (noise
 *  removal) are already running at `a`: the 30 s pieces join without a seam. */
const PRE = 0.25;
async function mixSound(j: ExportJob, a: number, b: number): Promise<AudioBuffer> {
  const pre = PRE, a0 = a - pre;
  const oc = new OfflineAudioContext(2, Math.max(1, Math.round((b - a0) * AUDIO_RATE)), AUDIO_RATE), noise = noiseFinder(j.find);
  for (const c of j.clips) {
    if (c.kind !== 'audio' || j.off.has(c.track) || endOf(c) <= a0 || c.start >= b) continue;
    const m = j.find(c.media), sink: SoundSink | null = m ? sounds(m) : null; if (!sink) continue;
    await readyFor(oc, c, j.find);
    const x = Math.max(c.start, a0), y = Math.min(endOf(c), b), out = clipOutput(oc, c, x, y, x - a0, 1, oc.destination, noise);
    for await (const { buffer, timestamp } of sink.buffers(Math.max(0, srcAt(c, x) - 0.05), srcAt(c, y))) playPiece(oc, c, buffer, timestamp, x, y, x - a0, out);
  }
  const all = await oc.startRendering(), skip = Math.round(pre * AUDIO_RATE);
  if (!skip) return all;
  const cut = new AudioBuffer({ numberOfChannels: 2, length: Math.max(1, all.length - skip), sampleRate: AUDIO_RATE });
  for (let ch = 0; ch < 2; ch++) cut.copyToChannel(all.getChannelData(ch).subarray(skip), ch);
  return cut;
}

/** Where the file goes: straight to the disk in the desktop app, into memory (then a download) in a browser. */
export async function targetFor(path: string | null) {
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

  const audioCodec = !hasSound ? null : (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: AUDIO_RATE, bitrate: AUDIO_BITRATE }).catch(() => false)) ? 'aac' as const : (await canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: AUDIO_RATE, bitrate: AUDIO_BITRATE }).catch(() => false)) ? 'opus' as const : null;
  const burn = j.captions === 'burn' || j.captions === 'both';

  // Smart rendering: plain cuts of files that already are what the export asks for are copied, not encoded again.
  const vertical = !!(j.vertical && H > W && j.seq.w > j.seq.h);
  const plan = vertical ? 'the vertical copy is cut out of the picture' : await copyPlan({ clips: j.clips, off: j.off, from: j.from, to: j.to, W, H, fps, codecs: p.video, burn, find: j.find }).catch((e) => `the files couldn’t be checked (${(e as Error).message})`);
  if (typeof plan !== 'string') {
    const out = new Output({ format: new Mp4OutputFormat({ fastStart: streaming ? 'reserve' : 'in-memory' }), target });
    const video = new EncodedVideoPacketSource(plan.codec as VideoCodec);
    out.addVideoTrack(video, { frameRate: fps, maximumPacketCount: N + 64 });
    const audio = audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: AUDIO_BITRATE }) : null;
    if (audio) out.addAudioTrack(audio, { maximumPacketCount: Math.ceil(((j.to - j.from) * AUDIO_RATE) / 960) + 64 });
    let frames = 0;
    try {
      await out.start();
      let heard = j.from;
      frames = await copyPictures(plan, fps, async (pk, meta) => {
        while (audio && heard < Math.min(j.to, j.from + pk.timestamp + 2)) { const b = Math.min(j.to, heard + 30); await audio.add(await mixSound(j, heard, b)); heard = b; }
        await video.add(pk, meta);
      }, (n) => rest(n, N, 'frames (copied)'), stopped);
      if (stopped()) throw new Stopped();
      while (audio && heard < j.to) { const b = Math.min(j.to, heard + 30); await audio.add(await mixSound(j, heard, b)); heard = b; }
      video.close(); audio?.close(); await out.finalize();
    } catch (e) { await out.cancel().catch(() => {}); throw e; }
    const blob = await done();
    return { blob, size: blob?.size ?? size(), ms: performance.now() - t0, frames, video: `${{ avc: 'H.264', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9', vp8: 'VP8' }[plan.codec] ?? plan.codec} (copied)`, hardware: false, audio: audioCodec ? audioCodec.toUpperCase() : null, srt, smart: true };
  }

  // Which codec this PC can encode, on the graphics card if it can.
  const bitrate = p.bitrate(W, H, fps);
  let codec: VideoCodec | null = null, hardware = false;
  for (const c of p.video) {
    if (await canEncodeVideo(c, { width: W, height: H, bitrate, hardwareAcceleration: 'prefer-hardware' }).catch(() => false)) { codec = c; hardware = true; break; }
    if (await canEncodeVideo(c, { width: W, height: H, bitrate }).catch(() => false)) { codec = c; break; }
  }
  if (!codec) throw new Error(`This PC can’t encode ${p.video.map((c) => ({ avc: 'H.264', hevc: 'HEVC', av1: 'AV1' })[c]).join(' or ')} at ${W} × ${H}. Try a smaller preset.`);

  // Drawn on the graphics card, handed to the encoder as it is (nothing read back by the processor).
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const comp = new Compositor(canvas, true); comp.resize(W, H);
  // A wide sequence with a vertical copy, to a vertical preset: laid out at its own shape, the 9:16 frame cut out.
  const vert = j.vertical && H > W && j.seq.w > j.seq.h ? j.vertical : null;
  if (vert) comp.setView({ w: j.seq.w, h: j.seq.h, x: 0.5 });
  const L = comp.layoutSize(), LW = Math.round(L.w), LH = Math.round(L.h);
  const feed = new Feed(j.find, L.w, L.h), scene = { clips: j.clips, off: j.off, trackOrder: j.trackOrder, find: j.find };
  const text = new OffscreenCanvas(W, H), tg = text.getContext('2d')!, titles = new OffscreenCanvas(LW, LH), ttg = titles.getContext('2d')!;
  const out = new Output({ format: new Mp4OutputFormat({ fastStart: streaming ? 'reserve' : 'in-memory' }), target });
  // A closed GOP of half the frame rate, as YouTube asks.
  const video = new CanvasSource(canvas, { codec, bitrate, keyFrameInterval: 0.5, latencyMode: 'quality', hardwareAcceleration: hardware ? 'prefer-hardware' : 'no-preference' });
  out.addVideoTrack(video, { frameRate: fps, maximumPacketCount: N + 16 });
  const audio = audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: AUDIO_BITRATE }) : null;
  if (audio) out.addAudioTrack(audio, { maximumPacketCount: Math.ceil(((j.to - j.from) * AUDIO_RATE) / 960) + 64 });
  try {
    await out.start();
    let heard = j.from;
    for (let i = 0; i < N; i++) {
      const t = j.from + i / fps;
      // The sound a little ahead of the pictures, in 30-second pieces.
      while (audio && heard < Math.min(j.to, t + 2)) { const b = Math.min(j.to, heard + 30); await audio.add(await mixSound(j, heard, b)); heard = b; }
      const shown = shownAt(scene, t), pics = [];
      for (const s of shown) pics.push(s.clip.kind === 'title' ? null : await feed.frame(s.clip, s.src, true));
      if (vert) comp.setView({ w: j.seq.w, h: j.seq.h, x: frameX(vert, t) });
      comp.begin();
      shown.forEach((s, k) => {
        if (s.clip.kind === 'title') { ttg.clearRect(0, 0, LW, LH); drawTitle(ttg, s.clip, LW, LH); comp.draw({ src: titles, w: LW, h: LH, clip: s.clip, t, mix: s.mix }); return; }
        const p = pics[k]; if (p) comp.draw({ ...p, clip: s.clip, t, mix: s.mix });
      });
      if (burn) { tg.clearRect(0, 0, W, H); if (drawCaptions(tg, W, H, t, j.clips, j.off).length) comp.overlay(text, W, H); }
      await video.add(i / fps, 1 / fps);
      await rest(i + 1, N, 'frames');
    }
    while (audio && heard < j.to - 1e-6) { const b = Math.min(j.to, heard + 30); await audio.add(await mixSound(j, heard, b)); heard = b; }
    audio?.close(); video.close();
    progress(N, N, 'finishing');
    await out.finalize();
  } catch (e) { await out.cancel().catch(() => {}); throw e; } finally { feed.rest(); }
  const blob = await done();
  return { blob, size: blob?.size ?? size(), ms: performance.now() - t0, frames: N, video: { avc: 'H.264', hevc: 'HEVC', av1: 'AV1' }[codec], hardware, audio: audioCodec ? audioCodec.toUpperCase() : null, srt, smart: plan };
}
