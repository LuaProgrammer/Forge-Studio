// Adding and removing your own thumbnail models (Edit › Preferences › Thumbnails, and the material card menu).
import { h, esc, bus } from '../util';
import { api } from '../io/api';
import { PREFS, setPrefs } from '../core/prefs';
import { modal, selectRow, btn, helpTip } from '../ui/widgets';
import { toast } from '../ui/toast';
import { icon } from '../ui/icons';
import { redrawMaterialThumbs } from '../io/library';
import { redrawFxThumbs } from './fxthumbs';
import { userModels, refreshPreviewModels, previewOptions, geometryFromFile, forgetPreviewModel, PREVIEW_ACCEPT, MAX_PREVIEW_TRIS, SPHERE, type PreviewModel } from './previewmodels';

const HELP = `Library thumbnails are drawn on the <b>sphere</b>, through a <b>sample project's camera</b> (like Substance's sample-head thumbnails: the sample's model seen through one of its camera presets, e.g. <i>Mascot Head · Thumbnail</i>, or the open project's own cameras once it is saved: <i>Name.sfp · thumbnail camera</i>), or on a model of your own.<br><br>
<b>Add a model</b> copies a .glb, .obj or .fbx file into <span class="mono">Library\\Custom Imports\\Preview Models</span>, so it stays even if you move the original.<br><br>
Good thumbnail models are small and simple (up to ${MAX_PREVIEW_TRIS.toLocaleString()} triangles) with UVs that don't overlap: smart material masks such as edge wear follow the model's edges and creases through its UVs. A model without UVs gets them laid out automatically.<br><br>
Materials, smart materials, generators and filters each have their own choice. Generators that follow edges and creases (edge wear, curvature…) show little on the sphere, so a model with edges suits them better. If a model goes missing, the sphere is used.`;

/** The four thumbnail model choices. */
const USES = [
  { k: 'matModel', l: 'Materials', short: 'materials' },
  { k: 'smartModel', l: 'Smart materials', short: 'smart materials', title: 'Their masks follow the model\u2019s edges and creases' },
  { k: 'genModel', l: 'Generators', short: 'generators', title: 'Edge and crease generators (edge wear, curvature…) need a model with edges: on the sphere they show little' },
  { k: 'filterModel', l: 'Filters', short: 'filters' },
] as const;

/** Pick a model file, check it, copy it into the Library, then offer to use it. */
export async function addPreviewModel() {
  const inp = h('input', { type: 'file', accept: PREVIEW_ACCEPT }) as HTMLInputElement;
  const file = await new Promise<File | null>((res) => { inp.addEventListener('change', () => res(inp.files?.[0] || null)); inp.addEventListener('cancel', () => res(null)); inp.click(); });
  if (!file) return;
  const ext = file.name.split('.').pop()!.toLowerCase();
  if (!PREVIEW_ACCEPT.includes('.' + ext)) { toast('Use a .glb, .obj or .fbx file (a .gltf with separate files can be saved as .glb in Blender).', 'bad', undefined, 8000); return; }
  const data = await file.arrayBuffer();
  // read it here first: a file that cannot be used is not copied into the Library
  let info: { tris: number; unwrapped: boolean };
  try { const r = await geometryFromFile(file.name, data.slice(0)); r.geo.dispose(); info = r; }
  catch (e: any) { toast(`Could not use ${file.name}: ${e?.message || e}`, 'bad', undefined, 10000); return; }
  let res: { rel: string; name: string };
  try { res = await api.putPreviewModel(file.name, data); }
  catch (e: any) { toast('Could not save it in the Library: ' + e.message, 'bad'); return; }
  const kind: PreviewModel = 'custom:' + res.rel;
  const replaced = userModels.some((m) => m.rel === res.rel);
  forgetPreviewModel(kind); await refreshPreviewModels();
  if (replaced) { if (PREFS.matModel === kind) redrawMaterialThumbs(); redrawFxThumbs(kind); }
  const v = await modal(replaced ? `${res.name} updated` : `${res.name} added`, h('p', { html: `${info.tris.toLocaleString()} triangles${info.unwrapped ? ', UVs laid out automatically (the file had none)' : ''}. Use it for:` }),
    [{ label: 'Not now', value: '' }, { label: 'Choose in Preferences', value: 'choose' }, { label: 'Use it for everything', value: 'all', primary: true }], { width: 460 });
  if (v === 'all') setPrefs({ matModel: kind, smartModel: kind, genModel: kind, filterModel: kind });
  // from the card menu: open Preferences at the model lists (from Preferences they are already in view)
  if (v === 'choose' && !document.querySelector('.thumbprefs')) { const { preferencesDialog } = await import('../ui/dialogs'); void preferencesDialog(); setTimeout(() => document.querySelector('.thumbprefs')?.scrollIntoView({ block: 'center' }), 200); }
}

