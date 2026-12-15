import { shareKindOf, exportAssetFile } from './assetfile';
import { BRAND } from '../brand';
// SHELF: your Library folder. Drag materials onto the model or the layer stack; double-click to apply.
import { previewOptions } from './previewmodels';
import { addPreviewModel } from './previewmodelsui';
import { PREFS, setPrefs } from '../core/prefs';
import { renderedThumb } from './fxthumbs';
import { PROC_DEFS, newProc } from '../painting/procbrush';
import { procTypeThumb } from '../painting/procpanel';
import { badge } from '../ui/badges';
import { hoverPreview } from '../ui/hoverthumb';
import { S, activeLayer } from '../core/state';
import { fxThumb } from './fxassets';
import { thumbOrWait } from './assetpicker';
import { library, loadLibrary, migrateLibId, matThumb, thumbUrlOf } from '../io/library';
import { api, LibImage, LibMaterial, LibSmart, LibPreset } from '../io/api';
import { smartThumbMaterial, SmartDoc, missingMaterials } from '../layers/smart';
import { bus, h, esc } from '../util';
import { icon } from '../ui/icons';
import { iconBtn, showMenu, modal } from '../ui/widgets';
import { toast } from '../ui/toast';
import { ASSET_MIME } from '../layers/layerspanel';
import * as C from '../ui/commands';
import { libraryHelp } from '../ui/dialogs';
import { importAssets } from './importer';

