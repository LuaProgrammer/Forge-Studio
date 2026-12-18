// Speech to text for captions (the user's choice, Dec 18: Whisper on the PC). The sound of the chosen clips is mixed down
// to what Whisper hears (16 kHz, mono), Whisper runs in a worker (speech-worker.ts), and what it says comes back as
// captions with their times, split so each stays short enough to read.
import { captionsAt, newCaption } from './captions';
import { cut, endOf, type Clip } from './edit';
import { sounds, type Media } from './media';

export const SPEECH_MODELS = [
  { id: 'onnx-community/whisper-base', name: 'Base: quick, about 150 MB' },
  { id: 'onnx-community/whisper-small', name: 'Small: more accurate, about 500 MB' },
  { id: 'onnx-community/whisper-large-v3-turbo', name: 'Large (turbo): the most accurate, about 1.6 GB, needs a good graphics card' },
];
export const LANGUAGES: [string, string][] = [['', 'Find out by itself'], ['english', 'English'], ['dutch', 'Dutch'], ['german', 'German'], ['french', 'French'], ['spanish', 'Spanish'], ['portuguese', 'Portuguese'], ['italian', 'Italian'], ['polish', 'Polish'], ['russian', 'Russian'], ['turkish', 'Turkish'], ['japanese', 'Japanese'], ['korean', 'Korean'], ['chinese', 'Chinese']];
export const RATE = 16000;

/** What the audio clips say between `from` and `to` on the sequence, mixed to 16 kHz mono (muted tracks left out). */
export async function soundFor(clips: Clip[], from: number, to: number, find: (id: string) => Media | undefined): Promise<Float32Array> {
  const oc = new OfflineAudioContext(1, Math.max(1, Math.ceil((to - from) * RATE)), RATE);
  for (const c of clips) {
    if (c.kind !== 'audio' || cut.off.has(c.track) || endOf(c) <= from || c.start >= to) continue;
    const m = find(c.media), sink = m && sounds(m); if (!sink) continue;
    const a = Math.max(c.start, from), b = Math.min(endOf(c), to), src0 = c.in + (a - c.start);
    for await (const { buffer, timestamp } of sink.buffers(src0, c.in + (b - c.start))) {
      const off = Math.max(0, src0 - timestamp), at = c.start + (timestamp + off - c.in) - from, len = Math.min(buffer.duration - off, c.in + (b - c.start) - (timestamp + off));
      if (len <= 0) continue;
      const n = oc.createBufferSource(); n.buffer = buffer; n.connect(oc.destination); n.start(Math.max(0, at), off, len);
    }
  }
  return (await oc.startRendering()).getChannelData(0);
}

export interface Said { timestamp: [number, number | null]; text: string }
export interface Hearing { kind: 'load' | 'listen' | 'done' | 'error'; p?: { status: string; file?: string; progress?: number; loaded?: number; total?: number }; device?: string; chunks?: Said[]; message?: string }
let worker: Worker | null = null, asked = 0;
/** Whisper on the sound. Tests (and nothing else) can stand in for it with `window.__speechFake`. */
export function transcribe(audio: Float32Array, model: string, language: string, on: (h: Hearing) => void): { done: Promise<Said[]>; stop: () => void } {
  const fake = (window as unknown as { __speechFake?: (a: Float32Array) => Promise<Said[]> }).__speechFake;
  if (fake) return { done: fake(audio), stop: () => {} };
  worker ??= new Worker(new URL('./speech-worker.ts', import.meta.url), { type: 'module' });
  const id = ++asked, w = worker;
  let stop = () => {};
  const done = new Promise<Said[]>((ok, no) => {
    const hear = (e: MessageEvent<Hearing & { id: number }>) => {
      if (e.data.id !== id) return;
      on(e.data);
      if (e.data.kind === 'done') { w.removeEventListener('message', hear); ok(e.data.chunks ?? []); }
      if (e.data.kind === 'error') { w.removeEventListener('message', hear); no(new Error(e.data.message)); }
    };
    w.addEventListener('message', hear);
    stop = () => { w.removeEventListener('message', hear); w.terminate(); worker = null; no(new Error('Stopped')); };
  });
  w.postMessage({ id, audio, model, language }, [audio.buffer]);
  return { done, stop };
}

/** Captions from what was said, `at` seconds on: long sentences split (by their words' share of the time) into
 *  captions of about two short lines, none shorter than a third of a second. */
export function captionsFromSpeech(said: Said[], at: number, end: number, track: string, most = 84): Clip[] {
  const out: Clip[] = [];
  for (const s of said) {
    const text = s.text.replace(/\s+/g, ' ').trim(); if (!text || /^\[.*\]$|^\(.*\)$/.test(text)) continue;   // [Music], (laughs): nothing said
    const a = s.timestamp[0], b = s.timestamp[1] ?? Math.min(end - at, a + Math.max(1, text.length / 15));
    const words = text.split(' '), parts: string[] = []; let cur = '';
    for (const w of words) { if (cur && (cur + ' ' + w).length > most) { parts.push(cur); cur = w; } else cur = cur ? `${cur} ${w}` : w; }
    if (cur) parts.push(cur);
    let t = a; const total = parts.reduce((n, p) => n + p.length, 0);
    for (const p of parts) { const len = Math.max(0.33, ((b - a) * p.length) / total); out.push(newCaption(at + t, len, p, track)); t += len; }
  }
  // Never over each other: each ends where the next begins.
  out.sort((x, y) => x.start - y.start);
  for (let i = 0; i + 1 < out.length; i++) if (endOf(out[i]) > out[i + 1].start) out[i].out = Math.max(0.05, out[i + 1].start - out[i].start);
  return out;
}
export { captionsAt };
