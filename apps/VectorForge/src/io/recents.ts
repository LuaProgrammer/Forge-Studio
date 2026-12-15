// Recently viewed documents for the start page (Figma's Recents): name, size, when it was last edited, a thumbnail,
// and where it can be opened from again. Every entry also keeps a copy in the app's own storage, so an unsaved
// "Untitled" can be reopened too. The list lives in localStorage (small); the copies live in OPFS.
import type { VDocument } from '@forge/drawing/model/types';
import { opfsDir, parseDoc, serializeDoc, writeFile } from './project';

export interface RecentDoc {
  id: string;
  name: string;
  /** Last time it was edited or opened (ms). */
  edited: number;
  w: number; h: number;
  /** PNG data URL, ≤ 240 px. */
  thumb: string;
  /** The file it was saved to / opened from (the desktop app can reopen it from there). */
  path?: string;
}

const KEY = 'vf.recents';
const MAX = 30;
const listeners = new Set<() => void>();
export const onRecents = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };

export function listRecents(): RecentDoc[] {
  try { return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as RecentDoc[]).sort((a, b) => b.edited - a.edited); } catch { return []; }
}
function store(list: RecentDoc[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* full: keep the old list */ }
  listeners.forEach((f) => f());
}

/** Remember a document (call with the active one: its thumbnail is drawn from the canvas). */
export async function noteRecent(doc: VDocument, thumb: string, edited = Date.now()) {
  if (!doc.uid) return;
  const list = listRecents().filter((r) => r.id !== doc.uid);
  const prev = listRecents().find((r) => r.id === doc.uid);
  list.unshift({ id: doc.uid, name: doc.name, edited, w: doc.width, h: doc.height, thumb: thumb || prev?.thumb || '', path: doc.filePath ?? prev?.path });
  const dropped = list.slice(MAX);
  store(list);
  const dir = await opfsDir('recents').catch(() => null);
  if (!dir) return;
  await writeFile(dir, `${doc.uid}.vforge`, serializeDoc(doc)).catch(() => {});
  for (const r of dropped) await dir.removeEntry(`${r.id}.vforge`).catch(() => {});
}

/** The kept copy of a recent document (null when there is none). */
export async function loadRecent(id: string): Promise<VDocument | null> {
  const dir = await opfsDir('recents').catch(() => null);
  if (!dir) return null;
  try { const f = await (await dir.getFileHandle(`${id}.vforge`)).getFile(); return parseDoc(await f.text()); } catch { return null; }
}

export async function removeRecent(id: string) {
  store(listRecents().filter((r) => r.id !== id));
  const dir = await opfsDir('recents').catch(() => null);
  await dir?.removeEntry(`${id}.vforge`).catch(() => {});
}
export function renameRecent(id: string, name: string) { store(listRecents().map((r) => (r.id === id ? { ...r, name } : r))); }

/** "Edited 2 minutes ago" (Figma's wording). */
export function editedAgo(t: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'Edited just now';
  const m = Math.round(s / 60); if (m < 60) return `Edited ${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.round(m / 60); if (h < 24) return `Edited ${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24); if (d < 30) return `Edited ${d} day${d === 1 ? '' : 's'} ago`;
  const mo = Math.round(d / 30); if (mo < 12) return `Edited ${mo} month${mo === 1 ? '' : 's'} ago`;
  const y = Math.round(mo / 12); return `Edited ${y} year${y === 1 ? '' : 's'} ago`;
}
