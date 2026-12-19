import { BRAND } from '../brand';
// Thin wrapper around the local Python server (server/server.py).
import { bus } from '../util';

export interface LibMaterial {
  id: string; name: string; source: string; folder: string;
  maps: Record<string, string>; normalFormat: 'gl' | 'dx'; res?: string; mtime: number;
  thumbKey: string; thumb: boolean; unsupported?: string[]; group?: string; origin?: LibOrigin;
}
/** Presets ship with SurfacePaint and are read-only; custom assets are yours (Library/Custom Imports). */
export type LibOrigin = 'preset' | 'custom';
export interface LibImage { id: string; name: string; path: string; mtime: number; thumbKey: string; thumb: boolean; preview?: string; size?: number; origin?: LibOrigin; group?: string;
  /** A decal that came with channel maps (one folder: color, opacity, normal, roughness…): Library paths by map. */
  maps?: Record<string, string>; normalFormat?: 'gl' | 'dx' }
export interface LibSmart { id: string; name: string; description?: string; group: string; path: string; mtime?: number; doc?: any; error?: string; origin?: LibOrigin }
export interface LibPreset { id: string; name: string; description?: string; path: string; mtime?: number; doc: any; origin?: LibOrigin; group?: string; preview?: string | null }
export interface LibraryIndex { materials: LibMaterial[]; alphas: LibImage[]; decals: LibImage[]; hdris: LibImage[]; smart?: LibSmart[]; smartmasks?: LibPreset[]; brushes?: LibPreset[]; exportPresets?: LibPreset[]; generators?: LibPreset[]; filters?: LibPreset[]; warnings: string[]; root?: string }
export interface ServerInfo { app: string; version: string; root: string; library: string; projects: string; exports: string; models: string; desktop?: string; lastExportDir?: string | null; platform: string; python: string }

export interface RecentProjectInfo { path: string; name: string; size: number; mtime: number; inProjects: boolean }

let online = true;
export const isOnline = () => online;
function setOnline(v: boolean) { if (v !== online) { online = v; bus.emit('server', v); } }

async function req(method: string, url: string, body?: BodyInit | object, headers: Record<string, string> = {}): Promise<Response> {
  let b: BodyInit | undefined;
  if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && !(typeof body === 'string') && !ArrayBuffer.isView(body)) {
    b = JSON.stringify(body); headers['Content-Type'] = 'application/json';
  } else b = body as BodyInit;
  let r: Response;
  try { r = await fetch(url, { method, body: b, headers }); }
  catch (e) { setOnline(false); throw new Error(`The ${BRAND.name} server is not running. Start it with start.bat.`); }
  setOnline(true);
  if (!r.ok) {
    let msg = r.status + ' ' + r.statusText;
    try { const j = await r.json(); if (j.error) msg = j.error; } catch { /* not json */ }
    throw new Error(msg);
  }
  return r;
}
const json = async <T>(p: Promise<Response>) => (await p).json() as Promise<T>;

