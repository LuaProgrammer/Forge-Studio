// The composition or the selected layers out of MotionForge as a drawing: on the clipboard (VectorForge and SurfacePaint
// paste it, and so does any app that takes SVG), as a VectorForge file, or as an SVG.
import { withSubtree } from '@forge/motion/core/groups';
import { P } from '@forge/motion/core/model/project';
import { safeName } from '@forge/motion/core/util';
import { drawLayerContent } from '@forge/motion/render/draw';
import { S, topSelLayers } from '../state/app-state';
import { toast } from '../ui/components/toast';
import { embedBundle } from '@forge/drawing/exchange';
import { bundleSvg, documentSvg } from './drawing-svg';
import { Exporter } from './exporter';
import { KINDS } from './files';
import { compositionToDocument, layersToDrawing, pictureOf, setPictureHook } from './drawing-export';

setPictureHook((L, ev, t) => pictureOf(L, ev, (c) => drawLayerContent(c, L, { ...ev, opacity: 100 }, t, undefined, 1, true)));

/** The selected layers as an SVG that carries the objects and the layers themselves. */
export function selectionDrawing(): { svg: string; notes: string[] } {
  const { bundle, notes } = layersToDrawing(withSubtree(topSelLayers()), S.t);
  return { svg: embedBundle(bundleSvg(bundle), bundle), notes };
}

const told = (what: string, notes: string[]) => (notes.length ? `${what} — ${notes.join(' · ')}` : what);
/** File › Export as a VectorForge drawing: the current frame, every object still editable there. */
export async function exportVforge() {
  const { doc, notes } = compositionToDocument(S.t);
  await Exporter.save(new Blob([JSON.stringify(doc)], { type: 'application/json' }), `${safeName(P.name)}.vforge`, KINDS.vforge, told('Exported this frame', notes));
}
/** File › Export as SVG: the current frame. */
export async function exportSvg() {
  const { doc, notes } = compositionToDocument(S.t);
  try { await Exporter.save(new Blob([documentSvg(doc)], { type: 'image/svg+xml' }), `${safeName(P.name)}.svg`, KINDS.svg, told('Exported this frame', notes)); } catch (e) { console.error(e); toast('Could not make the SVG: ' + (e as Error).message, 3000); }
}
