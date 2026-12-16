// UV editor: the only file the rest of the app imports. Each entry point is guarded, so an error inside the editor
// closes it with a message instead of breaking painting (the editor's files import the app, never the reverse).
import { h, bus } from '../util';
import { toast } from '../ui/toast';
import * as UI from './ui';
import * as PANELS from './panels';
import { UVE } from './state';
import * as OPS from './ops';
import * as TOPO from './topo';
import * as SOLVE from './solve';
import * as PACKSHAPE from './packshape';

function guard<T>(what: string, fn: () => T): T | undefined {
  try {
    const r = fn() as any;
    if (r && typeof r.catch === 'function') r.catch((e: any) => fail(what, e));
    return r;
  } catch (e) { fail(what, e); return undefined; }
}
function fail(what: string, e: any) {
  console.error('UV editor:', what, e);
  toast(`UV Editing ran into a problem (${what}: ${e?.message || e}) and closed. Painting is not affected.`, 'bad', undefined, 9000);
  try { UI.closeUVEditor('apply'); } catch { /* */ }
}
export const isUVEditorOpen = () => UVE.on;
export const openUVEditing = () => guard('open', () => UI.openUVEditor());
export const closeUVEditing = () => guard('close', () => UI.closeUVEditor('apply'));
/** The UV Editing workspace's dock panels (they live only in its own layout). */
export function uvPanelDefs() {
  return [
    { id: 'uvtools', title: 'UV tools', icon: 'uv', el: PANELS.toolsEl, apps: ['uv' as const] },
    { id: 'uvinfo', title: 'UV status', icon: 'uv', el: PANELS.infoEl, apps: ['uv' as const] },
  ];
}
/** UV Editing's entry in the 2D background menu: show the painted texture under the UVs or not. */
export function uvBgMenuItems(): { label: string; checked: boolean; run: () => void }[] {
  if (!UVE.on) return [];
  return [{ label: 'Show the texture under the UVs', checked: UVE.tex, run: () => guard('background', () => UI.setTex(!UVE.tex)) }];
}
/** Its tool strip (shown in place of the painting tools) and tool bar. */
export const uvToolStrip = () => PANELS.stripEl;
export function uvToolbar(): HTMLElement | null { if (!UVE.on) return null; try { PANELS.render(); return PANELS.barEl; } catch (e) { console.error(e); return null; } }
export function toggleUVEditor() { guard('open', () => (UVE.on ? UI.closeUVEditor('apply') : UI.openUVEditor())); }
/** The 2D view bar's button. */
export function uvEditButton(): HTMLElement {
  const b = h('button.vp-uve', { type: 'button', title: 'UV Editing: move, fix, unwrap and pack this texture set’s UVs (paint follows)', 'aria-pressed': String(UVE.on), text: 'Edit UVs' });
  b.addEventListener('click', () => toggleUVEditor());
  const off = bus.on('uvedit', () => { if (!b.isConnected) { off(); return; } b.setAttribute('aria-pressed', String(UVE.on)); });
  return b;
}
/** Test hooks (`__sp.UVE`). */
export const uvEditTest = { UVE, UI, OPS, TOPO, SOLVE, PANELS, PACKSHAPE, open: () => UI.openUVEditor(), close: (how: 'apply' | 'override' | 'cancel' = 'apply') => UI.closeUVEditor(how), get t() { return UI._test; } };
