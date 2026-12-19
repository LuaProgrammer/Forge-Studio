// Noise removal without a sound card: at 0 it gives back exactly what went in, FRAME samples later; with noise measured,
// the noise goes down a lot and a tone louder than it stays.
import { describe, expect, it } from 'vitest';
import { Denoiser, fft, FRAME, remap, window } from '../src/denoise';

const noiseOf = (x: Float32Array) => { // the average spectrum of the stretches, as soundinfo.ts measures it
  const out = new Float32Array(FRAME / 2 + 1), re = new Float32Array(FRAME), im = new Float32Array(FRAME), w = window(); let n = 0;
  for (let at = 0; at + FRAME <= x.length; at += FRAME, n++) { for (let i = 0; i < FRAME; i++) { re[i] = x[at + i] * w[i]; im[i] = 0; } fft(re, im); for (let k = 0; k < out.length; k++) out[k] += Math.hypot(re[k], im[k]); }
  return out.map((v) => v / n);
};
let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
const rms = (x: Float32Array, a: number, b: number) => Math.sqrt(x.slice(a, b).reduce((s, v) => s + v * v, 0) / (b - a));

describe('noise removal', () => {
  it('at 0 it changes nothing and holds the sound back exactly FRAME samples', () => {
    const d = new Denoiser(new Float32Array(FRAME / 2 + 1), 0), x = Float32Array.from({ length: 8000 }, (_, i) => Math.sin(i / 7) * 0.5 + rnd() * 0.1);
    const y = x.map((v) => d.push(v));
    for (let i = FRAME + 10; i < 8000; i += 37) expect(y[i]).toBeCloseTo(x[i - FRAME], 4);
  });
  it('turns the noise down and keeps a tone', () => {
    const rate = 48000, noise = Float32Array.from({ length: rate }, () => rnd() * 0.05), prof = noiseOf(noise);
    const d = new Denoiser(prof, 0.8), n2 = Float32Array.from({ length: rate }, () => rnd() * 0.05);
    const quiet = n2.map((v) => d.push(v));
    expect(rms(quiet, 8000, rate)).toBeLessThan(rms(n2, 8000, rate) / 8);
    const d2 = new Denoiser(prof, 0.8), tone = Float32Array.from({ length: rate }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / rate) * 0.4 + rnd() * 0.05);
    const kept = tone.map((v) => d2.push(v));
    expect(rms(kept, 8000, rate)).toBeGreaterThan(0.25);
  });
  it('reads a spectrum again at another rate by frequency', () => {
    const n = Float32Array.from({ length: FRAME / 2 + 1 }, (_, k) => k);
    expect(remap(n, 44100, 48000)[100]).toBeCloseTo((100 * 48000) / 44100, 3);
  });
});
