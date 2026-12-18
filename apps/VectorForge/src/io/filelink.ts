// Linked files (File › Place Linked File…): a .vforge or .svg placed as a linked group that follows the file on disk —
// save the file (in another window, or from MotionForge as SVG) and every copy here updates. The group keeps its own
// move, turn, scale and style; only its objects are swapped. The watching is the suite's (packages/controls/src/filelinks.ts).
import { FileLinks } from '@forge/controls/filelinks';
import { native } from '@forge/desktop';
import { captureNodes } from '@forge/drawing/placement';
import { Store } from '@forge/drawing/model/store';
import { linkedCopies, refreshItem, type LinkSource } from '../core/liblink';
import { parseDoc } from './project';
import { svgToDocument } from './svg-import';

/** A linked file's item id: `file:` and its path. */
export const FILE_LINK = 'file:';
export const isFileLink = (item: string) => item.startsWith(FILE_LINK);
export const linkPath = (item: string) => item.slice(FILE_LINK.length);
const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

const n = native();
export const fileLinks = new FileLinks(n ? {
  modified: async (path) => { try { const st = await n.filesystem.getStats(path); return st.isFile ? st.modified || 0 : null; } catch { return null; } },
  read: (path) => n.filesystem.readBlob(path),
} : null);

/** What a file holds, as a linked group's contents: every object on its layers. */
export async function fileSource(path: string, data: Blob, modified: number): Promise<LinkSource> {
  const text = await data.text(), name = baseName(path);
  const doc = /\.svg$/i.test(path) ? svgToDocument(text, name) : parseDoc(text);
  const s = new Store(doc, true);
  const ids = doc.root.flatMap((id) => { const l = s.get(id) as { type: string; children?: string[] } | undefined; return l?.type === 'layer' ? l.children ?? [] : [id]; });
  return { id: FILE_LINK + path, name, ver: modified, data: captureNodes(s, ids) };
}

/** Follow every file this document has linked copies of; `updated` after copies were swapped (commit and tell). */
export function followFiles(s: Store, updated: (name: string, count: number) => void) {
  fileLinks.clear();
  const seen = new Map<string, number>();
  for (const id of linkedCopies(s)) {
    const link = (s.get(id) as { libLink?: { item: string; ver: number } }).libLink!;
    if (!isFileLink(link.item)) continue;
    const p = linkPath(link.item);
    seen.set(p, Math.min(seen.get(p) ?? Infinity, link.ver));
  }
  for (const [path, ver] of seen) fileLinks.watch(path, ver, async (data, m) => { const src = await fileSource(path, data, m); const k = refreshItem(s, src); if (k) updated(src.name, k); });
  void fileLinks.check();
}
