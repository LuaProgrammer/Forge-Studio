// Saving and opening real files, SurfacePaint-style: a folder or file dialog instead of the browser's downloads.
// VectorForge.exe uses Windows' own dialogs and writes the files itself (full paths). In a browser, Chromium's File
// System Access pickers are used (folders are remembered for the session); with neither, it falls back to a download.
import { native } from '../ui/titlebar';
import { PREFS, setPrefs } from '../ui/prefs';
import { download } from './download';

type DirHandle = FileSystemDirectoryHandle;
type FileHandle = FileSystemFileHandle;
interface FsWindow {
  showDirectoryPicker?: (o?: { id?: string; mode?: 'readwrite'; startIn?: unknown }) => Promise<DirHandle>;
  showSaveFilePicker?: (o?: { suggestedName?: string; id?: string; startIn?: unknown; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle>;
  showOpenFilePicker?: (o?: { id?: string; multiple?: boolean; types?: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle[]>;
}
const fsw = () => window as unknown as FsWindow;

/** A folder: a path in the exe, a handle (shown by its name) in a browser. */
export interface Folder { path: string; handle?: DirHandle }
const handles = new Map<string, DirHandle>();
const fileHandles = new Map<string, FileHandle>();

export const sep = () => (native() ? '\\' : '/');
export const joinPath = (dir: string, name: string) => (dir ? dir.replace(/[\\/]+$/, '') + sep() + name : name);
export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
export const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '');
export const canPickFolders = () => !!native() || !!fsw().showDirectoryPicker;

/** The default folder for saving and exporting (Preferences › Files); Documents in the exe the first time. */
export async function defaultFolder(): Promise<Folder | null> {
  if (PREFS.defaultFolder) return asFolder(PREFS.defaultFolder);
  const n = native();
  if (n) { try { return { path: await n.os.getPath('documents') }; } catch { return null; } }
  return null;
}
export function asFolder(path: string): Folder { return { path, handle: handles.get(path) }; }

/** Choose a folder (Windows' folder dialog in the exe). */
export async function pickFolder(title = 'Choose a folder', start?: string): Promise<Folder | null> {
  const n = native();
  if (n) {
    const p = await n.os.showFolderDialog(title, start ? { defaultPath: start } : undefined).catch(() => '');
    return p ? { path: p } : null;
  }
  const f = fsw().showDirectoryPicker;
  if (!f) return null;
  try {
    const h = await f({ id: 'vectorforge', mode: 'readwrite' });
    const key = `${h.name}`;
    handles.set(key, h);
    return { path: key, handle: h };
  } catch { return null; }
}

export async function fileExists(dir: Folder, name: string): Promise<boolean> {
  const n = native();
  if (n) { try { await n.filesystem.getStats(joinPath(dir.path, name)); return true; } catch { return false; } }
  if (dir.handle) { try { await dir.handle.getFileHandle(name); return true; } catch { return false; } }
  return false;
}

/** Write into a folder; without a usable folder (plain browser) it becomes a download. Returns where it went. */
export async function writeInto(dir: Folder | null, name: string, data: Blob | string, type = 'application/octet-stream'): Promise<string> {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const n = native();
  if (n && dir?.path) {
    const p = joinPath(dir.path, name);
    await n.filesystem.writeBinaryFile(p, await blob.arrayBuffer());
    return p;
  }
  const h = dir?.handle ?? (dir ? handles.get(dir.path) : undefined);
  if (h) {
    const fh = await h.getFileHandle(name, { create: true });
    const w = await (fh as unknown as { createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> }).createWritable();
    await w.write(blob); await w.close();
    return `${h.name}/${name}`;
  }
  download(blob, name, type);
  return name;
}

/** Save As: Windows' save dialog (or the browser's), starting in the default folder. Returns the chosen path. */
export async function saveDialog(title: string, name: string, data: Blob | string, filters: { name: string; ext: string[]; mime: string }[], startIn?: string): Promise<string | null> {
  const blob = typeof data === 'string' ? new Blob([data], { type: filters[0]?.mime ?? 'application/octet-stream' }) : data;
  const n = native();
  if (n) {
    const start = startIn ?? (await defaultFolder())?.path;
    let p = await n.os.showSaveDialog(title, { defaultPath: start ? joinPath(start, name) : name, filters: filters.map((f) => ({ name: f.name, extensions: f.ext })) }).catch(() => '');
    if (!p) return null;
    if (!/\.[a-z0-9]+$/i.test(baseName(p)) && filters[0]) p += `.${filters[0].ext[0]}`;
    await n.filesystem.writeBinaryFile(p, await blob.arrayBuffer());
    return p;
  }
  const f = fsw().showSaveFilePicker;
  if (f) {
    try {
      const fh = await f({ suggestedName: name, id: 'vectorforge', types: filters.map((x) => ({ description: x.name, accept: { [x.mime]: x.ext.map((e) => `.${e}`) } })) });
      const w = await (fh as unknown as { createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> }).createWritable();
      await w.write(blob); await w.close();
      fileHandles.set(fh.name, fh);
      return fh.name;
    } catch { return null; }
  }
  download(blob, name, filters[0]?.mime);
  return name;
}

/** Ask where to save (Windows' save dialog) without writing yet; the browser's picker keeps a handle for writePath. */
export async function pickSavePath(title: string, name: string, filters: { name: string; ext: string[]; mime: string }[], start?: string): Promise<string | null> {
  const n = native();
  if (n) {
    const dir = start ?? (await defaultFolder())?.path;
    let p = await n.os.showSaveDialog(title, { defaultPath: dir ? joinPath(dir, name) : name, filters: filters.map((f) => ({ name: f.name, extensions: f.ext })) }).catch(() => '');
    if (p && !/\.[a-z0-9]+$/i.test(baseName(p)) && filters[0]) p += `.${filters[0].ext[0]}`;
    return p || null;
  }
  const f = fsw().showSaveFilePicker;
  if (!f) return name;
  try {
    const fh = await f({ suggestedName: name, id: 'vectorforge', types: filters.map((x) => ({ description: x.name, accept: { [x.mime]: x.ext.map((e) => `.${e}`) } })) });
    fileHandles.set(fh.name, fh);
    return fh.name;
  } catch { return null; }
}

/** Write a whole file to a path from pickSavePath (falls back to a download in a plain browser). */
export async function writeFilePath(path: string, data: Blob | string, type = 'application/octet-stream'): Promise<string> {
  if (await writePath(path, data)) return path;
  download(typeof data === 'string' ? new Blob([data], { type }) : data, baseName(path), type);
  return baseName(path);
}

/** Write to a path saved earlier (Save after Save As). False when it can't (then ask with Save As). */
export async function writePath(path: string, data: Blob | string): Promise<boolean> {
  const blob = typeof data === 'string' ? new Blob([data]) : data;
  const n = native();
  if (n) { try { await n.filesystem.writeBinaryFile(path, await blob.arrayBuffer()); return true; } catch { return false; } }
  const fh = fileHandles.get(path);
  if (!fh) return false;
  try { const w = await (fh as unknown as { createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }> }).createWritable(); await w.write(blob); await w.close(); return true; } catch { return false; }
}

/** Open: Windows' open dialog (or the browser's). Returns files with the path they came from. */
export async function openDialog(title: string, filters: { name: string; ext: string[]; mime: string }[], multiple = false): Promise<{ file: File; path: string }[] | null> {
  const n = native();
  if (n) {
    const start = (await defaultFolder())?.path;
    const ps = await n.os.showOpenDialog(title, { defaultPath: start, multiSelections: multiple, filters: filters.map((f) => ({ name: f.name, extensions: f.ext })) }).catch(() => [] as string[]);
    if (!ps.length) return null;
    return Promise.all(ps.map(async (p) => ({ file: new File([await n.filesystem.readBinaryFile(p)], baseName(p)), path: p })));
  }
  const f = fsw().showOpenFilePicker;
  if (!f) return null;
  try {
    const hs = await f({ id: 'vectorforge', multiple, types: filters.map((x) => ({ description: x.name, accept: { [x.mime]: x.ext.map((e) => `.${e}`) } })) });
    return Promise.all(hs.map(async (h) => { fileHandles.set(h.name, h); return { file: await h.getFile(), path: h.name }; }));
  } catch { return null; }
}

/** Read a file by path (exe) or by a handle picked this session (browser). */
export async function readPath(path: string): Promise<File | null> {
  const n = native();
  if (n) { try { return new File([await n.filesystem.readBinaryFile(path)], baseName(path)); } catch { return null; } }
  const fh = fileHandles.get(path);
  return fh ? fh.getFile() : null;
}

/** Recent files (paths), newest first. */
export function rememberRecent(path: string) {
  setPrefs({ recentFiles: [path, ...(PREFS.recentFiles ?? []).filter((p) => p !== path)].slice(0, 15) });
}

/** Can the app open a folder in Explorer (the exe only; a browser can't show the user's folders). */
export const canReveal = () => !!native();
/** Show a file selected in its folder (Explorer), or open a folder. False when it can't (in a browser). */
export async function revealPath(path: string, isFolder = false): Promise<boolean> {
  const n = native();
  if (!n || !path) return false;
  const p = path.replace(/\//g, '\\').replace(/"/g, '');
  try { await n.os.execCommand(isFolder ? `explorer.exe "${p}"` : `explorer.exe /select,"${p}"`, { background: true }); return true; }
  catch { try { await n.os.open(isFolder ? p : dirName(p)); return true; } catch { return false; } }
}
