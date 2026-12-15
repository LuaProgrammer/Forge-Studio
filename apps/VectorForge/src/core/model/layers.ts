// Layer rules: layers only live at the top of the document (no sublayers), only layers carry a tag color, and every
// layer has one. Documents from older versions (or other apps) are brought in line when they are loaded.
import type { VDocument, VNode } from './types';

/** The colors new layers get in turn (Illustrator's layer colors). */
export const LAYER_COLORS = ['#4f80ff', '#ff4f4f', '#4fd34f', '#4fa8ff', '#ff4fff', '#ffcf4f', '#ff9a4f', '#9a4fff', '#4fd3c8', '#c84f7a'];

/** The next tag color for a new layer: the first palette color no layer uses yet, else by count. */
export function nextLayerColor(doc: VDocument): string {
  const used = new Set(Object.values(doc.nodes).filter((n) => n.type === 'layer').map((n) => n.tag?.toLowerCase()));
  const free = LAYER_COLORS.find((c) => !used.has(c));
  return free ?? LAYER_COLORS[used.size % LAYER_COLORS.length];
}

/**
 * Bring a document in line with the layer rules (in place):
 * - a layer inside anything else becomes a group (its name, look, lock and visibility stay);
 * - tags on anything but a layer are dropped;
 * - every layer without a tag gets one.
 * Returns true when something changed.
 */
export function normalizeLayers(doc: VDocument): boolean {
  let changed = false;
  for (const n of Object.values(doc.nodes) as VNode[]) {
    if (n.type === 'layer' && n.parent !== null) { (n as VNode).type = 'group'; changed = true; }
    if (n.type !== 'layer' && n.tag !== undefined) { delete n.tag; changed = true; }
  }
  for (const id of doc.root) {
    const n = doc.nodes[id];
    if (n?.type === 'layer' && !n.tag) { n.tag = nextLayerColor(doc); changed = true; }
  }
  return changed;
}
