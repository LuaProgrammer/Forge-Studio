// A clip's sound on its way out: its noise removal and EQ (step 8), its Volume and Pan (keyframes followed), its fades, at
// its speed. Program (on the sound card) and export (mixing offline) both play clips through this, so they sound the same.
import { animated, fxVal, val, type Effect } from './clipprops';
import { FRAME } from './denoise';
import { endOf, sp, srcAt, type Clip } from './edit';
import workletUrl from './denoise-worklet.ts?worker&url';

/** A clip's noise, as soundinfo.ts measured it (null: not known, so no noise removal). */
export type NoiseOf = (c: Clip) => { noise: Float32Array; rate: number } | null;
const loaded = new WeakMap<BaseAudioContext, Promise<boolean>>();
/** Noise removal's worklet, added to a context once (before any clip that needs it plays there). */
export function soundFxReady(ctx: BaseAudioContext): Promise<boolean> {
  let p = loaded.get(ctx);
  if (!p) { p = ctx.audioWorklet.addModule(workletUrl).then(() => { ready.add(ctx); return true; }, (e) => { console.warn('noise removal could not start', e); return false; }); loaded.set(ctx, p); }
  return p;
}
const ready = new WeakSet<BaseAudioContext>();
const on = (c: Clip, kind: string) => c.fx?.find((e) => e.on && e.kind === kind) ?? null;
/** Whether a clip's sound goes through effects that need ready worklets (await soundFxReady first). */
export const needsWorklet = (c: Clip) => !!on(c, 'denoise');

/** How loud a clip is at `t` (volume × fades), and where (pan, −1…1). */
export function levelAt(c: Clip, t: number): [number, number] {
  let g = Math.max(0, val(c, 'volume', t) / 100);
  const into = t - c.start, left = endOf(c) - t;
  if (c.fadeIn && into < c.fadeIn) g *= Math.max(0, into / c.fadeIn);
  if (c.fadeOut && left < c.fadeOut) g *= Math.max(0, left / c.fadeOut);
  return [g, Math.max(-1, Math.min(1, val(c, 'pan', t) / 100))];
}
/** The nodes a clip's sound goes through, set for the stretch `from`…`to` of the sequence that starts sounding at `when`
 *  (seconds on the context's clock), played `rate` times as fast (the preview's J / L). Connect sources to the result. */
export function clipOutput(ctx: BaseAudioContext, c: Clip, from: number, to: number, when: number, rate = 1, dest: AudioNode = ctx.destination, noiseOf: NoiseOf = () => null): AudioNode & { lead?: number } {
  const gain = ctx.createGain(), pan = ctx.createStereoPanner();
  gain.connect(pan).connect(dest);
  const steps: ((t: number, w: number, first: boolean) => void)[] = [];
  const [g0, p0] = levelAt(c, from); gain.gain.setValueAtTime(g0, when); pan.pan.setValueAtTime(p0, when);
  let anim = animated(c.p?.volume) || animated(c.p?.pan) || !!c.fadeIn || !!c.fadeOut;
  steps.push((t, w) => { const [g, p] = levelAt(c, t); gain.gain.linearRampToValueAtTime(g, w); pan.pan.linearRampToValueAtTime(p, w); });
  // EQ: low cut, bass, middle, treble (filters only for what is turned on).
  let head: AudioNode = gain;
  const eq = on(c, 'eq');
  if (eq) {
    const chain: AudioNode[] = [], set = (p: AudioParam, name: string, f: (v: number) => number = (v) => v) => {
      p.setValueAtTime(f(fxVal(c, eq, name, from)), when);
      if (animated(eq.p[name])) { anim = true; steps.push((t, w) => p.linearRampToValueAtTime(f(fxVal(c, eq, name, t)), w)); }
    };
    if (fxVal(c, eq, 'lowCut', from) > 0 || animated(eq.p.lowCut)) { const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.Q.value = 0.707; set(f.frequency, 'lowCut', (v) => Math.max(1, v)); chain.push(f); }
    for (const [name, type, hz] of [['bass', 'lowshelf', 120], ['mid', 'peaking', 1000], ['treble', 'highshelf', 8000]] as const) {
      if (!(Math.abs(fxVal(c, eq, name, from)) > 0.01 || animated(eq.p[name]))) continue;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = hz; if (type === 'peaking') f.Q.value = 0.8; set(f.gain, name); chain.push(f);
    }
    for (let i = chain.length - 1; i >= 0; i--) { chain[i].connect(head); head = chain[i]; }
  }
  // Noise removal: first, so EQ works on the cleaned sound. It holds the sound back FRAME samples: sources start that much earlier.
  const dn = on(c, 'denoise'), nz = dn ? noiseOf(c) : null;
  let lead = 0;
  if (dn && nz && ready.has(ctx)) {
    const w = new AudioWorkletNode(ctx, 'cf-denoise', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], processorOptions: { noise: nz.noise, rate: nz.rate, amount: fxVal(c, dn as Effect, 'amount', from) / 100 } });
    w.connect(head); head = w; lead = FRAME / ctx.sampleRate;
  }
  if (anim) {
    const step = 1 / 50;
    for (let t = from + step; t < to + step; t += step) { const at = Math.min(t, to), w = when + (at - from) / rate; for (const f of steps) f(at, w, false); }
  }
  return Object.assign(head, { lead });
}
/** Play `buffer` (which begins at `timestamp` in the clip's source) for the part of the clip between `a` and `b` on the
 *  sequence, into `out`, with `a` sounding at `when`. Speed changes pitch too (as Premiere does without Maintain Pitch). */
