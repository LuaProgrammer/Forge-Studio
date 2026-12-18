// A color, or a gradient, from anywhere on screen: the desktop side covers every monitor with a still picture of it (exact pixels, and
// nothing underneath sees a click); in a Chromium browser, the browser's EyeDropper.
import type { GradientStop } from '@forge/drawing/model/types';
import { fitGradient } from '@forge/drawing/paint/gradops';
import { native } from '@forge/desktop';

type EyeDropperCtor = new () => { open(): Promise<{ sRGBHex: string }> };
const eyeDropper = () => (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper;
export const canPickScreenColor = () => !!native() || !!eyeDropper();
/** "#rrggbb", or null when cancelled. */
export async function pickScreenColor(): Promise<string | null> {
  const n = native();
  if (n) { const r = await n.pick<{ hex?: string }>('pick').catch(() => null); if (r) return r.hex ?? null; }
  return pickInBrowser();
}
async function pickInBrowser(): Promise<string | null> {
  const E = eyeDropper();
  if (!E) return null;
  try { return (await new E().open()).sRGBHex; } catch { return null; }
}
/** A gradient of at most `n` stops from the colors along a line drawn on the screen (in a browser: colors picked one by one, Esc ends). */
export async function pickScreenGradient(n: number): Promise<GradientStop[] | null> {
  const d = native();
  if (d) { const r = await d.pick<{ samples?: [number, number, string][] }>('line').catch(() => null); if (r) return r.samples?.length ? fitGradient(r.samples.map(([x, y, hex]) => ({ x, y, hex })), n) : null; }
  const got: string[] = [];
  while (got.length < 64) { const c = await pickInBrowser(); if (!c) break; got.push(c); }
  return got.length ? fitGradient(got.map((hex, i) => ({ x: i, y: 0, hex })), Math.max(n, Math.min(16, got.length))) : null;
}
