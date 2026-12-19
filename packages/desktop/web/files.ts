// The app's own files (open tabs, recent files, projects, libraries): on disk in the desktop app, with no quota; in the
// browser's private file system (OPFS) otherwise. Both answer to the same few calls of a FileSystemDirectoryHandle.
// One copy for every app with an exe (packages/desktop/web, imported as @forge/desktop); its Rust side is packages/desktop/shell.
import { native, type Native } from './index';

const missing = (name: string) => new DOMException(`${name} is not there`, 'NotFoundError');

/** A folder of the desktop app's storage. Folders are one level deep, which is all the apps use. */
class DiskFolder {
  readonly kind = 'directory';
  constructor(private n: Native, readonly name: string) {}
  async getDirectoryHandle(name: string) { return new DiskFolder(this.n, name); }
  async getFileHandle(name: string, o?: { create?: boolean }) {
    if (!o?.create && !(await this.n.store.list(this.name)).some((f) => f.name === name)) throw missing(name);
    return this.file(name);
  }
  private file(name: string, modified?: number) {
    const { n, name: dir } = this;
    return {
      kind: 'file' as const, name,
      getFile: async () => { try { return new File([await n.store.read(dir, name)], name, { lastModified: modified ?? Date.now() }); } catch { throw missing(name); } },
      createWritable: async () => {
        const parts: BlobPart[] = [];
        return { write: async (d: BlobPart) => { parts.push(d); }, close: () => n.store.write(dir, name, new Blob(parts)) };
      },
    };
  }
  /** `trash` (not in the standard): the file goes to the recycle bin. */
  async removeEntry(name: string, o?: { recursive?: boolean; trash?: boolean }) { await this.n.store.remove(this.name, name, !!o?.trash); }
  async *entries() { for (const f of await this.n.store.list(this.name)) yield [f.name, this.file(f.name, f.modified)] as const; }
  async *keys() { for (const f of await this.n.store.list(this.name)) yield f.name; }
}

interface Walk { entries(): AsyncIterable<[string, FileSystemHandle]> }
/** Bring over what versions before Tauri kept in the browser. The originals stay where they are. */
async function bringOver(n: Native) {
  if (n.info.migrated) return;
  const copy = async (d: FileSystemDirectoryHandle, dir: string, deep: boolean) => {
    const have = new Set((await n.store.list(dir)).map((f) => f.name));
    for await (const [name, h] of (d as unknown as Walk).entries()) {
      if (h.kind === 'file') { if (!have.has(name)) await n.store.write(dir, name, await (h as FileSystemFileHandle).getFile()); }
      else if (deep) await copy(h as FileSystemDirectoryHandle, name, false);
    }
  };
  const old = await navigator.storage?.getDirectory?.().catch(() => null);
  if (old) await copy(old, '', true);
  await n.store.setMigrated();
  n.info.migrated = true;
}

let root: Promise<FileSystemDirectoryHandle | null> | null = null;
/** The top folder of the app's own files; null in a browser that has none. */
export function filesRoot(): Promise<FileSystemDirectoryHandle | null> {
  return (root ??= (async () => {
    const n = native();
    if (n) {
      // If this fails (a disk error, say) it is tried again at the next start; the files made meanwhile are newer and win.
      await bringOver(n).catch((e) => console.error('could not bring over the files of the earlier version', e));
      return new DiskFolder(n, '') as unknown as FileSystemDirectoryHandle;
    }
    try { return await navigator.storage.getDirectory(); } catch { return null; }
  })());
}
