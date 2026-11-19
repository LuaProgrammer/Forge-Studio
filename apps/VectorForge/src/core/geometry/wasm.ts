import { BRAND } from '../../brand';
import type { Vec } from '../math/matrix';
import type { BooleanOp } from '../model/types';
import { decodeRings, encodeRings, jsEngine, OP_CODE, setEngine, type GeometryEngine } from './boolean';

interface WasmExports {
  default: (input?: unknown) => Promise<unknown>;
  boolean_op(op: number, a: Float64Array, aRule: number, b: Float64Array, bRule: number): Float64Array;
  normalize(a: Float64Array, rule: number): Float64Array;
  offset_rings(a: Float64Array, rule: number, distance: number, segments: number): Float64Array;
  simplify_ring(ring: Float64Array, tolerance: number): Float64Array;
  alpha_bleed(rgba: Uint8Array, width: number, height: number): void;
  engine_version(): string;
}

// Resolved at build time: empty when `npm run wasm` has not been run, so the app falls back to JS.
const candidates = import.meta.glob('../../../wasm-geometry/pkg/wasm_geometry.js');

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
      offset: (a, r, d) => decodeRings(m.offset_rings(encodeRings(a), r, d, Math.max(8, Math.min(48, Math.ceil(Math.abs(d) * 1.5))))),
      simplify: (ring, tol) => unflat(m.simplify_ring(flat(ring), tol)),
      alphaBleed: (rgba, w, h) => {
        const view = rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
        m.alpha_bleed(view, w, h);
      },
    };
    setEngine(eng);
    console.info(`[${BRAND.name}] WASM geometry engine ${m.engine_version()} ready`);
    return eng;
  } catch (err) {
    console.warn(`[${BRAND.name}] WASM engine failed to load, using JS fallback`, err);
    return jsEngine;
  }
}
