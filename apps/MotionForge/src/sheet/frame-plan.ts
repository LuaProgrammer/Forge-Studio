// The sheet's frame bookkeeping, with no canvas or DOM so it can be tested: which frames are skipped or held, what a
// named clip covers, which frames are empty or repeat another, and the clip table the Roblox Lua carries.

/** The parts of the sheet settings these helpers read. Frames are source frames (a composition frame, or a PNG's index). */
export interface FrameOpts {
  skip: number[];
  hold: Record<string, number>;
  clips: Clip[];
}
export interface Clip {
  name: string;
  /** First and last source frame (inclusive). */
  start: number;
  end: number;
  loop: boolean;
}

export const MAX_HOLD = 32;

export const holdOf = (o: Pick<FrameOpts, 'hold'>, f: number) => Math.max(1, Math.min(MAX_HOLD, Math.round(o.hold?.[f] ?? 1)));

/** The frames that stay after skipping, in order. */
export const keepFrames = (all: number[], skip: number[]) => { const s = new Set(skip); return all.filter((f) => !s.has(f)); };

/** Cell indexes in play order: a held frame's cell repeats. `range` limits it to cells first…last (a clip). */
export function playList(frames: number[], o: Pick<FrameOpts, 'hold'>, range?: [number, number] | null): number[] {
  const out: number[] = [], a = range ? range[0] : 0, b = range ? range[1] : frames.length - 1;
  for (let i = Math.max(0, a); i <= Math.min(frames.length - 1, b); i++) for (let k = holdOf(o, frames[i]); k > 0; k--) out.push(i);
  return out;
}

/** The cells (first, last — 0-based, inclusive) that a clip covers among the frames on the sheet, or null when none are in it. */
export function clipCells(clip: Pick<Clip, 'start' | 'end'>, frames: number[]): [number, number] | null {
  let first = -1, last = -1;
  const lo = Math.min(clip.start, clip.end), hi = Math.max(clip.start, clip.end);
  frames.forEach((f, i) => { if (f >= lo && f <= hi) { if (first < 0) first = i; last = i; } });
  return first < 0 ? null : [first, last];
}

/** Idle and hover go round; click plays once. Anything else loops. */
export const defaultLoop = (name: string) => !/^click|^press|^once/i.test(name.trim());

/** A name Lua and a PNG file can both carry, and that stays unique among `taken`. */
export function clipName(raw: string, taken: string[]): string {
  const base = (raw.trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'clip');
  let n = base, i = 2; while (taken.includes(n)) n = base + '_' + i++;
  return n;
}

export type FrameFlag = { kind: 'empty' } | { kind: 'same'; as: number };

/**
 * Flags from one signature per frame: `null` is a frame with nothing drawn, equal strings are identical pictures.
 * A repeat points at the first frame it matches.
 */
export function flagFrames(sigs: (string | null)[]): Map<number, FrameFlag> {
  const out = new Map<number, FrameFlag>(), first = new Map<string, number>();
  sigs.forEach((s, i) => {
    if (s === null) { out.set(i, { kind: 'empty' }); return; }
    const at = first.get(s);
    if (at === undefined) first.set(s, i); else out.set(i, { kind: 'same', as: at });
  });
  return out;
}

/** RGBA pixels → a signature, or null when every pixel is transparent. */
export function pixelSig(px: Uint8ClampedArray | number[]): string | null {
  let h = 2166136261 >>> 0, any = false;
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3]; if (a) any = true;
    // Hidden colour under a clear pixel doesn't make two frames different.
    const r = a ? px[i] : 0, g = a ? px[i + 1] : 0, b = a ? px[i + 2] : 0;
    h = Math.imul(h ^ r, 16777619); h = Math.imul(h ^ g, 16777619); h = Math.imul(h ^ b, 16777619); h = Math.imul(h ^ a, 16777619);
  }
  return any ? (h >>> 0).toString(36) + ':' + px.length : null;
}

/**
 * What "Remove" does for the flagged frames of `all` (parallel to `flags`' indexes).
 *  • empty: skipped.
 *  • repeat: skipped; with `keepTiming` a repeat that directly follows the frame it copies is folded into that
 *    frame's hold instead, so the animation lasts as long as before.
 */
export function removeFlagged(all: number[], flags: Map<number, FrameFlag>, o: FrameOpts, what: { empty?: boolean; same?: boolean; keepTiming?: boolean }): { skip: number[]; hold: Record<string, number>; removed: number } {
  const skip = new Set(o.skip), hold = { ...o.hold };
  let removed = 0;
  all.forEach((f, i) => {
    const fl = flags.get(i); if (!fl || skip.has(f)) return;
    if (fl.kind === 'empty' && what.empty) { skip.add(f); removed++; return; }
    if (fl.kind === 'same' && what.same) {
      if (what.keepTiming) {
        // Only a repeat of the picture just before it (after skips) can be folded into that frame's hold.
        let prev = i - 1; while (prev >= 0 && skip.has(all[prev])) prev--;
        const pf = prev >= 0 ? flags.get(prev) : undefined;
        const sameAsPrev = prev >= 0 && (prev === fl.as || (pf?.kind === 'same' && pf.as === fl.as));
        if (!sameAsPrev) return; // not next to its twin: removing it would change the timing, so it stays
        const target = all[prev];
        hold[target] = Math.min(MAX_HOLD, holdOf({ hold }, target) + holdOf({ hold }, f)); skip.add(f); removed++; return;
      }
      skip.add(f); removed++;
    }
  });
  for (const k of Object.keys(hold)) if (skip.has(+k) || hold[k] <= 1) delete hold[k];
  return { skip: [...skip].sort((a, b) => a - b), hold, removed };
}

/** The `clips = { … }` table of the Lua player: cells are 0-based, the comment gives the number shown on the sheet. */
export function luaClips(clips: Clip[], frames: number[]): { lines: string[]; names: string[] } {
  const found = clips.map((c) => ({ c, r: clipCells(c, frames) })).filter((x): x is { c: Clip; r: [number, number] } => !!x.r);
  const names = found.map((x) => x.c.name), hasIdle = names.includes('idle');
  const lines = found.map(({ c, r }) => `\t\t["${c.name}"] = { first = ${r[0]}, last = ${r[1]}, loop = ${c.loop}${!c.loop && hasIdle && c.name !== 'idle' ? ', after = "idle"' : ''} }, -- frames ${r[0] + 1}-${r[1] + 1} on the sheet`);
  return { lines, names };
}

/** A steady colour for a clip name (hue in degrees), the same on the sheet, in the frame strip and in the clip list. */
export function clipHue(name: string): number {
  let h = 0; for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % 360;
}
