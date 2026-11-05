// Recent projects for the start screen: the server remembers the paths (settings.json), the pictures are small
// snapshots of the 3D view taken when a project is saved or opened, kept with the Library's thumbnail cache.
import { api, isOnline, type RecentProjectInfo } from './api';
import { S } from '../core/state';
import { M } from '../core/model';

export type RecentProject = RecentProjectInfo & { thumb: string };

/** A short hex key for a path (the thumbnail cache takes hex names only). */
export function pathKey(path: string) {
  const s = path.replace(/\//g, '\\').toLowerCase();
  let a = 0x811c9dc5, b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15); }
  return 'f' + (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
const thumbOf = (p: RecentProjectInfo) => `/thumbs/${pathKey(p.path)}.png?v=${Math.round(p.mtime)}`;

let projectsFolder = '';
/** Newest first: the projects you saved or opened lately, then the rest of the Projects folder. */
export async function listRecents(): Promise<RecentProject[]> {
  const out: RecentProject[] = []; const seen = new Set<string>();
  const add = (p: RecentProjectInfo) => { const k = p.path.replace(/\\/g, '/').toLowerCase(); if (seen.has(k)) return; seen.add(k); out.push({ ...p, thumb: thumbOf(p) }); };
  try { const r = await api.recentProjects(); projectsFolder = r.folder; r.projects.forEach(add); } catch { /* an older server */ }
  try {
    const r = await api.projects(); projectsFolder = r.folder; const sep = r.folder.includes('\\') ? '\\' : '/';
    r.projects.forEach((p) => add({ path: r.folder + sep + p.name + '.sfp', name: p.name, size: p.size, mtime: p.mtime, inProjects: true }));
  } catch { /* offline */ }
  return out;
}
/** The path of a project saved by name in the Projects folder. */
export async function projectsPath(name: string) {
  if (!projectsFolder) { try { projectsFolder = (await api.info()).projects; } catch { return null; } }
  return projectsFolder + (projectsFolder.includes('\\') ? '\\' : '/') + name + '.sfp';
}

/** Remember the open project as recent; with `picture`, also take a fresh picture of the view for it. */
export async function noteRecent(path: string | null, picture = false) {
  if (!path || !isOnline() || !M.model) return;
  api.noteRecentProject(path).catch(() => {});
  if (!picture) return;
  try {
    const { captureView } = await import('../viewport/viewport');
    // through the project's thumbnail camera when it has one, else the view as it is
    const { thumbnailCamera, presetWorld } = await import('../viewport/campresets');
    const tc = thumbnailCamera();
    const png = await captureView(320, 200, tc ? presetWorld(tc) : null);
    if (png) await api.putThumb(pathKey(path), png);
  } catch { /* the picture is only a nicety */ }
}
export const forgetRecent = (path: string) => api.noteRecentProject(path, true).catch(() => {});
/** Where the open project lives (null for one that was never saved). */
export async function currentProjectPath() { return S.projectPath || (S.projectName ? projectsPath(S.projectName) : null); }
