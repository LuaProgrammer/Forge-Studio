// Noise removal (spec step 8): spectral gating, the way most editors' "reduce noise" works. The sound is cut into short
// overlapping stretches (1024 samples, a new one every 256), each turned into its frequencies; a frequency that is hardly
// louder than the file's own noise there (soundinfo.ts measured it in its quietest moments) is turned down, smoothly over
// time so it doesn't warble, and the stretches are put back together. The same code runs while playing (an AudioWorklet,
// denoise-worklet.ts) and in exports (an OfflineAudioContext with the same worklet), so both sound the same.
// It holds the sound back FRAME samples: what plays through it starts that much earlier (audio.ts `lead`).
export const FRAME = 1024, HOP = 256;

/** The window both measuring (soundinfo.ts) and cleaning use: √Hann, so their spectra match. */
export const window = (n = FRAME) => Float32Array.from(hann(n), Math.sqrt);
export function hann(n: number) { const w = new Float32Array(n); for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); return w; }
/** In-place radix-2 FFT (n a power of two). */
export function fft(re: Float32Array, im: Float32Array, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = ((inverse ? 2 : -2) * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < len / 2; j++) {
        const ur = re[i + j], ui = im[i + j], k = i + j + len / 2, vr = re[k] * cr - im[k] * ci, vi = re[k] * ci + im[k] * cr;
        re[i + j] = ur + vr; im[i + j] = ui + vi; re[k] = ur - vr; im[k] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/** The noise spectrum measured at `from` Hz sample rate, read again for `to` (each bin by its frequency). */
export function remap(noise: Float32Array, from: number, to: number) {
  if (from === to) return noise;
  const out = new Float32Array(noise.length), last = noise.length - 1;
  for (let k = 0; k < out.length; k++) { const x = (k * to) / from; const i = Math.min(last, Math.floor(x)), f = Math.min(1, x - i); out[k] = noise[i] * (1 - f) + noise[Math.min(last, i + 1)] * f; }
  return out;
}

/** One channel's noise removal, a sample at a time. `amount` 0…1: how far noise is turned down (0: untouched, 1: about 30 dB). */
export class Denoiser {
  private inRing = new Float32Array(FRAME); private inAt = 0; private count = 0;
  private acc = new Float32Array(FRAME); private out: number[] = [];
  private re = new Float32Array(FRAME); private im = new Float32Array(FRAME);
  private gains = new Float32Array(FRAME / 2 + 1).fill(1);
  private win = window();
  constructor(private noise: Float32Array, public amount: number) { for (let i = 0; i < HOP; i++) this.out.push(0); }
  /** Takes `x`, gives back the sample from FRAME samples ago (cleaned). */
  push(x: number): number {
    this.inRing[this.inAt] = x; this.inAt = (this.inAt + 1) % FRAME;
    if (++this.count % HOP === 0) this.frame();
    return this.out.shift() ?? 0;
  }
  private frame() {
    const { re, im, win, gains } = this, n = FRAME, half = n / 2;
    for (let i = 0; i < n; i++) { re[i] = this.inRing[(this.inAt + i) % n] * win[i]; im[i] = 0; }
    fft(re, im);
    // A soft gate per frequency: below `lo` times the noise there it is noise (turned down to `floor`), above `hi` it is
    // the sound (kept), smoothly between.
    const a = Math.max(0, Math.min(1, this.amount)), lo = 1 + 1.4 * a, hi = lo * 2.2, floor = Math.pow(10, (-30 * a) / 20);
    for (let k = 0; k <= half; k++) {
      const m = Math.hypot(re[k], im[k]), nz = this.noise[k] ?? 0, r = nz > 0 ? m / nz : 1e9;
      let g = Math.max(0, Math.min(1, (r - lo) / (hi - lo))); g = g * g * (3 - 2 * g);
      g = floor + (1 - floor) * g;
      // Opens quickly, closes a little more slowly (no warbling "musical noise").
      g = g > gains[k] ? 0.7 * g + 0.3 * gains[k] : 0.55 * g + 0.45 * gains[k];
      gains[k] = g;
    }
    for (let k = 0; k <= half; k++) {
      const g = a <= 0 ? 1 : (gains[Math.max(0, k - 1)] + 2 * gains[k] + gains[Math.min(half, k + 1)]) / 4;
      re[k] *= g; im[k] *= g; if (k > 0 && k < half) { re[n - k] = re[k]; im[n - k] = -im[k]; }
    }
    fft(re, im, true);
    // Overlap-add (√Hann in and out, a quarter apart, add up to 2: halved).
    const acc = this.acc;
    for (let i = 0; i < n; i++) acc[i] += (re[i] * win[i]) / 2;
    for (let i = 0; i < HOP; i++) this.out.push(acc[i]);
    acc.copyWithin(0, HOP); acc.fill(0, n - HOP);
  }
}