type Cat = 'all' | 'favs' | 'smart' | 'materials' | 'alphas' | 'procedural' | 'decals' | 'hdris' | 'smartmasks' | 'generators' | 'filters' | 'brushes';
// in groups (a thin divider between them), like Substance's shelf: everything; materials; painting; effects; lighting.
// 'all' and 'favs' stay first (the count of 'all' adds up the rest).
const CATS: { id: Cat; label: string; icon: string; g: number }[] = [
  { id: 'all', label: 'All assets', icon: 'texset', g: 0 }, { id: 'favs', label: 'Favorites', icon: 'star', g: 0 },
  { id: 'materials', label: 'Materials', icon: 'sphere', g: 1 }, { id: 'smart', label: 'Smart materials', icon: 'smart', g: 1 }, { id: 'smartmasks', label: 'Smart masks', icon: 'mask', g: 1 },
  { id: 'alphas', label: 'Alphas', icon: 'alpha', g: 2 }, { id: 'procedural', label: 'Procedural brushes', icon: 'texture', g: 2 }, { id: 'decals', label: 'Decals', icon: 'decal', g: 2 }, { id: 'brushes', label: 'Brush presets', icon: 'brush', g: 2 },
  { id: 'generators', label: 'Generators', icon: 'gen', g: 3 }, { id: 'filters', label: 'Filters', icon: 'filter', g: 3 },
  { id: 'hdris', label: 'Environments', icon: 'env', g: 4 },
];
const st = { cat: 'materials' as Cat, q: '', size: 84, view: 'grid' as 'grid' | 'list' };
try { const s = JSON.parse(localStorage.getItem('sp.shelf') || '{}'); Object.assign(st, s); } catch { /* */ }
const persist = () => { try { localStorage.setItem('sp.shelf', JSON.stringify(st)); } catch { /* */ } };
// favorites and tags, per asset id (kept in this browser, copied to ui_state.json by the page)
let favs: Record<string, true> = {}; let tags: Record<string, string[]> = {};
try { favs = JSON.parse(localStorage.getItem('sp.favs') || '{}'); tags = JSON.parse(localStorage.getItem('sp.tags') || '{}'); } catch { /* */ }
// favorites and tags saved before the Library split into Presets / Custom Imports follow their assets
{ const mv = <T,>(o: Record<string, T>) => { const n: Record<string, T> = {}; for (const [k, v] of Object.entries(o)) n[migrateLibId(k)] = v; return n; }; favs = mv(favs); tags = mv(tags); }
const saveMeta = () => { try { localStorage.setItem('sp.favs', JSON.stringify(favs)); localStorage.setItem('sp.tags', JSON.stringify(tags)); } catch { /* */ } };
/** An asset's favorite mark and tags, for other parts of the app (Material Lab's Save to Library). */
export const assetMeta = (id: string) => ({ fav: !!favs[id], tags: tags[id] || [] });
export function setAssetMeta(id: string, m: { fav?: boolean; tags?: string[] }) {
  if (m.fav !== undefined) { if (m.fav) favs[id] = true; else delete favs[id]; }
  if (m.tags) { const t = [...new Set(m.tags.map((x) => x.trim().toLowerCase()).filter(Boolean))]; if (t.length) tags[id] = t; else delete tags[id]; }
  saveMeta();
}
function toggleFav(id: string) { if (favs[id]) delete favs[id]; else favs[id] = true; saveMeta(); renderCats(); renderGrid(); }
async function editTags(id: string, name: string) {
  const v = await C.askText('Tags for ' + name, 'Tags (separated by commas)', (tags[id] || []).join(', '), 'Save'); if (v === null) return;
  const t = v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean); if (t.length) tags[id] = [...new Set(t)]; else delete tags[id];
  saveMeta(); renderGrid();
}
/** Delete one of your own assets: its file (or a material's whole folder) goes to the Recycle Bin. */
async function deleteAsset(it: any) {
  const rel: string | undefined = it.id.startsWith('mat:') ? it.folder : it.path;
  if (!rel) return;
  const v = await modal('Delete ' + it.name + '?', h('p', { html: `<b>${esc(it.name)}</b> goes to the Recycle Bin, so you can still get it back from there.<br><span class="mono dim">Library\\${esc(rel.replace(/\//g, '\\'))}</span>` }), [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, danger: true, primary: true }], { width: 420 });
  if (!v) return;
  try { await api.deleteAsset(rel); delete favs[it.id]; persist(); await loadLibrary(true); toast(it.name + ' moved to the Recycle Bin', 'ok'); }
  catch (er: any) { toast('Could not delete it: ' + er.message, 'bad'); }
}
function cardMenu(e: MouseEvent, id: string, name: string, it: any) {
  e.preventDefault(); e.stopPropagation();
  showMenu([
    { label: favs[id] ? 'Remove from favorites' : 'Add to favorites', icon: 'star', run: () => toggleFav(id) },
    { label: 'Tags…', run: () => editTags(id, name) },
    { sep: true },
    { label: it?.origin === 'custom' ? 'Yours · Library\\Custom Imports' : 'Preset · read-only (save a copy to change it)', disabled: true, run: () => {} },
    { sep: true },
    { label: 'Use', run: () => activate(it) },
    ...(it?.stack ? [{ label: it.stack.graph ? 'Edit in Material Graph Editor' : 'Edit in Material Lab', icon: it.stack.graph ? 'nodes' : 'sphere', run: () => bus.emit('matlab-open', it.stack) }] : []),
    ...(it?.proc && !it?.stack ? [{ label: 'Edit in Material Graph Editor', icon: 'nodes', run: () => bus.emit('matgraph-open-builtin', { id: it.proc }) }] : []),
    ...(/^(mat|smart|gen|filt):/.test(id) ? [{ label: 'Preview model', sub: () => {
      const k = id.startsWith('mat:') ? 'matModel' : id.startsWith('smart:') ? 'smartModel' : id.startsWith('gen:') ? 'genModel' : 'filterModel';
      return [...previewOptions().map((m) => ({ label: m.l, checked: (PREFS as any)[k] === m.v, run: () => setPrefs({ [k]: m.v } as any) })), { sep: true }, { label: 'Add a model…', run: () => addPreviewModel() }];
    } }] : []),
    ...(shareKindOf(id, it) ? [{ sep: true }, { label: 'Export as file…', icon: 'export', run: () => void exportFromCard(e, id, it) }] : []),
    ...(it?.origin === 'custom' ? [{ sep: true }, { label: 'Delete (to the Recycle Bin)…', icon: 'trash', run: () => deleteAsset(it) }] : []),
    // tucked away at the bottom: open the asset's own folder in Explorer
    { sep: true },
    { label: 'More actions', sub: () => {
      const rel: string | undefined = id.startsWith('mat:') ? it?.folder : it?.path;
      return [
        { label: id.startsWith('mat:') ? 'Open the material\u2019s folder' : 'Show in folder', icon: 'folder', disabled: !rel, run: () => { if (rel) api.revealInLibrary(rel).catch((er: any) => toast('Could not open it: ' + er.message, 'bad')); } },
        { label: 'Open the Library folder', run: () => api.openFolder('library').catch(() => {}) },
      ];
    } },
  ], e.clientX, e.clientY);
}
/** Pack a card's asset into one shareable file, with the card's picture as its preview. */
async function exportFromCard(e: MouseEvent, id: string, it: any) {
  const k = shareKindOf(id, it); if (!k) return;
  const card = (e.target as HTMLElement | null)?.closest?.('.card') as HTMLElement | null;
  let preview: Blob | null = null;
  try {
    const cv = card?.querySelector('canvas') as HTMLCanvasElement | null; const im = card?.querySelector('img') as HTMLImageElement | null;
    if (cv) preview = await new Promise<Blob | null>((res) => cv.toBlob(res, 'image/png'));
    else if (im?.src) { const r = await fetch(im.src); if (r.ok) preview = await r.blob(); }
  } catch { preview = null; }
  await exportAssetFile(k, it, preview);
}
/** Favorite star and tag line on a card, plus its right-click menu. */
function decorate(el: HTMLElement, id: string, name: string, it: any) {
  // star in the top-right corner: click to (un)favorite; shown on hover, always when it is a favorite
  const star = h('span.card-star' + (favs[id] ? '.on' : ''), { role: 'button', tabindex: -1, title: favs[id] ? 'Remove from favorites' : 'Add to favorites', html: icon('star', 13) });
  star.addEventListener('pointerdown', (e) => e.stopPropagation());
  star.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); toggleFav(id); });
  star.addEventListener('dblclick', (e) => e.stopPropagation());
  el.appendChild(star);
  if (tags[id]?.length) el.appendChild(h('span.card-tags', { text: tags[id].map((t) => '#' + t).join(' ') }));
  el.addEventListener('contextmenu', (e) => cardMenu(e, id, name, it));
  hoverBig(el, id, name, it);
  return el;
}

