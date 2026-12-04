// The Rust engine (wasm-engine/ → engine/pkg, rebuilt with `npm run wasm`). Loaded once, before the app starts.
import init, { initSync } from './pkg/wasm_engine';
import wasmUrl from './pkg/wasm_engine_bg.wasm?url';

let loading: Promise<void> | null = null;
export function loadEngine(): Promise<void> {
  return (loading ??= init({ module_or_path: wasmUrl }).then(() => {}).catch((e) => { loading = null; throw e; }));
}
/** Tests: start from the module's bytes instead of a URL. */
export function loadEngineFrom(bytes: Uint8Array) { initSync({ module: bytes }); loading = Promise.resolve(); }
