// Turns frames into GIF image blocks, off the main thread (several of these run side by side).
import { frameBlock, lookup } from './gif-core';

let find: (k: number) => number, o: any;
self.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.pal) { find = lookup(m.pal); o = m.o; return; }
  const b = frameBlock(new Uint8ClampedArray(m.px), o.W, o.H, find, { ...o, delay: m.delay, prev: m.prev ? new Uint8ClampedArray(m.prev) : null });
  (self as any).postMessage({ i: m.i, b }, [b.buffer]);
};
