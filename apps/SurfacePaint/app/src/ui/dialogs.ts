import { meshThumb, meshThumbCount, clearMeshThumbs } from './meshthumbs';
import { quickOn } from '../layers/quickmask';
import { quickHooks } from '../layers/layers';
import { BRAND, logoImg } from '../brand';
// Larger dialogs: new project, open project, export, crash recovery, help.
import { thumbnailPrefs } from '../library/previewmodelsui';
import { S, MESH_MAP_LABEL } from '../core/state';
import { RES, SIZES, sizeLabel } from '../core/core';
import { M } from '../core/model';
import { api, isOnline } from '../io/api';
import { openMeshPath, openMeshFiles, MESH_EXT, meshFromFiles, loadMeshFromPath } from '../io/meshio';
import { addHighPoly } from '../baking/bake';
import { openProjectByName, openProjectBlob, saveProject, openProjectPath } from '../io/project';
import { exportRoblox, exportGLB, MAPS, exportBase, exportTarget, saveExportTarget, BUILTIN_PRESETS, ExportPreset, ExportOut, PACK_SRC, exportWithPreset, exportNaming } from '../io/export';
import { VAR, forEachVariant } from '../layers/variants';
import { library, loadLibrary } from '../io/library';
import { h, esc, fmtAgo, fmtBytes, bus } from '../util';
import { modal, btn, colorRow, slider, sub, note, tips, selectRow, toggleRow, textRow } from './widgets';
import { allThemes, themeSwatch, type Theme } from './theme';
import { PREFS, PREFS_DEFAULT, setPrefs, resetPrefs } from '../core/prefs';
import { commands, keysOf, shortcutEditor } from './shortcuts';
import { icon } from './icons';
import { exportNotes } from '../io/exportcheck';
import { toast } from './toast';
import { confirmAsideDiscard } from './wstabs';
import { closeChoice } from '@forge/controls/closechoice';
import { DROP_SNAP_DEFAULT } from '@forge/controls/dragflow';

// "Don't save" for this project a moment ago (e.g. File › Open, then the file turns out to be a material that opens
// in Material Lab, which closes the project): not asked again
let discarded: { model: unknown; at: number } | null = null;
export async function confirmDiscard(): Promise<boolean> {
  // a project set aside in the Texture Painting tab is replaced too
  if (!M.model) return confirmAsideDiscard();
  if (!S.dirty) return true;
  if (discarded && discarded.model === M.model && Date.now() - discarded.at < 30000) return true;
  const v = await closeChoice({ name: S.name, what: 'project', keepNote: 'Close it; the app keeps a recovery copy of your latest changes and offers it again later. The file itself is not changed' });
  if (v === 'save') { await saveProject(); return !S.dirty; }
  // Thrown away: the recovery copy of these changes goes too, so they never come back.
  if (v === 'discard') { discarded = { model: M.model, at: Date.now() }; void api.autosaveDelete().catch(() => {}); }
  return v === 'discard' || v === 'keep';
}

// ---------------------------------------------------------------- new project from a mesh (Substance's New project window)
export async function newProjectDialog(o: { startup?: boolean } = {}) {
  if (!o.startup && !(await confirmDiscard())) return;
  const f = await newProjectForm();
  let okBtn: Element | null = null;
  const v = await modal('New project', f.el, [{ label: o.startup ? 'Not now' : 'Cancel', value: null }, { label: 'OK', value: 'ok', primary: true }],
    { width: 640, onOpen: (r, close) => { f.onPick = () => close('ok'); okBtn = r.querySelector('.modal-acts .btn.primary'); f.onReady = (ok) => { if (okBtn) (okBtn as HTMLButtonElement).disabled = !ok; }; f.refresh(); } });
  if (!v) { bus.emit('project'); return; }
  await f.create();
}
/** The New project settings (mesh, resolution, texture sets, advanced): the New project window and the start screen's
 *  New project page show the same form. `create` opens the mesh with them. */