// ---------------------------------------------------------------- hover preview: the same picture, drawn large
function bigPicture(id: string, it: any): string | null {
  if (id.startsWith('mat:')) return matThumb(it as LibMaterial, 240);
  if (id.startsWith('gen:') || id.startsWith('filt:') || id.startsWith('smart:')) return (it as LibPreset).preview ? api.libUrl((it as LibPreset).preview!) : renderedThumb(it as LibPreset, 240);
  return null;
}
/** The shelf's hover preview (ui/hoverthumb) shows the picture drawn at 240 px (its full size) rather than the card's, enlarged. */
function hoverBig(el: HTMLElement, id: string, name: string, it: any) {
  if (!/^(mat|gen|filt|smart):/.test(id)) return;
  const ci = el.querySelector('.card-img') as HTMLElement | null; if (!ci) return;
  const desc = String(it.description || it.desc || '').trim();
  hoverPreview(ci, () => bigPicture(id, it) || (ci.querySelector('img') as HTMLImageElement | null)?.src || null, () => name, desc ? () => desc : undefined);
}

let root: HTMLElement; let catBox: HTMLElement; let grid: HTMLElement; let search: HTMLInputElement; let info: HTMLElement;

let crumb: HTMLElement; let chip: HTMLElement; let viewBtns: HTMLElement;
// Substance-style assets panel: breadcrumb, search with a filter chip, a row of asset-type tabs (beside the search when
// the panel is wide, under it when narrow), the thumbnail grid or list, and a tool row along the bottom.
export function mountShelf(el: HTMLElement) {
  root = el;
  catBox = h('div.shelf-cats', { role: 'tablist', 'aria-label': 'Asset types' });
  search = h('input.txt.search', { type: 'search', placeholder: 'Search', 'aria-label': 'Search the library', value: st.q }) as HTMLInputElement;
  search.addEventListener('input', () => { st.q = search.value; persist(); renderGrid(); });
  search.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { search.value = ''; st.q = ''; persist(); renderGrid(); } });
  const sizeIn = h('input.tsize', { type: 'range', min: 56, max: 160, value: st.size, 'aria-label': 'Thumbnail size', title: 'Thumbnail size' }) as HTMLInputElement;
  const fill = () => sizeIn.style.setProperty('--p', ((st.size - 56) / (160 - 56)) * 100 + '%');
  sizeIn.addEventListener('input', () => { st.size = +sizeIn.value; grid.style.setProperty('--ts', st.size + 'px'); fill(); persist(); });
  sizeIn.addEventListener('keydown', (e) => e.stopPropagation());
  fill();
  const sizeBox = h('div.tsize-box', { title: 'Thumbnail size' }, h('span.tsize-ic', { html: icon('tilesS', 12) }), sizeIn, h('span.tsize-ic', { html: icon('tilesL', 14) }));
  info = h('span.shelf-info');
  crumb = h('div.shelf-crumb');
  chip = h('span.shelf-chip');
  viewBtns = h('div.shelf-views');
  const searchBox = h('div.searchbox', { html: icon('search', 14) }, chip, search);
  // rescan beside the search: picks up files added to the Library folder while the app is open (spins while it scans)
  const rescan = iconBtn('refresh', 'Rescan the Library folder (picks up new files)', async () => {
    if (rescan.classList.contains('busy')) return; rescan.classList.add('busy');
    try { await C.refreshLibrary(); } finally { rescan.classList.remove('busy'); }
  }, 'shelf-rescan');
  const top = h('div.shelf-top', {}, h('div.shelf-srch', {}, searchBox, rescan), catBox);
  grid = h('div.shelf-grid', { style: { '--ts': st.size + 'px' } as any });
  const foot = h('div.shelf-foot', {}, viewBtns, info, h('div.grow'), sizeBox,
    iconBtn('refresh', 'Rescan the Library folder', () => C.refreshLibrary()),
    iconBtn('folder', 'Open your Custom Imports folder (drop materials, alphas, decals and HDRIs into its subfolders)', () => C.openFolder('library', 'Custom Imports')),
    iconBtn('plus', 'Add assets: drop downloaded textures, .zip material downloads, decals or skies and they are sorted into your Library', () => importAssets()));
  root.append(h('div.shelf-body', {}, crumb, top, grid, foot));
  bus.on('library', () => { renderCats(); renderGrid(); });
  bus.on('shelf-cat', (c: Cat) => { st.cat = c; st.q = ''; search.value = ''; persist(); renderCats(); renderGrid(); });
  // files dragged in from Explorer open the Add assets window with them
  root.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); root.classList.add('file-over'); } });
  root.addEventListener('dragleave', (e) => { if (!root.contains(e.relatedTarget as Node)) root.classList.remove('file-over'); });
  root.addEventListener('drop', (e) => { const fs = [...(e.dataTransfer?.files || [])]; root.classList.remove('file-over'); if (!fs.length) return; e.preventDefault(); void importAssets(fs); });

  let lastEnv = S.disp.envId; let lastAlpha = S.brush.alpha?.id;
  bus.on('display', () => { if (S.disp.envId !== lastEnv) { lastEnv = S.disp.envId; renderGrid(); } });
  bus.on('brush', () => { if (S.brush.alpha?.id !== lastAlpha) { lastAlpha = S.brush.alpha?.id; renderGrid(); } });
  renderCats(); renderGrid();
}

