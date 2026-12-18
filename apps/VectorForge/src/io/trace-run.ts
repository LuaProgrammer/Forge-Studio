// Trace Bitmap off the page's own thread where that is possible: VectorForge.exe traces on every processor core (the same
// Rust engine, built for Windows), so the window never freezes and a picture can be traced at full size.
import { readTraceLayers } from '@forge/drawing/geometry/wasm-engine';
import { engineParams, fromEngine, TRACE_DEFAULTS, traceImage, type TraceLayer, type TraceOptions } from '../core/trace';
import { native } from '@forge/desktop';

/** The most detail the Trace window offers (px along the larger side). */
export const traceMaxSide = () => (native() ? 12000 : 3000);

export async function trace(px: Uint8ClampedArray, w: number, h: number, o0: TraceOptions): Promise<TraceLayer[]> {
  const o = { ...TRACE_DEFAULTS, ...o0 }, n = native(), params = engineParams(o);
  if (n && params && w > 0 && h > 0) {
    try { return fromEngine(readTraceLayers(new Float64Array(await n.job('trace', { w, h, p: params.join(',') }, px))), o); } catch (e) { console.warn('desktop trace', e); }
  }
  return traceImage(px, w, h, o0);
}