export async function newProjectForm(): Promise<{ el: HTMLElement; create: () => Promise<boolean>; refresh: () => void; onPick: () => void; onReady: (ok: boolean) => void }> {
  const F = { onPick: () => {}, onReady: (_ok: boolean) => {} };
  let models = { folder: '', files: [] as { path: string; name: string; mtime: number }[], recent: [] as string[], presets: [] as { path: string; name: string; mtime: number; size: number }[], presetsFolder: '' };
  try { models = { ...models, ...(await api.models()) } as any; } catch { /* offline */ }
  let chosenPath = models.recent[0] || ''; let chosenFile: File[] | null = null;
  const fileLabel = h('div.np-file', { title: chosenPath });
  const showChoice = () => {
    fileLabel.textContent = chosenFile ? chosenFile.map((f) => f.name).join(', ') + '  (uploaded: no live reload)' : chosenPath || 'No mesh selected';
    fileLabel.classList.toggle('dim', !chosenFile && !chosenPath); fileLabel.title = chosenPath;
    list.querySelectorAll<HTMLElement>('.np-item').forEach((el) => el.classList.toggle('on', !chosenFile && el.dataset.path === chosenPath));
    F.onReady(!!chosenFile || !!chosenPath);
  };
  const choose = (p: string) => { chosenPath = p; chosenFile = null; showChoice(); };
  const fileIn = h('input', { type: 'file', multiple: '', accept: [...MESH_EXT, 'bin', 'png', 'jpg', 'jpeg', 'webp', 'ktx2'].map((e) => '.' + e).join(','), hidden: true }) as HTMLInputElement;
  fileIn.addEventListener('change', () => { const fs = [...(fileIn.files || [])]; if (fs.length) { chosenFile = fs; chosenPath = ''; showChoice(); } });
  const select = btn('Select…', async () => {
    try { const r = await api.browseModel(); if (r.path) choose(r.path); else fileIn.click(); } catch { fileIn.click(); }
  }, '', 'Pick a mesh file (FBX, OBJ, GLB or glTF)');
  const res = h('select.sel', { 'aria-label': 'Document resolution' }, ...SIZES(512).map((r) => h('option', { value: r, text: sizeLabel(r, true), selected: r === 1024 ? '' : undefined }))) as HTMLSelectElement;
  const nfmt = h('select.sel', { 'aria-label': 'Normal map format' }, h('option', { value: 'gl', text: 'OpenGL (Roblox)' }), h('option', { value: 'dx', text: 'DirectX' })) as HTMLSelectElement;
  nfmt.value = S.disp.normalFormat;
  let lastSplit = 'material'; try { lastSplit = localStorage.getItem('sp.split') || 'material'; } catch { /* */ }
  const split = h('select.sel', { 'aria-label': 'Texture sets', title: 'How the model is cut into texture sets. You can change it later in the Texture set list.' },
    h('option', { value: 'material', text: 'One per material (like Substance)' }), h('option', { value: 'vcolor', text: 'One per vertex color (separate texture sets)' }), h('option', { value: 'whole', text: 'Whole model as one (Ctrl+drop materials onto vertex-color parts)' })) as HTMLSelectElement;
  split.value = lastSplit;
  // advanced settings (remembered for the next new project)
  const NP0 = { start: 'base', baseColor: '#9a9ca1', baseRough: 0.55, baseMetal: 0, importTextures: true, unwrap: 'missing', bake: [] as string[], bakeSize: 1024, cameras: true, sym: 'off', exportSize: 0 };
  const np = { ...NP0 }; try { Object.assign(np, JSON.parse(localStorage.getItem('sp.newproj') || '{}')); } catch { /* */ }
  const nameIn = h('input.txt', { type: 'text', placeholder: 'From the mesh file', 'aria-label': 'Project name', spellcheck: 'false' }) as HTMLInputElement;
  nameIn.addEventListener('keydown', (e) => e.stopPropagation());
  const sel = (label: string, opts: [string, string][], v: string, title = '') => { const el = h('select.sel', { 'aria-label': label, title }, ...opts.map(([k, l]) => h('option', { value: k, text: l, selected: k === v ? '' : undefined }))) as HTMLSelectElement; return el; };
  const start = sel('Start with', [['base', 'A base material and a paint layer'], ['paint', 'One paint layer'], ['empty', 'Nothing (empty layer stack)']], np.start);
  const baseRow = colorRow('Base color', () => np.baseColor, (v) => { np.baseColor = v; });
  const roughRow = slider({ label: 'Base roughness', min: 0, max: 1, step: 0.01, def: NP0.baseRough, get: () => np.baseRough, set: (v) => { np.baseRough = v; } });
  const metalRow = slider({ label: 'Base metallic', min: 0, max: 1, step: 0.01, def: NP0.baseMetal, get: () => np.baseMetal, set: (v) => { np.baseMetal = v; } });
  const baseBox = h('div.np-base', {}, baseRow, roughRow, metalRow);
  const showBase = () => { baseBox.hidden = start.value !== 'base'; };
  start.addEventListener('change', showBase); showBase();
  const texIn = toggleRow('Import the textures the file carries (as a fill layer)', () => np.importTextures, (v) => { np.importTextures = v; });
  const unwrap = sel('UV unwrap', [['missing', 'Only when the mesh has no UVs'], ['always', 'Always make new UVs (xatlas)']], np.unwrap, `New UVs: ${BRAND.name} lays them out itself; export the mesh with your maps so Roblox gets the same UVs`);
  // Every mesh map the baker makes (Normal and Height read the high poly meshes below).
  const BAKE: [string, string][] = (['normal', 'ao', 'curvature', 'thickness', 'position', 'id', 'wsnormal', 'height', 'bent', 'opacity'] as const).map((k) => [k, MESH_MAP_LABEL[k]]);
  const bakeBox = h('div.np-bake', {});
  const drawBake = () => bakeBox.replaceChildren(...BAKE.map(([k, l]) => { const cb = h('input', { type: 'checkbox', checked: np.bake.includes(k) ? '' : undefined }) as HTMLInputElement; cb.addEventListener('change', () => { np.bake = cb.checked ? [...new Set([...np.bake, k])] : np.bake.filter((x) => x !== k); }); return h('label.tg', { title: 'Bake the ' + l.toLowerCase() + ' map when the project is made' }, cb, h('span.tg-box'), h('span.tg-lab', { text: l })); }));
  drawBake();
  // High poly meshes: a detailed version of the model, baked into the new project's maps. Picked here, loaded when the project is made.
  const hps: { name: string; path?: string; files?: File[] }[] = [];
  const hpList = h('div.np-hp', {});
  const drawHp = () => {
    hpList.replaceChildren(...(hps.length ? hps.map((x, i) => h('div.hp-it', { title: x.path || x.name }, h('span.hp-n', { text: x.name }), h('button.btn.ghost', { type: 'button', title: 'Take this high poly out', text: 'Remove', onclick: () => { hps.splice(i, 1); drawHp(); } }))) : [h('div.dim.hp-empty', { text: 'None: the maps bake from the low poly itself.' })]));
  };
  const addHp = (name: string, path?: string, files?: File[]) => {
    hps.push({ name, path, files });
    // A first high poly with nothing ticked: the maps it is for (Normal, Ambient occlusion, Curvature).
    if (hps.length === 1 && !np.bake.length) { np.bake = ['normal', 'ao', 'curvature']; drawBake(); }
    (adv as HTMLDetailsElement).open = true; drawHp();
  };
  const hpFile = h('input', { type: 'file', multiple: '', accept: [...MESH_EXT, 'bin'].map((e) => '.' + e).join(','), hidden: true }) as HTMLInputElement;
  hpFile.addEventListener('change', () => { const fs = [...(hpFile.files || [])]; if (fs.length) addHp(fs.map((f) => f.name).join(', '), undefined, fs); hpFile.value = ''; });
  const hpAdd = btn('Add high poly…', async () => {
    try { const r = await api.browseModel(); if (r.path) addHp(r.path.split(/[\\/]/).pop()!, r.path.replace(/^"|"$/g, '')); else hpFile.click(); } catch { hpFile.click(); }
  }, '', 'A detailed version of the same model, in the same place (FBX, OBJ, GLB or glTF). Its detail is baked into the low poly’s maps');
  const hpBox = h('div', {}, hpList, h('div.row', {}, hpAdd), hpFile, h('p.note', { text: 'Export both meshes with the same transform. Several files can be added; their detail is baked together.' }));
  drawHp();
  const bakeSize = sel('Bake size', SIZES(256).map((r) => [String(r), sizeLabel(r, true)] as [string, string]), String(np.bakeSize));
  const camIn = toggleRow('Add camera presets (front, back, sides, top, three-quarter)', () => np.cameras, (v) => { np.cameras = v; });
  const symSel = sel('Symmetry', [['off', 'Off'], ['x', 'Mirror X'], ['y', 'Mirror Y'], ['z', 'Mirror Z']], np.sym);
  const expSel = sel('Export size', [['0', 'Same as the document'], ...SIZES(256).map((r) => [String(r), sizeLabel(r, true)] as [string, string])], String(np.exportSize));
  const adv = h('details.np-adv', { open: localStorage.getItem('sp.newproj.open') === '1' ? '' : undefined },
    h('summary', { text: 'Advanced settings' }),
    h('div.np-grid', {},
      h('span.np-l', { text: 'Project name' }), nameIn,
      h('span.np-l', { text: 'Start with' }), start,
      h('span'), h('div', {}, baseBox),   // the cell stays when the base settings hide (the grid keeps its pairs)
      h('span.np-l', { text: 'UV unwrap' }), unwrap,
      h('span'), texIn,
      h('span.np-l', { text: 'High poly meshes' }), hpBox,
      h('span.np-l', { text: 'Bake mesh maps' }), h('div', {}, bakeBox, h('div.row', {}, h('span.np-l', { text: 'at' }), bakeSize)),
      h('span.np-l', { text: 'Symmetry' }), symSel,
      h('span.np-l', { text: 'Export size' }), expSel,
      h('span'), camIn,
    ));
  adv.addEventListener('toggle', () => { try { localStorage.setItem('sp.newproj.open', (adv as HTMLDetailsElement).open ? '1' : '0'); } catch { /* */ } });
  // models as cards with a little picture of each (drawn in the background, kept for next time); recent first
  const item = (p: { path: string; name: string; sub: string; mtime?: number }, icon_ = 'cube') => {
    const pic = h('span.np-pic', { html: icon(icon_, 26) });
    const url = meshThumb(p.path, p.mtime || 0, (u) => { if (u) pic.replaceChildren(h('img', { src: u, alt: '' })); else pic.classList.add('none'); });
    if (url) pic.replaceChildren(h('img', { src: url, alt: '' }));
    return h('button.np-item.np-card', { type: 'button', 'data-path': p.path, title: p.path, onclick: () => choose(p.path), ondblclick: () => { choose(p.path); F.onPick(); } },
      pic, h('span.np-n', { text: p.name }), h('span.np-s', { text: p.sub }));
  };
  const recent = models.recent.filter((p) => !models.presets.some((x) => x.path === p));
  const group = (title: string, cards: HTMLElement[]) => (cards.length ? [h('div.np-h', { text: title }), h('div.np-cards', {}, ...cards)] : []);
  const list = h('div.np-list', {},
    ...group('Recent', recent.map((p) => item({ path: p, name: p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''), sub: (p.split('.').pop() || '').toUpperCase() }))),
    ...group('Model presets', models.presets.map((p) => item({ path: p.path, name: p.name.replace(/\.[^.]+$/, ''), sub: `${p.name.split('.').pop()!.toUpperCase()} · ${fmtBytes(p.size)}`, mtime: p.mtime }, 'sphere'))),
    ...group('Models folder', models.files.map((f) => item({ path: f.path, name: f.name.replace(/\.[^.]+$/, ''), sub: fmtAgo(f.mtime * 1000), mtime: f.mtime }))),
    !models.presets.length && !models.recent.length && !models.files.length ? h('p.note', { html: 'Put meshes in <span class="mono">Model Presets For texture tests</span> to see them here, or press Select.' }) : null);
  const body = h('div.form.np', {},
    h('div.np-grid', {},
      h('span.np-l', { text: 'Template' }), h('select.sel', { 'aria-label': 'Template' }, h('option', { text: 'Roblox – SurfaceAppearance (PBR Metallic Roughness)' })),
      h('span.np-l', { text: 'File' }), h('div.row', {}, fileLabel, select),
    ),
    list, fileIn,
    h('div.np-sec', {}, h('span', { text: 'Project settings' })),
    h('div.np-grid', {},
      h('span.np-l', { text: 'Document resolution' }), res,
      h('span.np-l', { text: 'Normal map format' }), nfmt,
      h('span.np-l', { text: 'Texture sets' }), split,
    ),
    adv,
    tips(['<b>Split</b> by material or by vertex color to texture parts separately.', '<b>One set</b> for the whole model: hold <b>Ctrl</b> while dropping a material on the model to put it only on the part (vertex color or material) under the cursor, like Substance Painter.', 'You can switch later; the layers come along.', 'Pick a file by path (Select) and it reloads when you export it again from Blender.'], 'A <b>texture set</b> is a part painted with its own layers and exported as its own maps.'),
  );
  const create = async (): Promise<boolean> => {
  try {
    S.disp.normalFormat = nfmt.value as any;
    const r = +res.value; const sp = split.value as any;
    try { localStorage.setItem('sp.split', sp); } catch { /* */ }
    Object.assign(np, { start: start.value, unwrap: unwrap.value, bakeSize: +bakeSize.value, sym: symSel.value, exportSize: +expSel.value });
    try { localStorage.setItem('sp.newproj', JSON.stringify(np)); } catch { /* */ }
    const opts = { res: r, split: sp, start: np.start as any, baseColor: np.baseColor, baseRough: np.baseRough, baseMetal: np.baseMetal, importTextures: np.importTextures };
    if (chosenFile) await openMeshFiles(chosenFile, opts);
    else if (chosenPath) await openMeshPath(chosenPath.replace(/^"|"$/g, ''), opts);
    else { toast('Choose a mesh file first'); return false; }
    await afterNewProject(np, nameIn.value.trim(), hps);
    toast('Project created from ' + S.name, 'ok');
    return true;
  } catch (e: any) { toast('Could not open the mesh: ' + e.message, 'bad', undefined, 8000); return false; }
  };
  return Object.assign(F, { el: body, create, refresh: showChoice });
}

