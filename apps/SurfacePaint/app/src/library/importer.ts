import { isAssetFileName, importAssetFiles } from './assetfile';
import { BRAND } from '../brand';
// Add assets: drop or pick downloaded files and SurfacePaint sorts them into the Library. Texture sets (several
// maps of one material, or a .zip download) become a material; a picture on its own becomes a decal (or a brush
// alpha); .hdr / .exr skies become HDRIs. Every guess can be changed before importing. Files are copied into
// Library\Custom Imports, so nobody has to know the folder layout.
import { h, bus } from '../util';
import { icon } from '../ui/icons';
import { modal } from '../ui/widgets';
import { toast } from '../ui/toast';
import { loadLibrary } from '../io/library';

type Kind = 'Materials' | 'Decals' | 'Alphas' | 'HDRIs' | 'skip';
type MapKind = 'color' | 'normal' | 'normal_dx' | 'rough' | 'gloss' | 'metal' | 'height' | 'ao' | 'emissive' | 'opacity' | 'arm';
const MAP_LABEL: Record<MapKind, string> = { color: 'Base color', normal: 'Normal (OpenGL)', normal_dx: 'Normal (DirectX)', rough: 'Roughness', gloss: 'Glossiness', metal: 'Metallic', height: 'Height', ao: 'Ambient occlusion', emissive: 'Emissive', opacity: 'Opacity', arm: 'AO / rough / metal (packed)' };
// the same words the Library scanner reads in file names
const TOKENS: [MapKind, string[]][] = [
  ['color', ['diff', 'diffuse', 'albedo', 'basecolor', 'color', 'colour', 'col', 'alb', 'basecolour']],
  ['normal', ['normal', 'nor', 'nrm', 'norm', 'normalgl', 'normalopengl']], ['normal_dx', ['normaldx', 'normaldirectx']],
  ['rough', ['rough', 'roughness', 'rgh']], ['gloss', ['gloss', 'glossiness', 'smoothness']], ['metal', ['metal', 'metalness', 'metallic', 'met', 'mtl']],
  ['height', ['disp', 'displacement', 'height', 'hgt', 'bump', 'dsp']], ['ao', ['ao', 'ambientocclusion', 'occlusion', 'occ']],
  ['emissive', ['emission', 'emissive', 'emit']], ['opacity', ['opacity', 'alpha', 'transparency']], ['arm', ['arm']],
];
const IGNORE = new Set(['jpg', 'jpeg', 'png', 'webp', 'gl', 'dx', 'opengl', 'directx', 'map', 'tex', 'texture', 'base', 'spec', 'specular', 'preview', 'sphere', 'thumb']);
const IMG = /\.(png|jpe?g|webp|bmp)$/i;
const ext = (n: string) => (n.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
const stem = (n: string) => n.replace(/\.[^.]+$/, '');
const pretty = (s: string) => s.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());

/** The map a file name points at, the material it belongs to, and its resolution word. */
function classify(name: string): { map: MapKind; base: string } | null {
  const raw = stem(name).split(/[_\-\s.]+/).filter(Boolean); const toks = raw.map((t) => t.toLowerCase());
  let map: MapKind | null = null, at = -1;
  toks.forEach((t, i) => { for (const [k, ws] of TOKENS) if (ws.includes(t)) { map = k; at = i; } });
  if (!map) return null;
  if (map === 'normal' && ['dx', 'directx'].includes(toks[at + 1])) map = 'normal_dx';
  // the material's name keeps the file's own capitals
  const base = raw.filter((_t, i) => i !== at && !/^\d+k$/i.test(toks[i]) && !IGNORE.has(toks[i])).join('_');
  return { map, base };
}
/** Whether a picture has see-through pixels, and whether it is gray (decal or alpha?). */
async function looks(f: File): Promise<{ alpha: boolean; gray: boolean; url: string }> {
  const url = URL.createObjectURL(f);
  try {
    const bmp = await createImageBitmap(f, { resizeWidth: 64, resizeHeight: 64 });
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!; g.drawImage(bmp, 0, 0); bmp.close();
    const d = g.getImageData(0, 0, 64, 64).data; let alpha = false, gray = true;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 250) alpha = true; if (Math.abs(d[i] - d[i + 1]) > 6 || Math.abs(d[i + 1] - d[i + 2]) > 6) gray = false; }
    return { alpha, gray, url };
  } catch { return { alpha: false, gray: false, url }; }
}

