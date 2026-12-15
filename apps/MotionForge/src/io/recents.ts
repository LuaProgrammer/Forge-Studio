// Recently opened and made compositions for the Home page (VectorForge's recents): name, size, when it was last
// edited, a thumbnail and where it can be opened from again. Every entry also keeps a copy in the app's own storage,
// so one that was never saved can be reopened too.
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

/** Remember a composition; `copy` is its project file text. */
export async function noteRecent(r: RecentDoc, copy: string) {
  const list = listRecents();
  const prev = list.find((x) => x.id === r.id);
  const next = [{ ...r, thumb: r.thumb || prev?.thumb || '', path: r.path ?? prev?.path }, ...list.filter((x) => x.id !== r.id)];
  const dropped = next.slice(MAX);
  save(next);
  await writeText(DIR, `${r.id}.mfproj`, copy);
  for (const d of dropped) await removeFile(DIR, `${d.id}.mfproj`);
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
