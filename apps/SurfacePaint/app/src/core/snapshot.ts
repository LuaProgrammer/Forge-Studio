// Snapshots / A-B compare: keep a copy of the finished channels and flip the viewport between it and the current state.
import { CH, Ch } from './state';
import { G, RES, display, bindDisplayMat, requestRender } from './core';
import { composite } from '../layers/compositor';
import { TS } from '../layers/sets';
import { makeRT, pass, HF, RT } from '../gl/gpu';
import { matCopy } from '../gl/shaders';
import { bus } from '../util';

export const SNAP = { rts: null as Partial<Record<Ch, RT>> | null, set: -1, showing: false, time: 0 };
export function takeSnapshot() {
  composite(); clearSnapshot(true);
  const rts: Partial<Record<Ch, RT>> = {}; const c = matCopy.uniforms;
  for (const ch of CH) { const rt = makeRT(RES, RES, { type: HF, mip: true }); c.uSrc.value = G.out[ch].texture; c.uMode.value = 0; c.uFlipV.value = 0; c.uLin.value = 0; pass(matCopy, rt); rts[ch] = rt; }
  SNAP.rts = rts; SNAP.set = TS.cur; SNAP.time = Date.now(); bus.emit('snapshot');
}
export function clearSnapshot(silent = false) {
  if (SNAP.showing) showSnapshot(false);
  for (const k in SNAP.rts || {}) SNAP.rts![k as Ch]!.dispose();
  SNAP.rts = null; if (!silent) bus.emit('snapshot');
}
/** Texture to show for a channel: the snapshot's while comparing, otherwise the live one. */
export const viewTex = (ch: Ch) => (SNAP.showing && SNAP.rts?.[ch] && SNAP.set === TS.cur ? SNAP.rts[ch]!.texture : G.out[ch].texture);
export function showSnapshot(on: boolean) {
  if (on && (!SNAP.rts || SNAP.set !== TS.cur)) return;
  SNAP.showing = on;
  const m = display.mat;
  if (on) { m.map = SNAP.rts!.color!.texture; m.roughnessMap = SNAP.rts!.rough!.texture; m.metalnessMap = SNAP.rts!.metal!.texture; m.normalMap = SNAP.rts!.normal!.texture; m.emissiveMap = SNAP.rts!.emis!.texture; display.opa.value = SNAP.rts!.opacity!.texture; m.needsUpdate = true; }
  else bindDisplayMat(display, G);
  requestRender(); bus.emit('snapshot');
}
bus.on('texset-switch', () => { if (SNAP.showing) showSnapshot(false); });
