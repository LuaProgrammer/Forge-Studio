// Shareable asset files, like Substance's .sbsar / .spsm: one file per Library asset that carries everything it needs.
// A file is a zip holding asset.json ({ format, version, kind, name, doc, files }), the Library pictures the asset uses
// (under files/<their Library path>) and a preview. Extensions per kind come from brand/brand.json (BRAND.assetExt);
// opening ignores the extension and reads asset.json, so any of them (or a renamed .zip) opens.
//
// Importing puts the pictures it carries into Library/Custom Imports (skipping ones the Library already has),
// points the asset at their new place and saves it there, so it shows up in the Assets panel like one you made.
import JSZip from 'jszip';
import { api, LibMaterial, LibPreset, LibSmart } from '../io/api';
import { library, loadLibrary } from '../io/library';
import { findLibMaterial } from '../layers/smart';
import { BRAND, AssetFileKind } from '../brand';
import { toast } from '../ui/toast';
import { downloadBlob } from '../io/project';

export const ASSET_FORMAT = 'surfacepaint-asset';
export type ShareKind = AssetFileKind | 'texture-material';
const KIND_LABEL: Record<ShareKind, string> = {
  'smart-material': 'smart material', material: 'material', 'texture-material': 'material', 'smart-mask': 'smart mask',
  generator: 'generator preset', filter: 'filter preset', brush: 'brush preset', 'export-preset': 'export preset',
};
const extOf = (k: ShareKind) => BRAND.assetExt[k === 'texture-material' ? 'material' : k] || 'zip';
/** Every extension an asset file may have (for file pickers and drops). */
export const assetExts = () => [...new Set(Object.values(BRAND.assetExt))];
export const isAssetFileName = (n: string) => new RegExp(`\\.(${assetExts().join('|')})$`, 'i').test(n);

interface AssetJson { format: string; version: 1; kind: ShareKind; name: string; app: string; doc: any; files: string[]; preview?: string }

// ---------------------------------------------------------------- what a shelf item is
/** The shareable kind of a Library item (by its id), or null for one that is a single file already (decal, alpha, sky)
 *  or built in (procedural materials). */
export function shareKindOf(id: string, it: any): ShareKind | null {
  if (id.startsWith('smart:')) return 'smart-material';
  if (id.startsWith('mat:stack/')) return 'material';
  if (id.startsWith('mat:proc/') || id.startsWith('proc:')) return null;
  if (id.startsWith('mat:')) return (it as LibMaterial)?.folder ? 'texture-material' : null;
  if (id.startsWith('smask:')) return 'smart-mask';
  if (id.startsWith('gen:')) return 'generator';
  if (id.startsWith('filt:')) return 'filter';
  if (id.startsWith('brush:')) return 'brush';
  if (id.startsWith('exp:')) return 'export-preset';
  return null;
}

// ---------------------------------------------------------------- export
const LIB_TOP = /^(Presets|Custom Imports)\//;
const IMG_EXT = /\.(png|jpe?g|webp|bmp|hdr|exr|svg|tga)$/i;
/** Library files a document points at: rel paths ("Presets/Decals/x.png"), ids that hold one ("alpha:Presets/…",
 *  "mat:Presets/Materials/<folder>#slug" = every map of that material) and smart layers' material names. */
