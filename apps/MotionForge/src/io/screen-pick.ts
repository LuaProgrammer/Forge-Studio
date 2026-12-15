// A color from anywhere on screen: the desktop side covers every monitor with a still picture of it (exact pixels, and
// nothing underneath sees a click); in a Chromium browser, the browser's EyeDropper.
import { native } from '../desktop';

type EyeDropperCtor = new () => { open(): Promise<{ sRGBHex: string }> };
const eyeDropper = () => (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
export const canPickScreenColor = () => !!native() || !!eyeDropper();
/** "#rrggbb", or null when cancelled. */
export async function pickScreenColor(): Promise<string | null> {
  const n = native();
  if (n) { const r = await n.pick<{ hex?: string }>('pick').catch(() => null); if (r) return r.hex ?? null; }
  const E = eyeDropper();
  if (!E) return null;
  try { return (await new E().open()).sRGBHex; } catch { return null; }
}
