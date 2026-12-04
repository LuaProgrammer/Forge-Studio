// Opening and saving real files. MotionForge.exe uses Windows' own dialogs and writes the files itself; in a browser,
// Chromium's file pickers are used, and without them a save becomes a download. (After VectorForge's io/files.ts.)
import { native } from './neutralino';

export interface FileKind { name: string; ext: string[]; mime: string }
export const KINDS = {
  project: { name: 'MotionForge project', ext: ['mfproj'], mime: 'application/json' },
  importable: { name: 'Images, SVGs and projects', ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'mfproj', 'json'], mime: 'application/octet-stream' },
  images: { name: 'Images', ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'], mime: 'image/png' },
  pictures: { name: 'Images and SVGs', ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'], mime: 'image/png' },
  fonts: { name: 'Fonts', ext: ['ttf', 'otf', 'woff'], mime: 'font/ttf' },
  png: { name: 'PNG image', ext: ['png'], mime: 'image/png' },
  zip: { name: 'ZIP archive', ext: ['zip'], mime: 'application/zip' },
  lua: { name: 'Luau script', ext: ['lua', 'luau'], mime: 'text/plain' },
} satisfies Record<string, FileKind>;

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', mfproj: 'application/json', json: 'application/json' };
export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const joinPath = (dir: string, name: string) => dir.replace(/[\\/]+$/, '') + '\\' + name;
const toFile = (data: ArrayBuffer, path: string) => new File([data], baseName(path), { type: MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? '' });

type Writable = { write(b: Blob): Promise<void>; close(): Promise<void> };
type FileHandle = FileSystemFileHandle & { createWritable(): Promise<Writable> };
type DirHandle = FileSystemDirectoryHandle & { getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandle> };
type Types = { description: string; accept: Record<string, string[]> }[];
interface PickerWindow {
  showSaveFilePicker?: (o: { suggestedName?: string; types?: Types }) => Promise<FileHandle>;
  showDirectoryPicker?: (o?: { mode?: 'readwrite' }) => Promise<DirHandle>;
}
const pickers = () => window as unknown as PickerWindow;

export function download(data: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(data);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** Choose files to open. Empty when cancelled. */
export async function openFiles(title: string, kind: FileKind, multiple = false): Promise<File[]> {
  const n = native();
  if (n) {
    const paths = await n.os.showOpenDialog(title, { multiSelections: multiple, filters: [{ name: kind.name, extensions: kind.ext }] }).catch(() => [] as string[]);
    return Promise.all(paths.map(async (p) => toFile(await n.filesystem.readBinaryFile(p), p)));
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = kind.ext.map((e) => `.${e}`).join(',');
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Read a file by its path (exe only: a double-clicked project). */
export async function readPath(path: string): Promise<File | null> {
  const n = native();
  if (!n) return null;
  try { return toFile(await n.filesystem.readBinaryFile(path), path); } catch { return null; }
}

/** Save As: ask where, then write. Returns the file's name, or null when cancelled. */
export async function saveFile(title: string, name: string, data: Blob, kind: FileKind): Promise<string | null> {
  const n = native();
  if (n) {
    let p = await n.os.showSaveDialog(title, { defaultPath: name, filters: [{ name: kind.name, extensions: kind.ext }] }).catch(() => '');
    if (!p) return null;
    if (!/\.[a-z0-9]+$/i.test(baseName(p))) p += `.${kind.ext[0]}`;
    await n.filesystem.writeBinaryFile(p, await data.arrayBuffer());
    return baseName(p);
  }
  const pick = pickers().showSaveFilePicker;
  if (pick) {
    try {
      const handle = await pick({ suggestedName: name, types: [{ description: kind.name, accept: { [kind.mime]: kind.ext.map((e) => `.${e}`) } }] });
      const w = await handle.createWritable();
      await w.write(data);
      await w.close();
      return handle.name;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return null;
    }
  }
  download(data, name);
  return name;
}

/** A folder to write several files into, or null when this app or browser can't (or the choice was cancelled). */
export interface Folder { name: string; write(name: string, data: Blob): Promise<void> }
export const canPickFolders = () => !!native() || !!pickers().showDirectoryPicker;
export async function pickFolder(title: string): Promise<Folder | null> {
  const n = native();
  if (n) {
    const dir = await n.os.showFolderDialog(title).catch(() => '');
    if (!dir) return null;
    return { name: baseName(dir), write: async (name, data) => n.filesystem.writeBinaryFile(joinPath(dir, name), await data.arrayBuffer()) };
  }
  const pick = pickers().showDirectoryPicker;
  if (!pick) return null;
  try {
    const handle = await pick({ mode: 'readwrite' });
    return { name: handle.name, write: async (name, data) => { const w = await (await handle.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close(); } };
  } catch { return null; }
}
