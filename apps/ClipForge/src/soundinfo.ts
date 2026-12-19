// What ClipForge knows about a clip's sound once it has listened to it (spec step 8), read once per file in the background
// and kept while the project is open: its waveform (the loudest sample in every 1/200 s, per channel), its loudest sample
// over all (Normalize), and what its background noise sounds like (Noise removal): the average spectrum of its quietest
// moments. One file at a time, so playing and cutting stay quick; the Timeline draws a waveform as soon as it's ready.
import { sounds, type Media } from './media';
import { fft, FRAME, window } from './denoise';

export const PEAKS_PER_SEC = 200;
export interface SoundInfo {
  /** Per channel (one or two), the loudest sample in each 1/PEAKS_PER_SEC s of the source (0…1). */
  peaks: Float32Array[];
  /** The loudest sample anywhere (0…1). */
  max: number;
  /** The noise's magnitude spectrum (FRAME / 2 + 1 bins) at `rate`; null when it never got quiet enough to tell. */
  noise: Float32Array | null;
  rate: number;
  duration: number;
}

const info = new Map<string, SoundInfo>(), waiting = new Map<string, Promise<SoundInfo | null>>(), heard = new Set<() => void>();
let queue: Promise<unknown> = Promise.resolve();
/** Called whenever a file's sound has been listened to (the Timeline redraws its waveforms). */
export function onSoundInfo(f: () => void) { heard.add(f); return () => heard.delete(f); }
export const soundInfo = (m: Media | undefined) => (m ? info.get(key(m)) ?? null : null);
const key = (m: Media) => `${m.id}|${m.path ?? ''}|${m.size}|${m.modified ?? ''}`;
/** Forget what was read (the file changed). */
export function forgetSound(m: Media) { for (const k of [...info.keys()]) if (k.startsWith(`${m.id}|`)) info.delete(k); }

/** Listen to a file's sound (once; after that, at once). Null: it has none, or it can't be read. */
export function analyze(m: Media): Promise<SoundInfo | null> {
  const k = key(m), have = info.get(k); if (have) return Promise.resolve(have);
  let p = waiting.get(k);
  if (!p) {
    p = (queue = queue.then(() => read(m)).catch(() => null)) as Promise<SoundInfo | null>;
    waiting.set(k, p);
    void p.then((r) => { waiting.delete(k); if (r) { info.set(k, r); for (const f of heard) f(); } });
  }
  return p;
}