/** Move one of your models to the Recycle Bin; whatever used it goes back to the sphere. */
export async function removePreviewModel(rel: string) {
  const m = userModels.find((x) => x.rel === rel); if (!m) return;
  const ok = await modal(`Remove ${m.name}?`, h('p', { html: `It goes to the Recycle Bin, so you can still get it back from there.<br><span class="mono dim">Library\\${esc(rel.replace(/\//g, '\\'))}</span>` }),
    [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, danger: true, primary: true }], { width: 420 });
  if (!ok) return;
  try { await api.deleteAsset(rel); } catch (e: any) { toast('Could not remove it: ' + e.message, 'bad'); return; }
  const kind: PreviewModel = 'custom:' + rel;
  for (const k of USES.map((u) => u.k)) if (PREFS[k] === kind) setPrefs({ [k]: SPHERE });
  forgetPreviewModel(kind); await refreshPreviewModels();
  toast(m.name + ' moved to the Recycle Bin', 'ok');
}

/** The Thumbnails part of Preferences: the two model lists, your models, and Add a model. Redraws itself when the list changes. */
export function thumbnailPrefs(): HTMLElement {
  const root = h('div.thumbprefs');
  let offs: (() => void)[] = [];
  const draw = () => {
    // the Preferences window was closed: stop listening
    if (!root.isConnected && root.childElementCount) { offs.forEach((f) => f()); offs = []; return; }
    const opts = previewOptions();
    root.replaceChildren(
      h('div.row.thumbprefs-head', {}, h('span.dim', { text: 'The model Library thumbnails are drawn on' }), helpTip(HELP, 'Thumbnail models')),
      ...USES.map((u) => selectRow(u.l + ' shown on', opts, () => PREFS[u.k], (v) => setPrefs({ [u.k]: v }), (u as any).title || '')),
      userModels.length ? h('div.thumbmodels', {}, ...userModels.map((m) => h('div.thumbmodel', {},
        h('span.thumbmodel-ic', { html: icon('cube', 13) }), h('span.thumbmodel-name', { text: m.name, title: 'Library\\' + m.rel.replace(/\//g, '\\') }),
        h('span.dim.thumbmodel-use', { text: USES.length && USES.every((u) => PREFS[u.k] === 'custom:' + m.rel) ? 'everything' : USES.filter((u) => PREFS[u.k] === 'custom:' + m.rel).map((u) => u.short).join(' · ') }),
        btn('', () => removePreviewModel(m.rel), 'small ghost icon-only', 'Remove (to the Recycle Bin)'),
      ))) : '',
      h('div.row', {}, btn('Add a model…', () => addPreviewModel(), 'small')),
    );
    // the remove buttons are icon-only
    root.querySelectorAll<HTMLElement>('.thumbmodel .icon-only').forEach((b) => { b.innerHTML = icon('trash', 13); b.setAttribute('aria-label', 'Remove'); });
  };
  draw(); offs = [bus.on('preview-models', draw), bus.on('prefs', draw)];
  if (!userModels.length) void refreshPreviewModels();
  return root;
}
