// Sound layers: a sound file on the timeline, for sound effects that go with an animation (a subscribe button's pop and
// click). Its bar shows the waveform; drag it to move the sound in time, trim its ends like any layer's. Volume and Pan
// take keyframes. It plays with the preview (and its clock moves the playhead while it plays, so pictures stay in step
// with what is heard) and goes into video exports that can carry sound (MP4, MOV, MKV, WebM).
//
// Where the sound is: its first sample is at `L.shift` seconds on the timeline (0 when unset). Moving the bar moves
// `L.shift` with it (anim/timing.ts); trimming the start leaves it, so the sound then starts further in. It is heard from
// `lifeIn` to `lifeOut`, never past its own end.
import { evalLayer } from '@forge/motion/core/model/interp';
import { Assets, P } from '@forge/motion/core/model/project';
import { effVisible } from '@forge/motion/core/groups';
import { clamp, uid } from '@forge/motion/core/util';
import { lifeIn, lifeOut } from '../anim/timing';

export const SOUND_EXT = ['wav', 'mp3', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac'];
export const isSoundFile = (f: { name: string; type?: string }) => (f.type || '').startsWith('audio/') || new RegExp(`\\.(${SOUND_EXT.join('|')})$`, 'i').test(f.name);
/** How many waveform peaks are kept per second of sound. */
export const PEAKS_PER_SEC = 200;

let ctx: AudioContext | null = null;
/** The one sound output. */
export const ears = () => (ctx ??= new AudioContext({ latencyHint: 'interactive' }));

/** The loudest sample in each 1/PEAKS_PER_SEC s, all channels together (0…1), for drawing the waveform. */
function peaksOf(b: AudioBuffer) {
  const n = Math.max(1, Math.ceil(b.duration * PEAKS_PER_SEC)), out = new Float32Array(n), per = b.length / n;
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) { let m = out[i]; const e = Math.min(d.length, Math.floor((i + 1) * per)); for (let j = Math.floor(i * per); j < e; j++) { const v = Math.abs(d[j]); if (v > m) m = v; } out[i] = m; }
  }
  return out;
}
/** A sound file kept in the project (saved inside it, like pictures). Kept even if it can't be decoded, so saving doesn't lose it. */
export async function addSoundAsset(name: string, data: string, id = uid('s')) {
  Assets[id] = { kind: 'sound', name, data, buffer: null, dur: 0, peaks: null, img: null, w: 0, h: 0 };
  const ab = await (await fetch(data)).arrayBuffer();
  const buffer = await ears().decodeAudioData(ab);
  const peaks = peaksOf(buffer);
  Object.assign(Assets[id], { buffer, dur: buffer.duration, peaks, peakMax: Math.max(1e-4, ...peaks.subarray(0, 200000)) });
  return id;
}
export const soundAsset = (L) => (L?.type === 'sound' ? Assets[L.asset] ?? null : null);
/** Where a sound layer's first sample is, and the part of the timeline it is heard on. */
export function soundSpan(L) {
  const a = soundAsset(L), zero = L.shift || 0;
  return { zero, from: Math.max(lifeIn(L), zero), to: Math.min(lifeOut(L), zero + (a?.dur ?? 0)) };
}
/** The sound layers heard (not hidden, nor inside a hidden group). */
const heard = () => P.layers.filter((L) => L.type === 'sound' && effVisible(L) && soundAsset(L)?.buffer);
export const hasSound = () => P.layers.some((L) => L.type === 'sound' && soundAsset(L)?.buffer);

/** One sound layer from `t0` on: its source, then its Volume and Pan following their keyframes, frame by frame. */
function wire(c: BaseAudioContext, L, when: number, t0: number, rate: number) {
  const a = soundAsset(L), { zero, to } = soundSpan(L), dur = to - t0;
  if (!a?.buffer || dur <= 1e-4) return null;
  const src = c.createBufferSource(); src.buffer = a.buffer; src.playbackRate.value = rate;
  const gain = c.createGain(), pan = c.createStereoPanner();
  const vol = (t: number) => { const ev = evalLayer(L, t); return [Math.max(0, ev.volume / 100), clamp(ev.pan / 100, -1, 1)]; };
  const keyed = !!(L.props.volume?.k?.length || L.props.pan?.k?.length);
  const [v0, p0] = vol(t0); gain.gain.setValueAtTime(v0, when); pan.pan.setValueAtTime(p0, when);
  if (keyed) {
    const step = 1 / P.fps;
    for (let t = t0 + step; t < to + step; t += step) { const [v, p] = vol(Math.min(t, to)); const at = when + (Math.min(t, to) - t0) / rate; gain.gain.linearRampToValueAtTime(v, at); pan.pan.linearRampToValueAtTime(p, at); }
  }
  src.connect(gain).connect(pan).connect(c.destination);
  src.start(when, t0 - zero, dur);
  return src;
}

/** The preview's sound. While it plays, `clock()` is the time being heard: the playhead follows it. */
export const Sounds = {
  nodes: [] as AudioBufferSourceNode[],
  clock: null as null | (() => number),
  /** Play every heard sound from `t` at `speed` (× faster or slower, the pitch with it). Nothing to hear: no clock. */
  start(t: number, speed = 1) {
    this.stop();
    const list = heard().filter((L) => soundSpan(L).to > t + 1e-4);
    if (!list.length || speed <= 0) return;
    const c = ears(); void c.resume();
    // A little room to start every sound together; the sound card's own delay is taken off the clock, so what shows is what is heard.
    const c0 = c.currentTime + 0.05, late = (c.outputLatency || c.baseLatency || 0);
    for (const L of list) { const { from } = soundSpan(L), at = Math.max(t, from), n = wire(c, L, c0 + (at - t) / speed, at, speed); if (n) this.nodes.push(n); }
    this.clock = () => t + Math.max(0, c.currentTime - c0 - late) * speed;
  },
  stop() {
    for (const n of this.nodes) { try { n.stop(); n.disconnect(); } catch { /* already over */ } }
    this.nodes = []; this.clock = null;
  },
};

/** Every heard sound from `from` to `to` (seconds), mixed into one stereo buffer for an export. Null: nothing to hear. */
export async function mixSounds(from: number, to: number, rate = 48000): Promise<AudioBuffer | null> {
  const list = heard().filter((L) => { const s = soundSpan(L); return s.to > from && s.from < to; });
  if (!list.length || to <= from) return null;
  const oc = new OfflineAudioContext(2, Math.max(1, Math.ceil((to - from) * rate)), rate);
  for (const L of list) { const at = Math.max(from, soundSpan(L).from); wire(oc, L, at - from, at, 1); }
  return oc.startRendering();
}
