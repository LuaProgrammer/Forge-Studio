// Smart rendering (spec step 9): when the picture of an export is nothing but plain cuts of video files that are already
// what the export asks for, their encoded pictures are copied into the new file as they are: no decoding, no encoding,
// no quality lost, and many times faster. The sound is still mixed (it is quick).
//
// It works for the whole export or not at all: an MP4 track holds one set of encoder settings, so copied pictures can't be
// mixed with newly encoded ones. `copyPlan` says which, and why not (the export window shows it):
//  - only video clips show (no titles, animations, burned-in captions, gaps), one at a time, at 100 % speed, with no
//    Motion, Opacity, effects or transitions;
//  - every file has the same codec, encoder settings (the same decoder description), size and frame rate as the export;
//  - each clip starts on one of its file's key frames (and ends on one, or at the file's end, when the file reorders its
//    pictures), since a picture between key frames can't be shown without the ones before it.
import { EncodedPacketSink, type EncodedPacket, type InputVideoTrack } from 'mediabunny';
import { DEFS } from './clipprops';
import { endOf, type Clip } from './edit';
import { readerOf, type Media } from './media';

export interface CopyPart { clip: Clip; track: InputVideoTrack; from: number; to: number; at: number }
export interface CopyPlan { parts: CopyPart[]; codec: string; config: VideoDecoderConfig }

const plain = (c: Clip) => {
  if ((c.speed ?? 1) !== 1 || c.tin || c.tout || c.fx?.some((e) => e.on) || c.kind !== 'video') return false;
  for (const [n, p] of Object.entries(c.p ?? {})) if (DEFS[n] && n !== 'volume' && n !== 'pan' && (p.k?.length || Math.abs(p.v - DEFS[n].def) > 1e-9)) return false;
  return true;
};
const same = (a?: AllowSharedBufferSource, b?: AllowSharedBufferSource) => {
  if (!a && !b) return true; if (!a || !b) return false;
  const x = new Uint8Array(a instanceof ArrayBuffer ? a : (a as ArrayBufferView).buffer, (a as ArrayBufferView).byteOffset ?? 0, a.byteLength), y = new Uint8Array(b instanceof ArrayBuffer ? b : (b as ArrayBufferView).buffer, (b as ArrayBufferView).byteOffset ?? 0, b.byteLength);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

/** Whether the picture from `from` to `to` can be copied as it is into a W × H file at `fps` with one of `codecs`. */
export async function copyPlan(o: { clips: Clip[]; off: Set<string>; from: number; to: number; W: number; H: number; fps: number; codecs: string[]; burn: boolean; find: (id: string) => Media | undefined }): Promise<CopyPlan | string> {
  const eps = 0.5 / o.fps;
  if (o.burn && o.clips.some((c) => c.kind === 'caption' && !o.off.has(c.track) && endOf(c) > o.from && c.start < o.to)) return 'captions are burned into the picture';
  const shown = o.clips.filter((c) => (c.kind === 'video' || c.kind === 'title') && !o.off.has(c.track) && endOf(c) > o.from + eps && c.start < o.to - eps).sort((a, b) => a.start - b.start);
  if (!shown.length) return 'there is no video in it';
  let t = o.from; const parts: CopyPart[] = []; let codec = '', config: VideoDecoderConfig | null = null;
  for (const c of shown) {
    if (c.start > t + eps) return 'there is a gap with nothing showing';
    if (c.start < t - eps) return 'clips overlap (on different tracks)';
    if (!plain(c)) return c.kind === 'title' ? 'a title is drawn over it' : 'a clip has a change (Motion, Opacity, speed, an effect or a transition)';
    const m = o.find(c.media), r = m && readerOf(m), track = r?.video;
    if (!m || !track) return m?.kind === 'motion' ? 'a MotionForge animation is drawn' : m?.kind === 'image' ? 'a picture is shown' : `${m?.name ?? 'a clip'} can’t be read`;
    const cfg = await track.getDecoderConfig(); if (!cfg || !track.codec) return `${m.name} can’t be read`;
    if (!o.codecs.includes(track.codec)) return `${m.name} is ${track.codec.toUpperCase()}, the export ${o.codecs.map((x) => x.toUpperCase()).join(' or ')}`;
    if (track.displayWidth !== o.W || track.displayHeight !== o.H) return `${m.name} is ${track.displayWidth} × ${track.displayHeight}, the export ${o.W} × ${o.H}`;
    if (m.fps && Math.abs(m.fps - o.fps) > 0.01) return `${m.name} is ${m.fps} fps, the sequence ${o.fps} fps`;
    if (config) { if (track.codec !== codec || cfg.codec !== config.codec || !same(cfg.description, config.description)) return 'the files were made with different encoder settings'; }
    else { codec = track.codec; config = cfg; }
    const a = Math.max(o.from, c.start), b = Math.min(o.to, endOf(c)), s0 = c.in + (a - c.start), s1 = c.in + (b - c.start);
    const sink = new EncodedPacketSink(track), key = await sink.getKeyPacket(s0 + eps / 2, { metadataOnly: true });
    if (!key || Math.abs(key.timestamp - s0) > eps) return `the clip of ${m.name} at ${a.toFixed(2)} s doesn’t start on a key frame`;
    // Pictures shown out of the order they are stored in: the end must be a key frame too (or the file's end).
    if (!(await inOrder(sink, key, s1 + 1))) {
      const end = await track.computeDuration(), k2 = await sink.getKeyPacket(s1 + eps / 2, { metadataOnly: true });
      if (Math.abs(end - s1) > eps && !(k2 && Math.abs(k2.timestamp - s1) <= eps)) return `the clip of ${m.name} ending at ${b.toFixed(2)} s doesn’t end on a key frame`;
    }
    parts.push({ clip: c, track, from: s0, to: s1, at: a - o.from });
    t = b;
  }
  if (t < o.to - eps) return 'there is a gap with nothing showing';
  return { parts, codec, config: config! };
}
async function inOrder(sink: EncodedPacketSink, from: EncodedPacket, until: number) {
  let last = -Infinity;
  for await (const p of sink.packets(from, undefined, { metadataOnly: true })) { if (p.timestamp < last - 1e-9) return false; last = p.timestamp; if (p.timestamp > until) break; }
  return true;
}

/** Copy the plan's pictures: `add` gets each packet with its time in the export (decoder settings with the first). */
export async function copyPictures(plan: CopyPlan, fps: number, add: (p: EncodedPacket, meta?: EncodedVideoChunkMetadata) => Promise<void>, progress: (done: number) => Promise<void> | void, stopped: () => boolean) {
  const eps = 0.5 / fps; let first = true, n = 0;
  for (const part of plan.parts) {
    const sink = new EncodedPacketSink(part.track), key = await sink.getKeyPacket(part.from + eps / 2);
    if (!key) continue;
    for await (const p of sink.packets(key)) {
      if (stopped()) return;
      if (p.timestamp >= part.to - eps) { if (p.type === 'key') break; continue; }   // past the end: stop at the next key frame
      if (p.timestamp < part.from - eps) continue;
      await add(p.clone({ timestamp: Math.round((p.timestamp - part.from + part.at) * 1e6) / 1e6 }), first ? { decoderConfig: plan.config } : undefined);
      first = false;
      if (++n % 30 === 0) await progress(n);
    }
  }
  return n;
}
