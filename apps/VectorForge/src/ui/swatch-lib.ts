// The swatch library shared by the Swatches panel, the swatch bar and "Make a swatch": the starting set (50 colors
// ordered like a gradient, 10 gradients) and the pin rules (up to 10 pinned; None is always first and always pinned).
import type { Editor } from '../core/editor';
import { uid } from '../core/model/factory';
import type { GradientStop, Paint, Swatch } from '../core/model/types';
import { hslToRgb } from './colormath';
import { PREFS, setPrefs } from './prefs';

export const MAX_PINS = 10;
export const NONE_ID = 'none';
export const NONE_SWATCH: Swatch = { id: NONE_ID, name: 'None', paint: { type: 'none' } };
/** Always pinned, in this order (with None before them): white and black can't be unpinned; every other swatch can. */
export const DEFAULT_PINS = ['full-white', 'pure-black'];
export const LOCKED_PINS = new Set([NONE_ID, ...DEFAULT_PINS]);
export const isLockedPin = (id: string) => LOCKED_PINS.has(id);

const hex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const solid = (id: string, name: string, color: string): Swatch => ({ id, name, paint: { type: 'solid', color, alpha: 1 } });

/** 7 grays from Full White to Pure Black, then 43 colors sweeping the hue wheel, so neighbors always look alike. */
export const DEFAULT_COLORS: Swatch[] = [
  solid('full-white', 'Full White', '#ffffff'), solid('gray-1', 'Gray 12%', '#e0e0e0'), solid('gray-2', 'Gray 26%', '#bdbdbd'),
  solid('gray-3', 'Gray 50%', '#808080'), solid('gray-4', 'Gray 68%', '#575757'), solid('gray-5', 'Gray 84%', '#2b2b2b'), solid('pure-black', 'Pure Black', '#000000'),
  ...Array.from({ length: 43 }, (_, i) => {
    const [r, g, b] = hslToRgb((i * 360) / 43, 85, 52);
    const c = hex(r, g, b);
    return solid(`color-${i + 1}`, c, c);
  }),
];

const stops = (...s: [number, string, number?][]): GradientStop[] => s.map(([offset, color, alpha]) => ({ offset, color, alpha: alpha ?? 1 }));
const lin = (id: string, name: string, st: GradientStop[]): Swatch => ({ id, name, paint: { type: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops: st } });
const rad = (id: string, name: string, st: GradientStop[]): Swatch => ({ id, name, paint: { type: 'radial', cx: 50, cy: 50, r: 50, fx: 50, fy: 50, stops: st } });

export const DEFAULT_GRADIENTS: Swatch[] = [
  lin('grad-white-black', 'White → Black', stops([0, '#ffffff'], [1, '#000000'])),
  lin('grad-black-white', 'Black → White', stops([0, '#000000'], [1, '#ffffff'])),
  lin('grad-rainbow', 'Rainbow', stops([0, '#ff0000'], [0.17, '#ff9500'], [0.33, '#ffee00'], [0.5, '#34c759'], [0.67, '#00b4ff'], [0.83, '#4c4cff'], [1, '#c000ff'])),
  lin('grad-sunset', 'Sunset', stops([0, '#ffcc00'], [0.5, '#ff6a3d'], [1, '#c2185b'])),
  lin('grad-ocean', 'Ocean', stops([0, '#00e0c6'], [1, '#2a4bd6'])),
  lin('grad-forest', 'Forest', stops([0, '#d9f99d'], [0.5, '#34a853'], [1, '#0b3d1e'])),
  lin('grad-gold', 'Gold bevel', stops([0, '#fff2b0'], [0.5, '#f5cd30'], [1, '#a8740a'])),
  lin('grad-fade', 'Fade out', stops([0, '#ffffff', 1], [1, '#ffffff', 0])),
  rad('grad-glow', 'Green glow', stops([0, '#7dff9a'], [1, '#0b3dff'])),
  rad('grad-steel', 'Steel', stops([0, '#f2f2f2'], [0.6, '#8a8f98'], [1, '#2b2e33'])),
];

export const DEFAULT_SWATCHES: Swatch[] = [...DEFAULT_COLORS, ...DEFAULT_GRADIENTS];

export const swatchList = (ed: Editor): Swatch[] => ed.store.doc.swatches ?? DEFAULT_SWATCHES;
export const isGradient = (p: Paint) => p.type === 'linear' || p.type === 'radial';

// ───────────── pins ─────────────
/** The pinned ids (None is not in the list: it is always first and always pinned). */
export const pinnedIds = (): string[] => [...DEFAULT_PINS, ...(PREFS.swatchBarPins ?? []).filter((x) => !LOCKED_PINS.has(x))].slice(0, MAX_PINS);
/** Pin or unpin; returns null when the bar already holds ten. None can neither be pinned nor unpinned. Pure. */
export function withPin(pins: string[], id: string, on: boolean): string[] | null {
  if (LOCKED_PINS.has(id)) return pins;
  const rest = pins.filter((x) => x !== id);
  if (!on) return rest;
  return rest.length >= MAX_PINS ? null : [...rest, id];
}
export function setPin(id: string, on: boolean): boolean {
  const next = withPin(pinnedIds(), id, on);
  if (!next) return false;
  setPrefs({ swatchBarPins: next.filter((x) => !LOCKED_PINS.has(x)) });
  return true;
}
export const resetPins = () => setPrefs({ swatchBarPins: undefined });

/** Save a paint as a new swatch in the document and pin it when there is room. */
export function makeSwatch(ed: Editor, paint: Paint, name?: string): { swatch: Swatch; pinned: boolean } {
  const p: Paint = JSON.parse(JSON.stringify(paint));
  const label = name ?? (p.type === 'solid' ? p.color : p.type === 'none' ? 'None' : `${p.type === 'linear' ? 'Linear' : 'Radial'} gradient`);
  const swatch: Swatch = { id: uid('s'), name: label, paint: p };
  ed.store.doc.swatches = [...swatchList(ed), swatch];
  ed.store.commit('Make a swatch');
  return { swatch, pinned: setPin(swatch.id, true) };
}