export const api = {
  info: () => json<ServerInfo>(req('GET', '/api/info')),
  library: (rescan = false) => json<LibraryIndex>(req(rescan ? 'POST' : 'GET', rescan ? '/api/library/rescan' : '/api/library')),
  libUrl: (rel: string) => '/lib/' + rel.split('/').map(encodeURIComponent).join('/'),
  thumbUrl: (key: string) => `/thumbs/${key}.png`,
  putThumb: (key: string, png: Blob) => json(req('PUT', `/api/thumb/${key}.png`, png)),
  projects: () => json<{ projects: { name: string; size: number; mtime: number }[]; folder: string }>(req('GET', '/api/projects')),
  loadProject: async (name: string) => (await req('GET', '/api/projects/' + encodeURIComponent(name))).blob(),
  /** Project files anywhere on the PC (desktop app): the save dialog, the open dialog, reading and writing one. */
  browseSave: (name: string, start?: string | null, title = 'Save project as') => json<{ path: string | null }>(req('POST', '/api/browse-save', { title, name, start })),
  browseProject: () => json<{ path: string | null }>(req('POST', '/api/browse-project', {})),
  loadProjectFile: async (path: string) => { const r = await req('GET', '/api/project-file?path=' + encodeURIComponent(path)); if (!r.ok) throw new Error('Could not read ' + path); return r.blob(); },
  saveProjectFile: (path: string, zip: Blob) => json<{ path: string; name: string }>(req('PUT', '/api/project-file', zip, { 'X-Project-Path': encodeURIComponent(path) })),
  /** Projects you saved or opened lately (newest first); those still on disk may be opened and saved again. */
  recentProjects: () => json<{ projects: RecentProjectInfo[]; folder: string }>(req('GET', '/api/recent-projects')),
  /** A project file the person deleted: to the Recycle Bin, and off the recent list. */
  trashProject: (path: string) => json(req('POST', '/api/project-trash', { path })),
  noteRecentProject: (path: string, remove = false) => json(req('POST', '/api/recent-project', { path, remove })),
  pendingOpen: () => json<{ path: string | null }>(req('GET', '/api/pending-open')),
  saveProject: (name: string, zip: Blob) => json<{ path: string; name: string }>(req('PUT', '/api/projects/' + encodeURIComponent(name), zip)),
  autosave: (name: string, zip: Blob) => json(req('PUT', '/api/autosave', zip, { 'X-Project-Name': encodeURIComponent(name) })),
  autosaveInfo: () => json<{ name?: string; time?: number; clean?: boolean }>(req('GET', '/api/autosave')),
  autosaveFile: async () => (await req('GET', '/api/autosave/file')).blob(),
  autosaveClean: () => json(req('POST', '/api/autosave/clean', {})),
  autosaveDelete: () => json(req('DELETE', '/api/autosave')),
  /** dir: an absolute folder the user picked (null: the app's Exports folder); folder '-' writes straight into it */
  exportFile: (folder: string, file: string, data: Blob, dir: string | null = null) => json<{ path: string }>(req('PUT', `/api/export/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`, data, dir ? { 'X-Export-Dir': encodeURIComponent(dir) } : {})),
  browseFolder: (title: string, start?: string | null) => json<{ path: string | null }>(req('POST', '/api/browse-folder', { title, start })),
  setExportDir: (path: string) => json(req('POST', '/api/export-dir', { path })),
  openPath: (path: string) => json(req('POST', '/api/open-folder', { kind: 'exports', path })),
  /** Show a Library asset in Explorer (its folder, or the file selected in its folder). */
  revealInLibrary: (rel: string) => json(req('POST', '/api/open-folder', { kind: 'library', rel })),
  openFolder: (kind: 'exports' | 'projects' | 'library' | 'models' | 'presets', sub?: string) => json(req('POST', '/api/open-folder', { kind, sub })),
  models: () => json<{ folder: string; files: { path: string; name: string; mtime: number }[]; recent: string[]; presets?: { path: string; name: string; mtime: number; size: number }[]; presetsFolder?: string }>(req('GET', '/api/models')),
  /** Move one of your own assets (a file, or a material's folder; relative to the Library) to the Recycle Bin. */
  deleteAsset: (rel: string) => json<{ ok: boolean }>(req('DELETE', '/api/asset/' + rel.split('/').map(encodeURIComponent).join('/'))),
  savePreset: (kind: 'smart-mask' | 'brush' | 'export-preset' | 'generator' | 'filter', name: string, doc: any) => json<{ ok: boolean; path: string }>(req('PUT', '/api/preset/' + kind + '/' + encodeURIComponent(name), doc)),
  /** Copy one of your models into Library/Custom Imports/Preview Models (for thumbnails). */
  putPreviewModel: (file: string, data: ArrayBuffer) => json<{ ok: boolean; rel: string; name: string }>(req('PUT', '/api/preview-model/' + encodeURIComponent(file), data)),
  /** Write over a saved preset (path inside the Library); a shipped one gets your copy in Custom Imports. */
  updateAsset: (rel: string, doc: any) => json<{ ok: boolean; path: string; copied: boolean }>(req('PUT', '/api/asset-update', doc, { 'X-Asset-Rel': encodeURIComponent(rel) })),
  saveSmart: (name: string, doc: any) => json<{ ok: boolean; path: string }>(req('PUT', '/api/smart/' + encodeURIComponent(name), doc)),
  browseModel: () => json<{ path: string | null }>(req('POST', '/api/browse-model', {})),
  recentModel: (path: string) => json(req('POST', '/api/recent-model', { path })),
  modelUrl: (path: string) => '/api/model?path=' + encodeURIComponent(path),
  modelResUrl: (path: string) => '/api/model-res?path=' + encodeURIComponent(path),
  modelStat: (path: string) => json<{ exists: boolean; mtime?: number; size?: number }>(req('GET', '/api/model-stat?path=' + encodeURIComponent(path))),
  settings: () => json<Record<string, any>>(req('GET', '/api/settings')),
  fonts: () => json<{ fonts: { family: string; style: string; path: string }[]; folders: string[] }>(req('GET', '/api/fonts')),
  fontUrl: (path: string) => '/api/font?path=' + encodeURIComponent(path),
  putSettings: (s: Record<string, any>) => json(req('PUT', '/api/settings', s)),
  markCleanBeacon: () => { try { navigator.sendBeacon('/api/autosave/clean', new Blob(['{}'], { type: 'application/json' })); } catch { /* ignore */ } },
};