export function playPiece(ctx: BaseAudioContext, c: Clip, buffer: AudioBuffer, timestamp: number, a: number, b: number, when: number, out: AudioNode, rate = 1): AudioBufferSourceNode | null {
  const s = sp(c), srcA = srcAt(c, a), srcB = srcAt(c, b);
  let off = Math.max(0, srcA - timestamp);
  const len = Math.min(buffer.duration, srcB - timestamp) - off;   // seconds of source
  if (len <= 1e-4) return null;
  let at = when - ((out as { lead?: number }).lead ?? 0) + (timestamp + off - srcA) / s / rate;
  if ('currentTime' in ctx && at < ctx.currentTime) { const late = (ctx.currentTime - at) * s * rate; off += late; at = ctx.currentTime; if (len - late <= 1e-4) return null; }
  const n = ctx.createBufferSource(); n.buffer = buffer; n.playbackRate.value = s * rate; n.connect(out);
  n.start(Math.max(0, at), off, Math.max(0, Math.min(len, buffer.duration - off)));
  return n;
}

/* ───── the mix: everything played on the sound card goes through one bus, which the Audio meters read ───── */
interface Bus { node: GainNode; ears: AnalyserNode[]; buf: Float32Array<ArrayBuffer> }
const buses = new WeakMap<BaseAudioContext, Bus>();
/** Where Source and Program send their sound (on to the speakers, past the meters). */
export function busOf(ctx: AudioContext): AudioNode { return bus(ctx).node; }
function bus(ctx: AudioContext): Bus {
  let b = buses.get(ctx);
  if (!b) {
    const node = ctx.createGain(), split = ctx.createChannelSplitter(2);
    node.channelCount = 2; node.channelCountMode = 'explicit';
    node.connect(ctx.destination); node.connect(split);
    const ears = [0, 1].map((i) => { const a = ctx.createAnalyser(); a.fftSize = 2048; split.connect(a, i); return a; });
    b = { node, ears, buf: new Float32Array(2048) }; buses.set(ctx, b);
  }
  return b;
}
/** The loudest sample of the last 2048 on each side (0…1, over 1 clips), for the meters. */
export function levelsNow(ctx: AudioContext | null): [number, number] {
  const b = ctx && buses.get(ctx); if (!b) return [0, 0];
  return b.ears.map((a) => { a.getFloatTimeDomainData(b.buf); let m = 0; for (const v of b.buf) { const x = Math.abs(v); if (x > m) m = x; } return m; }) as [number, number];
}
