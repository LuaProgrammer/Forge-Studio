// Opening and saving real files. MotionForge.exe uses Windows' own dialogs and writes the files itself; in a browser,
// Chromium's file pickers are used, and without them a save becomes a download. (After VectorForge's io/files.ts.)
import { native } from './neutralino';

export interface FileKind { name: string; ext: string[]; mime: string }
export const KINDS = {
  project: { name: 'MotionForge project', ext: ['mfproj'], mime: 'application/json' },
  openable: { name: 'MotionForge and VectorForge projects, SVGs, images and 3D models', ext: ['mfproj', 'vforge', 'json', 'svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'glb', 'gltf', 'obj', 'fbx', 'mtl', 'bin', 'tga'], mime: 'application/octet-stream' },
  importable: { name: 'Images, SVGs, VectorForge drawings, 3D models and projects', ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'vforge', 'mfproj', 'json', 'glb', 'gltf', 'obj', 'fbx', 'mtl', 'bin', 'tga'], mime: 'application/octet-stream' },
  models: { name: '3D models and their textures', ext: ['glb', 'gltf', 'obj', 'fbx', 'mtl', 'bin', 'png', 'jpg', 'jpeg', 'webp', 'tga', 'bmp'], mime: 'application/octet-stream' },
  images: { name: 'Images', ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'], mime: 'image/png' },
  pictures: { name: 'Images and SVGs', ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'], mime: 'image/png' },
  fonts: { name: 'Fonts', ext: ['ttf', 'otf', 'woff'], mime: 'font/ttf' },
  png: { name: 'PNG image', ext: ['png'], mime: 'image/png' },
  zip: { name: 'ZIP archive', ext: ['zip'], mime: 'application/zip' },
  lua: { name: 'Luau script', ext: ['lua', 'luau'], mime: 'text/plain' },
  json: { name: 'JSON data', ext: ['json'], mime: 'application/json' },
} satisfies Record<string, FileKind>;

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', mfproj: 'application/json', vforge: 'application/json', json: 'application/json' };
export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const joinPath = (dir: string, name: string) => dir.replace(/[\\/]+$/, '') + '\\' + name;
const toFile = (data: ArrayBuffer, path: string) => new File([data], baseName(path), { type: MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? '' });

type Writable = { write(b: Blob): Promise<void>; close(): Promise<void> };
type FileHandle = FileSystemFileHandle & { createWritable(): Promise<Writable> };
type DirHandle = FileSystemDirectoryHandle & { getFileHandle(name: string, o?: { create?: boolean }): Promise<FileHandle> };
type Types = { description: string; accept: Record<string, string[]> }[];
interface PickerWindow {
  showOpenFilePicker?: (o?: { multiple?: boolean; types?: Types }) => Promise<FileHandle[]>;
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

/*
 * Files with a path, so Save can write back to them and recent files can be reopened. In the exe the path is the real
 * one; in a browser it is a key for the file handle picked this session ("fs3/Intro.mfproj").
 */
const handles = new Map<string, FileHandle>();
async function keyOf(handle: FileHandle) {
  for (const [k, v] of handles) if (v === handle || await (v as unknown as { isSameEntry?(h: unknown): Promise<boolean> }).isSameEntry?.(handle)) { handles.set(k, handle); return k; }
  const k = `fs${handles.size + 1}/${handle.name}`;
  handles.set(k, handle);
  return k;
}
const typesOf = (kind: FileKind): Types => [{ description: kind.name, accept: { [kind.mime]: kind.ext.map((e) => `.${e}`) } }];

export interface Picked { file: File; path: string | null }
/** Choose files to open, with where each came from. */
export async function openDialog(title: string, kind: FileKind, multiple = false): Promise<Picked[]> {
  const n = native();
  if (n) {
    const paths = await n.os.showOpenDialog(title, { multiSelections: multiple, filters: [{ name: kind.name, extensions: kind.ext }] }).catch(() => [] as string[]);
    return Promise.all(paths.map(async (p) => ({ file: toFile(await n.filesystem.readBinaryFile(p), p), path: p })));
  }
  const pick = pickers().showOpenFilePicker;
  if (pick) {
    try {
      const hs = await pick({ multiple, types: typesOf(kind) });
      return Promise.all(hs.map(async (handle) => ({ file: await handle.getFile(), path: await keyOf(handle) })));
    } catch (e) { if ((e as Error).name === 'AbortError') return []; }
  }
  return (await openFiles(title, kind, multiple)).map((file) => ({ file, path: null }));
}

/** Read a file by its path (exe), or by a handle picked this session (browser). */
export async function readPath(path: string): Promise<File | null> {
  const n = native();
  try {
    if (n) return toFile(await n.filesystem.readBinaryFile(path), path);
    return await handles.get(path)?.getFile() ?? null;
  } catch { return null; }
}

/** Write to a file saved or opened before. False when it can't (then use Save As). */
export async function writePath(path: string, data: Blob): Promise<boolean> {
  const n = native();
  try {
    if (n) { await n.filesystem.writeBinaryFile(path, await data.arrayBuffer()); return true; }
    const handle = handles.get(path);
    if (!handle) return false;
    const w = await handle.createWritable();
    await w.write(data);
    await w.close();
    return true;
  } catch { return false; }
}

/** Save As: ask where and write. `path` is null when it could only be downloaded; null when cancelled. */
export async function saveAsFile(title: string, name: string, data: Blob, kind: FileKind): Promise<{ path: string | null; name: string } | null> {
  const n = native();
  if (n) {
    let p = await n.os.showSaveDialog(title, { defaultPath: name, filters: [{ name: kind.name, extensions: kind.ext }] }).catch(() => '');
    if (!p) return null;
    if (!/\.[a-z0-9]+$/i.test(baseName(p))) p += `.${kind.ext[0]}`;
    await n.filesystem.writeBinaryFile(p, await data.arrayBuffer());
    return { path: p, name: baseName(p) };
  }
  const pick = pickers().showSaveFilePicker;
  if (pick) {
    try {
      const handle = await pick({ suggestedName: name, types: typesOf(kind) });
      const w = await handle.createWritable();
      await w.write(data);
      await w.close();
      return { path: await keyOf(handle), name: handle.name };
    } catch (e) { if ((e as Error).name === 'AbortError') return null; }
  }
  download(data, name);
  return { path: null, name };
}

/** Show a file selected in Explorer (the exe only). */
export async function revealPath(path: string) {
  const n = native();
  if (!n || !path) return;
  const p = path.replace(/\//g, '\\').replace(/"/g, '');
  await n.os.execCommand(`explorer.exe /select,"${p}"`, { background: true }).catch(() => n.os.open(p.replace(/\\[^\\]*$/, '')));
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

/** Ask where to save first and write later, so a long export can be left alone. Null when cancelled. */
export async function pickSave(title: string, name: string, kind: FileKind): Promise<{ write(data: Blob): Promise<string> } | null> {
  const n = native();
  if (n) {
    let p = await n.os.showSaveDialog(title, { defaultPath: name, filters: [{ name: kind.name, extensions: kind.ext }] }).catch(() => '');
    if (!p) return null;
    if (!/\.[a-z0-9]+$/i.test(baseName(p))) p += `.${kind.ext[0]}`;
    return { write: async (data) => {
      // In pieces: one very large message to the exe would stall it.
      const PART = 4 * 1024 * 1024;
      await n.filesystem.writeBinaryFile(p, await data.slice(0, PART).arrayBuffer());
      for (let at = PART; at < data.size; at += PART) await n.filesystem.appendBinaryFile(p, await data.slice(at, at + PART).arrayBuffer());
      return baseName(p);
    } };
  }
  const pick = pickers().showSaveFilePicker;
  if (pick) {
    try {
      const handle = await pick({ suggestedName: name, types: typesOf(kind) });
      return { write: async (data) => { const w = await handle.createWritable(); await w.write(data); await w.close(); return handle.name; } };
    } catch (e) { if ((e as Error).name === 'AbortError') return null; }
  }
  return { write: async (data) => { download(data, name); return name; } };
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