/** The New project window's advanced settings that act on the opened project. */
async function afterNewProject(np: { unwrap: string; bake: string[]; bakeSize: number; cameras: boolean; sym: string; exportSize: number }, name: string, hps: { name: string; path?: string; files?: File[] }[] = []) {
  if (name) { S.name = name; bus.emit('project'); }
  if (np.unwrap === 'always' && M.model) { const { regenerateUVs } = await import('../io/meshio'); await regenerateUVs(); bus.emit('mesh-maps'); }
  S.exportSize = np.exportSize ? Math.min(np.exportSize, RES) : RES;
  if (np.sym !== 'off') { S.sym.x = np.sym === 'x'; S.sym.y = np.sym === 'y'; S.sym.z = np.sym === 'z'; S.sym.on = true; } else S.sym.on = false;
  const { updateSymPlane } = await import('../viewport/viewport'); updateSymPlane(); bus.emit('brush'); bus.emit('sym');
  if (np.cameras && M.model?.bbox) {
    // camera presets around the model, in its own coordinates
    const { setCameraPresets } = await import('../viewport/campresets');
    const THREE = await import('three');
    const b = M.model.bbox; const c = b.getCenter(new THREE.Vector3()); const r = b.getSize(new THREE.Vector3()).length() / 2;
    const at = (x: number, y: number, z: number, name: string, thumb = false) => ({ name, pos: [c.x + x * r, c.y + y * r, c.z + z * r] as [number, number, number], target: c.toArray() as [number, number, number], fov: 38, ...(thumb ? { thumb: true } : {}) });
    setCameraPresets([at(0, 0.05, 3.2, 'Front'), at(0, 0.05, -3.2, 'Back'), at(-3.2, 0.05, 0, 'Left'), at(3.2, 0.05, 0, 'Right'), at(0, 3.2, 0.01, 'Top'), at(2.0, 0.9, 2.5, 'Three-quarter', true)]);
  }
  // The high poly meshes chosen in the form (the ones of an earlier project are dropped), then the maps bake from them.
  const { hpMeshes, removeHighPoly } = await import('../baking/bake');
  while (hpMeshes.length) removeHighPoly(hpMeshes.length - 1);
  for (const hp of hps) {
    try {
      const md = hp.files ? await meshFromFiles(hp.files) : await loadMeshFromPath(hp.path!);
      addHighPoly(md, hp.path ? hp.path.split(/[\\/]/).pop()! : md.name || hp.name, hp.path ?? null);
    } catch (e: any) { toast('Could not load the high poly ' + hp.name + ': ' + e.message, 'bad', undefined, 8000); }
  }
  if (np.bake.length) {
    S.bake.size = np.bakeSize;
    const { bakeAllSets } = await import('../baking/bake');
    toast('Baking ' + np.bake.length + ' mesh map' + (np.bake.length === 1 ? '' : 's') + (hpMeshes.length ? ' from ' + hpMeshes.length + ' high poly mesh' + (hpMeshes.length === 1 ? '' : 'es') : '') + '…');
    await bakeAllSets(np.bake as any);
  }
  S.dirty = false;
}

// ---------------------------------------------------------------- open project
/** A project handed to the desktop app from outside (double-clicked in Explorer, or dropped on the program): open it.
 *  Checked at start and whenever the window comes back to the front. */
let pendingBusy = false;
export async function openPendingProject(): Promise<boolean> {
  if (pendingBusy || !isOnline()) return false; pendingBusy = true;
  try {
    const r = await api.pendingOpen().catch(() => ({ path: null }));
    if (!r.path) return false;
    if (!(await confirmDiscard())) return false;
    await openProjectPath(r.path); return true;
  } catch (e: any) { toast('Could not open the project: ' + e.message, 'bad'); return false; }
  finally { pendingBusy = false; }
}
export async function openProjectDialog() {
  if (!(await confirmDiscard())) return;
  let projects: { name: string; size: number; mtime: number }[] = [];
  let folder = '';
  try { const r = await api.projects(); projects = r.projects; folder = r.folder; } catch { /* offline */ }
  const fileIn = h('input', { type: 'file', accept: '.sfp,.zip', hidden: true }) as HTMLInputElement;
  let go: (v: any) => void = () => {};
  fileIn.addEventListener('change', () => { if (fileIn.files?.[0]) go({ file: fileIn.files[0] }); });
  const items = projects.length
    ? h('div.pick.tall', {}, ...projects.map((p) => h('button.pick-it', { type: 'button', onclick: () => go({ name: p.name }) }, h('span.pick-n', { text: p.name }), h('span.pick-s', { text: `${fmtAgo(p.mtime * 1000)} · ${fmtBytes(p.size)}` }))))
    : h('p.note', { text: isOnline() ? 'No saved projects yet. Projects you save appear here.' : 'The server is not running, so only files you pick can be opened.' });
  // the desktop app's own file picker (the file is then saved back where it is); the browser's otherwise
  const openFile = async () => {
    try { const r = await api.browseProject(); if (r.path) go({ path: r.path }); return; } catch { /* not the desktop app */ }
    fileIn.click();
  };
  const body = h('div.form', {}, items, h('div.row.between', {}, btn('Open a file…', () => openFile()), folder ? h('span.note.mono', { text: folder }) : ''), fileIn);
  const v = await modal('Open project', body, [{ label: 'Cancel', value: null }], { width: 540, onOpen: (_r, close) => { go = close; } });
  if (!v) return;
  try {
    if (v.path) await openProjectPath(v.path);
    else if (v.file) { await openProjectBlob(v.file, null); toast('Opened ' + v.file.name); }
    else await openProjectByName(v.name);
  } catch (e: any) { toast('Could not open the project: ' + e.message, 'bad'); }
}