function referencedFiles(doc: any): Set<string> {
  const out = new Set<string>();
  const addMat = (m: LibMaterial | null) => { if (m) for (const rel of Object.values(m.maps || {})) if (typeof rel === 'string' && LIB_TOP.test(rel)) out.add(rel); };
  const seen = new Set<any>();
  const walk = (v: any, key = '') => {
    if (v == null) return;
    if (typeof v === 'string') {
      if (key === 'material') { addMat(findLibMaterial(v)); return; }
      let s = v; const c = s.indexOf(':'); if (c > 0 && c < 8) s = s.slice(c + 1);
      s = s.split('#')[0];
      if (!LIB_TOP.test(s)) return;
      if (IMG_EXT.test(s)) out.add(s);
      else addMat(library.index?.materials.find((m) => m.folder === s || m.id === v) || null);
      return;
    }
    if (typeof v !== 'object' || seen.has(v)) return; seen.add(v);
    if (Array.isArray(v)) { for (const x of v) walk(x, key); return; }
    for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(doc); return out;
}
async function docOf(kind: ShareKind, it: any): Promise<{ name: string; doc: any }> {
  if (kind === 'texture-material') {
    const m = it as LibMaterial; return { name: m.name, doc: { name: m.name, folder: m.folder, maps: m.maps, normalFormat: m.normalFormat } };
  }
  if (kind === 'material') {
    const rel = (it as LibMaterial).folder; const r = await fetch(api.libUrl(rel), { cache: 'no-cache' });
    if (!r.ok) throw new Error('Could not read ' + rel); const doc = await r.json(); return { name: doc.name || it.name, doc };
  }
  const p = it as LibSmart | LibPreset; let doc = (p as any).doc;
  if (!doc && p.path) { const r = await fetch(api.libUrl(p.path), { cache: 'no-cache' }); if (r.ok) doc = await r.json(); }
  if (!doc) throw new Error('Could not read ' + (p.path || p.name));
  return { name: doc.name || p.name, doc };
}
/** Pack one Library item into a shareable file. `preview`: a picture of it (a card's image), if there is one. */
export async function buildAssetFile(kind: ShareKind, it: any, preview?: Blob | null): Promise<{ blob: Blob; file: string; missing: string[] }> {
  const { name, doc } = await docOf(kind, it);
  const zip = new JSZip(); const files: string[] = []; const missing: string[] = [];
  for (const rel of referencedFiles(doc)) {
    const r = await fetch(api.libUrl(rel)).catch(() => null);
    if (!r?.ok) { missing.push(rel); continue; }
    zip.file('files/' + rel, await r.blob()); files.push(rel);
  }
  if (preview) zip.file('preview.png', preview);
  const meta: AssetJson = { format: ASSET_FORMAT, version: 1, kind, name, app: BRAND.name, doc, files, preview: preview ? 'preview.png' : undefined };
  zip.file('asset.json', JSON.stringify(meta, null, 1));
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 }, mimeType: 'application/zip' });
  return { blob, file: `${safe(name)}.${extOf(kind)}`, missing };
}
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'Asset';

/** Right-click › Export as file…: pick a folder and write the file there (in a browser: a download). */
export async function exportAssetFile(kind: ShareKind, it: any, preview?: Blob | null) {
  let built; try { built = await buildAssetFile(kind, it, preview); } catch (e: any) { toast('Could not pack it: ' + (e?.message || e), 'bad'); return; }
  let dir: string | null = null;
  try { dir = (await api.browseFolder(`Where to save “${built.file}”`)).path; } catch { dir = null; downloadBlob(built.blob, built.file); return done(built, null); }
  if (!dir) return;
  try { const r = await api.exportFile('-', built.file, built.blob, dir); done(built, r.path); }
  catch (e: any) { toast('Could not save it: ' + (e?.message || e), 'bad'); }
}
function done(b: { file: string; missing: string[]; blob: Blob }, path: string | null) {
  const kb = Math.max(1, Math.round(b.blob.size / 1024));
  toast(`Saved ${b.file} (${kb < 1024 ? kb + ' KB' : (kb / 1024).toFixed(1) + ' MB'}). Anyone with ${BRAND.name} can drop it on the window to add it to their Library.` +
    (b.missing.length ? ` ${b.missing.length} picture${b.missing.length === 1 ? ' it uses was' : 's it uses were'} missing and left out.` : ''), b.missing.length ? '' : 'ok',
    path ? { label: 'Show in folder', run: () => void api.openPath(path) } : undefined, 9000);
}