interface Item { file: File; kind: Kind; folder: string; map?: MapKind; url?: string }
interface Group { kind: Kind; name: string; items: Item[]; note?: string }

/** Sort dropped files into what they most likely are. */
async function sort(files: File[]): Promise<Group[]> {
  const groups: Group[] = []; const mats = new Map<string, Group>();
  for (const f of files) {
    const e = ext(f.name);
    if (e === 'zip') { groups.push({ kind: 'Materials', name: pretty(stem(f.name).replace(/[_-]\d+k.*$/i, '')), items: [{ file: f, kind: 'Materials', folder: '' }], note: 'A downloaded texture set: unpacked into its own material' }); continue; }
    if (e === 'hdr' || e === 'exr') { groups.push({ kind: 'HDRIs', name: pretty(stem(f.name)), items: [{ file: f, kind: 'HDRIs', folder: '' }], note: 'A sky for lighting the viewport' }); continue; }
    if (!IMG.test(f.name)) { groups.push({ kind: 'skip', name: f.name, items: [{ file: f, kind: 'skip', folder: '' }], note: e === 'tif' || e === 'tiff' || e === 'tga' || e === 'psd' || e === 'dds' ? `Save it as PNG or JPG first: ${BRAND.name} cannot read .` + e : 'Not a picture, material or sky' }); continue; }
    const c = classify(f.name);
    // a lone opacity / alpha / AO map with no other maps of its set is more likely a picture (a brush shape)
    const lone = c && !['color', 'normal', 'normal_dx', 'height', 'arm'].includes(c.map) && !files.some((g) => g !== f && classify(g.name)?.base.toLowerCase() === c.base.toLowerCase());
    if (c && !lone) {
      const key = (c.base || 'material').toLowerCase();
      let g = mats.get(key);
      if (!g) { g = { kind: 'Materials', name: pretty(c.base || stem(f.name)), items: [] }; mats.set(key, g); groups.push(g); }
      g.items.push({ file: f, kind: 'Materials', folder: '', map: c.map, url: URL.createObjectURL(f) });
      continue;
    }
    const lk = await looks(f);
    const kind: Kind = lk.gray && !lk.alpha ? 'Alphas' : 'Decals';
    groups.push({ kind, name: pretty(stem(f.name)), items: [{ file: f, kind, folder: '', url: lk.url }], note: kind === 'Alphas' ? 'Gray picture: a brush shape (alpha)' : lk.alpha ? 'Has see-through parts: a decal' : 'A picture to place as a decal' });
  }
  // one map alone with no other maps of its set: probably just a picture (unless it is a base color)
  // maps with an opacity map (a cut-out shape): a decal with its channel maps, not a tiling material
  for (const g of groups) if (g.kind === 'Materials' && g.items.length > 1 && g.items.some((i) => i.map === 'opacity') && g.items.some((i) => i.map === 'color')) { g.kind = 'Decals'; g.note = 'Has a cut-out (opacity) map: one decal with all its maps'; }
  for (const g of groups) if (g.kind === 'Materials' && g.items.length === 1 && g.items[0].map && g.items[0].map !== 'color' && ext(g.items[0].file.name) !== 'zip') g.note = 'Only one map of this material was found';
  return groups;
}