/** The quietest moments' spectra are kept (the loudest of them goes when a quieter one comes): their average is the noise. */
const KEEP = 48;
async function read(m: Media): Promise<SoundInfo | null> {
  const sink = sounds(m); if (!sink || !m.ready || m.offline) return null;
  let peaks: number[][] = [], max = 0, rate = 0, done = 0, carry: Float32Array = new Float32Array(0);
  const quiet: { rms: number; mag: Float32Array }[] = [];
  const re = new Float32Array(FRAME), im = new Float32Array(FRAME), win = window();
  let breath = performance.now();
  for await (const { buffer, timestamp } of sink.buffers()) {
    rate ||= buffer.sampleRate;
    const ch = Math.min(2, buffer.numberOfChannels), per = buffer.sampleRate / PEAKS_PER_SEC;
    if (!peaks.length) peaks = Array.from({ length: ch }, () => []);
    const first = Math.max(0, Math.floor(timestamp * PEAKS_PER_SEC));
    for (let c = 0; c < ch; c++) {
      const d = buffer.getChannelData(c), out = peaks[Math.min(c, peaks.length - 1)];
      for (let i = 0; i < d.length; i++) {
        const v = Math.abs(d[i]), slot = first + Math.floor(i / per);
        if (v > (out[slot] ?? 0)) out[slot] = v;
        if (v > max) max = v;
      }
    }
    // The spectrum of each quiet 1024-sample stretch (mono): only those quieter than what is kept are measured.
    const mono = new Float32Array(carry.length + buffer.length); mono.set(carry);
    for (let c = 0; c < ch; c++) { const d = buffer.getChannelData(c); for (let i = 0; i < d.length; i++) mono[carry.length + i] += d[i] / ch; }
    let at = 0;
    for (; at + FRAME <= mono.length; at += FRAME) {
      let e = 0; for (let i = 0; i < FRAME; i++) e += mono[at + i] * mono[at + i];
      const rms = Math.sqrt(e / FRAME);
      if (rms < 1e-5) continue;                                      // digital silence says nothing about the noise
      if (quiet.length >= KEEP && rms >= quiet[0].rms) continue;
      for (let i = 0; i < FRAME; i++) { re[i] = mono[at + i] * win[i]; im[i] = 0; }
      fft(re, im);
      const mag = new Float32Array(FRAME / 2 + 1); for (let k = 0; k <= FRAME / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
      quiet.push({ rms, mag }); quiet.sort((a, b) => b.rms - a.rms); if (quiet.length > KEEP) quiet.shift();
    }
    carry = mono.slice(at);
    done = timestamp + buffer.duration;
    if (performance.now() - breath > 30) { await new Promise((r) => setTimeout(r, 0)); breath = performance.now(); }
  }
  if (!rate) return null;
  let noise: Float32Array | null = null;
  if (quiet.length >= 4) { noise = new Float32Array(FRAME / 2 + 1); for (const q of quiet) for (let k = 0; k < noise.length; k++) noise[k] += q.mag[k] / quiet.length; }
  return { peaks: peaks.map((p) => Float32Array.from(p, (v) => v ?? 0)), max, noise, rate, duration: done };
}

/** The loudest sample of a stretch of the source (seconds), from the waveform. */
export function peakIn(s: SoundInfo, from: number, to: number) {
  return Math.max(...s.peaks.map((p) => peakSpan(p, from * PEAKS_PER_SEC, to * PEAKS_PER_SEC)));
}

/** A clip's noise for noise removal, found through `find` (null until its file has been listened to). */
export const noiseFinder = (find: (id: string) => Media | undefined) => (c: { media: string }) => { const i = soundInfo(find(c.media)); return i?.noise ? { noise: i.noise, rate: i.rate } : null; };
/** Everything a clip with noise removal needs before it plays: its file listened to, the worklet loaded. */
export async function readyFor(ctx: BaseAudioContext, c: { media: string; fx?: { on: boolean; kind: string }[] }, find: (id: string) => Media | undefined) {
  if (!c.fx?.some((e) => e.on && e.kind === 'denoise')) return;
  const m = find(c.media); await Promise.all([m ? analyze(m) : null, import('./audio').then((a) => a.soundFxReady(ctx))]);
}

/* The waveform at a glance: the peaks again, every 4 of them as one, and again, so a pixel that covers minutes of sound
   costs a handful of reads, not thousands. */
const pyramids = new WeakMap<Float32Array, Float32Array[]>();
function pyramid(p: Float32Array) {
  let ls = pyramids.get(p);
  if (!ls) {
    ls = [p];
    while (ls[ls.length - 1].length > 64) { const a = ls[ls.length - 1], b = new Float32Array(Math.ceil(a.length / 4)); for (let i = 0; i < a.length; i++) { const j = i >> 2; if (a[i] > b[j]) b[j] = a[i]; } ls.push(b); }
    pyramids.set(p, ls);
  }
  return ls;
}
/** The loudest of channel `p`'s peaks from index `a` to `b` (PEAKS_PER_SEC a second), quickly at any zoom. */
export function peakSpan(p: Float32Array, a: number, b: number) {
  const ls = pyramid(p); let L = 0, s = Math.max(0, Math.floor(a)), e = Math.min(p.length, Math.ceil(b));
  while (L + 1 < ls.length && (e - s) >> 2 >= 8) { L++; s >>= 2; e = Math.ceil(e / 4); }
  const arr = ls[L]; let m = 0; for (let i = s; i < Math.min(arr.length, e); i++) if (arr[i] > m) m = arr[i];
  return m;
}

/** How tall a waveform is drawn for a peak (0…1): by its loudness in dB from −54 to 0, so quiet speech still shows in a low lane. */
export const waveHeight = (pk: number) => (pk > 0 ? Math.max(0, Math.min(1, (20 * Math.log10(pk) + 54) / 54)) : 0);
