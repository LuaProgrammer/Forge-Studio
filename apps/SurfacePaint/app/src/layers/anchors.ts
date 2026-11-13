// Anchor points, like Substance Painter's: a layer (or folder) marked as an anchor captures the stack as it looks
// there, and layers ABOVE it can read that capture: Anchor reference and Fill mask effects, a fill layer's channel,
// and the Micro details of edge / dirt generators. An anchor that ends up above a reader no longer feeds it (the
// reference shows as broken until it is moved back below). An anchor's name starts as its layer's name.
import { S, allLayers, walk, findLayer, type Layer, type MaskEffect } from '../core/state';

export const anchorLayers = () => allLayers().filter((L) => L.anchor);
export const anchorLabel = (A: Layer) => ((A as any).anchorName as string | undefined) || A.name;

/** Stack positions: each layer's index in the bottom-first walk and the last index of its subtree (folders). */
function positions() {
  const pos = new Map<number, [number, number]>(); const list = [...walk()];
  list.forEach(({ L }, i) => pos.set(L.id, [i, i]));
  const end = (L: Layer): number => { const p = pos.get(L.id)!; if (L.type === 'folder' && L.children.length) p[1] = Math.max(...L.children.map(end)); return p[1]; };
  for (const L of S.layers) end(L);
  return pos;
}
/** Is anchor A composited before reader L (below it, or inside L when L is a folder)? */
export function anchorIsBelow(A: Layer, L: Layer): boolean {
  if (A === L) return false;
  const pos = positions(); const a = pos.get(A.id), l = pos.get(L.id); if (!a || !l) return false;
  if (a[0] > l[0] && a[0] <= l[1]) return true;   // inside the reading folder
  return a[1] < l[0];
}
export const anchorsBelow = (L: Layer | null) => (L ? anchorLayers().filter((A) => anchorIsBelow(A, L)) : []);

export type AnchorUse = { L: Layer; e?: MaskEffect; ch?: string; what: string };
/** Everything that reads anchor A (for its properties: "Used by"). */
export function anchorUsers(A: Layer): AnchorUse[] {
  const out: AnchorUse[] = [];
  for (const L of allLayers()) {
    for (const e of L.mask?.effects || []) {
      if (e.type === 'anchor' && e.p.layer === A.id) out.push({ L, e, what: 'Anchor reference (mask)' });
      else if (e.type === 'generator' && e.p.anchor === A.id) out.push({ L, e, what: 'Micro details (mask generator)' });
      else if (e.type === 'fill' && e.p.mode === 'anchor' && e.p.anchor === A.id) out.push({ L, e, what: 'Fill (mask)' });
    }
    if (L.type === 'fill') for (const [ch, fc] of Object.entries(L.fill.ch)) if ((fc as any)?.anchor === A.id) out.push({ L, ch, what: 'Fill channel' });
  }
  return out;
}
/** A reference is broken when its anchor is gone or above the reader. */
export function anchorState(id: number | null | undefined, reader: Layer): 'none' | 'ok' | 'gone' | 'above' {
  if (id == null) return 'none';
  const A = findLayer(id)?.L; if (!A || !A.anchor) return 'gone';
  return anchorIsBelow(A, reader) ? 'ok' : 'above';
}