let openNow = false;
/** The Add assets window (also opened by dropping files on the Assets panel). */
export async function importAssets(start: File[] = []) {
  // shareable asset files go straight into the Library as what they are
  const shared = start.filter((f) => isAssetFileName(f.name));
  if (shared.length) { await importAssetFiles(shared); start = start.filter((f) => !shared.includes(f)); if (!start.length) return; }
  if (openNow) return; openNow = true;
  let groups: Group[] = await sort(start);
  const list = h('div.imp-list');
  const input = h('input', { type: 'file', multiple: true, accept: '.png,.jpg,.jpeg,.webp,.bmp,.zip,.hdr,.exr', hidden: true }) as HTMLInputElement;
  const zone = h('div.imp-zone', { tabindex: 0, role: 'button' },
    h('span', { html: icon('plus', 22) }), h('b', { text: 'Drop downloaded files here' }),
    h('span.dim', { text: 'or click to pick them: texture maps or .zip downloads (materials), pictures (decals, brush shapes), .hdr skies' }));
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  const add = async (fs: File[]) => {
    const shared = fs.filter((f) => isAssetFileName(f.name)); if (shared.length) { await importAssetFiles(shared); fs = fs.filter((f) => !shared.includes(f)); }
    if (fs.length) { groups = [...groups, ...(await sort(fs))]; draw(); }
  };
  input.addEventListener('change', () => { void add([...(input.files || [])]); input.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); void add([...(e.dataTransfer?.files || [])]); });
  const summary = h('div.imp-sum');

  const kindSel = (g: Group) => {
    const s = h('select.sel', { 'aria-label': 'Import as' }, ...([['Materials', 'Material'], ['Decals', 'Decal'], ['Alphas', 'Brush shape (alpha)'], ['HDRIs', 'HDRI sky'], ['skip', 'Don’t import']] as [Kind, string][])
      .filter(([k]) => k === 'skip' || (k === 'HDRIs' ? g.items.every((i) => /\.(hdr|exr|jpe?g|png)$/i.test(i.file.name)) : k === 'Materials' ? true : k === 'Decals' ? g.items.every((i) => IMG.test(i.file.name)) : g.items.length === 1 && IMG.test(g.items[0].file.name)))
      .map(([k, l]) => h('option', { value: k, text: l, selected: g.kind === k ? '' : undefined }))) as HTMLSelectElement;
    s.addEventListener('change', () => { g.kind = s.value as Kind; if (g.kind === 'Materials') for (const it of g.items) if (!it.map && IMG.test(it.file.name)) it.map = 'color'; draw(); });
    return s;
  };
  const draw = () => {
    list.replaceChildren(...groups.map((g, gi) => {
      const nameIn = h('input.txt', { type: 'text', value: g.name, 'aria-label': 'Name' }) as HTMLInputElement;
      nameIn.addEventListener('input', () => { g.name = nameIn.value; });
      nameIn.addEventListener('keydown', (e) => e.stopPropagation());
      const head = h('div.imp-head', {},
        h('span.imp-ic', { html: icon(g.kind === 'Materials' ? 'sphere' : g.kind === 'HDRIs' ? 'globe' : g.kind === 'Alphas' ? 'alpha' : g.kind === 'Decals' ? 'decal' : 'close', 15) }),
        nameIn, kindSel(g), h('button.ib', { type: 'button', title: 'Remove from the list', html: icon('close', 13), onclick: () => { groups.splice(gi, 1); draw(); } }));
      const rows = (g.kind === 'Materials' || g.kind === 'Decals') && g.items.some((i) => i.map) ? g.items.map((it) => {
        const sel = h('select.sel', { 'aria-label': 'Map' }, ...(Object.keys(MAP_LABEL) as MapKind[]).map((k) => h('option', { value: k, text: MAP_LABEL[k], selected: it.map === k ? '' : undefined }))) as HTMLSelectElement;
        sel.addEventListener('change', () => { it.map = sel.value as MapKind; draw(); });
        return h('div.imp-map', {}, it.url ? h('img', { src: it.url, alt: '' }) : h('span.imp-noimg'), h('span.imp-fn', { text: it.file.name, title: it.file.name }), sel);
      }) : g.items.map((it) => h('div.imp-map', {}, it.url ? h('img', { src: it.url, alt: '' }) : h('span.imp-noimg', { html: icon(g.kind === 'HDRIs' ? 'globe' : 'folder', 14) }), h('span.imp-fn', { text: it.file.name, title: it.file.name }), h('span')));
      const dup = g.kind === 'Materials' ? (Object.keys(MAP_LABEL) as MapKind[]).filter((k) => g.items.filter((i) => i.map === k).length > 1) : [];
      const noColor = g.kind === 'Materials' && g.items.some((i) => i.map) && !g.items.some((i) => ['color', 'normal', 'normal_dx', 'height', 'arm'].includes(i.map!));
      const warn = dup.length ? `Two files are set as ${dup.map((k) => MAP_LABEL[k]).join(', ')}: the higher-resolution one is used.` : noColor ? 'A material needs a base color, normal or height map.' : '';
      return h('div.imp-group' + (g.kind === 'skip' ? '.skip' : ''), {}, head, g.note ? h('div.imp-note', { text: g.note }) : null, ...rows, warn ? h('div.imp-warn', { text: warn }) : null);
    }));
    const n = (k: Kind) => groups.filter((g) => g.kind === k).length;
    const parts = [['Materials', 'material'], ['Decals', 'decal'], ['Alphas', 'brush shape'], ['HDRIs', 'HDRI']].map(([k, l]) => [n(k as Kind), l] as [number, string]).filter(([c]) => c).map(([c, l]) => `${c} ${l}${c === 1 ? '' : 's'}`);
    summary.textContent = parts.length ? 'Will add ' + parts.join(', ') + ' to Library › Custom Imports.' : groups.length ? 'Nothing to import yet.' : '';
  };
  draw();
  const body = h('div.imp', {}, zone, input, list, summary);
  const go = await modal('Add assets', body, [{ label: 'Cancel', value: false }, { label: 'Import', value: true, primary: true }], { width: 640 });
  openNow = false;
  if (!go) return;
  const todo = groups.filter((g) => g.kind !== 'skip' && g.items.length);
  if (!todo.length) return;
  toast('Importing…');
  let ok = 0; const bad: string[] = []; const kinds = new Set<Kind>();
  for (const g of todo) {
    const name = (g.name || 'Imported').trim().replace(/[\\/:*?"<>|]+/g, '_');
    for (const it of g.items) {
      let fname = it.file.name, folder = '';
      if ((g.kind === 'Materials' && ext(it.file.name) !== 'zip') || (g.kind === 'Decals' && g.items.length > 1)) { folder = name; fname = `${name}_${it.map || 'color'}.${ext(it.file.name)}`.replace(/\s+/g, '_'); }
      else if (g.kind !== 'Materials') fname = name + '.' + ext(it.file.name);
      try {
        const r = await fetch('/api/import', { method: 'PUT', body: it.file, headers: { 'X-Import-Kind': encodeURIComponent(g.kind), 'X-Import-Folder': encodeURIComponent(folder), 'X-Import-Name': encodeURIComponent(fname) } });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
        ok++; kinds.add(g.kind);
      } catch (e: any) { bad.push(`${it.file.name} (${e.message || e})`); }
    }
  }
  for (const g of groups) for (const it of g.items) if (it.url) URL.revokeObjectURL(it.url);
  await loadLibrary(true);
  const cat = kinds.has('Materials') ? 'materials' : kinds.has('Decals') ? 'decals' : kinds.has('Alphas') ? 'alphas' : 'hdris';
  bus.emit('shelf-cat', cat);
  if (bad.length) toast(`Imported ${ok} file${ok === 1 ? '' : 's'}. Could not import: ${bad.join(', ')}`, 'bad', undefined, 10000);
  else toast(`Added ${todo.length} asset${todo.length === 1 ? '' : 's'} to your Library`, 'ok');
}
