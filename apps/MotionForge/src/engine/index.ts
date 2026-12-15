// The Rust engine (wasm-engine/ and the geometry engine shared with VectorForge, wasm-geometry/ → engine/pkg, rebuilt with
// `npm run wasm`). Loaded once, before the app starts; from then on shapes, strokes, halftones, metaballs and picture
// adjustments are worked out in Rust.
import init, * as wasm from './pkg/wasm_engine';
import wasmUrl from './pkg/wasm_engine_bg.wasm?url';
import { setEngine } from '@forge/drawing/geometry/boolean';
import { wasmEngine, type WasmExports } from '@forge/drawing/geometry/wasm-engine';

const use = () => setEngine(wasmEngine(wasm as unknown as WasmExports));
/** The module's address, for workers that start their own. */
export const engineUrl = () => new URL(wasmUrl, location.href).href;

let loading: Promise<void> | null = null;
export function loadEngine(): Promise<void> {
  return (loading ??= init({ module_or_path: wasmUrl }).then(use).catch((e) => { loading = null; throw e; }));
}
/** Tests: start from the module's bytes instead of a URL. */
export function loadEngineFrom(bytes: Uint8Array) { wasm.initSync({ module: bytes }); use(); loading = Promise.resolve(); }
