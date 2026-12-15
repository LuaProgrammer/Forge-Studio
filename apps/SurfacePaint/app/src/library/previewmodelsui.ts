// Adding and removing your own thumbnail models (Edit › Preferences › Thumbnails, and the material card menu).
import { h, esc, bus } from '../util';
import { api } from '../io/api';
import { PREFS, setPrefs } from '../core/prefs';
import { modal, selectRow, btn, helpTip } from '../ui/widgets';
import { toast } from '../ui/toast';
import { icon } from '../ui/icons';
import { redrawMaterialThumbs } from '../io/library';
import { redrawFxThumbs } from './fxthumbs';
import { userModels, refreshPreviewModels, previewOptions, geometryFromFile, forgetPreviewModel, PREVIEW_ACCEPT, MAX_PREVIEW_TRIS, SPHERE, MASCOT, MASCOT_NAME, mascotState, checkMascot, SAMPLES_DIR, ensurePreviewModel, type PreviewModel } from './previewmodels';
import { BRAND } from '../brand';
import { S } from '../core/state';
import { M } from '../core/model';
import { cameraPresets } from '../viewport/campresets';

const HELP = `Library thumbnails are drawn on the <b>sphere</b>, on the <b>preview mascot</b> (the project <span class="mono">Projects\\preview-mascot.sfp</span> seen through its <i>Thumbnail</i> camera; while that file does not exist, the built-in head: edit it, or make any project the mascot, below), through a <b>sample project's camera</b> (like Substance's sample-head thumbnails: the sample's model seen through one of its camera presets, e.g. <i>Mascot Head · Thumbnail</i>, or the open project's own cameras once it is saved: <i>Name.sfp · thumbnail camera</i>), or on a model of your own.<br><br>
<b>Add a model</b> copies a .glb, .obj or .fbx file into <span class="mono">Library\\Custom Imports\\Preview Models</span>, so it stays even if you move the original.<br><br>
Good thumbnail models are small and simple (up to ${MAX_PREVIEW_TRIS.toLocaleString()} triangles) with UVs that don't overlap: smart material masks such as edge wear follow the model's edges and creases through its UVs. A model without UVs gets them laid out automatically.<br><br>
Materials, smart materials, generators and filters each have their own choice. Generators that follow edges and creases (edge wear, curvature…) show little on the sphere, so a model with edges suits them better. If a model goes missing, the sphere is used.`;

// ---------------------------------------------------------------- the preview mascot
const MASCOT_FILE = `Projects\\${MASCOT_NAME}.sfp`;
/** Open the mascot to change it: yours, or the built-in head under the mascot's name (Ctrl+S then makes it yours). */
export async function editMascot() {
  const { confirmDiscard } = await import('../ui/dialogs'); if (!(await confirmDiscard())) return;
  const P = await import('../io/project');
  const mine = await api.projects().then((r) => r.projects.some((p) => p.name.toLowerCase() === MASCOT_NAME)).catch(() => false);
  if (mine) { await P.openProjectByName(MASCOT_NAME); return; }
  const r = await fetch('/lib/' + (SAMPLES_DIR + '/' + BRAND.thumbnailSample).split('/').map(encodeURIComponent).join('/'));
  if (!r.ok) { toast('The built-in mascot is missing from Library\\Presets\\Sample Projects.', 'bad'); return; }
  await P.openProjectBlob(await r.blob(), MASCOT_NAME);
  toast(`This is the built-in mascot. Change it (or its model), then press Ctrl+S: it is saved as ${MASCOT_FILE} and thumbnails use it.`, 'ok', undefined, 12000);
}
/** Save a copy of the open project as the mascot (the open project stays as it is). */
export async function useProjectAsMascot() {
  if (!M.model) { toast('Open a project first.', 'bad'); return; }
  const cams = cameraPresets() as { name: string; thumb?: boolean }[];
  const cam = cams.find((c) => c.thumb) || cams.find((c) => c.name === BRAND.thumbnailCamera);
  const ok = await modal('Make this the preview mascot?', h('div', {},
    h('p', { html: `A copy of <b>${esc(S.name)}</b> is saved as <span class="mono">${MASCOT_FILE}</span>, and Library thumbnails are drawn on it.` +
      (await api.projects().then((r) => r.projects.some((p) => p.name.toLowerCase() === MASCOT_NAME)).catch(() => false) ? ' The mascot there now is replaced (a .bak copy is kept beside it).' : '') }),
    h('p.dim', { html: cam ? `Seen through its camera <b>${esc(cam.name)}</b>.` : `It has no thumbnail camera, so it is seen from the front at an angle. To choose the view, save a camera preset named <b>${esc(BRAND.thumbnailCamera)}</b> (Viewport › Camera presets) and do this again.` })),
    [{ label: 'Cancel', value: false }, { label: 'Make it the mascot', value: true, primary: true }], { width: 460 });
  if (!ok) return;
  try { const P = await import('../io/project'); await api.saveProject(MASCOT_NAME, await P.buildProjectZip()); }
  catch (e: any) { toast('Could not save it: ' + e.message, 'bad'); return; }
  if (![PREFS.matModel, PREFS.smartModel, PREFS.genModel, PREFS.filterModel].includes(MASCOT)) setPrefs({ smartModel: MASCOT });
  mascotState.checked = true; await checkMascot(); await ensurePreviewModel(MASCOT);
  toast(`${S.name} is the preview mascot now. Delete or rename ${MASCOT_FILE} to go back to the built-in one.`, 'ok', undefined, 9000);
}
async function showMascotFile() {
  try { const info = await api.info(); await api.openPath(info.projects); } catch (e: any) { toast('Could not open the folder: ' + e.message, 'bad'); }
}
/** The mascot's part of Preferences › Thumbnails. */
function mascotRows(): HTMLElement {
  const used = [PREFS.matModel, PREFS.smartModel, PREFS.genModel, PREFS.filterModel].includes(MASCOT);
  const which = !mascotState.checked ? (used ? 'Checking…' : `${MASCOT_FILE} if it exists, otherwise the built-in head`)
    : mascotState.yours ? `Yours: ${MASCOT_FILE}` : `The built-in head (there is no ${MASCOT_FILE})`;
  return h('div.mascot', {},
    h('div.row', {}, h('span', { html: `<b>Preview mascot</b> <span class="dim">· ${esc(which)}</span>` })),
    h('div.row.mascot-btns', {},
      btn('Edit the mascot', () => void editMascot(), 'small', 'Open it to repaint it or change its model and cameras; Ctrl+S saves it as your mascot'),
      btn('Use the open project', () => void useProjectAsMascot(), 'small', `Save a copy of the open project as ${MASCOT_FILE}`),
      btn('Show the file', () => void showMascotFile(), 'small', 'Open the Projects folder: delete or rename preview-mascot.sfp there to go back to the built-in head')));
}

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
      mascotRows(),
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
  if (!mascotState.checked && [PREFS.matModel, PREFS.smartModel, PREFS.genModel, PREFS.filterModel].includes(MASCOT)) void ensurePreviewModel(MASCOT).then(() => bus.emit('preview-models'));
  if (!userModels.length) void refreshPreviewModels();
  return root;
}
