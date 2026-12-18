// A sequence: its size and frame rate. New projects start from a starter (the spec's long-form sizes and a vertical one
// for TikTok, Shorts and Reels), or from one the user saved under a name.
import { PREFS, setPrefs } from './prefs';

export interface Starter { id: string; name: string; w: number; h: number; fps: number; /** The export preset it goes with. */ preset: string; mine?: boolean }
export interface Sequence { name: string; w: number; h: number; fps: number; preset: string; /** Length shown on the timeline, seconds. */ length: number }

export const STARTERS: Starter[] = [
  { id: 'long1080', name: 'Long form 1080p', w: 1920, h: 1080, fps: 60, preset: 'youtube1080' },
  { id: 'long1440', name: 'Long form 1440p', w: 2560, h: 1440, fps: 60, preset: 'youtube1440' },
  { id: 'long4k', name: 'Long form 4K', w: 3840, h: 2160, fps: 60, preset: 'youtube4k' },
  { id: 'short', name: 'Short form (vertical)', w: 1080, h: 1920, fps: 30, preset: 'shorts' },
];
/** Frame rates a sequence can have (23.976 to 120). */
export const RATES = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60, 90, 100, 120];

export const starters = (): Starter[] => [...STARTERS, ...(PREFS.starters ?? []).map((s) => ({ ...s, mine: true }))];
export function saveStarter(s: Omit<Starter, 'id' | 'mine'>): Starter {
  const list = PREFS.starters ?? [], same = list.find((x) => x.name.toLowerCase() === s.name.toLowerCase());
  const id = same?.id ?? `mine:${Date.now().toString(36)}`;
  const st = { ...s, id };
  setPrefs({ starters: [...list.filter((x) => x.id !== id), st] });
  return st;
}
export function removeStarter(id: string) { setPrefs({ starters: (PREFS.starters ?? []).filter((x) => x.id !== id) }); }

export const aspect = (s: { w: number; h: number }) => { const g = (a: number, b: number): number => (b ? g(b, a % b) : a); const d = g(s.w, s.h); return `${s.w / d}:${s.h / d}`; };
export const vertical = (s: { w: number; h: number }) => s.h > s.w;
/** "00:01:23:12" at the sequence's frame rate. */
export function timecode(t: number, fps: number) {
  const f = Math.round(fps), fr = Math.floor(t * fps + 1e-6), sec = Math.floor(fr / f);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(sec / 3600))}:${p(Math.floor(sec / 60) % 60)}:${p(sec % 60)}:${p(fr % f)}`;
}

/** The sequence being edited (null: the start screen shows). */
export const seq: { cur: Sequence | null; listeners: (() => void)[] } = { cur: null, listeners: [] };
export function setSequence(s: Sequence | null) { seq.cur = s; for (const f of seq.listeners) f(); }
export function changed() { for (const f of seq.listeners) f(); }
export const onSequence = (f: () => void) => seq.listeners.push(f);
