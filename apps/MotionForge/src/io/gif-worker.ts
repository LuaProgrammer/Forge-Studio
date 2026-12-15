// Turns frames into GIF image blocks, off the main thread (several of these run side by side, each with its own engine).
import init from '../engine/pkg/wasm_engine';
import { frameMaker } from './gif-core';

let make: Promise<ReturnType<typeof frameMaker>>;
self.onmessage = async (e: MessageEvent) => {
  const m = e.data;
  if (m.pal) { make = init({ module_or_path: m.engine }).then(() => frameMaker(m.pal, m.o)); return; }
  try {
    const b = (await make)(new Uint8ClampedArray(m.px), m.delay, m.prev ? new Uint8ClampedArray(m.prev) : null);
    (self as any).postMessage({ i: m.i, b }, [b.buffer]);
  } catch (err) { (self as any).postMessage({ i: m.i, error: String(err) }); }
};
