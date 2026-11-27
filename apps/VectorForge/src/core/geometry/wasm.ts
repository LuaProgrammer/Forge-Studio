import { BRAND } from '../../brand';
import type { Vec } from '../math/matrix';
import type { Anchor, BooleanOp, PathData } from '../model/types';
import { decodeRings, encodeRings, jsEngine, OP_CODE, setEngine, type GeometryEngine, type RingSet } from './boolean';

interface WasmExports {
  default: (input?: unknown) => Promise<unknown>;
  boolean_op(op: number, a: Float64Array, aRule: number, b: Float64Array, bRule: number): Float64Array;
  normalize(a: Float64Array, rule: number): Float64Array;
  offset_rings(a: Float64Array, rule: number, distance: number, segments: number): Float64Array;
  simplify_ring(ring: Float64Array, tolerance: number): Float64Array;
  alpha_bleed(rgba: Uint8Array, width: number, height: number): void;
  engine_version(): string;
  fit_ring(pts: Float64Array, closed: boolean, error: number, cornerDeg: number): Float64Array;
  stroke_polylines(buf: Float64Array, width: number, join: number, cap: number, miterLimit: number): Float64Array;
  width_outline(pts: Float64Array, closed: boolean, half: Float64Array): Float64Array;
  planar_regions(buf: Float64Array, minArea: number): Float64Array;
  split_components?(buf: Float64Array): Float64Array;
  enclosed_regions?(buf: Float64Array, gap: number, segments: number, minArea: number): Float64Array;
  mesh_raster(pts: Float64Array, colors: Float64Array, rows: number, cols: number, w: number, h: number): Uint8Array;
  halftone_dots(rgba: Uint8Array, w: number, h: number, mode: number, radius: number, angles: Float64Array): Float32Array;
  hard_mask(rgba: Uint8Array): void;
  mask_rings(mask: Uint8Array, w: number, h: number): Float64Array;
  pack_rects(sizes: Float64Array, maxW: number, pad: number): Float64Array;
  trace_bitmap?(rgba: Uint8Array, w: number, h: number, params: Float64Array): Float64Array;
  trace_field?(field: Float32Array, w: number, h: number, iso: number, cornerDeg: number, smooth: number, speckle: number): Float64Array;
}

/** Trace sub-paths `[count, (closed, n, (x, y, ix, iy, ox, oy) × n) × count]` from index `i`. */
export function readTraceSubs(buf: ArrayLike<number>, i: number): [PathData, number] {
  const d: PathData = [];
  const count = buf[i++] ?? 0;
  for (let k = 0; k < count; k++) {
    const closed = buf[i++] === 1, n = buf[i++];
    const nodes: Anchor[] = [];
    for (let j = 0; j < n; j++, i += 6) {
      const a: Anchor = { x: buf[i], y: buf[i + 1], ix: buf[i + 2], iy: buf[i + 3], ox: buf[i + 4], oy: buf[i + 5] };
      // Smooth where both handles are out and in line (the fitter joins curves that way).
      const ux = a.x - a.ix, uy = a.y - a.iy, vx = a.ox - a.x, vy = a.oy - a.y;
      const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
      if (lu > 1e-6 && lv > 1e-6 && (ux * vx + uy * vy) / (lu * lv) > 0.999) a.smooth = true;
      nodes.push(a);
    }
    d.push({ closed, nodes });
  }
  return [d, i];
}
/** Trace layers `[count, (r, g, b, sub-paths) × count]`. */
export function readTraceLayers(buf: ArrayLike<number>): { color: [number, number, number]; d: PathData }[] {
  const out: { color: [number, number, number]; d: PathData }[] = [];
  let i = 1;
  for (let k = 0; k < (buf[0] ?? 0); k++) {
    const color: [number, number, number] = [buf[i], buf[i + 1], buf[i + 2]];
    const [d, j] = readTraceSubs(buf, i + 3);
    out.push({ color, d });
    i = j;
  }
  return out;
}

// Resolved at build time: empty when `npm run wasm` has not been run, so the app falls back to JS.
const candidates = import.meta.glob('../../../wasm-geometry/pkg/wasm_geometry.js');

function writeSets(sets: RingSet[]): Float64Array {
  const parts = sets.map((r) => encodeRings(r));
  const buf = new Float64Array(1 + parts.reduce((a, p) => a + p.length, 0));
  buf[0] = sets.length;
  let o = 1;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  return buf;
}
function readSets(buf: Float64Array): RingSet[] {
  const out: RingSet[] = [];
  let i = 1;
  for (let k = 0; k < (buf[0] ?? 0); k++) {
    const rc = buf[i], start = i;
    let j = i + 1;
    for (let r = 0; r < rc; r++) j += 1 + buf[j] * 2;
    out.push(decodeRings(buf.subarray(start, j)));
    i = j;
  }
  return out;
}