// ---------------------------------------------------------------- export
export async function exportDialog(o: { variants?: boolean } = {}) {
  if (quickOn()) quickHooks.before(null as any);   // the red quick mask layer is never exported (its mask stays for the next layer)
  if (!M.model) return;
  const size = h('select.sel', { 'aria-label': 'Export size' }, ...SIZES().filter((s) => s <= RES).map((s) => h('option', { value: s, text: sizeLabel(s), selected: s === Math.min(S.exportSize, RES) ? '' : undefined }))) as HTMLSelectElement;
  const checks = MAPS.map((m) => { const cb = h('input', { type: 'checkbox', checked: '' }) as HTMLInputElement; return { m, cb, el: h('label.tg', {}, cb, h('span.tg-box'), h('span.tg-lab', { text: m.label }), h('span.mono.dim', { text: exportBase() + m.suffix + '.png' })) }; });
  const meshCb = h('input', { type: 'checkbox', checked: M.model.uvGenerated ? '' : undefined }) as HTMLInputElement;
  // where to save: the app's Exports folder, the Desktop, or any folder picked in Windows' folder dialog
  const info = await api.info().catch(() => null);
  const T = { ...exportTarget }; if (!T.dir && info?.lastExportDir && !localStorage.getItem('sp.exportTarget')) T.dir = info.lastExportDir;
  const where = h('div.mono.exp-where'); const subCb = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const showWhere = () => {
    const base = T.dir || (info?.exports ?? 'Exports');
    const sep = base.includes('\\') ? '\\' : '/';
    where.textContent = base + (T.sub || !T.dir ? sep + exportBase() + sep : sep);
    where.title = where.textContent; subCb.checked = T.sub || !T.dir; subCb.disabled = !T.dir;
    for (const b of whereBtns) b.classList.toggle('on', b.dataset.k === (T.dir ? (info?.desktop && T.dir === info.desktop ? 'desk' : 'pick') : 'app'));
  };
  const whereBtns = [
    btn('Exports folder', () => { T.dir = null; showWhere(); }, 'small ghost', `The Exports folder next to ${BRAND.name}`),
    btn('Desktop', () => { if (info?.desktop) { T.dir = info.desktop; showWhere(); } }, 'small ghost', info?.desktop || 'Your Desktop'),
    btn('Choose folder…', async () => { try { const r = await api.browseFolder('Save the textures in…', T.dir || info?.desktop); if (r.path) { T.dir = r.path.replace(/\//g, info?.platform === 'win32' ? '\\' : '/'); showWhere(); } } catch (e: any) { toast(e.message, 'bad'); } }, 'small', 'Pick any folder on this PC'),
  ];
  whereBtns[0].dataset.k = 'app'; whereBtns[1].dataset.k = 'desk'; whereBtns[2].dataset.k = 'pick';
  subCb.addEventListener('change', () => { T.sub = subCb.checked; showWhere(); });
  showWhere();
  // map layout: the Roblox SurfaceAppearance set, a built-in preset for another engine, or your own from Library\Export Presets
  const userPresets = (library.index?.exportPresets || []).map((x) => x.doc as ExportPreset);
  const allPresets = [...BUILTIN_PRESETS, ...userPresets];
  let presetIx = -1; try { const n = localStorage.getItem('sp.exportPreset'); presetIx = allPresets.findIndex((x) => x.name === n); } catch { /* */ }
  const presetSel = h('select.sel', { 'aria-label': 'Export preset' }, h('option', { value: '-1', text: 'Roblox SurfaceAppearance' }),
    ...allPresets.map((x, i) => h('option', { value: String(i), text: x.name + (i >= BUILTIN_PRESETS.length ? ' (yours)' : ''), selected: i === presetIx ? '' : undefined }))) as HTMLSelectElement;
  const presetInfo = h('div.preset-info');
  const robloxBox = h('div');
  const showPreset = () => {
    presetIx = +presetSel.value; const P = allPresets[presetIx];
    robloxBox.hidden = !!P; presetInfo.innerHTML = '';
    if (P) presetInfo.append(h('div.preset-outs', {}, ...P.outputs.map((o) => h('div.mono', { text: `${o.name.replace('{name}', exportBase()).replace('{set}', '')}.png   R ${o.r} · G ${o.g} · B ${o.b} · A ${o.a}` }))));
    presetInfo.append(h('div.row', {}, btn(P ? 'Edit as a new preset…' : 'New preset…', async () => { const np = await presetEditor(P || BUILTIN_PRESETS[0]); if (np) { allPresets.push(np); presetSel.appendChild(h('option', { value: String(allPresets.length - 1), text: np.name + ' (yours)' })); presetSel.value = String(allPresets.length - 1); showPreset(); } }, 'small ghost')));
  };
  presetSel.addEventListener('change', showPreset);
  // things worth knowing before the maps go to Roblox (they never stop the export)
  const notesBox = h('div.exp-notes');
  const showNotes = () => {
    notesBox.innerHTML = ''; const ns = exportNotes(+size.value, presetIx < 0);
    notesBox.hidden = !ns.length; if (!ns.length) return;
    notesBox.append(h('div.exp-notes-h', { html: icon('warn', 13) + '<span>Before you export</span>' }),
      ...ns.map((n) => h('div.exp-note.' + n.level, {}, h('span.exp-dot'), h('span', { text: n.text }))));
  };
  size.addEventListener('change', showNotes); presetSel.addEventListener('change', showNotes);
  const body = h('div.form', {},
    notesBox,
    h('label.field.inline', {}, h('span', { text: 'Preset' }), presetSel), presetInfo,
    h('div.field', {}, h('span', { text: PREFS.askExportFolder !== false ? 'Save to (you pick the folder when you export; it starts here)' : 'Save to' }), where, h('div.row.wrap', {}, ...whereBtns),
      h('label.tg', {}, subCb, h('span.tg-box'), h('span.tg-lab', { text: `Put the files in a folder named “${exportBase()}”` }))),
    robloxBox,
    h('label.field.inline', {}, h('span', { text: 'Size' }), size),
    h('p.note', { text: 'Roblox’s texture guide recommends PBR maps up to 1024 × 1024 (the most for characters and clothing). Larger maps cost more memory and may be shrunk in game.' }),
  );
  robloxBox.append(h('p.note', { text: 'Comes with a README and a Luau snippet that wires up the SurfaceAppearance.' }),
    h('div.checks', {}, ...checks.map((c) => c.el),
      h('label.tg', {}, meshCb, h('span.tg-box'), h('span.tg-lab', { text: 'Mesh with these UVs (.obj)' }), M.model.uvGenerated ? h('span.warn-t', { text: 'needed: UVs were generated here' }) : '')));
  showPreset(); showNotes();
  // variants: one set of maps per variant, each named after it
  const nVar = VAR.list.length;
  if (nVar) body.appendChild(h('p.note', { text: `This project has ${nVar} variant${nVar === 1 ? '' : 's'}: “Export all variants” writes one set of maps for each (${VAR.list.map((x) => x.name).join(', ')}), with the variant’s name in the file names.` }));
  const buttons = [{ label: 'Cancel', value: null }, { label: 'Textured glTF', value: 'gltf' },
    ...(nVar ? [{ label: `Export all ${nVar} variants`, value: 'variants', primary: !!o.variants }] : []), { label: 'Export', value: 'go', primary: !o.variants }];
  const v = await modal('Export textures', body, buttons, { width: 560 });
  if (!v) return;
  Object.assign(exportTarget, T); saveExportTarget();
  S.exportSize = +size.value;
  if (v === 'variants') {
    // pick the folder once for all of them
    if (PREFS.askExportFolder !== false) {
      try { const r = await api.browseFolder(`Save the ${nVar} variants in…`, exportTarget.dir || info?.exports || null); if (!r.path) { toast('Export canceled'); return; } exportTarget.dir = r.path.replace(/\//g, info?.platform === 'win32' ? '\\' : '/'); saveExportTarget(); } catch { /* no folder picker (browser) */ }
    }
    const maps: Record<string, boolean> = {}; for (const c of checks) maps[c.m.kind] = c.cb.checked;
    exportNaming.noAsk = true;
    try {
      await forEachVariant(async (vr) => {
        exportNaming.suffix = vr.name;
        if (presetIx >= 0) await exportWithPreset(allPresets[presetIx], +size.value); else await exportRoblox({ size: +size.value, maps, mesh: meshCb.checked });
      });
      toast(`Exported ${nVar} variants`, 'ok');
    } catch (e: any) { toast('Export failed: ' + e.message, 'bad'); }
    finally { exportNaming.suffix = ''; exportNaming.noAsk = false; }
    return;
  }
  try {
    if (v === 'gltf') { await exportGLB(+size.value, 'gltf'); return; }
    try { localStorage.setItem('sp.exportPreset', presetIx >= 0 ? allPresets[presetIx].name : ''); } catch { /* */ }
    if (presetIx >= 0) { await exportWithPreset(allPresets[presetIx], +size.value); return; }
    const maps: Record<string, boolean> = {}; for (const c of checks) maps[c.m.kind] = c.cb.checked;
    await exportRoblox({ size: +size.value, maps, mesh: meshCb.checked });
  } catch (e: any) { toast('Export failed: ' + e.message, 'bad'); }
}

// ---------------------------------------------------------------- high poly for baking
export async function addHighPolyDialog() {
  const pathIn = h('input.txt.mono', { type: 'text', placeholder: 'C:\\Users\\you\\Blender\\tyre_high.fbx', spellcheck: 'false', 'aria-label': 'High poly file path' }) as HTMLInputElement;
  const fileIn = h('input', { type: 'file', multiple: '', accept: [...MESH_EXT, 'bin'].map((e) => '.' + e).join(','), hidden: true }) as HTMLInputElement;
  let files: File[] | null = null; const fileNote = h('p.note');
  fileIn.addEventListener('change', () => { files = [...(fileIn.files || [])]; if (files.length) { pathIn.value = ''; fileNote.textContent = 'Using ' + files.map((f) => f.name).join(', '); } });
  const browse = btn('Browse…', async () => { try { const r = await api.browseModel(); if (r.path) { pathIn.value = r.path; files = null; fileNote.textContent = ''; } } catch (e: any) { toast(e.message, 'bad'); } });
  const body = h('div.form', {},
    h('p', { html: 'A detailed version of the same model, in the same place. Its surface detail is baked into the low poly’s normal, AO, curvature and height maps.' }),
    h('label.field', {}, h('span', { text: 'High poly file' }), h('div.row', {}, pathIn, browse)),
    h('div.row.between', {}, btn('Upload files instead', () => fileIn.click(), 'ghost'), fileNote), fileIn,
    h('p.note', { text: 'Export both meshes from Blender with the same transform. Names with _high and _low are a good habit.' }));
  const v = await modal('Add a high poly mesh', body, [{ label: 'Cancel', value: null }, { label: 'Add', value: 'ok', primary: true }], { width: 560 });
  if (!v) return;
  try {
    let md; let name: string; let path: string | null = null;
    if (files?.length) { md = await meshFromFiles(files); name = md.name || files[0].name; }
    else if (pathIn.value.trim()) { path = pathIn.value.trim().replace(/^"|"$/g, ''); md = await loadMeshFromPath(path); name = path.split(/[\\/]/).pop()!; }
    else return;
    addHighPoly(md, name, path);
    toast(`Added ${name}: ${(md.pos.length / 9).toLocaleString()} triangles`, 'ok');
  } catch (e: any) { toast('Could not load the high poly: ' + e.message, 'bad', undefined, 8000); }
}

// ---------------------------------------------------------------- recovery
export async function checkRecovery(): Promise<boolean> {
  try {
    const a = await api.autosaveInfo();
    if (!a.time || a.clean) return false;
    const v = await modal('Recover unsaved work?', `<p>${BRAND.name} closed before <b>${esc(a.name || 'a project')}</b> was saved. An autosave from ${esc(fmtAgo(a.time * 1000))} is available.</p>`,
      [{ label: 'Discard it', value: 'discard', danger: true }, { label: 'Recover', value: 'recover', primary: true }], { width: 460 });
    if (v === 'recover') {
      const blob = await api.autosaveFile(); await openProjectBlob(blob, null); S.dirty = true;
      toast('Recovered. Save it to keep it.', 'ok'); return true;
    }
    if (v === 'discard') await api.autosaveDelete();
  } catch { /* server offline or no autosave */ }
  return false;
}

// ---------------------------------------------------------------- help
const MOUSE: [string, string][] = [
  ['Orbit', 'Alt + left drag · right drag'], ['Pan · Zoom', 'Alt + middle drag · wheel'], ['Swing the sun', 'Shift + right drag'], ['Turn the environment', 'Ctrl + Shift + right drag'],
  ['Straight line from the last stroke', 'Shift + click'], ['Path point: curve / corner · delete', 'Alt + click · Ctrl + click'],
  ['Decal: free proportions · from the center · 15° steps', 'Shift · Alt · Shift while rotating'],
  ['Pan the view with any tool · Hand and Zoom buttons', 'hold Space · decal and path tools'],
  ['Invert a mask', 'double-click its thumbnail'],
  ['Number boxes: past the slider end · step', 'type the value · mouse wheel while focused'],
  ['Select several layers or texture sets', 'Ctrl + click · Shift + click'], ['Only this one (eye, channel or bake box)', 'Alt + click'],
];
export function shortcutsDialog() {
  const rows: [string, string][] = [...MOUSE, ...commands().filter((c) => keysOf(c).length).map((c) => [c.label, keysOf(c).join(' · ')] as [string, string])];
  modal('Controls and shortcuts', h('div', {}, h('table.keys', {}, ...rows.map(([a, b]) => h('tr', {}, h('td', { text: a }), h('td.mono', { text: b })))), h('p.note.dim', { text: 'Change any key in Edit › Preferences › Shortcuts.' })), [{ label: 'Close', value: 1, primary: true }], { width: 560 });
}
export function robloxHelp() {
  modal('Using the maps in Roblox', `<p>Add a <b>SurfaceAppearance</b> under your MeshPart and upload each PNG to its slot. The export folder includes a Luau snippet that sets the emissive values.</p>
  <table class="keys"><tr><td>_ALB</td><td class="mono">ColorMap</td></tr><tr><td>_NOR (OpenGL)</td><td class="mono">NormalMap</td></tr><tr><td>_RGH</td><td class="mono">RoughnessMap</td></tr><tr><td>_MET</td><td class="mono">MetalnessMap</td></tr><tr><td>_EmissiveMask</td><td class="mono">EmissiveMaskContent</td></tr></table>
  <p>Roblox adds emissive light as mask × EmissiveStrength × EmissiveTint, then multiplies it by the ColorMap, so glowing areas need a bright base color underneath. The viewport uses the same formula.</p>
  <p>Every UV must sit inside 0–1. If ${BRAND.name} generated UVs, import the exported .obj instead of your original mesh.</p>`, [{ label: 'Close', value: 1, primary: true }], { width: 560 });
}
export function libraryHelp() {
  modal('Adding materials', `<p>Your own assets go in <span class="mono">Library\\Custom Imports</span>, in the folder for their kind. <span class="mono">Library\\Presets</span> holds what ships with ${BRAND.name}; it is read-only, and anything you save from the app lands in Custom Imports.</p>
  <p>The easiest way: press <b>+</b> at the bottom of the Assets panel (or drag files onto it) and drop what you downloaded. ${BRAND.name} works out what each file is and puts it in the right place. You can also copy PBR sets into <span class="mono">Library\\Custom Imports\\Materials</span> yourself and press refresh. Zip files are unpacked for you. Subfolders are fine.</p>
  <table class="keys"><tr><td>Poly Haven</td><td class="mono">polyhaven.com/textures</td></tr><tr><td>ambientCG</td><td class="mono">ambientcg.com</td></tr><tr><td>cgbookcase</td><td class="mono">cgbookcase.com</td></tr></table>
  <p>Pick the <b>PNG or JPG</b> download. Browsers cannot read EXR or TIFF texture maps. 1K or 2K is plenty for Roblox.</p>
  <p>Grayscale brush shapes go in <span class="mono">Custom Imports\\Alphas</span>, transparent PNGs in <span class="mono">Custom Imports\\Decals</span>, and .hdr or .exr skies in <span class="mono">Custom Imports\\HDRIs</span>.</p>`, [{ label: 'Close', value: 1, primary: true }], { width: 560 });
}
export async function aboutDialog() {
  let info: any = null; try { info = await api.info(); } catch { /* */ }
  modal(`About ${BRAND.name}`, h('div.form', {},
    h('div.row', {}, h('span', { html: logoImg(40) }), h('p', { html: `<b>${esc(BRAND.name)}</b> ${info ? esc(info.version) : ''} · ${esc(BRAND.tagline)}.` })),
    info ? h('table.keys', {}, ...[['Folder', info.root], ['Library', info.library], ['Projects', info.projects], ['Exports', info.exports], ['Server', info.native ? 'Desktop app (built-in Rust server)' : 'Python ' + info.python]].map(([a, b]) => h('tr', {}, h('td', { text: a }), h('td.mono', { text: b })))) : h('p.note', { text: 'The server is not running.' }),
    h('p.note', { html: 'Uses three.js, three-mesh-bvh, xatlas and JSZip.' })), [{ label: 'Close', value: 1, primary: true }], { width: 560 });
}
export { icon };

// ---------------------------------------------------------------- preferences
/** Show only the rows of a flat list (headings followed by their rows) that match `q`; a matching heading keeps its
 *  section. Lists inside a row (the shortcut editor) are filtered the same way. True when anything is shown. */
function filterFlat(box: HTMLElement, q: string): boolean {
  const kids = [...box.children] as HTMLElement[]; let any = false;
  let head: HTMLElement | null = null; let headHit = false; let headAny = false;
  const close = () => { if (head) head.hidden = !!q && !headHit && !headAny; };
  const text = (el: HTMLElement) => (el.textContent + ' ' + (el.getAttribute('title') || '') + ' ' + [...el.querySelectorAll('[title],[aria-label]')].map((x) => x.getAttribute('title') + ' ' + x.getAttribute('aria-label')).join(' ')).toLowerCase();
  for (const el of kids) {
    if (el.classList.contains('sub-h')) { close(); head = el; headHit = !!q && el.textContent!.toLowerCase().includes(q); headAny = false; continue; }
    let show: boolean;
    if (!q || headHit) { show = true; if (el.classList.contains('keyed')) filterFlat(el, ''); }
    else if (el.classList.contains('keyed')) show = filterFlat(el, q);
    else show = text(el).includes(q);
    el.hidden = !show; if (show) { headAny = true; any = true; }
  }
  close();
  return any || !q;
}
/** The theme choices as small swatch buttons (window, panel, text and accent colors). */
/** Preferences › Interface › Theme: the built-in themes, yours (with a pencil to edit), and Custom… to make one. The
 *  editor below the swatches changes the theme live: tint hue and strength of the grays, lightness, accent, light. */
function themePicker() {
  const wrap = h('div.theme-pick', { role: 'radiogroup', 'aria-label': 'Theme' });
  const edWrap = h('div.theme-editor', {});
  const draw = () => wrap.replaceChildren(...allThemes().map((t) => { const c = themeSwatch(t); const on = (PREFS.theme || 'default') === t.id;
    const b = h('button.theme-sw' + (on ? '.on' : ''), { type: 'button', role: 'radio', 'aria-checked': String(on), title: t.name, onclick: () => { setPrefs({ theme: t.id }); draw(); } },
      h('span.theme-pv', { style: `background:${c.win}` }, h('span', { style: `background:${c.panel}` }, h('i', { style: `background:${c.text}` }), h('i', { style: `background:${c.text};width:50%` }), h('b', { style: `background:${c.accent}` }))), h('span.theme-nm', { text: t.name }));
    if (t.custom) b.append(h('span.theme-edit', { title: 'Edit this theme', html: icon('rename', 12), onclick: (e: Event) => { e.stopPropagation(); editor(t); } }));
    return b; }),
    h('button.theme-sw.add', { type: 'button', title: 'Make your own theme', onclick: () => editor(null) }, h('span.theme-pv.plus', { html: icon('plus', 18) }), h('span.theme-nm', { text: 'Custom…' })));
  const editor = (t: Theme | null) => {
    const now = themeOf0();
    const cur: Theme = t ? { ...t } : { id: 'custom-' + Date.now().toString(36), name: 'My theme', hue: now.hue ?? 210, sat: now.sat ?? 0.12, lift: now.lift ?? 0, accent: now.accent ?? '#2f80e0', light: !!now.light, custom: true };
    const save = () => { setPrefs({ customThemes: [...(PREFS.customThemes ?? []).filter((x) => x.id !== cur.id), { ...cur, custom: true }], theme: cur.id }); draw(); };
    edWrap.replaceChildren(
      sub(t ? 'Edit theme' : 'New theme'),
      textRow('Name', () => cur.name, (v) => { cur.name = v.trim() || 'Custom'; save(); }),
      slider({ label: 'Tint hue', min: 0, max: 360, step: 1, def: 210, get: () => cur.hue ?? 0, set: (v) => { cur.hue = Math.round(v); save(); }, fmt: (v) => Math.round(v) + '°', title: 'The color the panels, fields and lines lean towards' }),
      slider({ label: 'Tint strength', min: 0, max: 0.5, step: 0.01, def: 0.12, get: () => cur.sat ?? 0, set: (v) => { cur.sat = v; save(); }, fmt: (v) => Math.round(v * 200) + ' %', title: 'How much of that color: 0 is plain gray' }),
      slider({ label: 'Lightness', min: -0.08, max: 0.12, step: 0.005, def: 0, get: () => cur.lift ?? 0, set: (v) => { cur.lift = v; save(); }, fmt: (v) => (v > 0 ? '+' : '') + Math.round(v * 500), title: 'Darker or lighter panels (a light theme turns this around)' }),
      colorRow('Accent', () => cur.accent ?? '#2f80e0', (v) => { cur.accent = v; save(); }, { def: '#2f80e0', title: 'The theme color: buttons, the active tool, selections, sliders and every blue in the interface take it' }),
      toggleRow('Light theme', () => !!cur.light, (v) => { cur.light = v; save(); }, 'Dark text on light panels'),
      h('div.row.theme-ed-btns', {},
        t ? btn('Delete theme', () => { setPrefs({ customThemes: (PREFS.customThemes ?? []).filter((x) => x.id !== cur.id), theme: 'default' }); edWrap.replaceChildren(); draw(); }, 'small ghost') : null,
        btn('Done', () => edWrap.replaceChildren(), 'small')));
    save();
  };
  draw(); return h('div.row.theme-row', {}, h('label.sl-lab', { text: 'Theme' }), wrap, edWrap);
}
const themeOf0 = () => allThemes().find((t) => t.id === (PREFS.theme || 'default')) ?? allThemes()[0];
/** Preferences › Cache: copies the app keeps to be quicker. Clearing one never touches projects, settings or shortcuts. */
function cacheRows(): HTMLElement[] {
  const items: { id: string; name: string; note: string; size: () => string; clear: () => void }[] = [
    { id: 'models', name: 'Model pictures', note: 'The little pictures of model files on the New project form. They are drawn again when needed.',
      size: () => { const n = meshThumbCount(); return n ? `${n} picture${n === 1 ? '' : 's'}` : 'empty'; }, clear: clearMeshThumbs },
  ];
  const boxes = new Map<string, HTMLInputElement>(), sizes = new Map<string, HTMLElement>();
  const list = h('div.cache-list', {});
  for (const c of items) {
    const box = h('input', { type: 'checkbox', checked: true, 'aria-label': c.name }) as HTMLInputElement, size = h('span.note.dim.cache-size', { text: c.size() });
    boxes.set(c.id, box); sizes.set(c.id, size);
    list.append(h('label.cache-row', { title: c.note }, box, h('span.cache-txt', {}, h('b', { text: c.name }), h('span.note.dim', { text: c.note })), size));
  }
  const run = (ids: string[]) => {
    if (!ids.length) { toast('Tick what to clear first'); return; }
    for (const c of items) if (ids.includes(c.id)) { c.clear(); sizes.get(c.id)!.textContent = c.size(); }
    toast(ids.length === 1 ? 'Cache cleared' : `${ids.length} caches cleared`, 'ok');
  };
  return [
    sub('Cache'),
    note('A cache is a copy the app keeps to be quicker. Clearing it never touches your projects, settings or shortcuts; the app just builds it again. Do it when something looks stale.', 'dim'),
    list,
    h('div.row.cache-btns', {}, btn('Clear selected', () => run(items.filter((c) => boxes.get(c.id)!.checked).map((c) => c.id)), 'small'), btn('Clear all caches', () => run(items.map((c) => c.id)), 'small ghost')),
  ];
}
/** Preferences: categories down the left (like Roblox Studio's settings), the chosen one's rows on the right. Searching
 *  looks through every category at once and shows what matches under each category's name. */
export async function preferencesDialog() {
  const cats: { id: string; name: string; icon: string; rows: () => HTMLElement[] }[] = [
   { id: 'interface', name: 'Interface', icon: 'display', rows: () => [
    sub('Appearance'),
    themePicker(),
    slider({ label: 'Brightness', min: -1, max: 1, step: 0.01, def: 0, get: () => PREFS.uiBrightness || 0, set: (v) => setPrefs({ uiBrightness: Math.abs(v) < 0.02 ? 0 : v }),
      fmt: (v) => (Math.abs(v) < 0.005 ? 'default' : (v > 0 ? '+' : '') + Math.round(v * 100)), title: 'Makes the panels, fields and lines lighter or darker (like After Effects’ Appearance › Brightness). Text and the 3D view stay as they are.' }),
    slider({ label: 'Corner radius', min: 0, max: 10, step: 0.5, def: 3, get: () => PREFS.uiRadius ?? 3, set: (v) => setPrefs({ uiRadius: v }), fmt: (v) => (v === 0 ? 'square' : v + ' px'),
      title: 'How round the corners of buttons, fields, cards, menus and windows are: 0 for square, 3 as designed, up to 10 for soft' }),
    toggleRow('Menu borders', () => !!PREFS.menuBorders, (v) => setPrefs({ menuBorders: v }), 'A light border round menus, dropdowns, pop-ups, tooltips and windows, so they stand out from what is behind them'),
    slider({ label: 'Interface size', min: 0.8, max: 1.5, step: 0.05, def: 1, get: () => PREFS.uiScale || 1, set: (v) => setPrefs({ uiScale: Math.round(v * 20) / 20 }), fmt: (v) => Math.round(v * 100) + ' %',
      title: 'The size of the whole interface: text, buttons and panels (for high-resolution or small screens). The 3D and 2D views stay sharp' }),
    toggleRow('Roomy rows', () => !!PREFS.roomy, (v) => setPrefs({ roomy: v }), 'Taller sliders, previews and section bodies, as before 0.16. Off: the tighter rows, closer to Substance'),
    sub('Layout'),
    slider({ label: 'Drop snapping', min: 0, max: 100, step: 5, def: DROP_SNAP_DEFAULT, get: () => PREFS.dropSnap ?? DROP_SNAP_DEFAULT, set: (v) => setPrefs({ dropSnap: Math.round(v) }), fmt: (v) => Math.round(v) + ' %', title: 'How strongly dragged panels, tools and layers snap into place: higher, and places catch them from farther away and hold on longer' }),
    slider({ label: 'Tool bar height', min: 30, max: 64, step: 1, def: 34, get: () => PREFS.topbarH ?? 34, set: (v) => setPrefs({ topbarH: Math.round(v) }), fmt: (v) => Math.round(v) + ' px', title: 'The bar under the menus with the tool settings (Size, Flow…): its buttons and text grow with it' }),
    toggleRow('Look for new versions', () => PREFS.updateCheck !== false, (v) => setPrefs({ updateCheck: v }), 'Reads the list of versions on GitHub a moment after the start, and shows a button in the menu bar when there is a new one. Nothing is sent or downloaded.'),
    toggleRow('Start screen at start', () => PREFS.startScreen !== false, (v) => setPrefs({ startScreen: v }), `Recent projects and the sample projects in the empty viewport when ${BRAND.name} starts. Off: the New project window opens instead.`),
   ] }, { id: 'editing', name: 'Editing', icon: 'brush', rows: () => [
    sub('History'),
    slider({ label: 'Undo steps', min: 10, max: 512, step: 1, def: 120, get: () => PREFS.undoSteps ?? 120, set: (v) => setPrefs({ undoSteps: Math.round(v) }), fmt: (v) => String(Math.round(v)), title: 'How many steps Ctrl+Z can go back (like Blender’s Undo Steps). The oldest are dropped first.' }),
    slider({ label: 'Undo memory', min: 128, max: 4096, step: 64, def: 384, get: () => PREFS.undoMB ?? 384, set: (v) => setPrefs({ undoMB: Math.round(v) }), fmt: (v) => (v >= 1024 ? (v / 1024).toFixed(1) + ' GB' : Math.round(v) + ' MB'), title: 'Painting steps keep whole textures in video memory: this caps them. More lets you undo further back through painting, if your graphics card has the memory.' }),
    sub('Brush'),
    selectRow('Brush size', [{ v: 'model', l: 'Stays the same on the model' }, { v: 'screen', l: 'Stays the same on the screen' }], () => PREFS.brushSpace || 'model', (v) => setPrefs({ brushSpace: v as any }),
      'On the model (default, like Substance): zooming in or out does not change how much the brush covers; the circle grows as you zoom in. On the screen: the circle keeps its size and covers more of the model when zoomed out.'),
    sub('Symmetry'),
    selectRow('Placed decals', [{ v: 'ask', l: 'Ask every time' }, { v: 'always', l: 'Always mirror them' }, { v: 'never', l: 'Never change them' }], () => PREFS.symDecals || 'ask', (v) => setPrefs({ symDecals: v as any }),
      'When you turn symmetry on and the selected layer has decals without a mirrored copy. Ask: choose each time. Always: they get a copy, and lose it when symmetry is turned off. Never: they stay as they are. New decals placed with symmetry on are always mirrored.'),
    sub('Lazy mouse'),
    toggleRow('Show the lazy mouse circle', () => PREFS.lazyCircle !== false, (v) => setPrefs({ lazyCircle: v }), 'While painting with lazy mouse (D): a circle around the brush shows how far the cursor can move before the brush follows'),
    colorRow('Circle color', () => PREFS.lazyColor, (v) => setPrefs({ lazyColor: v }), { def: PREFS_DEFAULT.lazyColor }),
    slider({ label: 'Circle strength', min: 0.05, max: 1, def: PREFS_DEFAULT.lazyOpacity, get: () => PREFS.lazyOpacity, set: (v) => setPrefs({ lazyOpacity: v }), fmt: (v) => Math.round(v * 100) + '%' }),
   ] }, { id: 'viewport', name: 'Viewport', icon: 'cube', rows: () => [
    sub('Polygon fill'),
    colorRow('Highlight color', () => PREFS.polyColor, (v) => setPrefs({ polyColor: v }), { def: PREFS_DEFAULT.polyColor }),
    colorRow('Erase highlight color', () => PREFS.polyEraseColor, (v) => setPrefs({ polyEraseColor: v }), { def: PREFS_DEFAULT.polyEraseColor }),
    slider({ label: 'Highlight strength', min: 0.1, max: 1, def: PREFS_DEFAULT.polyOpacity, get: () => PREFS.polyOpacity, set: (v) => setPrefs({ polyOpacity: v }), fmt: (v) => Math.round(v * 100) + '%' }),
    sub('Wireframe'),
    colorRow('Wireframe color', () => PREFS.wireColor, (v) => setPrefs({ wireColor: v }), { def: PREFS_DEFAULT.wireColor, title: 'The mesh lines in the 3D view (W)' }),
    slider({ label: 'Wireframe strength', min: 0.05, max: 1, def: PREFS_DEFAULT.wireOpacity, get: () => PREFS.wireOpacity, set: (v) => setPrefs({ wireOpacity: v }), fmt: (v) => Math.round(v * 100) + '%' }),
    colorRow('UV lines color', () => PREFS.uvColor, (v) => setPrefs({ uvColor: v }), { def: PREFS_DEFAULT.uvColor, title: 'The UV island lines in the 2D view' }),
    slider({ label: 'UV lines strength', min: 0.05, max: 1, def: PREFS_DEFAULT.uvOpacity, get: () => PREFS.uvOpacity, set: (v) => setPrefs({ uvOpacity: v }), fmt: (v) => Math.round(v * 100) + '%' }),
    sub('Paths and decals'),
    colorRow('Path color', () => PREFS.pathColor, (v) => setPrefs({ pathColor: v }), { def: PREFS_DEFAULT.pathColor }),
    colorRow('Path point color', () => PREFS.pointColor, (v) => setPrefs({ pointColor: v }), { def: PREFS_DEFAULT.pointColor, title: 'The control points of a path' }),
    slider({ label: 'Path point size', min: 0.4, max: 3, step: 0.05, def: PREFS_DEFAULT.pointSize, get: () => PREFS.pointSize, set: (v) => setPrefs({ pointSize: v }), fmt: (v) => Math.round(v * 100) + '%' }),
    toggleRow('Decal bar', () => PREFS.decalBar !== false, (v) => setPrefs({ decalBar: v }), 'Buttons beside a selected decal: flip, fit to its picture, duplicate, bake, delete'),
    colorRow('Decal frame color', () => PREFS.decalColor, (v) => setPrefs({ decalColor: v }), { def: PREFS_DEFAULT.decalColor }),
   ] }, { id: 'files', name: 'Files', icon: 'folder', rows: () => [
    sub('Autosave'),
    selectRow('Autosave every', [{ v: '0', l: 'Off' }, ...[1, 2, 3, 4, 5, 10, 15, 30].map((m) => ({ v: String(m), l: m === 1 ? '1 minute' : `${m} minutes` }))],
      () => String(PREFS.autosaveMin ?? 4), (v) => setPrefs({ autosaveMin: +v }),
      'While a project has unsaved changes, a recovery copy is written this often. After a crash it is offered when the app starts. It never overwrites your project file.'),
    sub('Snapshots'),
    slider({ label: 'Snapshots per project', min: 1, max: 10, step: 1, def: 4, get: () => PREFS.snapshots ?? 4, set: (v) => setPrefs({ snapshots: v }), title: 'How many snapshots (File › Snapshots…) a project keeps. Each is a full copy of the project inside its file, so more makes files bigger and saving slower.' }),
    sub('Exporting'),
    toggleRow('Ask where to save every export', () => PREFS.askExportFolder !== false, (v) => setPrefs({ askExportFolder: v }), 'Opens the folder picker on each export, starting in the export folder you chose. Off: saves straight there.'),
    sub('Thumbnails'),
    thumbnailPrefs(),
   ] }, { id: 'cache', name: 'Cache', icon: 'folder', rows: () => cacheRows() }, { id: 'keys', name: 'Shortcuts', icon: 'tool', rows: () => [
    sub('Shortcuts'),
    note('Keys the browser keeps for itself (Ctrl+N, Ctrl+T, Ctrl+W, Ctrl+U) cannot be used.', 'dim'),
    shortcutEditor(),
   ] }];
  const KEY = 'sp.prefs.tab'; let cur = cats[0].id; try { const t = localStorage.getItem(KEY); if (t && cats.some((x) => x.id === t)) cur = t; } catch { /* */ }
  const panes = cats.map((x) => ({ ...x, head: h('div.prefs-cat', { text: x.name }), form: h('div.form.prefs', {}, ...x.rows()), tab: null as any as HTMLButtonElement, count: h('span.prefs-n') }));
  const search = h('input.txt.search', { type: 'search', placeholder: 'Search all preferences and shortcuts', 'aria-label': 'Search preferences' }) as HTMLInputElement;
  const empty = h('p.note.dim.prefs-none', { text: 'Nothing matches in any category.', hidden: true });
  const scroll = h('div.prefs-scroll', {}, ...panes.flatMap((x) => [x.head, x.form]), empty);
  const apply = () => {
    const q = search.value.trim().toLowerCase(); let any = false;
    for (const x of panes) {
      const hit = filterFlat(x.form, q); const n = q ? [...x.form.children].filter((el) => !(el as HTMLElement).hidden && !el.classList.contains('sub-h')).length : 0;
      const show = q ? hit && n > 0 : x.id === cur; if (q && show) any = true;
      x.form.hidden = !show; x.head.hidden = !(q && show);
      x.tab.classList.toggle('on', !q && x.id === cur); x.tab.classList.toggle('miss', !!q && !show); x.tab.setAttribute('aria-selected', String(!q && x.id === cur));
      x.count.textContent = q && show ? String(n) : '';
    }
    empty.hidden = !q || any; nav.classList.toggle('searching', !!q);
  };
  // a tab shows its category; while searching it jumps to that category's matches (or, with none, leaves the search)
  const pick = (x: typeof panes[number]) => {
    if (search.value.trim() && !x.form.hidden) { x.head.scrollIntoView({ block: 'start', behavior: 'smooth' }); return; }
    cur = x.id; try { localStorage.setItem(KEY, cur); } catch { /* */ } search.value = ''; apply(); scroll.scrollTop = 0;
  };
  for (const x of panes) x.tab = h('button.prefs-tab', { type: 'button', role: 'tab', onclick: () => pick(x) }, h('span.prefs-ti', { html: icon(x.icon, 15) }), h('span', { text: x.name }), x.count) as HTMLButtonElement;
  const nav = h('div.prefs-nav', { role: 'tablist', 'aria-orientation': 'vertical' }, ...panes.map((x) => x.tab), h('p.note.dim.prefs-foot', { text: 'Kept in this browser; changes apply right away.' }));
  nav.addEventListener('keydown', (e) => { if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault(); e.stopPropagation(); const i = panes.findIndex((x) => x.id === cur); const x = panes[(i + (e.key === 'ArrowDown' ? 1 : -1) + panes.length) % panes.length]; pick(x); x.tab.focus(); });
  search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' && search.value) { e.preventDefault(); search.value = ''; apply(); } });
  search.addEventListener('input', () => { apply(); scroll.scrollTop = 0; });
  apply();
  const v = await modal('Preferences', h('div.prefs-win', {}, h('div.searchbox.prefs-search', { html: icon('search', 14) }, search), h('div.prefs-cols', {}, nav, scroll)), [{ label: 'Reset colors', value: 'reset' }, { label: 'Close', value: 'ok', primary: true }], { width: 780, onOpen: () => setTimeout(() => search.focus(), 0) });
  if (v === 'reset') { resetPrefs(); toast('Preferences reset'); }
}

/** Edit an export preset (outputs, channel packing, file names) and save it to Library\\Custom Imports\\Export Presets. */
async function presetEditor(base: ExportPreset): Promise<ExportPreset | null> {
  const P: ExportPreset = JSON.parse(JSON.stringify(base)); P.name = base.name.replace(/ \(yours\)$/, '') + ' (copy)';
  const nameIn = h('input.txt', { type: 'text', value: P.name, 'aria-label': 'Preset name' }) as HTMLInputElement;
  nameIn.addEventListener('keydown', (e) => e.stopPropagation());
  const rows = h('div.pe-rows');
  const sel = (o: ExportOut, k: 'r' | 'g' | 'b' | 'a') => { const s = h('select.sel', { 'aria-label': k.toUpperCase() }, ...PACK_SRC.map((x) => h('option', { value: x.v, text: x.l, selected: x.v === o[k] ? '' : undefined }))) as HTMLSelectElement; s.addEventListener('change', () => { o[k] = s.value as any; }); return h('label.pe-ch', {}, h('b', { text: k.toUpperCase() }), s); };
  const draw = () => {
    rows.innerHTML = '';
    P.outputs.forEach((o, i) => {
      const n = h('input.txt.mono', { type: 'text', value: o.name, 'aria-label': 'File name' }) as HTMLInputElement;
      n.addEventListener('input', () => { o.name = n.value; }); n.addEventListener('keydown', (e) => e.stopPropagation());
      rows.appendChild(h('div.pe-row', {}, h('div.row', {}, n, h('span.dim', { text: '.png' }), btn('Remove', () => { P.outputs.splice(i, 1); draw(); }, 'small ghost')), h('div.pe-chs', {}, sel(o, 'r'), sel(o, 'g'), sel(o, 'b'), sel(o, 'a'))));
    });
  };
  draw();
  const body = h('div.form', {}, h('label.field', {}, h('span', { text: 'Name' }), nameIn),
    h('p.note', { html: 'Each output is one PNG. <b>{name}</b> becomes the model name, <b>{set}</b> the texture set (when there are several).' }),
    rows, h('div.row', {}, btn('Add an output', () => { P.outputs.push({ name: '{name}{set}_Map', r: 'rough', g: 'rough', b: 'rough', a: 'one' }); draw(); }, 'small')));
  const ok = await modal('Export preset', body, [{ label: 'Cancel', value: false }, { label: 'Save preset', value: true, primary: true }], { width: 640 });
  if (!ok) return null;
  P.name = nameIn.value.trim() || P.name;
  try { const r = await api.savePreset('export-preset', P.name, P); await loadLibrary(true); toast('Saved to ' + r.path, 'ok'); } catch (e: any) { toast('Could not save the preset: ' + e.message, 'bad'); }
  return P;
}
