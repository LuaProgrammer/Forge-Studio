// What Preferences › Cache can clear. Only things the app can build again: no document, setting or shortcut is touched.
import { native } from '../ui/titlebar';
import { listRecents, removeRecent } from './recents';
import { setProjectIcon } from './project-icon';

export interface CacheItem {
  id: string; name: string; note: string;
  /** Short size text, '' when empty. */
  size: () => Promise<string>;
  clear: () => Promise<void>;
  /** Ticked at first. Items that hold a copy of your work start unticked. */
  safe: boolean;
  exeOnly?: boolean; webOnly?: boolean;
}

const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

export const CACHE_ITEMS: CacheItem[] = [
  {
    id: 'fonts', name: 'Font list', safe: true,
    note: 'The list of fonts found on this computer. It is searched for again the next time a font menu opens.',
    size: async () => { const n = (localStorage.getItem('vf.fonts.v1')?.length ?? 0) * 2; return n ? bytes(n) : ''; },
    clear: async () => { localStorage.removeItem('vf.fonts.v1'); },
  },
  {
    id: 'offline', name: 'Offline app files', safe: true, webOnly: true,
    note: 'The copy of VectorForge the browser keeps so it opens without internet. The newest version is downloaded again.',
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
    note: 'Windows remembers the icon of every file type. This puts the VFORGE icon back and tells Explorer to forget its icon pictures.',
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
    note: 'The Start screen list with its thumbnails. It also holds a copy of every document you never saved: those are gone for good.',
    size: async () => { const n = listRecents().length; return n ? `${n} item${n === 1 ? '' : 's'}` : ''; },
    clear: async () => { for (const r of listRecents()) await removeRecent(r.id); },
  },
];

export const visibleCaches = () => CACHE_ITEMS.filter((c) => (native() ? !c.webOnly : !c.exeOnly));

/** Clear the chosen items; the names of the ones that failed. */
export async function clearCaches(ids: string[]): Promise<string[]> {
  const bad: string[] = [];
  for (const c of CACHE_ITEMS) if (ids.includes(c.id)) { try { await c.clear(); } catch { bad.push(c.name); } }
  return bad;
}
