// Speech to text, away from the window: Whisper (OpenAI's speech model, as ONNX files from Hugging Face) run by
// transformers.js, on the graphics card through WebGPU when the PC has it, on the processor otherwise. The model and
// the runtime are downloaded the first time and kept by the WebView's cache: after that it works offline, and the sound
// never leaves the PC.
import { env, pipeline } from '@huggingface/transformers';

env.allowLocalModels = false;
type Asr = (audio: Float32Array, o: Record<string, unknown>) => Promise<{ text: string; chunks?: { timestamp: [number, number | null]; text: string }[] }>;
let asr: Asr | null = null, loaded = '', device = '';

self.onmessage = async (e: MessageEvent<{ id: number; audio: Float32Array; model: string; language: string }>) => {
  const { id, audio, model, language } = e.data;
  const say = (m: Record<string, unknown>) => (self as unknown as Worker).postMessage({ id, ...m });
  try {
    if (!asr || loaded !== model) {
      const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      const adapter = gpu ? await gpu.requestAdapter().catch(() => null) : null;
      device = adapter ? 'webgpu' : 'wasm';
      asr = (await pipeline('automatic-speech-recognition', model, {
        device: device as 'webgpu' | 'wasm', dtype: (device === 'webgpu' ? 'fp32' : 'q8') as 'fp32' | 'q8',
        progress_callback: (p: { status: string; file?: string; progress?: number; loaded?: number; total?: number }) => say({ kind: 'load', p }),
      })) as unknown as Asr;
      loaded = model;
    }
    say({ kind: 'listen', device });
    const out = await asr(audio, { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5, task: 'transcribe', ...(language ? { language } : {}) });
    say({ kind: 'done', device, chunks: out.chunks ?? [{ timestamp: [0, audio.length / 16000], text: out.text }] });
  } catch (err) {
    say({ kind: 'error', message: (err as Error)?.message ?? String(err) });
  }
};
