// A clip's sound on its way out: its Volume and Pan (keyframes followed), its fades, at its speed. Program (on the sound
// card) and export (mixing offline) both play clips through this.
import { animated, val } from './clipprops';
import { endOf, sp, srcAt, type Clip } from './edit';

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
export function clipOutput(ctx: BaseAudioContext, c: Clip, from: number, to: number, when: number, rate = 1): AudioNode {
  const gain = ctx.createGain(), pan = ctx.createStereoPanner();
  gain.connect(pan).connect(ctx.destination);
  const [g0, p0] = levelAt(c, from); gain.gain.setValueAtTime(g0, when); pan.pan.setValueAtTime(p0, when);
  if (animated(c.p?.volume) || animated(c.p?.pan) || c.fadeIn || c.fadeOut) {
    const step = 1 / 50;
    for (let t = from + step; t < to + step; t += step) { const at = Math.min(t, to), [g, p] = levelAt(c, at), w = when + (at - from) / rate; gain.gain.linearRampToValueAtTime(g, w); pan.pan.linearRampToValueAtTime(p, w); }
  }
  return gain;
}
/** Play `buffer` (which begins at `timestamp` in the clip's source) for the part of the clip between `a` and `b` on the
 *  sequence, into `out`, with `a` sounding at `when`. Speed changes pitch too (as Premiere does without Maintain Pitch). */
export function playPiece(ctx: BaseAudioContext, c: Clip, buffer: AudioBuffer, timestamp: number, a: number, b: number, when: number, out: AudioNode, rate = 1): AudioBufferSourceNode | null {
  const s = sp(c), srcA = srcAt(c, a), srcB = srcAt(c, b);
  let off = Math.max(0, srcA - timestamp);
  const len = Math.min(buffer.duration, srcB - timestamp) - off;   // seconds of source
  if (len <= 1e-4) return null;
  let at = when + (timestamp + off - srcA) / s / rate;
  if ('currentTime' in ctx && at < ctx.currentTime) { const late = (ctx.currentTime - at) * s * rate; off += late; at = ctx.currentTime; if (len - late <= 1e-4) return null; }
  const n = ctx.createBufferSource(); n.buffer = buffer; n.playbackRate.value = s * rate; n.connect(out);
  n.start(Math.max(0, at), off, Math.max(0, Math.min(len, buffer.duration - off)));
  return n;
}
