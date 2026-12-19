// Recently viewed documents for the start page (Figma's Recents): name, size, when it was last edited, a thumbnail,
// and where it can be opened from again. Every entry also keeps a copy in the app's own storage, so an unsaved
// "Untitled" can be reopened too. The list lives in localStorage (small); the copies live in OPFS.
import { native } from '@forge/desktop';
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

/**
 * What each entry was when its document was last opened or saved: "Close without saving" puts it back, so the copy
 * kept here (and its picture) don't keep changes that were thrown away. Read before the first change is written.
 */
interface Base { entry?: RecentDoc; copy: string | null }
const bases = new Map<string, Promise<Base>>();
/** Notes and take-backs run one after the other, so a slow write can't land after a Close without saving. */
let line: Promise<unknown> = Promise.resolve();
const inLine = <T>(f: () => Promise<T>): Promise<T> => { const p = line.then(f, f); line = p.catch(() => null); return p; };
const thrown = new Map<string, number>();
async function readCopy(id: string): Promise<string | null> {
  const dir = await opfsDir('recents').catch(() => null);
  try { return dir ? await (await (await dir.getFileHandle(`${id}.vforge`)).getFile()).text() : null; } catch { return null; }
}

/** Remember a document (call with the active one: its thumbnail is drawn from the canvas). `saved`: it is as on disk
 *  (just opened or saved), so this is also what Close without saving goes back to. */
export function noteRecent(doc: VDocument, thumb: string, edited = Date.now(), saved = false): Promise<void> {
  if (!doc.uid) return Promise.resolve();
  // A note for a document that was just thrown away is a late one (a timer, a slow write): ignored.
  if (Date.now() - (thrown.get(doc.uid) ?? 0) < 3000) return Promise.resolve();
  return inLine(() => note(doc, thumb, edited, saved));
}
async function note(doc: VDocument, thumb: string, edited: number, saved: boolean) {
  const uid = doc.uid as string;
  const list = listRecents().filter((r) => r.id !== uid);
  const prev = listRecents().find((r) => r.id === uid);
  if (!bases.has(uid)) bases.set(uid, readCopy(uid).then((copy) => ({ entry: prev, copy })));
  await bases.get(uid);
  const entry: RecentDoc = { id: uid, name: doc.name, edited, w: doc.width, h: doc.height, thumb: thumb || prev?.thumb || '', path: doc.filePath ?? prev?.path };
  list.unshift(entry);
  const dropped = list.slice(MAX);
  store(list);
  const text = serializeDoc(doc);
  if (saved) bases.set(uid, Promise.resolve({ entry, copy: text }));
  const dir = await opfsDir('recents').catch(() => null);
  if (!dir) return;
  await writeFile(dir, `${uid}.vforge`, text).catch(() => {});
  for (const r of dropped) await dir.removeEntry(`${r.id}.vforge`).catch(() => {});
}

/** Close without saving: the entry and its copy go back to how they were when the document was opened or last saved
 *  (one never kept before is taken out of the list). */
export function forgetChanges(id: string): Promise<void> {
  thrown.set(id, Date.now());
  return inLine(() => forget(id));
}
async function forget(id: string) {
  const b = await bases.get(id);
  bases.delete(id);
  if (!b) return;
  if (!b.entry) { await removeRecent(id); return; }
  store([b.entry, ...listRecents().filter((r) => r.id !== id)].sort((x, y) => y.edited - x.edited));
  const dir = await opfsDir('recents').catch(() => null);
  if (!dir) return;
  if (b.copy === null) await dir.removeEntry(`${id}.vforge`).catch(() => {});
  else await writeFile(dir, `${id}.vforge`, b.copy).catch(() => {});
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

/** Delete a recent document's file: in the desktop app it goes to the recycle bin, and it leaves the list. False when it isn't a file or can't be moved. */
export async function trashRecent(r: RecentDoc): Promise<boolean> {
  const n = native();
  if (!n || !r.path) return false;
  try { await n.filesystem.trash(r.path); } catch { return false; }
  await removeRecent(r.id);
  return true;
}
