import { BRAND } from '../brand';
import type { VDocument } from '@forge/drawing/model/types';
import { filesRoot } from '@forge/desktop/files';

/** Project persistence in the app's own files: on disk in VectorForge.exe, the browser's private file system otherwise. */
const DIR = 'projects';
const AUTOSAVE = 'autosave.vforge';

const root = filesRoot;
async function projectsDir(): Promise<FileSystemDirectoryHandle | null> {
  const r = await root();
  return r ? r.getDirectoryHandle(DIR, { create: true }) : null;
}

export const opfsAvailable = () => typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory;

export async function opfsDir(name: string): Promise<FileSystemDirectoryHandle | null> {
  const r = await root();
  return r ? r.getDirectoryHandle(name, { create: true }) : null;
}

export async function writeFile(dir: FileSystemDirectoryHandle, name: string, text: string) {
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
}

export const serializeDoc = (doc: VDocument) => JSON.stringify(doc);
export function parseDoc(text: string): VDocument {
  const d = JSON.parse(text) as VDocument;
  if (d.format !== 'vectorforge' || !d.nodes || !Array.isArray(d.root)) throw new Error(`Not a ${BRAND.name} project`);
  d.assets ??= {};
  d.guides ??= [];
  return d;
}

export async function autosave(doc: VDocument) {
  const r = await root();
  if (r) await writeFile(r, AUTOSAVE, serializeDoc(doc));
}
export async function loadAutosave(): Promise<VDocument | null> {
  const r = await root();
  if (!r) return null;
  try { const f = await (await r.getFileHandle(AUTOSAVE)).getFile(); return parseDoc(await f.text()); } catch { return null; }
}

export async function saveProject(doc: VDocument) {
  const d = await projectsDir();
  if (!d) throw new Error('Origin Private File System not available');
  await writeFile(d, `${doc.name}.vforge`, serializeDoc(doc));
}

export interface ProjectEntry { name: string; size: number; modified: number }
export async function listProjects(): Promise<ProjectEntry[]> {
  const d = await projectsDir();
  if (!d) return [];
  const out: ProjectEntry[] = [];
  for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
    if (h.kind !== 'file' || !name.endsWith('.vforge')) continue;
    const f = await (h as FileSystemFileHandle).getFile();
    out.push({ name: name.replace(/\.vforge$/, ''), size: f.size, modified: f.lastModified });
  }
  return out.sort((a, b) => b.modified - a.modified);
}
export async function loadProject(name: string): Promise<VDocument> {
  const d = await projectsDir();
  if (!d) throw new Error('OPFS unavailable');
  const f = await (await d.getFileHandle(`${name}.vforge`)).getFile();
  return parseDoc(await f.text());
}
/** Deleting a project from the app: in the desktop app its file goes to the recycle bin (in a browser it is gone). */
export async function deleteProject(name: string) {
  const d = await projectsDir();
  await (d as unknown as { removeEntry(n: string, o?: { trash?: boolean }): Promise<void> } | null)?.removeEntry(`${name}.vforge`, { trash: true });
}

/** Every open document tab, autosaved together so a restart brings the tabs back. */
const SESSION = 'session.json';
export interface SessionFile { active: number; docs: VDocument[] }
export async function saveSession(s: SessionFile) {
  const r = await root();
  if (r) await writeFile(r, SESSION, JSON.stringify(s));
}
/** The same, from each document's JSON text (tabs keep unloaded documents as text already). */
export async function saveSessionText(active: number, docs: string[]) {
  const r = await root();
  if (r) await writeFile(r, SESSION, `{"active":${active},"docs":[${docs.join(',')}]}`);
}
export async function loadSession(): Promise<SessionFile | null> {
  const r = await root();
  if (!r) return null;
  try {
    const f = await (await r.getFileHandle(SESSION)).getFile();
    const s = JSON.parse(await f.text()) as SessionFile;
    const docs = (s.docs ?? []).map((d) => parseDoc(JSON.stringify(d)));
    // An empty session is a real answer (everything was closed): the app opens on Home, not the last autosave.
    return { active: docs.length ? Math.min(Math.max(0, s.active | 0), docs.length - 1) : 0, docs };
  } catch { return null; }
}
