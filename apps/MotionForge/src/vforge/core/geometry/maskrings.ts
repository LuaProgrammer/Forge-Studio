// Copied from VectorForge (src/core/geometry/maskrings.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Pixel-edge outlines of a mask (Trace Bitmap, text outlines): the Rust engine's `mask_rings`, or the same in JS.
import type { Vec } from '../math/matrix';
import { engine } from './boolean';

/** Outlines of the "on" pixels of a mask as closed rings along pixel edges (holes run the other way). */
export function maskRings(mask: Uint8Array, w: number, h: number): Vec[][] {
  // The Rust engine's `mask_rings` walks the same edges (much faster on big pictures).
  const e = engine();
  if (e.maskRings) return e.maskRings(mask, w, h);
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  // Directed boundary edges with the inside on the right; key = start vertex.
  const next = new Map<number, number[]>();
  const V = (x: number, y: number) => y * (w + 1) + x;
  const add = (a: number, b: number) => { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on(x, y)) continue;
    if (!on(x, y - 1)) add(V(x, y), V(x + 1, y));
    if (!on(x + 1, y)) add(V(x + 1, y), V(x + 1, y + 1));
    if (!on(x, y + 1)) add(V(x + 1, y + 1), V(x, y + 1));
    if (!on(x - 1, y)) add(V(x, y + 1), V(x, y));
  }
  const rings: Vec[][] = [];
  for (const [start] of next) {
    let list = next.get(start);
    while (list && list.length) {
      const ring: Vec[] = [];
      let cur = start, prevDir = -1, guard = 0;
      do {
        const outs = next.get(cur)!;
        // At a pinch point (two ways out) keep turning the same way so loops don't cross.
        let k = 0;
        if (outs.length > 1 && prevDir >= 0) {
          const dirOf = (to: number) => { const dx = (to % (w + 1)) - (cur % (w + 1)), dy = Math.floor(to / (w + 1)) - Math.floor(cur / (w + 1)); return dx === 1 ? 0 : dy === 1 ? 1 : dx === -1 ? 2 : 3; };
          k = outs.findIndex((o) => dirOf(o) === (prevDir + 1) % 4);
          if (k < 0) k = 0;
        }
        const to = outs.splice(k, 1)[0];
        if (!outs.length) next.delete(cur);
        const dx = (to % (w + 1)) - (cur % (w + 1)), dy = Math.floor(to / (w + 1)) - Math.floor(cur / (w + 1));
        prevDir = dx === 1 ? 0 : dy === 1 ? 1 : dx === -1 ? 2 : 3;
        ring.push({ x: cur % (w + 1), y: Math.floor(cur / (w + 1)) });
        cur = to;
      } while (cur !== start && next.has(cur) && guard++ < 1e7);
      if (ring.length >= 4) rings.push(ring);
      list = next.get(start);
    }
  }
  return rings;
}

