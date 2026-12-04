// The app's own files: the tabs to bring back, saved projects and copies of recent files. They live in the private
// file system (OPFS, as in VectorForge), or in localStorage where there is none (MotionForge.html opened from disk).

export interface StoredFile { name: string; size: number; modified: number }

let opfs: Promise<FileSystemDirectoryHandle | null> | null = null;
function root(): Promise<FileSystemDirectoryHandle | null> {
  opfs ??= (async () => {
    try {
      const r = await navigator.storage.getDirectory();
      await r.getDirectoryHandle('projects', { create: true });
      return r;
    } catch { return null; }
  })();
  return opfs;
}
const LS = 'mf.fs:';
async function folder(dir: string) {
  const r = await root();
  if (!r) return null;
  return dir ? r.getDirectoryHandle(dir, { create: true }) : r;
}
/** A file name that every file system takes (names of saved projects come from the user). */
export const fileName = (name: string) => name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/^\.+/, '_').trim().slice(0, 120) || 'Untitled';

type Writable = { write(t: string): Promise<void>; close(): Promise<void> };

/** False when it couldn't be written (storage full). */
export async function writeText(dir: string, name: string, text: string): Promise<boolean> {
  try {
    const d = await folder(dir);
    if (!d) { localStorage.setItem(`${LS}${dir}/${name}`, JSON.stringify({ m: Date.now(), t: text })); return true; }
    const fh = await d.getFileHandle(name, { create: true });
    const w = await (fh as unknown as { createWritable(): Promise<Writable> }).createWritable();
    await w.write(text);
    await w.close();
    return true;
  } catch (e) { console.warn('storage write failed', name, e); return false; }
}

export async function readText(dir: string, name: string): Promise<string | null> {
  try {
    const d = await folder(dir);
    if (!d) { const v = localStorage.getItem(`${LS}${dir}/${name}`); return v ? (JSON.parse(v) as { t: string }).t : null; }
    return await (await (await d.getFileHandle(name)).getFile()).text();
  } catch { return null; }
}

export async function removeFile(dir: string, name: string) {
  try {
    const d = await folder(dir);
    if (!d) localStorage.removeItem(`${LS}${dir}/${name}`);
    else await d.removeEntry(name);
  } catch { /* not there */ }
}

export async function listFiles(dir: string): Promise<StoredFile[]> {
  const out: StoredFile[] = [];
  try {
    const d = await folder(dir);
    if (!d) {
      const prefix = `${LS}${dir}/`;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)!;
        if (!k.startsWith(prefix)) continue;
        const v = JSON.parse(localStorage.getItem(k)!) as { m: number; t: string };
        out.push({ name: k.slice(prefix.length), size: v.t.length, modified: v.m });
      }
    } else {
      for await (const [name, h] of (d as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (h.kind !== 'file') continue;
        const f = await (h as FileSystemFileHandle).getFile();
        out.push({ name, size: f.size, modified: f.lastModified });
      }
    }
  } catch (e) { console.warn('storage list failed', e); }
  return out.sort((a, b) => b.modified - a.modified);
}
