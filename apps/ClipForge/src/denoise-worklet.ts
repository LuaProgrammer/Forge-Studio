// The noise removal while sound plays (and in exports' offline mix): denoise.ts's Denoiser per channel, on the audio thread.
import { Denoiser, remap } from './denoise';

declare class AudioWorkletProcessor { constructor(options?: unknown); }
declare function registerProcessor(name: string, p: unknown): void;
declare const sampleRate: number;
interface Options { processorOptions: { noise: Float32Array; rate: number; amount: number } }

class CleanUp extends AudioWorkletProcessor {
  private ds: Denoiser[] = []; private noise: Float32Array; private amount: number; private quiet = 0;
  constructor(o: Options) { super(); this.noise = remap(o.processorOptions.noise, o.processorOptions.rate, sampleRate); this.amount = o.processorOptions.amount; }
  process(inputs: Float32Array[][], outputs: Float32Array[][]) {
    const inp = inputs[0], out = outputs[0];
    // Nothing coming in any more: give out what is still held back, then stop (the node goes away).
    if (!inp.length) { this.quiet += 128; if (this.quiet > 4096) return false; } else this.quiet = 0;
    for (let c = 0; c < out.length; c++) {
      const d = (this.ds[c] ??= new Denoiser(this.noise, this.amount)), x = inp[Math.min(c, inp.length - 1)], y = out[c];
      for (let i = 0; i < y.length; i++) y[i] = d.push(x ? x[i] : 0);
    }
    return true;
  }
}
registerProcessor('cf-denoise', CleanUp);
