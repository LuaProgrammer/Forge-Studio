import { Docs } from '../core/documents';
import { parseModel, type SideFile } from '../model3d/load';
import { Assets, P, newProject } from '@forge/motion/core/model/project';
import { PD, layerPropNames } from '@forge/motion/core/model/schema';
import { ownTrims } from '@forge/motion/core/model/paints';
import { deep, store, uid } from '@forge/motion/core/util';
import { toast } from '../ui/components/toast';
import { addSoundAsset } from '../audio/sound';
import { loadFonts, packFonts, type ProjectFont } from './project-fonts';
import { listFiles, readText, removeFile, writeText, fileName } from './storage';


/* ================= persistence ================= */
export function packAssets(only) { const o: any = {}; for (const id in Assets) if (!only || only.has(id)) { const a = Assets[id]; o[id] = a.kind === 'model' ? { kind: 'model', name: a.name, data: a.data, files: a.files } : a.kind === 'sound' ? { kind: 'sound', name: a.name, data: a.data } : { name: a.name, data: a.data, w: a.w, h: a.h }; } return o; }
/** The pictures that fills and strokes use (picture fills brought from VectorForge). */
function paintAssets(L) { return Object.values<any>(L.props || {}).flatMap((p) => [p.v, ...(p.k || []).map((k) => k.v)]).filter((v) => v && v.type === 'vf' && v.vf?.type === 'image').map((v) => v.vf.asset); }
export function layerAssets(L) { return [L.asset, L.pt && L.pt.asset, L.arrowStartImg, L.arrowEndImg, ...paintAssets(L)].filter(Boolean); }
export function assetsOf(...projects) { const s = new Set(); for (const p of projects) for (const L of p.layers) for (const a of layerAssets(L)) s.add(a); return s; }
/** The .mfproj file of a composition (the one in front unless given). `forFile`: it may go to another computer. */
export function projectJSON(p = P, id = Docs.cur()?.uid, forFile = false) {
  const fonts = packFonts(p.layers, forFile);
  return { format: 'motionforge', version: 1, uid: id, project: p, assets: packAssets(assetsOf(p)), ...(fonts.length ? { fonts } : {}) };
}

/* ----- the tabs, kept so a restart brings them back ----- */
const SESSION = 'session.json';
export interface SessionDoc { uid: string; project: any; savedSig: string | null; fileName: string | null; filePath: string | null }
export interface Session { active: number; docs: SessionDoc[]; assets: Record<string, any>; fonts?: ProjectFont[] }

export const Autosave = {
  timer: 0, warned: false, writing: Promise.resolve() as Promise<unknown>,
  /** Nothing is written until the last session has been read. */
  ready: false,
  queue() { clearTimeout(this.timer); this.timer = setTimeout(() => this.save(), 700); Docs.tabs(); },
  save() {
    clearTimeout(this.timer);
    if (!this.ready) return this.writing;
    Docs.stash();
    const docs: SessionDoc[] = Docs.list.map((d) => ({ uid: d.uid, project: d.P, savedSig: d.savedSig, fileName: d.fileName, filePath: d.filePath }));
    const data: Session = { active: Docs.active, docs, assets: packAssets(assetsOf(...Docs.list.map((d) => d.P))), fonts: packFonts(Docs.list.flatMap((d) => d.P.layers), false) };
    const text = JSON.stringify(data);
    // One write at a time, in order.
    this.writing = this.writing.then(async () => {
      if (await writeText('', SESSION, text)) { store.del('docs'); return; }
      await writeText('', SESSION, JSON.stringify({ ...data, assets: {} }));
      if (!this.warned) { this.warned = true; toast('Autosave skipped images (too large to keep automatically) — use File › Save'); }
    });
    return this.writing;
  }
};

