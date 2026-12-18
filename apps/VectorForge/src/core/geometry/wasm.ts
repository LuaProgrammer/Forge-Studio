import { BRAND } from '../../brand';
import { jsEngine, setEngine, type GeometryEngine } from '@forge/drawing/geometry/boolean';
import { wasmEngine, type WasmExports } from '@forge/drawing/geometry/wasm-engine';

// Resolved at build time: empty when `npm run wasm` has not been run, so the app falls back to JS.
const candidates = import.meta.glob('../../../../../packages/wasm-geometry/pkg/wasm_geometry.js');

/** Lazily load the Rust/WASM geometry engine; keeps the JS engine if the crate isn't built. */
export async function loadWasmEngine(): Promise<GeometryEngine> {
  const loader = Object.values(candidates)[0];
  if (!loader) return jsEngine;
  try {
    const m = (await loader()) as WasmExports & { default: () => Promise<unknown> };
    await m.default();
    const eng = wasmEngine(m);
    setEngine(eng);
    console.info(`[${BRAND.name}] WASM geometry engine ${m.engine_version()} ready`);
    return eng;
  } catch (err) {
    console.warn(`[${BRAND.name}] WASM engine failed to load, using JS fallback`, err);
    return jsEngine;
  }
}
