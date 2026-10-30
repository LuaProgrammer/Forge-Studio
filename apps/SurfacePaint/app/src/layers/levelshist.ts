// What goes into a Levels effect, kept small (128²) so its editor can draw a histogram of it: mask levels keep the
// mask as it is just before them, layer Levels keep the layer's picture just before them.
import type * as THREE from 'three';
import { makeRT, readRT, pass, type RT } from '../gl/gpu';
import { matCopy } from '../gl/shaders';

const N = 128;
interface Holder { _hin?: RT; _hinRev?: number; _hist?: { rev: number; comp: string; bins: Float32Array } }
/** Keep a small copy of `tex` (the effect's input) on the effect. */
export function keepLevelsInput(holder: object, tex: THREE.Texture) {
  const h = holder as Holder;
  if (!h._hin) { h._hin = makeRT(N, N); Object.defineProperty(h, '_hin', { enumerable: false, writable: true, value: h._hin }); }
  const c = matCopy.uniforms; c.uSrc.value = tex; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; c.uChan.value = 0; pass(matCopy, h._hin!);
  Object.defineProperty(h, '_hinRev', { enumerable: false, writable: true, value: (h._hinRev || 0) + 1 });
}
export const levelsInputRev = (holder: object) => (holder as Holder)._hinRev || 0;
/** 128 bins of the input (brightness, or one colour component), or null before the effect has run. */
export function levelsHistogram(holder: object, comp: 'lum' | 'r' | 'g' | 'b' = 'lum'): Float32Array | null {
  const h = holder as Holder; if (!h._hin) return null;
  if (h._hist && h._hist.rev === h._hinRev && h._hist.comp === comp) return h._hist.bins;
  const px = readRT(h._hin, N, N); const bins = new Float32Array(128);
  for (let i = 0; i < px.length; i += 4) {
    const v = comp === 'r' ? px[i] : comp === 'g' ? px[i + 1] : comp === 'b' ? px[i + 2] : 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
    bins[Math.min(127, Math.floor(v / 2))]++;
  }
  Object.defineProperty(h, '_hist', { enumerable: false, writable: true, value: { rev: h._hinRev || 0, comp, bins } });
  return bins;
}
