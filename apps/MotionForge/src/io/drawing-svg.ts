import { bundleToDocument, type NodeBundle } from '@forge/drawing/exchange';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { Store } from '@forge/drawing/model/store';
import type { VDocument } from '@forge/drawing/model/types';

/** A bundle drawn as an SVG, cut to its objects. */
export function bundleSvg(b: NodeBundle): string {
  const doc = bundleToDocument(b), ids = doc.root.filter((id) => doc.nodes[id].visible);
  return exportSVG(new Store(doc, true), { ids: ids.length ? ids : doc.root, inkscape: false });
}
export const documentSvg = (doc: VDocument) => exportSVG(new Store(doc, true));
