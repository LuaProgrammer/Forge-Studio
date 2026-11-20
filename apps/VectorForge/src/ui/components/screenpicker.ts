// Screen color picking, one component for the whole app: the eyedropper button in every color selector, the
// gradient editor's "Pick from screen" and the Eyedropper tool all come here.
//
// In VectorForge.exe the Rust helper (native/) captures every monitor and covers them with that still picture, so a
// color can come from anywhere — other apps, other monitors, the desktop — and nothing underneath sees a hover or a
// click. In a Chromium browser, the browser's EyeDropper does the same job (one color at a time).
import { BRAND } from '../../brand';
import type { GradientStop } from '../../core/model/types';
import { fitGradient, MAX_STOPS } from '../../core/paint/gradops';
import { hasHelper, runHelper } from '../../io/nativehelper';
import { toast } from '../dom';

type EyeDropperCtor = new () => { open(): Promise<{ sRGBHex: string }> };
const browserDropper = () => (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;

/** Can this place pick colors from the screen at all? */
export const canPickScreen = () => hasHelper() || !!browserDropper();

const normal = (v: string): string | null => {
  if (v.startsWith('#')) return v.toLowerCase();
  const m = /rgba?\(([^)]+)\)/.exec(v);
  if (!m) return null;
  const [r, g, b] = m[1].split(/[\s,]+/).map(Number);
  return '#' + [r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('');
};

let picking = false;

/** One color from anywhere on the screen; null when cancelled (or impossible here). */
export async function pickScreenColor(): Promise<string | null> {
  if (picking) return null;
  picking = true;
  try {
    if (hasHelper()) {
      const r = await runHelper<{ hex?: string; cancel?: boolean }>('pick');
      if (r) return r.hex ? r.hex.toLowerCase() : null;
      // The helper couldn't run: try the browser's own.
    }
    const ED = browserDropper();
    if (!ED) { toast(`Picking colors from the screen needs the ${BRAND.name} app or a Chromium browser.`); return null; }
    try { return normal((await new ED().open()).sRGBHex); } catch { return null; }
  } finally { picking = false; }
}

/**
 * A gradient from the screen: drag a line over the colors (or click points along a path and double-click / Enter),
 * anywhere on any monitor; it becomes at most `n` stops placed where the colors change most. In a browser, pick the
 * colors one at a time (Esc ends).
 */
export async function pickScreenGradient(n = 8): Promise<GradientStop[] | null> {
  if (picking) return null;
  picking = true;
  try {
    if (hasHelper()) {
      const r = await runHelper<{ samples?: [number, number, string][]; cancel?: boolean }>('line');
      if (r) return r.samples?.length ? fitGradient(r.samples.map(([x, y, hex]) => ({ x, y, hex })), Math.min(MAX_STOPS, n)) : null;
    }
    const ED = browserDropper();
    if (!ED) { toast(`Picking a gradient from the screen needs the ${BRAND.name} app or a Chromium browser.`); return null; }
    toast('Pick the colors along your gradient one by one; press Esc when you have them all');
    const got: string[] = [];
    for (;;) {
      try { const c = normal((await new ED().open()).sRGBHex); if (c) got.push(c); } catch { break; }
      if (got.length >= 64) break;
    }
    if (!got.length) return null;
    return fitGradient(got.map((hex, i) => ({ x: i, y: 0, hex })), Math.max(2, Math.min(MAX_STOPS, Math.max(n, got.length))));
  } finally { picking = false; }
}
