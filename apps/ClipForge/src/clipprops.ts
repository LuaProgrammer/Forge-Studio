// A clip's own settings (spec step 6): Motion (position, zoom, rotation, crop), opacity, sound (volume, pan), and the
// effects on it, each value taking keyframes. Values are DaVinci-like (the user's choice, Dec 18): position as a share of
// the frame (0.5 = the middle), zoom as a factor (1 = fits the frame); volume and opacity are whole percent.
// Keyframe times are seconds from the clip's start on the sequence, so keys move with the clip.
import { endOf, type Clip } from './edit';

export type Ease = 'linear' | 'ease' | 'hold';
export interface Key { t: number; v: number; e?: Ease }
export interface Prop { v: number; k?: Key[] }
export interface Def { label: string; def: number; min?: number; max?: number; step: number; dec: number; unit?: string; tip: string; toggle?: boolean }

export const DEFS: Record<string, Def> = {
  posX: { label: 'X', def: 0.5, step: 0.001, dec: 3, tip: 'Where the middle of the picture is, across the frame: 0 the left edge, 0.5 the middle, 1 the right edge' },
  posY: { label: 'Y', def: 0.5, step: 0.001, dec: 3, tip: 'Where the middle of the picture is, down the frame: 0 the top, 0.5 the middle, 1 the bottom' },
  zoom: { label: 'Zoom', def: 1, min: 0, max: 50, step: 0.01, dec: 3, tip: 'How big: 1 fits the frame, 2 twice as big, 0.5 half' },
  rot: { label: 'Rotation', def: 0, step: 0.1, dec: 1, unit: '°', tip: 'Turned around its middle, in degrees' },
  cropL: { label: 'Left', def: 0, min: 0, max: 1, step: 0.001, dec: 3, tip: 'How much of the picture is cut off at the left (a share of its width)' },
  cropR: { label: 'Right', def: 0, min: 0, max: 1, step: 0.001, dec: 3, tip: 'How much is cut off at the right' },
  cropT: { label: 'Top', def: 0, min: 0, max: 1, step: 0.001, dec: 3, tip: 'How much is cut off at the top (a share of its height)' },
  cropB: { label: 'Bottom', def: 0, min: 0, max: 1, step: 0.001, dec: 3, tip: 'How much is cut off at the bottom' },
  opacity: { label: 'Opacity', def: 100, min: 0, max: 100, step: 1, dec: 0, unit: '%', tip: 'How see-through: 100 % solid, 0 % gone (what is under it shows)' },
  volume: { label: 'Volume', def: 100, min: 0, max: 400, step: 1, dec: 0, unit: '%', tip: 'How loud: 100 % as recorded, 0 % silent' },
  pan: { label: 'Pan', def: 0, min: -100, max: 100, step: 1, dec: 0, unit: '%', tip: 'Left or right: −100 % only the left speaker, 0 the middle, 100 % only the right' },
};

