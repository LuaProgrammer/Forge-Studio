// The panel strip as a row of blocks, arranged like the Commands bar: panel ids, '-' separators between groups and '_'
// empty blocks (where a button was taken from, or room left on purpose).

export const STRIP_GAP = '_';
export const STRIP_SEP = '-';

/** Where a panel goes on the strip: into an empty block, beside a block, or after everything (leaving `blocks` empty). */
export type StripTo = { kind: 'gap'; idx: number } | { kind: 'side'; idx: number; after: boolean } | { kind: 'end'; blocks: number };

/** No leading, trailing or doubled separators, and no empty blocks at the end. */
export function tidyStrip(strip: string[]): string[] {
  const out = strip.filter((x, i, a) => !(x === STRIP_SEP && (i === 0 || a[i - 1] === STRIP_SEP)));
  while (out.length && (out[out.length - 1] === STRIP_GAP || out[out.length - 1] === STRIP_SEP)) out.pop();
  while (out[0] === STRIP_SEP) out.shift();
  return out;
}

/** Move (or add) `id`. Its old place stays empty; nothing else shifts unless it is put between two buttons. */
export function placeOnStrip(strip: string[], id: string, to: StripTo): string[] {
  const f = [...strip], i = f.indexOf(id);
  if (to.kind === 'gap' && to.idx === i) return f;
  if (i >= 0) f[i] = STRIP_GAP;
  if (to.kind === 'gap') f[to.idx] = id;
  else if (to.kind === 'side') {
    const at = to.idx + (to.after ? 1 : 0);
    // Beside its own old place (or an empty block): into it. Otherwise the rest moves along.
    if (i >= 0 && (at === i || at === i + 1)) f[i] = id;
    else if (f[at] === STRIP_GAP) f[at] = id;
    else if (at > 0 && f[at - 1] === STRIP_GAP && to.kind === 'side' && !to.after) f[at - 1] = id;
    else f.splice(at, 0, id);
  } else f.push(...Array<string>(Math.max(0, to.blocks)).fill(STRIP_GAP), id);
  return tidyStrip(f);
}

/** Take a button off the strip, leaving its place empty. */
export function liftFromStrip(strip: string[], id: string): string[] {
  return tidyStrip(strip.map((x) => (x === id ? STRIP_GAP : x)));
}
