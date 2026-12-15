// Snapping while a drawing tool is only hovering (Inkscape): before you press, the snap indicator already shows
// where the press would land (a node, a path, an object or shape center, the artboard's corners and center, a
// guide, the grid…), so a new shape can start exactly on something. The press then uses the same point.
import type { Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo } from '../editor';

/** Show (and return) where a press at the pointer would snap. Alt: no snapping. */
export function hoverSnap(ed: Editor, e: PointerInfo): Vec {
  ed.snapper.fresh(ed.viewport.visibleWorld());
  const r = ed.snapper.snapPoint(e.world, ed.viewport.zoom, !!e.free, 'point');
  ed.overlay.lines = r.lines;
  ed.requestRender();
  return r.p;
}

/** Leave hover snapping (the tool is put away or a drag starts something else). */
export function clearHoverSnap(ed: Editor) {
  if (!ed.snapper.hint && !ed.overlay.lines.length) return;
  ed.snapper.hint = null;
  ed.overlay.lines = [];
  ed.requestRender();
}
