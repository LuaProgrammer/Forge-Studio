// UV editor: the only file the rest of the app imports. Each entry point is guarded, so an error inside the editor
// closes it with a message instead of breaking painting (the editor's files import the app, never the reverse).
import { h, bus } from '../util';
import { toast } from '../ui/toast';
import * as UI from './ui';
import { UVE } from './state';
import * as OPS from './ops';
import * as TOPO from './topo';

function guard<T>(what: string, fn: () => T): T | undefined {
  try {
    const r = fn() as any;
    if (r && typeof r.catch === 'function') r.catch((e: any) => fail(what, e));
    return r;
  } catch (e) { fail(what, e); return undefined; }
}
function fail(what: string, e: any) {
  console.error('UV editor:', what, e);
  toast(`The UV editor ran into a problem (${what}: ${e?.message || e}) and closed. Painting is not affected.`, 'bad', undefined, 9000);
  try { UI.closeUVEditor('apply'); } catch { /* */ }
}
export const isUVEditorOpen = () => UVE.on;
export function toggleUVEditor() { guard('open', () => (UVE.on ? UI.closeUVEditor('apply') : UI.openUVEditor())); }
/** The 2D view bar's button. */
export function uvEditButton(): HTMLElement {
  const b = h('button.vp-uve', { type: 'button', title: 'UV editor: move, pack and unwrap this texture set’s UVs (paint follows)', 'aria-pressed': String(UVE.on), text: 'Edit UVs' });
  b.addEventListener('click', () => toggleUVEditor());
  const off = bus.on('uvedit', () => { if (!b.isConnected) { off(); return; } b.setAttribute('aria-pressed', String(UVE.on)); });
  return b;
}
/** Test hooks (`__sp.UVE`). */
export const uvEditTest = { UVE, UI, OPS, TOPO, open: () => UI.openUVEditor(), close: (how: 'apply' | 'override' | 'cancel' = 'apply') => UI.closeUVEditor(how), get t() { return UI._test; } };