type Item = LibMaterial | LibImage | LibSmart;
// every asset is either yours (Library/Custom Imports) or shipped with SurfacePaint (Library/Presets, read-only)
const GROUP_ORDER = ['Procedural', 'Custom', 'Presets'];
const GROUP_LABEL: Record<string, string> = { Custom: 'Custom Imports', Presets: 'Presets', Procedural: 'Procedural (built on the GPU, any size)' };
const groupOf = (x: any) => x.group || (x.origin === 'custom' ? 'Custom' : 'Presets');
/** Procedural brushes and height stamps (built in, drawn from settings) as Library items. */
const procItems = (): any[] => PROC_DEFS.map((d) => ({ id: 'proc:' + d.type, name: d.name, group: 'Presets', origin: 'preset', source: d.kind === 'stamp' ? 'Height stamp' : 'Procedural', def: d }));
function items(cat: Cat): Item[] {
  const ix = library.index; if (!ix) return [];
  const every = [...(ix.smart || []), ...ix.materials, ...ix.alphas, ...procItems(), ...ix.decals, ...ix.hdris, ...(ix.smartmasks || []), ...(ix.generators || []), ...(ix.filters || []), ...(ix.brushes || [])];
  let all: any[] = cat === 'all' ? every : cat === 'favs' ? every.filter((x) => favs[x.id]) : cat === 'smartmasks' ? ix.smartmasks || [] : cat === 'generators' ? ix.generators || [] : cat === 'filters' ? ix.filters || [] : cat === 'brushes' ? ix.brushes || [] : cat === 'smart' ? ix.smart || [] : cat === 'materials' ? ix.materials : cat === 'alphas' ? ix.alphas : cat === 'procedural' ? procItems() : cat === 'decals' ? ix.decals : ix.hdris;
  if (cat !== 'all' && cat !== 'favs') all = [...all].sort((a, b) => (GROUP_ORDER.indexOf(groupOf(a)) + 99) % 99 - (GROUP_ORDER.indexOf(groupOf(b)) + 99) % 99 || a.name.localeCompare(b.name));
  const q = st.q.trim().toLowerCase();
  // #tag matches tags only; plain words match names, sources and tags
  if (q.startsWith('#')) { const t = q.slice(1); return all.filter((x) => (tags[x.id] || []).some((g) => g.startsWith(t))); }
  return q ? all.filter((x) => x.name.toLowerCase().includes(q) || (x.source || '').toLowerCase().includes(q) || (tags[x.id] || []).some((g) => g.includes(q))) : all;
}

