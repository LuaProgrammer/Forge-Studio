// "Go to": move the camera straight to objects (Layers panel, canvas menu). The view centers on them and zooms out
// only when they don't fit; it never zooms in, so a small object isn't blown up to fill the screen.
import type { Editor } from '../core/editor';
import { selectionBounds } from '@forge/drawing/geometry/compute';

export function goTo(ed: Editor, ids: string[]) {
  const b = selectionBounds(ed.store, ids);
  if (!b) { ed.status('Nothing to go to: it is empty'); return; }
  const vp = ed.viewport, pad = 80;
  const fitZ = Math.min((vp.width - pad * 2) / Math.max(b.w, 1e-6), (vp.height - pad * 2) / Math.max(b.h, 1e-6));
  vp.zoom = Math.max(vp.minZoom(), Math.min(vp.zoom, fitZ > 0 ? fitZ : vp.zoom));
  vp.panX = vp.width / 2 - (b.x + b.w / 2) * vp.zoom;
  vp.panY = vp.height / 2 - (b.y + b.h / 2) * vp.zoom;
  ed.store.emit('view');
  ed.requestRender();
}
