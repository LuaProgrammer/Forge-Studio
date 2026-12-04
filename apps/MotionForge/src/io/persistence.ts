import { Docs } from '../core/documents';
import { Assets, P, newProject } from '../core/model/project';
import { PD, layerPropNames } from '../core/model/schema';
import { deep, store, uid } from '../core/util';
import { toast } from '../ui/components/toast';


/* ================= persistence ================= */
export function packAssets(only) { const o: any = {}; for (const id in Assets) if (!only || only.has(id)) o[id] = { name: Assets[id].name, data: Assets[id].data, w: Assets[id].w, h: Assets[id].h }; return o; }
export function layerAssets(L) { return [L.asset, L.pt && L.pt.asset, L.arrowStartImg, L.arrowEndImg].filter(Boolean); }
export function usedAssets() { const s = new Set(); for (const L of P.layers) for (const a of layerAssets(L)) s.add(a); return s; }
export function projectJSON() { return { format: 'motionforge', version: 1, project: P, assets: packAssets(usedAssets()) }; }
export const Autosave = {
  timer: 0, warned: false,
  queue() { clearTimeout(this.timer); this.timer = setTimeout(() => this.save(), 700); Docs.tabs && Docs.tabs(); },
  save() {
    Docs.stash();
    const used = new Set(); for (const d of Docs.list) for (const L of d.P.layers) for (const a of layerAssets(L)) used.add(a);
    const data = { format: 'motionforge-docs', version: 2, active: Docs.active, docs: Docs.list.map(d => ({ project: d.P, savedSig: d.savedSig, fileName: d.fileName })) };
    const ok = store.set('docs', Object.assign({ assets: packAssets(used) }, data));
    if (!ok) { store.set('docs', Object.assign({ assets: {} }, data)); if (!this.warned) { this.warned = true; toast('Autosave skipped images (too large to keep automatically) — use File › Save'); } }
  }
};
export function loadAssetsFrom(obj) {
  const jobs: any[] = [];
  for (const id in obj || {}) { const a = obj[id]; jobs.push(addAsset(a.data, a.name, id, a.w, a.h)); }
  return Promise.all(jobs);
}
export function addAsset(data, name, id = uid('a'), w0?: any, h0?: any) {
  return new Promise<any>(res => {
    const img = new Image();
    img.onload = () => {
      let w = w0 || img.naturalWidth, hh = h0 || img.naturalHeight;
      if (!w || !hh) { w = 300; hh = 300; }
      Assets[id] = { name, data, img, w, h: hh }; res(id);
    };
    img.onerror = () => { Assets[id] = { name, data, img: null, w: w0 || 100, h: h0 || 100 }; res(id); };
    img.src = data;
  });
}
export function normalizeProject(p) {
  p = Object.assign(newProject(), p);
  for (const L of p.layers) { if (L.parent === undefined) L.parent = null; for (const n of layerPropNames(L)) if (!L.props[n]) L.props[n] = { v: deep(PD[n].def) }; }
  return p;
}
export async function openProjectObj(o, name?: any) {
  if (!o || o.format !== 'motionforge' || !o.project) throw new Error('Not a MotionForge project');
  await loadAssetsFrom(o.assets);
  Docs.open(normalizeProject(o.project), { fileName: name || null, saved: true });
  if (name) toast('Opened ' + name);
}
export function readFileAs(file, how?: any) { return new Promise<any>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; how === 'text' ? r.readAsText(file) : r.readAsDataURL(file); }); }
