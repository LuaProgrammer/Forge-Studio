// What Preferences › Cache can clear. Only things the app can build again: no project, setting or shortcut is ever touched.
// Each item says what it holds, how much, and clears itself.
import { native } from './neutralino';
import { clearRecents, listRecents } from './recents';
import { setProjectIcon } from './project-icon';

export interface CacheItem {
  id: string;
  name: string;
  note: string;
  /** Short size text ("3 files", "1.2 MB"), or '' when there is nothing in it. */
  size: () => Promise<string>;
  clear: () => Promise<void>;
  /** Ticked when "Clear cache" is pressed for the first time. Items that hold a copy of your work start unticked. */
  safe: boolean;
  /** Only in MotionForge.exe. */
  exeOnly?: boolean;
  /** Only in the browser / installed web app. */
  webOnly?: boolean;
}

const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const lsSize = (keys: string[]) => keys.reduce((a, k) => a + (localStorage.getItem(k)?.length ?? 0) * 2, 0);

export const CACHE_ITEMS: CacheItem[] = [
  {
    id: 'frames', name: 'Rendered frames', safe: true,
    note: 'The pictures the sprite sheet drew for its preview. They are drawn again when needed.',
    size: async () => { const { Sheet } = await import('../sheet/sheet'); return Sheet.cache.size ? `${Sheet.cache.size} frames` : ''; },
    clear: async () => { const { Sheet } = await import('../sheet/sheet'); Sheet.cache.clear(); Sheet.cacheSig = ''; },
  },
  {
    id: 'fonts', name: 'Font list', safe: true,
    note: 'The list of fonts found on this computer. It is searched for again the next time the font menu opens.',
    size: async () => { const n = lsSize(['mf.fonts.v1', 'mf.fonts.weights.v1']); return n ? bytes(n) : ''; },
    clear: async () => { localStorage.removeItem('mf.fonts.v1'); localStorage.removeItem('mf.fonts.weights.v1'); },
  },
  {
    id: 'offline', name: 'Offline app files', safe: true, webOnly: true,
    note: 'The copy of MotionForge the browser keeps so it opens without internet. The newest version is downloaded again.',
    size: async () => {
      if (!('caches' in window)) return '';
      let n = 0; for (const k of await caches.keys()) n += (await (await caches.open(k)).keys()).length;
      return n ? `${n} files` : '';
    },
    clear: async () => {
      if ('serviceWorker' in navigator) await Promise.all((await navigator.serviceWorker.getRegistrations()).map((r) => r.unregister()));
      if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
    },
  },
  {
    id: 'icons', name: 'File icons in Explorer', safe: true, exeOnly: true,
    note: 'Windows remembers the icon of every file type. This puts the MFPROJ icon back and tells Explorer to forget its icon pictures.',
    size: async () => '',
    clear: async () => {
      const n = native(); if (!n) return;
      await setProjectIcon();
      await n.os.execCommand('ie4uinit.exe -ClearIconCache').catch(() => null);
      await n.os.execCommand('ie4uinit.exe -show').catch(() => null);
    },
  },
  {
    id: 'recents', name: 'Recent files', safe: false,
    note: 'The Home page list with its thumbnails. It also holds a copy of every composition you never saved: those are gone for good.',
    size: async () => { const n = listRecents().length; return n ? `${n} item${n === 1 ? '' : 's'}` : ''; },
    clear: async () => { await clearRecents(); },
  },
];

export const visibleCaches = () => CACHE_ITEMS.filter((c) => (native() ? !c.webOnly : !c.exeOnly));

/** Clear the chosen items. Returns the names of the ones that failed. */
export async function clearCaches(ids: string[]): Promise<string[]> {
  const bad: string[] = [];
  for (const c of CACHE_ITEMS) if (ids.includes(c.id)) { try { await c.clear(); } catch { bad.push(c.name); } }
  return bad;
}