/** The last session: an empty list means everything was closed. Null: there is none yet. */
export async function loadSession(): Promise<Session | null> {
  const text = await readText('', SESSION);
  if (text) { try { return JSON.parse(text) as Session; } catch (e) { console.warn('restore failed', e); } }
  // Version 0.1 kept the tabs in localStorage.
  const old = store.get('docs', null) ?? (store.get('autosave', null) && { docs: [store.get('autosave', null)], assets: store.get('autosave', null).assets });
  if (!old?.docs?.length) return null;
  return { active: old.active || 0, assets: old.assets || {}, docs: old.docs.map((d) => ({ uid: uid('D'), project: d.project, savedSig: d.savedSig ?? null, fileName: d.fileName ?? null, filePath: null })) };
}

/* ----- projects kept in the app (every Save leaves a copy: Home › Projects) ----- */
export const saveProjectCopy = (p, id: string) => writeText('projects', `${fileName(p.name)}.mfproj`, JSON.stringify(projectJSON(p, id)));
export async function listProjects() { return (await listFiles('projects')).filter((f) => f.name.endsWith('.mfproj')).map((f) => ({ ...f, name: f.name.replace(/\.mfproj$/, '') })); }
export const loadProjectCopy = (name: string) => readText('projects', `${name}.mfproj`);
export const deleteProjectCopy = (name: string) => removeFile('projects', `${name}.mfproj`);

export function loadAssetsFrom(obj) {
  const jobs: any[] = [];
  for (const id in obj || {}) { const a = obj[id]; jobs.push(a.kind === 'model' ? addModelAsset(a.name, a.data, a.files || [], id).catch((e) => toast(`Could not read the 3D model ${a.name}: ${e.message}`, 4000)) : a.kind === 'sound' ? addSoundAsset(a.name, a.data, id).catch(() => toast(`Could not play the sound ${a.name} on this computer (it is kept in the project)`, 4000)) : addAsset(a.data, a.name, id, a.w, a.h)); }
  return Promise.all(jobs);
}
/** A 3D model with the textures and material files that came with it; they are saved inside the project. */
export async function addModelAsset(name: string, data: string, files: SideFile[], id = uid('m')) {
  // Kept even if it can't be read, so saving the project again doesn't lose the file.
  Assets[id] = { kind: 'model', name, data, files, img: null, w: 0, h: 0, model: null };
  Assets[id].model = await parseModel(name, data, files);
  return id;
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
  for (const L of p.layers) { if (L.parent === undefined) L.parent = null; ownTrims(L); for (const n of layerPropNames(L)) if (!L.props[n]) L.props[n] = { v: deep(PD[n].def) }; }
  // Before 0.11 the shutter was the composition's: its blurred layers take it over.
  if (p.shutter != null || p.blurSamples != null) {
    for (const L of p.layers) if (L.mblur) { if (p.shutter != null && !L.props.mbAngle?.k) L.props.mbAngle = { v: p.shutter }; if (p.blurSamples != null) L.mb = { ...(L.mb || {}), samples: p.blurSamples }; }
    delete p.shutter; delete p.blurSamples;
  }
  return p;
}
export interface OpenInfo { name?: string | null; path?: string | null; uid?: string }
/** Open a .mfproj object in a tab (or go to the tab that already has it). */
export async function openProjectObj(o, from: OpenInfo = {}) {
  if (!o || o.format !== 'motionforge' || !o.project) throw new Error('Not a MotionForge project');
  const open = Docs.findOpen({ path: from.path, uid: from.path ? undefined : o.uid });
  if (open >= 0) { Docs.reveal(open); toast(`${from.name || o.project.name} is already open`); return; }
  await loadAssetsFrom(o.assets);
  await loadFonts(o.fonts);
  // A copy of a file that is open under the same id gets its own.
  const id = o.uid && Docs.findOpen({ uid: o.uid }) < 0 ? o.uid : undefined;
  Docs.open(normalizeProject(o.project), { uid: id, fileName: from.name || null, filePath: from.path || null, saved: true });
  if (from.name) toast('Opened ' + from.name);
}
export function readFileAs(file, how?: any) { return new Promise<any>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; how === 'text' ? r.readAsText(file) : r.readAsDataURL(file); }); }
