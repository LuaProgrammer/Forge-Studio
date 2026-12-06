// Masking several selected layers with one of them (Illustrator's clipping mask, kept as After Effects' track
// matte): the chosen layer becomes the mask of every other selected layer and is hidden, so only its shape shows
// them. Which one masks: the first or last selected, or the biggest or smallest on the canvas.
import { P } from './model/project';
import { S, layerById, selLayers, topSelLayers } from '../state/app-state';
import { worldBox } from '../view/layer-box';

export type MaskPick = 'first' | 'last' | 'biggest' | 'smallest';
export const MASK_PICKS: [MaskPick, string][] = [['first', 'First selected'], ['last', 'Last selected'], ['biggest', 'Biggest'], ['smallest', 'Smallest']];

/** The selected layers in the order they were selected (groups count as one: their insides go with them). */
export function selectionOrder() {
  const top = new Set(topSelLayers().map((l) => l.id));
  return [...S.selSet].map(layerById).filter((l) => l && top.has(l.id));
}
/** The Mask submenu (canvas, Layers panel and Layer menu): command ids from app/commands.ts. */
export const MASK_MENU = { label: 'Mask', sub: [...MASK_PICKS.map(([k]) => 'mask.' + k), '-', 'mask.release'] };
const area = (L) => { const b = worldBox(L); return Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0); };

/** The layer that would mask the others for `pick` (null with fewer than two selected). */
export function maskLayerFor(pick: MaskPick) {
  const ls = selectionOrder();
  if (ls.length < 2) return null;
  if (pick === 'first') return ls[0];
  if (pick === 'last') return ls[ls.length - 1];
  const sized = ls.map((l) => [l, area(l)] as const).sort((a, b) => a[1] - b[1]);
  return (pick === 'smallest' ? sized[0] : sized[sized.length - 1])[0];
}

/** Mask the selection with one of its layers. Returns the mask and how many layers it now masks. */
export function maskSelection(pick: MaskPick) {
  const M = maskLayerFor(pick);
  if (!M) return null;
  const others = selectionOrder().filter((l) => l !== M);
  for (const L of others) { L.matte = M.id; L.matteMode = L.matteMode === 'inverted' ? 'inverted' : 'alpha'; }
  // The mask itself only shapes: hide it, and drop a mask it had on itself pointing at one of the masked layers.
  M.visible = false;
  if (M.matte && others.some((l) => l.id === M.matte)) M.matte = null;
  return { mask: M, count: others.length };
}

/** Whether any selected layer is masked, or masks others. */
export const selectionHasMask = () => selLayers().some((l) => l.matte || P.layers.some((o) => o.matte === l.id));

/** Take the masks off the selection; a mask that no longer masks anything is shown again. */
export function releaseMasks() {
  const ls = selLayers(), masks = new Set<string>();
  for (const L of ls) {
    if (L.matte) { masks.add(L.matte); L.matte = null; }
    for (const o of P.layers) if (o.matte === L.id) { o.matte = null; masks.add(L.id); }
  }
  for (const id of masks) { const M = layerById(id); if (M && !P.layers.some((o) => o.matte === id)) M.visible = true; }
  return masks.size;
}
