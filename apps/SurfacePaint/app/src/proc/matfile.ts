import { BRAND } from '../brand';
// Material Lab files: a material to keep, carry on later or give to a friend. It is a .sfp file (the desktop app
// opens, lists and saves those) holding material.json instead of a project: the layer stack, every picture its
// layers use and the maps of the Library materials in it, so it opens the same on a computer without them. Opened
// there, the pictures and materials it brings are put in that Library (Custom Imports › Decals › Shared and
// Custom Imports › Materials), and the layers use those copies.
import JSZip from 'jszip';
import { api } from '../io/api';
import { library, loadLibrary } from '../io/library';
import type { MatDoc } from './stack';

export const MATFILE_KIND = 'surfacepaint-material';
interface LibPack { name: string; normalFormat?: string; files: Record<string, string> }
interface MatJson { kind: typeof MATFILE_KIND; version: 1; saved: number; doc: MatDoc; libs: Record<string, LibPack> }

const base = (p: string) => p.split(/[\\/]/).pop() || p;
const safe = (s: string, d: string) => s.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || d;
const extOf = (s: string, d = 'png') => { const m = /\.([a-z0-9]{2,5})(?:$|\?)/i.exec(s); return m ? m[1].toLowerCase() : d; };
const extOfType = (t: string) => ({ 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/bmp': 'bmp' } as Record<string, string>)[t] || 'png';

/** The file's contents: the material with everything it needs. `preview` is a small picture of it. */
export async function packMaterial(doc: MatDoc, preview: Blob | null): Promise<{ blob: Blob; missing: string[] }> {
  const zip = new JSZip(); const d: MatDoc = JSON.parse(JSON.stringify(doc)); const missing: string[] = [];
  const got = new Map<string, string>();   // url → file in the zip (one copy of a picture used twice)
  const keep = async (url: string, file: string): Promise<string | null> => {
    if (got.has(url)) return got.get(url)!;
    try { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); zip.file(file, await r.blob()); got.set(url, file); return file; } catch { return null; }
  };
  let i = 0;
  for (const L of d.layers) {
    const p = L.p as any;
    if ((L.type === 'image' || L.type === 'scatter') && p.picUrl) {
      const nm = safe(p.picName || 'Picture', 'Picture');
      const f = await keep(p.picUrl, `pictures/${++i}_${nm}.${p.picUrl.startsWith('blob:') ? 'png' : extOf(p.picUrl)}`);
      if (f) p.picFile = f; else missing.push(p.picName || 'a picture');
    }
  }
  const libs: Record<string, LibPack> = {};
  for (const L of d.layers) {
    const p = L.p as any; if (L.type !== 'material' || p.src !== 'lib' || !p.libId || libs[p.libId]) continue;
    const m = library.index?.materials.find((x) => x.id === p.libId); if (!m) { missing.push('a Library material'); continue; }
    const pack: LibPack = { name: m.name, normalFormat: m.normalFormat, files: {} }; const dir = `materials/${Object.keys(libs).length + 1}_${safe(m.name, 'Material')}/`;
    for (const [k, rel] of Object.entries(m.maps || {})) { const f = await keep(api.libUrl(rel as string), dir + base(rel as string)); if (f) pack.files[k] = f; }
    if (Object.keys(pack.files).length) libs[p.libId] = pack; else missing.push(m.name);
  }
  const json: MatJson = { kind: MATFILE_KIND, version: 1, saved: Date.now(), doc: d, libs };
  zip.file('material.json', JSON.stringify(json, null, 1));
  if (preview) zip.file('preview.png', preview);
  return { blob: await zip.generateAsync({ type: 'blob', compression: 'STORE' }), missing };
}

async function importFile(kind: 'Decals' | 'Materials', folder: string, name: string, data: Blob) {
  const r = await fetch('/api/import', { method: 'PUT', body: data, headers: { 'X-Import-Kind': kind, 'X-Import-Folder': encodeURIComponent(folder), 'X-Import-Name': encodeURIComponent(name) } });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
}
const norm = (s: string) => s.replace(/\\/g, '/').toLowerCase();

/** The material in a file, with its pictures and materials found in (or put into) this computer's Library. Without
 * the server they are used from memory for now. */
export async function unpackMaterial(zip: JSZip): Promise<{ doc: MatDoc; pics: number; mats: number; notes: string[] }> {
  const j: MatJson = JSON.parse(await zip.file('material.json')!.async('string'));
  if (j.kind !== MATFILE_KIND || !j.doc?.layers) throw new Error(`This file is not a ${BRAND.name} material.`);
  const doc = j.doc; const notes: string[] = []; let pics = 0, mats = 0; let reload = false;
  if (!library.index) await loadLibrary().catch(() => {});
  const blobOf = async (f: string) => { const z = zip.file(f); return z ? z.async('blob') : null; };
  const typed = (b: Blob, f: string) => new Blob([b], { type: 'image/' + (extOf(f) === 'jpg' ? 'jpeg' : extOf(f)) });
  // pictures: the same one already in this Library is used as it is; others go to Decals › Shared
  const have = [...(library.index?.decals || []), ...(library.index?.alphas || [])];
  const imported = new Map<string, string>();   // file in the zip → its name in Decals › Shared
  const later: { p: any; name: string }[] = [];
  for (const L of doc.layers) {
    const p = L.p as any; if (!p.picFile) continue;
    const f = p.picFile as string; delete p.picFile;
    const here = typeof p.picUrl === 'string' && p.picUrl.startsWith('/lib/') && have.some((x) => api.libUrl(x.path) === p.picUrl);
    if (here) continue;
    if (imported.has(f)) { later.push({ p, name: imported.get(f)! }); continue; }
    const b = await blobOf(f); if (!b) { notes.push(`${p.picName || 'A picture'} is missing from the file`); continue; }
    const name = safe(p.picName || 'Picture', 'Picture') + '.' + extOf(f, extOfType(b.type));
    try { await importFile('Decals', 'Shared', name, b); later.push({ p, name }); reload = true; pics++; imported.set(f, name); }
    catch { p.picUrl = URL.createObjectURL(typed(b, f)); notes.push(`${p.picName || 'A picture'} is used for now only (it could not be put in your Library)`); }
  }
  // Library materials this computer does not have: their maps go to Materials › <name>
  const libNew = new Map<string, string>();   // old id → folder it was put in
  for (const [id, pack] of Object.entries(j.libs || {})) {
    if (library.index?.materials.some((m) => m.id === id)) continue;
    const folder = safe(pack.name, 'Material');
    try { for (const [, f] of Object.entries(pack.files)) { const b = await blobOf(f); if (b) await importFile('Materials', folder, base(f), b); } libNew.set(id, folder); reload = true; mats++; }
    catch { notes.push(`The material “${pack.name}” could not be put in your Library`); }
  }
  if (reload) await loadLibrary(true).catch(() => {});
  for (const { p, name } of later) {
    const im = (library.index?.decals || []).find((x) => norm(x.path).endsWith('/shared/' + norm(name)));
    if (im) { p.picUrl = api.libUrl(im.path); p.picId = im.id; }
    else notes.push(`${p.picName || 'A picture'} was put in your Library but not found there`);
  }
  for (const [old, folder] of libNew) {
    const m = library.index?.materials.find((x) => norm(x.folder || '').endsWith('/materials/' + norm(folder)));
    for (const L of doc.layers) if (L.type === 'material' && (L.p as any).libId === old) { if (m) (L.p as any).libId = m.id; }
    if (!m) notes.push(`The material “${folder}” was put in your Library but not found there`);
  }
  return { doc, pics, mats, notes };
}