/* ───── video effects: a stack on a clip, each with its own values (effects.ts draws them on the graphics card) ───── */
export interface Effect { id: string; kind: string; on: boolean; p: Record<string, Prop> }
export const FX: Record<string, { label: string; tip: string; params: Record<string, Def> }> = {
  blur: { label: 'Blur', tip: 'Softens the picture', params: { amount: { label: 'Amount', def: 0.2, min: 0, max: 1, step: 0.01, dec: 2, tip: 'How soft: 0 sharp, 1 very blurry' } } },
  sharpen: { label: 'Sharpen', tip: 'Crisper edges', params: { amount: { label: 'Amount', def: 0.5, min: 0, max: 3, step: 0.01, dec: 2, tip: 'How much sharper' } } },
  color: { label: 'Color correct', tip: 'Exposure, contrast, saturation and white balance', params: {
    exposure: { label: 'Exposure', def: 0, min: -4, max: 4, step: 0.05, dec: 2, tip: 'Brighter or darker, in stops (1 = twice as bright)' },
    contrast: { label: 'Contrast', def: 1, min: 0, max: 3, step: 0.01, dec: 2, tip: '1 as it is; more: darker darks and brighter lights' },
    saturation: { label: 'Saturation', def: 1, min: 0, max: 3, step: 0.01, dec: 2, tip: '1 as it is, 0 gray, 2 twice as colorful' },
    temp: { label: 'Temperature', def: 0, min: -1, max: 1, step: 0.01, dec: 2, tip: 'Cooler (−, bluer) or warmer (+, more orange)' },
    tint: { label: 'Tint', def: 0, min: -1, max: 1, step: 0.01, dec: 2, tip: 'Greener (−) or more magenta (+)' },
  } },
  bc: { label: 'Brightness and contrast', tip: 'Simple brightness and contrast', params: {
    brightness: { label: 'Brightness', def: 0, min: -1, max: 1, step: 0.01, dec: 2, tip: 'Lifts or lowers everything: 0 as it is' },
    contrast: { label: 'Contrast', def: 1, min: 0, max: 3, step: 0.01, dec: 2, tip: '1 as it is' },
  } },
  mirror: { label: 'Mirror', tip: 'Flips the picture', params: {
    flipX: { label: 'Left to right', def: 1, min: 0, max: 1, step: 1, dec: 0, toggle: true, tip: 'Flip it left to right' },
    flipY: { label: 'Upside down', def: 0, min: 0, max: 1, step: 1, dec: 0, toggle: true, tip: 'Flip it upside down' },
  } },
  vignette: { label: 'Vignette', tip: 'Darker corners', params: {
    amount: { label: 'Amount', def: 0.5, min: 0, max: 1, step: 0.01, dec: 2, tip: 'How dark the corners get' },
    size: { label: 'Size', def: 0.6, min: 0, max: 1, step: 0.01, dec: 2, tip: 'How much of the middle stays untouched' },
    soft: { label: 'Softness', def: 0.5, min: 0.01, max: 1, step: 0.01, dec: 2, tip: 'How gradually it darkens' },
  } },
};

/* ───── sound effects (step 8): on sound clips, in this order whatever order they were added in: noise removal, then EQ ───── */
export const AFX: Record<string, { label: string; tip: string; params: Record<string, Def> }> = {
  denoise: { label: 'Noise removal', tip: 'Turns down steady background noise (hum, hiss, fans, room tone): ClipForge listens to the clip’s quietest moments to learn what the noise sounds like', params: {
    amount: { label: 'Amount', def: 60, min: 0, max: 100, step: 1, dec: 0, unit: '%', tip: 'How far the noise goes down: 0 % untouched, 100 % about 30 dB quieter (too much can make voices sound thin or watery)' },
  } },
  eq: { label: 'EQ', tip: 'Bass, middle and treble, and a low cut for rumble', params: {
    lowCut: { label: 'Low cut', def: 0, min: 0, max: 500, step: 5, dec: 0, unit: ' Hz', tip: 'Takes away everything deeper than this (rumble, wind, handling noise; 80 Hz suits most voices). 0: off' },
    bass: { label: 'Bass', def: 0, min: -18, max: 18, step: 0.5, dec: 1, unit: ' dB', tip: 'The deep sounds (around 120 Hz and below): + fuller, − thinner' },
    mid: { label: 'Middle', def: 0, min: -18, max: 18, step: 0.5, dec: 1, unit: ' dB', tip: 'The middle (around 1 kHz), where voices are: + more forward, − softer' },
    treble: { label: 'Treble', def: 0, min: -18, max: 18, step: 0.5, dec: 1, unit: ' dB', tip: 'The high sounds (around 8 kHz and up): + brighter and clearer, − duller' },
  } },
};
export const AFX_ORDER = ['denoise', 'eq'];
/** An effect's description, whether it works on the picture or the sound. */
export const fxDef = (kind: string) => FX[kind] ?? AFX[kind];