function countOf(c: Cat) { const ix: any = library.index; if (!ix) return 0; if (c === 'favs') return Object.keys(favs).length; const n = (k: Cat) => (k === 'procedural' ? PROC_DEFS.length : (ix[k] || []).length); return c === 'all' ? CATS.slice(2).reduce((t, k) => t + n(k.id), 0) : n(c); }
function setCat(c: Cat) { st.cat = c; persist(); renderCats(); renderGrid(); }
function renderCats() {
  catBox.innerHTML = '';
  let lastG = 0;
  for (const c of CATS) {
    if (c.g !== lastG) { lastG = c.g; catBox.appendChild(h('span.cat-sep', { 'aria-hidden': 'true' })); }
    const b = h('button.cat', { type: 'button', role: 'tab', title: `${c.label} (${countOf(c.id)})`, 'aria-label': c.label, 'aria-selected': String(st.cat === c.id), html: icon(c.icon, 16) });
    b.addEventListener('click', () => setCat(c.id));
    catBox.appendChild(b);
  }
  const cur = CATS.find((c) => c.id === st.cat)!;
  crumb.innerHTML = '';
  crumb.append(h('button.crumb', { type: 'button', html: icon('chevron', 10) + '<span>All libraries</span>', title: 'Show every asset', onclick: () => setCat('all') }),
    st.cat !== 'all' ? h('span.crumb-cur', { html: icon('chevron', 10) + `<span>${esc(cur.label)}</span>` }) : '');
  chip.innerHTML = ''; chip.hidden = st.cat === 'all';
  if (st.cat !== 'all') chip.append(h('span', { text: cur.label }), h('button', { type: 'button', title: 'Clear the filter', 'aria-label': 'Clear the filter', html: icon('close', 9), onclick: () => setCat('all') }));
  viewBtns.innerHTML = '';
  for (const v of ['grid', 'list'] as const) viewBtns.appendChild(h('button.ib' + (st.view === v ? '.on' : ''), { type: 'button', title: v === 'grid' ? 'Show as thumbnails' : 'Show as a list', 'aria-pressed': String(st.view === v), html: icon(v === 'grid' ? 'texset' : 'log', 14), onclick: () => { st.view = v; persist(); renderCats(); renderGrid(); } }));
}

