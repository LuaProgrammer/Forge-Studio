// Recently opened and made compositions for the Home page (VectorForge's recents): name, size, when it was last
// edited, a thumbnail and where it can be opened from again. Every entry also keeps a copy in the app's own storage,
// so one that was never saved can be reopened too.
import { native } from '@forge/desktop';
import { readText, removeFile, writeText } from './storage';

export interface RecentDoc {
  id: string;
  name: string;
  /** Last time it was edited or opened (ms). */
  edited: number;
  w: number; h: number; fps: number; duration: number;
  /** PNG data URL, ≤ 240 px. */
  thumb: string;
  /** The file it was saved to / opened from (the desktop app can reopen it from there). */
  path?: string;
}

const KEY = 'mf.recents';
const MAX = 30;
const DIR = 'recents';

export function listRecents(): RecentDoc[] {
  try { return (JSON.parse(localStorage.getItem(KEY) ?? '[]') as RecentDoc[]).sort((a, b) => b.edited - a.edited); } catch { return []; }
}
function save(list: RecentDoc[]) {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* full: keep the old list */ }
}

/**
 * What each entry was when its composition was last opened or saved: "Close without saving" puts it back, so the copy
 * kept here (and its picture) don't keep changes that were thrown away. Read before the first change is written.
 */
interface Base { entry?: RecentDoc; copy: string | null }
const bases = new Map<string, Promise<Base>>();
/** Notes and take-backs run one after the other, so a slow write can't land after a Close without saving. */
let line: Promise<unknown> = Promise.resolve();
const inLine = <T>(f: () => Promise<T>): Promise<T> => { const p = line.then(f, f); line = p.catch(() => null); return p; };
const thrown = new Map<string, number>();

/** Remember a composition; `copy` is its project file text. `saved`: it is as on disk (just opened or saved), so this
 *  is also what Close without saving goes back to. */
export function noteRecent(r: RecentDoc, copy: string, saved = false): Promise<void> {
  // A note for a composition that was just thrown away is a late one (a timer, a slow write): ignored.
  if (Date.now() - (thrown.get(r.id) ?? 0) < 3000) return Promise.resolve();
  return inLine(() => note(r, copy, saved));
}
async function note(r: RecentDoc, copy: string, saved: boolean) {
  const list = listRecents();
  const prev = list.find((x) => x.id === r.id);
  if (!bases.has(r.id)) bases.set(r.id, readText(DIR, `${r.id}.mfproj`).catch(() => null).then((c) => ({ entry: prev, copy: c ?? null })));
  await bases.get(r.id);
  const entry = { ...r, thumb: r.thumb || prev?.thumb || '', path: r.path ?? prev?.path };
  const next = [entry, ...listRecents().filter((x) => x.id !== r.id)];
  const dropped = next.slice(MAX);
  save(next);
  if (saved) bases.set(r.id, Promise.resolve({ entry, copy }));
  await writeText(DIR, `${r.id}.mfproj`, copy);
  for (const d of dropped) await removeFile(DIR, `${d.id}.mfproj`);
}

/** Close without saving: the entry and its copy go back to how they were when the composition was opened or last
 *  saved (one never kept before is taken out of the list). */
export function forgetChanges(id: string): Promise<void> {
  thrown.set(id, Date.now());
  return inLine(() => forget(id));
}
async function forget(id: string) {
  const b = await bases.get(id);
  bases.delete(id);
  if (!b) return;
  if (!b.entry) { await removeRecent(id); return; }
  save([b.entry, ...listRecents().filter((r) => r.id !== id)].sort((x, y) => y.edited - x.edited));
  if (b.copy === null) await removeFile(DIR, `${id}.mfproj`); else await writeText(DIR, `${id}.mfproj`, b.copy);
}
export const loadRecentCopy = (id: string) => readText(DIR, `${id}.mfproj`);

export async function removeRecent(id: string) {
  save(listRecents().filter((r) => r.id !== id));
  await removeFile(DIR, `${id}.mfproj`);
}
export async function clearRecents() {
  for (const r of listRecents()) await removeRecent(r.id);
}

/** "Edited 2 minutes ago" (Figma's wording). */
export function editedAgo(t: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'Edited just now';
  const ago = (n: number, unit: string) => `Edited ${n} ${unit}${n === 1 ? '' : 's'} ago`;
  const m = Math.max(1, Math.round(s / 60)); if (m < 60) return ago(m, 'minute');
  const h = Math.round(m / 60); if (h < 24) return ago(h, 'hour');
  const d = Math.round(h / 24); if (d < 30) return ago(d, 'day');
  const mo = Math.round(d / 30); if (mo < 12) return ago(mo, 'month');
  return ago(Math.round(mo / 12), 'year');
}

/** Delete a recent composition's file: in the desktop app it goes to the recycle bin, and it leaves the list. False when it isn't a file or can't be moved. */
export async function trashRecent(r: RecentDoc): Promise<boolean> {
  const n = native();
  if (!n || !r.path) return false;
  try { await n.filesystem.trash(r.path); } catch { return false; }
  await removeRecent(r.id);
  return true;
}
