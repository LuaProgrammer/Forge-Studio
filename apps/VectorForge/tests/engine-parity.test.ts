// The Rust engine gives the same pictures and outlines as the JavaScript it replaces.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { jsEngine, setEngine, type GeometryEngine, type RingSet } from '@forge/drawing/geometry/boolean';
import { metaballRings } from '@forge/drawing/geometry/metaball';
import { wasmEngine, type WasmExports } from '@forge/drawing/geometry/wasm-engine';
import { applyFx, pixelate } from '@forge/drawing/paint/imagefx';
import * as wasm from '../../../packages/wasm-geometry/pkg/wasm_geometry.js';

let rust: GeometryEngine;
beforeAll(() => { wasm.initSync({ module: readFileSync(new URL('../../../packages/wasm-geometry/pkg/wasm_geometry_bg.wasm', import.meta.url)) }); rust = wasmEngine(wasm as unknown as WasmExports); });
afterAll(() => setEngine(jsEngine));
const both = <T>(f: () => T): [T, T] => { setEngine(jsEngine); const a = f(); setEngine(rust); return [a, f()]; };
const noise = (w: number, h: number) => Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => (i * 73 + (i >> 5) * 31) & 255);

it('picture adjustments are the same to the byte, at odd and even sizes', () => {
  for (const [w, h] of [[64, 48], [61, 47], [1, 9], [2, 1]]) for (const fx of [{ vignette: 70 }, { exposure: 12, contrast: -20, highlights: 30, shadows: 25 }, { saturation: 40, temperature: 20, tint: -10, hue: 55, vignette: 30 }, { grayscale: 20, sepia: 15, invert: 10, posterize: 40 }, {}]) {
    const [a, b] = both(() => { const px = noise(w, h); applyFx(px, w, h, fx); return px; });
    expect(Buffer.compare(Buffer.from(a), Buffer.from(b)), `${w} × ${h} ${JSON.stringify(fx)}`).toBe(0);
  }
});
it('so is Pixelate', () => {
  for (const n of [1, 2, 7, 200]) { const [a, b] = both(() => { const px = noise(61, 47); pixelate(px, 61, 47, n); return px; }); expect(Buffer.compare(Buffer.from(a), Buffer.from(b))).toBe(0); }
});
it('metaballs have the same outline', () => {
  const ball = (cx: number, cy: number, r: number) => [Array.from({ length: 47 }, (_, i) => ({ x: cx + r * Math.cos((i / 23.5) * Math.PI + r), y: cy + r * Math.sin((i / 23.5) * Math.PI + r) }))];
  const area = (rs: RingSet) => rs.reduce((s, r) => s + r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p.x * q.y - q.x * p.y; }, 0) / 2, 0);
  for (const style of ['liquid', 'round'] as const) {
    // The field in JavaScript and in Rust, the same booleans after it (JavaScript's drop a piece on shapes this close).
    const f = () => metaballRings([ball(0, 0, 40), ball(91.3, 5.7, 35), ball(58.9, 80.2, 30), ball(300, 3.1, 20)], 25, 'normal', style);
    setEngine({ ...rust, metaballOutline: undefined }); const a = f(); setEngine(rust); const b = f();
    expect(b.length).toBe(a.length);
    expect(Math.abs(area(b))).toBeCloseTo(Math.abs(area(a)), 1);
  }
});