function renderGrid() {
  grid.innerHTML = ''; grid.classList.toggle('list', st.view === 'list');
  const ix = library.index;
  if (library.loading && !ix) { grid.appendChild(h('p.empty', { text: 'Reading your library…' })); return; }
  if (!ix) {
    grid.appendChild(h('p.empty', { html: library.error ? `The library could not be read: ${esc(library.error)}` : 'The library is not loaded.' }));
    return;
  }
  const list = items(st.cat);
  info.textContent = `${list.length} ${CATS.find((c) => c.id === st.cat)!.label.toLowerCase()}`;
  if (st.cat === 'materials' && ix.warnings.length) {
    grid.appendChild(h('div.shelf-warn', { html: icon('warn', 14) + `<span>${ix.warnings.map(esc).join('<br>')}</span>` }));
  }
  if (!list.length) {
    const msg = st.q ? `Nothing matches “${esc(st.q)}”.` : {
      smart: 'No smart materials. They live in <span class="mono">Library\\Custom Imports\\Smart Materials</span>; save your own from a folder’s right-click menu.',
      materials: 'No materials yet. Put Poly Haven, ambientCG or cgbookcase downloads in <span class="mono">Library\\Custom Imports\\Materials</span>, then press refresh.',
      alphas: 'Put grayscale brush shapes in <span class="mono">Library\\Custom Imports\\Alphas</span>.',
      decals: 'Put transparent PNGs in <span class="mono">Library\\Custom Imports\\Decals</span>.',
      hdris: 'Put .hdr or .exr environment maps in <span class="mono">Library\\Custom Imports\\HDRIs</span>.',
      smartmasks: 'No smart masks yet. Right-click a layer’s mask and choose <b>Save as smart mask…</b>; they are kept in <span class="mono">Library\\Custom Imports\\Smart Masks</span>.',
      generators: 'No generators. They live in <span class="mono">Library\\Presets\\Generators</span>; save your own from a generator’s ≡ menu.',
      filters: 'No filters. They live in <span class="mono">Library\\Presets\\Filters</span>; save your own from a filter’s ≡ menu.',
      brushes: 'No brush presets yet. Set up a brush and press <b>Save as preset…</b> in Properties; they are kept in <span class="mono">Library\\Custom Imports\\Brushes</span>.',
      favs: 'No favorites yet. Right-click any asset and choose <b>Add to favorites</b>.',
      all: 'The library is empty. Put materials, alphas, decals and HDRIs in <span class="mono">Library\\Custom Imports</span>, then press refresh.',
    }[st.cat];
    const p = h('div.empty', {}, h('p', { html: msg }));
    if (!st.q && ['materials', 'alphas', 'decals', 'hdris', 'all'].includes(st.cat)) p.append(h('button.btn.small.primary', { type: 'button', text: 'Add assets…', onclick: () => importAssets() }), h('button.btn.small', { type: 'button', text: 'Where to get them', onclick: libraryHelp }));
    grid.appendChild(p); return;
  }
  let last = '';
  const grouped = true;
  for (const it of list) {
    if (grouped) { const gname = st.cat === 'all' || st.cat === 'favs' ? kindLabel(it.id) : groupOf(it); if (gname !== last) { last = gname; grid.appendChild(h('div.shelf-group', { text: GROUP_LABEL[gname] || gname, title: gname === 'Presets' ? `Shipped with ${BRAND.name} (Library\\Presets). Read-only: anything you save goes to Custom Imports.` : gname === 'Custom' ? 'Your own assets (Library\\Custom Imports)' : '' })); } }
    grid.appendChild(decorate(it.id.startsWith('proc:') ? procCard(it as any) : it.id.startsWith('smart:') ? smartCard(it as LibSmart) : it.id.startsWith('gen:') || it.id.startsWith('filt:') ? fxCard(it as any) : it.id.startsWith('smask:') || it.id.startsWith('brush:') ? presetCard(it as any) : card(it as LibMaterial | LibImage), it.id, it.name, it));
  }
}

const kindLabel = (id: string) => id.startsWith('proc:') ? 'Procedural brushes' : id.startsWith('gen:') ? 'Generators' : id.startsWith('filt:') ? 'Filters' : id.startsWith('smask:') ? 'Smart masks' : id.startsWith('brush:') ? 'Brush presets' : id.startsWith('smart:') ? 'Smart materials' : id.startsWith('mat:') ? 'Materials' : id.startsWith('hdri:') ? 'Environments' : id.startsWith('decal') ? 'Decals' : 'Alphas';
const catOfId = (id: string): Cat => id.startsWith('proc:') ? 'procedural' : id.startsWith('gen:') ? 'generators' : id.startsWith('filt:') ? 'filters' : id.startsWith('smask:') ? 'smartmasks' : id.startsWith('brush:') ? 'brushes' : id.startsWith('smart:') ? 'smart' : id.startsWith('mat:') ? 'materials' : id.startsWith('hdri:') ? 'hdris' : id.startsWith('decal') ? 'decals' : 'alphas';
function card(it: LibMaterial | LibImage) {
  const cat = catOfId(it.id); const isMat = cat === 'materials';
  const m = it as LibMaterial; const im = it as LibImage;
  let img: HTMLElement;
  if (isMat) { const u = matThumb(m); img = u ? h('img', { src: u, alt: '', loading: 'lazy' }) : h('span.card-wait'); }
  else if (cat === 'hdris') img = im.preview ? h('img', { src: api.libUrl(im.preview), alt: '', loading: 'lazy' }) : h('span.card-icon', { html: icon('env', 28) });
  else img = h('img', { src: api.libUrl(im.path), alt: '', loading: 'lazy', class: cat === 'alphas' ? 'alpha' : 'decal' });
  const active = (cat === 'hdris' && S.disp.envId === it.id) || ((cat === 'alphas' || cat === 'decals') && S.brush.alpha?.id === it.id);
  const tip = isMat ? `${m.name}\n${m.source} · ${Object.keys(m.maps).join(', ')}${m.res ? ' · ' + m.res.toUpperCase() : ''}\nDrag onto the model or a layer · double-click to add` :
    cat === 'hdris' ? `${it.name}\nClick to light the scene with it` : `${it.name}\nDouble-click to use as the brush shape`;
  const el = h('button.card' + (active ? '.on' : ''), { type: 'button', 'data-id': it.id, title: tip, draggable: 'true' },
    h('span.card-img', {}, img), h('span.card-name', { text: it.name }), isMat && m.source !== 'Local' ? h('span.card-src', { text: m.source }) : '');
  if (isMat && m.unsupported?.length) el.appendChild(h('span.card-flag', { title: 'Some maps are EXR/TIFF and were skipped', html: icon('warn', 12) }));
  el.addEventListener('dragstart', (e) => { e.dataTransfer!.setData(ASSET_MIME, it.id); e.dataTransfer!.effectAllowed = 'copy'; document.body.classList.add('dragging-asset'); });
  el.addEventListener('dragend', () => document.body.classList.remove('dragging-asset'));
  el.addEventListener('dblclick', () => activate(it));
  if (cat === 'hdris') el.addEventListener('click', () => activate(it));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); activate(it); } });
  return el;
}

