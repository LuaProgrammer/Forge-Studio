// The Rust/WASM engine (packages/wasm-geometry/pkg) against the JS fallbacks: same shapes, same pixels.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as wasm from '../../../packages/wasm-geometry/pkg/wasm_geometry.js';
import { engine, jsEngine, setEngine, type GeometryEngine } from '@forge/drawing/geometry/boolean';
import { fitRing, fitRingJS } from '@forge/drawing/geometry/fit';
import { strokeOutline } from '../src/core/geometry/stroke';
import { createMesh, rasterMesh } from '@forge/drawing/paint/mesh';
import { maskRings } from '../src/core/extensions';
import { anchor } from '@forge/drawing/geometry/path';
import { polygonArea } from '@forge/drawing/geometry/path';
import type { PathData } from '@forge/drawing/model/types';

let rust: GeometryEngine;
beforeAll(async () => {
  await wasm.default({ module_or_path: readFileSync(new URL('../../../packages/wasm-geometry/pkg/wasm_geometry_bg.wasm', import.meta.url)) });
  // The app's loader builds the same object; here only what the tests compare.
  rust = {
    ...jsEngine, name: 'wasm',
    fit: (p, c, e, d) => wasm.fit_ring(p, c, e, d),
    strokePolylines: (b, w, j, c, m) => { const o = wasm.stroke_polylines(b, w, j, c, m); const out = []; let i = 1; for (let r = 0; r < o[0]; r++) { const n = o[i++]; const ring = []; for (let k = 0; k < n; k++, i += 2) ring.push({ x: o[i], y: o[i + 1] }); out.push(ring); } return out; },
    meshRaster: (p, c, r, cc, w, h) => wasm.mesh_raster(p, c, r, cc, w, h),
    maskRings: (m, w, h) => { const o = wasm.mask_rings(m, w, h); const out = []; let i = 1; for (let r = 0; r < o[0]; r++) { const n = o[i++]; const ring = []; for (let k = 0; k < n; k++, i += 2) ring.push({ x: o[i], y: o[i + 1] }); out.push(ring); } return out; },
  };
});
const withEngine = <T>(e: GeometryEngine, f: () => T) => { const was = engine(); setEngine(e); try { return f(); } finally { setEngine(was); } };
const area = (rs: { x: number; y: number }[][]) => rs.reduce((a, r) => a + polygonArea(r), 0);

describe('Rust engine matches the JS fallbacks', () => {
  it('fits curves the same way', () => {
    const pts = Array.from({ length: 80 }, (_, i) => { const t = (i / 80) * Math.PI * 2; return { x: Math.cos(t) * 40 + Math.cos(t * 3) * 6, y: Math.sin(t) * 40 }; });
    const a = withEngine(rust, () => fitRing(pts, true, 0.5, 40)), b = fitRingJS(pts, true, 0.5, 40);
    expect(a.nodes.length).toBe(b.nodes.length);
    a.nodes.forEach((n, i) => { expect(n.x).toBeCloseTo(b.nodes[i].x, 6); expect(n.ox).toBeCloseTo(b.nodes[i].ox, 6); expect(n.smooth).toBe(b.nodes[i].smooth); });
  });
  it('outlines strokes with about the same area', () => {
    const d: PathData = [{ closed: false, nodes: [anchor(0, 0), anchor(100, 0), anchor(100, 60), anchor(30, 90)] }];
    const st = { strokeWidth: 8, lineJoin: 'miter' as const, lineCap: 'round' as const, miterLimit: 4, dash: [], strokeAlign: 'center' as const, fillRule: 'nonzero' as const };
    const r = withEngine(rust, () => strokeOutline(d, st, 0.05)), j = strokeOutline(d, st, 0.05);
    expect(Math.abs(Math.abs(area(r)) - Math.abs(area(j))) / Math.abs(area(j))).toBeLessThan(0.02);
  });
  it('rasterizes mesh gradients pixel for pixel', () => {
    const m = createMesh(2, 2, '#ff0000');
    m.colors[4] = '#0000ff'; m.pts[4] = [0.6, 0.4];
    const a = withEngine(rust, () => rasterMesh(m, 40, 30)), b = withEngine(jsEngine, () => rasterMesh(m, 40, 30));
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a[i] - b[i]));
    expect(diff).toBeLessThanOrEqual(1);
  });
  it('traces the same outlines', () => {
    const w = 12, h = 9, mask = new Uint8Array(w * h);
    for (let y = 1; y < 8; y++) for (let x = 2; x < 10; x++) mask[y * w + x] = 1;
    mask[4 * w + 5] = 0; mask[4 * w + 6] = 0;
    const a = withEngine(rust, () => maskRings(mask, w, h)), b = withEngine(jsEngine, () => maskRings(mask, w, h));
    expect(a.length).toBe(b.length);
    expect(Math.abs(area(a))).toBeCloseTo(Math.abs(area(b)), 6);
  });
});
