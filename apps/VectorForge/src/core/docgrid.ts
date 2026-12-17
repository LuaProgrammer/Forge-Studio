// The document's grid: its own settings over the ones from Preferences › Canvas, as it is seen at a zoom.
// Drawing, snapping, guides and the Paint Bucket all ask here, so they always mean the same lines.
import { fullGrid, gridView, type FullGrid, type GridView } from '@forge/drawing/grid';
import type { DocGrid, VDocument } from '@forge/drawing/model/types';

/** What new grids start with (Preferences › Canvas; ui/prefs.ts keeps it up to date). */
export const gridDefaults: { value: Partial<DocGrid> } = { value: {} };

export const docGrid = (doc: Pick<VDocument, 'grid'>): FullGrid => fullGrid(doc.grid, gridDefaults.value);

/** The grid as drawn now, or null while it is hidden. `view`: the shorter side of the canvas on screen. */
export function shownGrid(doc: VDocument, zoom: number, view: number): GridView | null {
  return doc.grid?.show ? gridView(docGrid(doc), { w: doc.width, h: doc.height }, zoom, view) : null;
}

/** Change the document's grid. The first change writes its kind and size into the document, so it stays the same elsewhere. */
export function patchGrid(doc: VDocument, patch: Partial<DocGrid>) {
  const full = docGrid(doc);
  doc.grid = { ...(doc.grid ?? { ...gridDefaults.value }), type: full.type, spacing: full.spacing, show: full.show, ...patch };
}