/** A smart material's picture: rendered on the preview shape (its whole layer stack), or its base material's picture
 *  until that is ready (it is swapped in when 'fx-thumb' fires). */
function smartPic(sm: LibSmart, fallback: string | null) {
  const r = sm.doc && !sm.error ? renderedThumb(sm as any) : null;
  if (r) return h('img', { src: r, alt: '', loading: 'lazy' });
  const el = fallback ? h('img', { src: fallback, alt: '', loading: 'lazy' }) : h('span.card-wait');
  if (sm.doc && !sm.error) el.setAttribute('data-fx-thumb', sm.id);
  return el;
}
function smartCard(sm: LibSmart) {
  const doc = sm.doc as SmartDoc | undefined;
  const base = doc ? smartThumbMaterial(doc) : null; const u = base ? thumbUrlOf(base.id) : null;
  const miss = doc ? missingMaterials(doc) : [];
  const layers = doc ? doc.layers.map((l) => l.name).join(' · ') : '';
  const el = h('button.card.smart', { type: 'button', 'data-id': sm.id, draggable: 'true', title: `${sm.name}\n${sm.description || ''}\nLayers: ${layers}${miss.length ? '\nMissing: ' + miss.join(', ') : ''}\nDrag onto the model or the layer stack · double-click to add` },
    h('span.card-img', {}, smartPic(sm, u), badge('smart')),
    h('span.card-name', { text: sm.name }), h('span.card-src', { text: sm.error ? 'Could not read' : `${doc?.layers.length || 0} layers` }));
  if (miss.length || sm.error) el.appendChild(h('span.card-flag', { title: sm.error || 'Missing: ' + miss.join(', '), html: icon('warn', 12) }));
  el.addEventListener('dragstart', (e) => { e.dataTransfer!.setData(ASSET_MIME, sm.id); e.dataTransfer!.effectAllowed = 'copy'; document.body.classList.add('dragging-asset'); });
  el.addEventListener('dragend', () => document.body.classList.remove('dragging-asset'));
  el.addEventListener('dblclick', () => activate(sm));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); activate(sm); } });
  return el;
}

