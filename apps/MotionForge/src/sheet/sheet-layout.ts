import { P } from '@forge/motion/core/model/project';
import { frames } from '../state/app-state';


/* ================= sheet mode ================= */
/** Largest sheet page [width, height]. Older projects only stored `max` (a square page). */
export const sheetMax = (s: { max: number; maxH?: number }): [number, number] => [Math.max(8, s.max || 1024), Math.max(8, s.maxH || s.max || 1024)];
export function fitFrameSize(N, sw, sh, max = 1024, pad = 1, maxH = max) {
  // biggest frame (keeping aspect) so that N frames fit on one sheet
  const big = Math.max(sw, sh);
  for (let s = Math.min(big, 512); s >= 8; s--) { const fw = Math.max(1, Math.round(sw * s / big)), fh = Math.max(1, Math.round(sh * s / big)); if (Math.floor(max / (fw + 2 * pad)) * Math.floor(maxH / (fh + 2 * pad)) >= N) return [fw, fh]; }
  return [Math.max(1, Math.round(sw * 8 / big)), Math.max(1, Math.round(sh * 8 / big))];
}
export function defSheet() {
  const F = frames(), [fw0, fh0] = fitFrameSize(F, P.w, P.h);
  return { source: 'comp', start: 0, end: F - 1, step: 1, fw: fw0, fh: fh0, lock: true, pad: 1, cols: 0, pow2: false, max: 1024, maxH: 1024, layout: 'grid', flipGrid: 8, flipSize: 1024, resample: true, split: true, grid: true, nums: true, previewBg: 'checker', page: 0, expSel: false, expRev: false, expFmt: 'png', expQ: 90, expBg: 'none', expSheet: true, expFrames: false, expLua: false, expJson: false, skip: [] as number[], hold: {} as Record<string, number>, clips: [] as { name: string; start: number; end: number; loop: boolean }[] };
}