/** Lazily load the Rust/WASM geometry engine; keeps the JS engine if the crate isn't built. */
export async function loadWasmEngine(): Promise<GeometryEngine> {
  const loader = Object.values(candidates)[0];
  if (!loader) return jsEngine;
  try {
    const m = (await loader()) as WasmExports;
    await m.default();
    const flat = (r: Vec[]) => { const a = new Float64Array(r.length * 2); r.forEach((p, i) => { a[i * 2] = p.x; a[i * 2 + 1] = p.y; }); return a; };
    const unflat = (a: Float64Array) => { const out: Vec[] = []; for (let i = 0; i < a.length; i += 2) out.push({ x: a[i], y: a[i + 1] }); return out; };
    const eng: GeometryEngine = {
      name: 'wasm',
      boolean: (op: BooleanOp, a, ar, b, br) => decodeRings(m.boolean_op(OP_CODE[op], encodeRings(a), ar, encodeRings(b), br)),
      normalize: (a, r) => decodeRings(m.normalize(encodeRings(a), r)),
      offset: (a, r, d) => decodeRings(m.offset_rings(encodeRings(a), r, d, Math.max(8, Math.min(72, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.05 / Math.max(1e-6, Math.abs(d))))))))),
      simplify: (ring, tol) => unflat(m.simplify_ring(flat(ring), tol)),
      alphaBleed: (rgba, w, h) => {
        const view = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
        m.alpha_bleed(view, w, h);
      },
      fit: (pts, closed, error, deg) => m.fit_ring(pts, closed, error, deg),
      strokePolylines: (buf, width, join, cap, ml) => decodeRings(m.stroke_polylines(buf, width, join, cap, ml)),
      widthOutline: (pts, closed, half) => decodeRings(m.width_outline(pts, closed, half)),
      // Lists of ring sets: `[count, ringset, …]` both ways.
      splitComponents: m.split_components ? (rings) => readSets(m.split_components!(encodeRings(rings))) : undefined,
      enclosedRegions: m.enclosed_regions ? (shapes, gap, minArea) => readSets(m.enclosed_regions!(writeSets(shapes), gap, Math.max(8, Math.min(72, Math.ceil(Math.PI / Math.acos(Math.max(-1, 1 - 0.05 / Math.max(1e-6, gap / 2 || 1))))) ), minArea)) : undefined,
      planarRegions: (shapes, minArea) => {
        const parts = shapes.map((r) => encodeRings(r));
        const buf = new Float64Array(1 + parts.reduce((a, p) => a + p.length, 0));
        buf[0] = shapes.length;
        let o = 1;
        for (const p of parts) { buf.set(p, o); o += p.length; }
        const out = m.planar_regions(buf, minArea), res: { rings: RingSet; top: number }[] = [];
        let i = 1;
        for (let k = 0; k < out[0]; k++) {
          const top = out[i++], rc = out[i];
          let j = i + 1;
          for (let r = 0; r < rc; r++) j += 1 + out[j] * 2;
          res.push({ top, rings: decodeRings(out.subarray(i, j)) });
          i = j;
        }
        return res;
      },
      meshRaster: (pts, colors, rows, cols, w, h) => m.mesh_raster(pts, colors, rows, cols, w, h),
      halftoneDots: (rgba, w, h, mode, radius, angles) => m.halftone_dots(rgba, w, h, mode, radius, angles),
      hardMask: (rgba) => m.hard_mask(rgba),
      maskRings: (mask, w, h) => decodeRings(m.mask_rings(mask, w, h)),
      packRects: (sizes, maxW, pad) => m.pack_rects(sizes, maxW, pad),
      traceBitmap: m.trace_bitmap ? (rgba, w, h, params) => readTraceLayers(m.trace_bitmap!(rgba, w, h, params)) : undefined,
      traceField: m.trace_field ? (field, w, h, iso, deg, smooth, speckle) => readTraceSubs(m.trace_field!(field, w, h, iso, deg, smooth, speckle), 0)[0] : undefined,
    };
    setEngine(eng);
    console.info(`[${BRAND.name}] WASM geometry engine ${m.engine_version()} ready`);
    return eng;
  } catch (err) {
    console.warn(`[${BRAND.name}] WASM engine failed to load, using JS fallback`, err);
    return jsEngine;
  }
}
