// Easing graphs, property links, safe copies, and the GIF encoder.
import { describe, expect, it } from 'vitest';
import { EASES, cloneEase, cubicEase, easeName, graphEase, toGraph } from '@forge/motion/core/easing';
import { freshLayers, shiftLayers } from '@forge/motion/core/refs';
import { readFileSync } from 'node:fs';
import { loadEngineFrom } from '../src/engine';
import { count, frameMaker, gifHeader, lzw, newHistogram, palette } from '../src/io/gif-core';

describe('easing graphs', () => {
  it('start at 0, end at 1 and say what they are', () => {
    for (const k of ['bounce', 'spring', 'elastic']) { expect(cubicEase(EASES[k], 0)).toBe(0); expect(cubicEase(EASES[k], 1)).toBe(1); expect(cubicEase(EASES[k], 0.9999)).toBeCloseTo(1, 1); expect(easeName(cloneEase(EASES[k]))).toBe(k); }
  });
  it('a bounce touches 1 and falls back to the height asked for', () => {
    const e = graphEase('bounce', 2, 0.25), ys = Array.from({ length: 2001 }, (_, i) => cubicEase(e, i / 2000)), first = ys.findIndex((y) => y > 0.999);
    expect(Math.max(...ys)).toBeLessThanOrEqual(1.0001);
    expect(Math.min(...ys.slice(first))).toBeCloseTo(0.75, 2);
  });
  it('a spring overshoots by its size', () => { const ys = Array.from({ length: 1001 }, (_, i) => cubicEase(graphEase('spring', 4, 0.3), i / 1000)); expect(Math.max(...ys)).toBeCloseTo(1.3, 2); });
  it('a plain easing keeps its shape as a graph', () => { for (const k of ['smooth', 'easeIn', 'backOut']) for (const x of [0.1, 0.35, 0.5, 0.8]) expect(cubicEase(toGraph(EASES[k]), x)).toBeCloseTo(cubicEase(EASES[k], x), 5); });
});

describe('copies of layers', () => {
  const L = (id, o = {}) => ({ id, parent: null, matte: null, props: { x: { v: 0, k: [{ id: 'k1', t: 1, v: 0 }] } }, ...o });
  it('references follow the copies, others are dropped or kept', () => {
    const [a, b] = freshLayers([L('a'), L('b', { parent: 'a', matte: 'c', links: { opacity: { layer: 'a', prop: 'opacity' }, rotation: { layer: 'z', prop: 'rotation' } } })], (id) => id === 'c');
    expect(b.parent).toBe(a.id); expect(b.matte).toBe('c'); expect(b.links.opacity.layer).toBe(a.id); expect(b.links.rotation).toBeUndefined(); expect(a.props.x.k[0].id).not.toBe('k1');
  });
  it('moves in time and back', () => { const a: any = L('a', { in: 0.5 }); shiftLayers([a], 1); expect([a.in, a.shift, a.props.x.k[0].t]).toEqual([1.5, 1, 2]); shiftLayers([a], -1); expect(a.shift).toBeUndefined(); });
});

/** A plain GIF LZW decoder, to check the encoder against. */
function unlzw(b: Uint8Array) {
  const min = b[0], bytes: number[] = []; let p = 1; while (b[p]) { bytes.push(...b.slice(p + 1, p + 1 + b[p])); p += b[p] + 1; }
  expect(p).toBe(b.length - 1);
  const CLEAR = 1 << min, out: number[] = []; let size = min + 1, dict: number[][] = [], acc = 0, have = 0, i = 0, prev: number[] | null = null;
  const reset = () => { dict = Array.from({ length: CLEAR + 2 }, (_, k) => [k]); size = min + 1; prev = null; };
  for (;;) {
    while (have < size) { if (i >= bytes.length) throw new Error('ran out'); acc += bytes[i++] * 2 ** have; have += 8; }
    const c = acc % 2 ** size; acc = Math.floor(acc / 2 ** size); have -= size;
    if (c === CLEAR) { reset(); continue; } if (c === CLEAR + 1) return out;
    const e = dict[c] ?? [...prev!, prev![0]]; out.push(...e);
    if (prev && dict.length < 4096) { dict.push([...prev, e[0]]); if (dict.length === 2 ** size && size < 12) size++; }
    prev = e;
  }
}
describe('GIF', () => {
  loadEngineFrom(readFileSync(new URL('../src/engine/pkg/wasm_engine_bg.wasm', import.meta.url)));
  it('LZW comes back as it went in, at every length and code size', () => {
    let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (const [n, max, min] of [[1, 2, 2], [2, 4, 2], [300, 4, 2], [5000, 16, 4], [70000, 256, 8], [66000, 3, 8], [20000, 256, 8]] as const) { const a = Uint8Array.from({ length: n }, () => Math.floor(rnd() * max)); expect(Buffer.compare(Buffer.from(unlzw(lzw(a, min))), Buffer.from(a))).toBe(0); }
    for (let n = 1; n < 700; n += 3) { const a = Uint8Array.from({ length: n }, () => Math.floor(rnd() * 8)); expect(unlzw(lzw(a, 3))).toEqual([...a]); }
  });
  it('keeps every color when there are few, and writes only what changed', () => {
    const px = new Uint8ClampedArray(8 * 8 * 4); for (let i = 0; i < 64; i++) px.set(i % 2 ? [255, 0, 0, 255] : [0, 80, 255, 255], i * 4);
    const H = newHistogram(); count(H, px); const pal = palette(H, 255); expect(pal.length).toBe(6);
    const next = px.slice(); next.set([255, 0, 0, 255], (3 * 8 + 4) * 4);
    const b = frameMaker(pal, { W: 8, H: 8, clear: 2, bits: 2, dither: 0, seeThrough: false })(next, 3, px);
    expect([b[9], b[11], b[13], b[15]]).toEqual([4, 3, 1, 1]);
    expect(gifHeader(8, 8, pal, 2, 0).length).toBe(13 + 12 + 19);
  });
});
