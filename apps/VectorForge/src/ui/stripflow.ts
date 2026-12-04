// The panel strip: a packed list of panel ids, top to bottom. It has no empty places and no separators.

/**
 * Put `id` (already on the strip, or new to it) at place `at`: before the button that is there now, `strip.length`
 * for the end. Places are counted on the strip as it is before the move; the others close up around it.
 */
export function placeOnStrip(strip: string[], id: string, at: number): string[] {
  const i = strip.indexOf(id);
  const out = strip.filter((x) => x !== id);
  out.splice(Math.max(0, Math.min(out.length, i >= 0 && i < at ? at - 1 : at)), 0, id);
  return out;
}