// ---------------------------------------------------------------- import
/** Is this file one of ours? (Any extension: asset.json inside decides.) */
export async function readAssetFile(f: Blob): Promise<{ zip: JSZip; meta: AssetJson } | null> {
  try {
    const zip = await JSZip.loadAsync(f); const j = zip.file('asset.json'); if (!j) return null;
    const meta = JSON.parse(await j.async('string')) as AssetJson; return meta?.format === ASSET_FORMAT && meta.doc ? { zip, meta } : null;
  } catch { return null; }
}
const IMPORT_KIND: Record<string, string> = { Materials: 'Materials', Decals: 'Decals', Alphas: 'Alphas', HDRIs: 'HDRIs' };
async function libHas(rel: string) { try { const r = await fetch(api.libUrl(rel), { method: 'HEAD', cache: 'no-cache' }); return r.ok; } catch { return false; } }
/** Put a carried picture into Custom Imports (unless the Library has it already); its Library path after that. */
async function placeFile(zip: JSZip, rel: string): Promise<string | null> {
  if (await libHas(rel)) return rel;
  const f = zip.file('files/' + rel); if (!f) return null;
  const parts = rel.split('/'); const top = parts[0] === 'Custom Imports' || parts[0] === 'Presets' ? 1 : 0;
  const kind = IMPORT_KIND[parts[top]]; if (!kind) return null;
  const name = parts[parts.length - 1]; const folder = parts.slice(top + 1, -1).join(' ');
  const to = ['Custom Imports', kind, ...(folder ? [folder] : []), name].join('/');
  if (await libHas(to)) return to;
  const r = await fetch('/api/import', { method: 'PUT', body: await f.async('blob'), headers: { 'X-Import-Kind': encodeURIComponent(kind), 'X-Import-Folder': encodeURIComponent(folder), 'X-Import-Name': encodeURIComponent(name) } });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as any).error || 'Could not add ' + name);
  return to;
}
/** Rewrite every string in a document that names a moved file (or its folder). */
function repoint(doc: any, moved: Map<string, string>) {
  if (!moved.size) return doc;
  const pairs = [...moved].filter(([a, b]) => a !== b).sort((a, b) => b[0].length - a[0].length);
  // folders too, for material ids ("mat:Presets/Materials/<folder>#slug")
  for (const [a, b] of [...pairs]) { const fa = a.slice(0, a.lastIndexOf('/')), fb = b.slice(0, b.lastIndexOf('/')); if (fa && fa !== fb && !pairs.some((p) => p[0] === fa)) pairs.push([fa, fb]); }
  const fix = (s: string) => { for (const [a, b] of pairs) if (s.includes(a)) s = s.split(a).join(b); return s; };
  const walk = (v: any): any => typeof v === 'string' ? fix(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
  return walk(doc);
}
/** A name not used yet by this kind in the Library ("Rusty Steel (2)"). */
function freeName(kind: ShareKind, name: string) {
  const ix = library.index; if (!ix) return name;
  const names = new Set<string>((kind === 'smart-material' ? ix.smart : kind === 'material' || kind === 'texture-material' ? ix.materials : kind === 'smart-mask' ? ix.smartmasks : kind === 'generator' ? ix.generators : kind === 'filter' ? ix.filters : kind === 'brush' ? ix.brushes : ix.exportPresets)?.map((x: any) => x.name) || []);
  if (!names.has(name)) return name;
  for (let i = 2; ; i++) if (!names.has(`${name} (${i})`)) return `${name} (${i})`;
}
/** Add asset files to the Library. Returns how many were added. */
export async function importAssetFiles(files: File[]): Promise<number> {
  let added = 0; const notes: string[] = []; let lastKind: ShareKind | null = null; let lastName = '';
  for (const f of files) {
    const a = await readAssetFile(f);
    if (!a) { notes.push(`${f.name} is not a ${BRAND.name} asset file`); continue; }
    const { zip, meta } = a;
    try {
      const moved = new Map<string, string>(); let lost = 0;
      for (const rel of meta.files || []) { const to = await placeFile(zip, rel); if (to) moved.set(rel, to); else lost++; }
      const name = freeName(meta.kind, meta.name);
      const doc = { ...repoint(meta.doc, moved), name };
      if (meta.kind === 'smart-material' || meta.kind === 'material') await api.saveSmart(name, doc);
      else if (meta.kind === 'texture-material') { /* its pictures are the material: placing them was the import */ }
      else await api.savePreset(meta.kind as any, name, doc);
      added++; lastKind = meta.kind; lastName = name;
      if (lost) notes.push(`${name}: ${lost} picture${lost === 1 ? '' : 's'} could not be added`);
      if (name !== meta.name) notes.push(`${meta.name} was already in the Library, so this one is “${name}”`);
    } catch (e: any) { notes.push(`${f.name}: ${e?.message || e}`); }
  }
  if (added) await loadLibrary(true);
  const what = added === 1 && lastKind ? `Added the ${KIND_LABEL[lastKind]} “${lastName}” to the Library (Custom Imports)` : `Added ${added} assets to the Library (Custom Imports)`;
  toast([added ? what : '', ...notes].filter(Boolean).join('. '), notes.length && !added ? 'bad' : added ? 'ok' : '', undefined, notes.length ? 10000 : 6000);
  return added;
}
/** File › Import asset files…: a file picker for asset files. */
export function pickAssetFiles() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
  inp.accept = [...assetExts().map((e) => '.' + e), '.zip'].join(',');
  inp.onchange = () => { const fs = [...(inp.files || [])]; if (fs.length) void importAssetFiles(fs); };
  inp.click();
}