/** Smart masks and brush presets: an icon card (they have no picture of their own). */
function presetCard(it: { id: string; name: string; description?: string; doc: any }) {
  const isMask = it.id.startsWith('smask:'); const d = it.doc || {};
  const sub = isMask ? `${d.mask?.effects?.length || 0} effect${d.mask?.effects?.length === 1 ? '' : 's'}` : `${d.tool || 'brush'} · size ${Math.round(d.brush?.size || 0)}`;
  const swatch = !isMask && d.ch?.color?.on ? d.ch.color.v : null;
  const el = h('button.card.preset', { type: 'button', 'data-id': it.id, draggable: 'true', title: `${it.name}\n${isMask ? 'Double-click: put this mask on the selected layer · drag onto a layer' : 'Double-click: use this brush'}` },
    h('span.card-img.preset-img' + (isMask ? '.mask' : ''), { html: icon(isMask ? 'mask' : d.tool === 'particle' ? 'particle' : d.tool === 'smudge' ? 'smudge' : 'brush', 30) }, swatch ? h('span.preset-sw', { style: { background: swatch } }) : '', !isMask && d.brush?.alpha?.url ? h('img.preset-alpha', { src: d.brush.alpha.url, alt: '' }) : ''),
    h('span.card-name', { text: it.name }), h('span.card-src', { text: sub }));
  el.addEventListener('dragstart', (e) => { e.dataTransfer!.setData(ASSET_MIME, it.id); e.dataTransfer!.effectAllowed = 'copy'; });
  el.addEventListener('dblclick', () => activate(it as any));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); activate(it as any); } });
  return el;
}
/** Generators and filters: their thumbnail (or the shipped one of the same kind), like Substance's. */
function procCard(it: { id: string; name: string; source: string; def: { type: string; help: string } }) {
  const on = S.brush.alpha?.proc?.type === it.def.type;
  const el = h('button.card.procb' + (on ? '.on' : ''), { type: 'button', 'data-id': it.id, title: `${it.name} (${it.source.toLowerCase()})\n${it.def.help}\nDouble-click to use it; its settings are behind the orange gear` },
    h('span.card-img', {}, h('img', { src: procTypeThumb(it.def.type), alt: '' }), badge('proc')), h('span.card-name', { text: it.name }), h('span.card-src', { text: it.source }));
  el.addEventListener('dblclick', () => activate(it as any));
  return el;
}
function fxCard(it: LibPreset) {
  const isGen = it.id.startsWith('gen:'); const d = it.doc || {}; const u = fxThumb(it);
  const where = isGen ? 'Adds to the selected layer’s mask' : d.content && d.mask ? 'Adds to the selected layer (or its mask when the mask is selected)' : d.content ? 'Adds to the selected layer’s content' : 'Adds to the selected layer’s mask';
  const el = h('button.card.fx', { type: 'button', 'data-id': it.id, draggable: 'true', title: `${it.name}\n${it.description || ''}\n${where} · double-click or drag onto a layer` },
    h('span.card-img', {}, thumbOrWait(it.id, u, isGen ? 'gen' : 'filter', 28)),
    h('span.card-name', { text: it.name }), h('span.card-src', { text: isGen ? 'Generator' : d.content && d.mask ? 'Filter · layer or mask' : d.content ? 'Filter · layer' : 'Filter · mask' }));
  el.addEventListener('dragstart', (e) => { e.dataTransfer!.setData(ASSET_MIME, it.id); e.dataTransfer!.effectAllowed = 'copy'; document.body.classList.add('dragging-asset'); });
  el.addEventListener('dragend', () => document.body.classList.remove('dragging-asset'));
  el.addEventListener('dblclick', () => activate(it as any));
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); activate(it as any); } });
  return el;
}
export function activate(it: Item | undefined | null) {
  if (!it) return;
  if (it.id.startsWith('proc:')) { C.setProcBrush(newProc(it.id.slice(5)), { fresh: true }); return; }
  if (it.id.startsWith('smask:')) { C.applySmartMask((it as any).doc); return; }
  if (it.id.startsWith('gen:')) { C.addGeneratorAsset(activeLayer(), it as any); return; }
  if (it.id.startsWith('filt:')) { C.addFilterAsset(activeLayer(), it as any); return; }
  if (it.id.startsWith('brush:')) { C.applyBrushPreset((it as any).doc); return; }
  if (it.id.startsWith('smart:')) { C.addSmart(it as LibSmart); return; }
  if (it.id.startsWith('mat:')) C.addMaterialLayer(it as LibMaterial);
  else if (it.id.startsWith('hdri:')) C.setEnv(it as LibImage);
  else if (S.tool === 'decal') { const im = it as LibImage; C.setDecalImage({ url: api.libUrl(im.path), rel: im.path, name: im.name, useAlpha: im.id.startsWith('decal') }, C.decalKit(im)); }
  else C.setBrushAlpha(it as LibImage, it.id.startsWith('decal') ? 'decal' : 'alpha');
}
export function findAsset(id: string) {
  const ix = library.index; if (!ix) return null;
  return [...ix.materials, ...ix.alphas, ...ix.decals, ...ix.hdris, ...(ix.smart || []), ...(ix.smartmasks || []), ...(ix.generators || []), ...(ix.filters || []), ...(ix.brushes || []), ...procItems()].find((x) => x.id === id) || null;
}
export { loadLibrary };