/* ───── transitions: at a cut (on the clip coming in, centered on its start) or at a clip's end with nothing after ───── */
export interface Transition { kind: string; dur: number }
export const TRANSITIONS: Record<string, { label: string; tip: string }> = {
  dissolve: { label: 'Cross dissolve', tip: 'One picture fades into the next' },
  dipBlack: { label: 'Dip to black', tip: 'Fades to black, then up into the next' },
  dipWhite: { label: 'Dip to white', tip: 'Fades to white, then into the next' },
  wipe: { label: 'Wipe', tip: 'The next picture wipes across from the left' },
  push: { label: 'Push', tip: 'The next picture pushes the last one out to the left' },
  zoom: { label: 'Zoom', tip: 'The next picture zooms in as it fades in' },
};
/** Premiere's default length. */
export const TRANSITION_LENGTH = 1;

/* ───── values at a time ───── */
const smooth = (u: number) => u * u * (3 - 2 * u);
/** A value at `rel` seconds into its clip (keys between: linear, eased or held). */
export function at(p: Prop | undefined, def: number, rel: number): number {
  if (!p) return def;
  const k = p.k;
  if (!k?.length) return p.v;
  if (rel <= k[0].t) return k[0].v;
  for (let i = 0; i + 1 < k.length; i++) {
    const a = k[i], b = k[i + 1];
    if (rel < b.t) { if (a.e === 'hold') return a.v; const u = (rel - a.t) / Math.max(1e-9, b.t - a.t); return a.v + (b.v - a.v) * (a.e === 'ease' ? smooth(u) : u); }
  }
  return k[k.length - 1].v;
}
/** A clip's value of `name` at sequence time `t`. */
export const val = (c: Clip, name: string, t: number) => at(c.p?.[name], DEFS[name].def, t - c.start);
export const fxVal = (c: Clip, e: Effect, name: string, t: number) => at(e.p[name], fxDef(e.kind).params[name].def, t - c.start);
export const animated = (p: Prop | undefined) => !!p?.k?.length;
const eps = 1e-4;
/** The key at `rel` (within a hair), if any. */
export const keyAt = (p: Prop | undefined, rel: number) => p?.k?.find((k) => Math.abs(k.t - rel) < eps) ?? null;
/** Set a value at `rel`: a new or changed key when the value is keyframed, the one value otherwise (Premiere's stopwatch). */
export function setAt(holder: Record<string, Prop>, name: string, def: number, rel: number, v: number) {
  const p = (holder[name] ??= { v: def });
  if (!p.k?.length) { p.v = v; return; }
  const k = keyAt(p, rel); if (k) k.v = v; else { p.k.push({ t: rel, v }); p.k.sort((a, b) => a.t - b.t); }
}
/** The ◆ button: a key at `rel` comes or goes (the first one turns keyframing on, the last off, keeping its value). */
export function toggleKey(holder: Record<string, Prop>, name: string, def: number, rel: number) {
  const p = (holder[name] ??= { v: def }), k = keyAt(p, rel);
  if (k) { p.k = p.k!.filter((x) => x !== k); if (!p.k.length) { p.v = k.v; delete p.k; } return false; }
  const v = at(p, def, rel); (p.k ??= []).push({ t: rel, v }); p.k.sort((a, b) => a.t - b.t); return true;
}
/** Every key time of a clip (its own values and its effects'), relative to its start. */
export function keyTimes(c: Clip): number[] {
  const s = new Set<number>();
  for (const p of Object.values(c.p ?? {})) for (const k of p.k ?? []) s.add(+k.t.toFixed(4));
  for (const e of c.fx ?? []) for (const p of Object.values(e.p)) for (const k of p.k ?? []) s.add(+k.t.toFixed(4));
  return [...s].sort((a, b) => a - b);
}
/** Keys past a clip's new length are kept (they come back when it is lengthened again), as in Premiere. */
export const inside = (c: Clip, rel: number) => rel >= -eps && rel <= endOf(c) - c.start + eps;
/** Whether a clip changes its picture at all (smart rendering and the fast path use this). */
export function plain(c: Clip) {
  return !c.fx?.some((e) => e.on) && !c.tin && !c.tout && Object.entries(c.p ?? {}).every(([n, p]) => !p.k?.length && Math.abs(p.v - DEFS[n].def) < 1e-9);
}
