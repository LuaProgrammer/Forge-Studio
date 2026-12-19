// The desktop side (desktop/shell, Rust), as the page sees it: Windows' dialogs, files of any size, storage on disk,
// the installed fonts and pictures encoded by every processor core. `native()` is null in a browser.
// One copy for every app with an exe (packages/desktop/web, imported as @forge/desktop); its Rust side is packages/desktop/shell.
//
// Files travel as Blobs: the browser keeps large ones on disk, so a file never has to fit in the page's own memory.

export interface Filter { name: string; extensions: string[] }
export interface SystemInfo { ram: number; ramFree: number; cores: number; disk: number; diskFree: number }
export interface FontFace { family: string; style: string; path: string; /** Its place in a collection (.ttc). */ index: number; collection: boolean; variable: boolean }
export interface Entry { entry: string; type: 'FILE' | 'DIRECTORY' }
type Data = Blob | ArrayBuffer | ArrayBufferView;
interface Boot { token: string; name: string; version: string; files: string[]; framework: string; exe: string; data: string; system: SystemInfo; settings: Record<string, string>; fresh: boolean; migrated: boolean }

const boot = typeof window === 'undefined' ? undefined : (window as unknown as { __FORGE__?: Boot }).__FORGE__;

async function call(path: string, query: Record<string, string | number | undefined> = {}, body?: BodyInit, method = body === undefined ? 'GET' : 'POST'): Promise<Response> {
  const q = Object.entries(query).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(v!)}`).join('&');
  const r = await fetch(`/api/${path}${q ? `?${q}` : ''}`, { method, body, headers: { 'x-forge-token': boot!.token }, cache: 'no-store' });
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `${path}: ${r.status}`);
  return r;
}
const json = async <T>(p: Promise<Response>) => (await p).json() as Promise<T>;
const dialog = async (kind: string, title = '', o: { defaultPath?: string; filters?: Filter[]; multiSelections?: boolean } = {}) =>
  (await json<{ paths: string[] }>(call('dialog', {}, JSON.stringify({ kind, title, path: o.defaultPath ?? '', filters: o.filters ?? [], multiple: !!o.multiSelections })))).paths;

/** A picture made from rows (straight-alpha RGBA, top to bottom), of any size the format can hold. */
export interface PictureWriter { rows(px: Uint8Array | Uint8ClampedArray): Promise<void>; finish(): Promise<Blob>; cancel(): Promise<void> }

const api = {
  info: boot!,
  os: {
    /** The chosen path, '' when cancelled. */
    showSaveDialog: async (title?: string, o?: { defaultPath?: string; filters?: Filter[] }) => (await dialog('save', title, o))[0] ?? '',
    showOpenDialog: (title?: string, o?: { defaultPath?: string; filters?: Filter[]; multiSelections?: boolean }) => dialog('open', title, o),
    showFolderDialog: async (title?: string, o?: { defaultPath?: string }) => (await dialog('folder', title, o))[0] ?? '',
    getPath: async (name: 'documents' | 'pictures' | 'videos' | 'downloads' | 'desktop') => (await json<{ path: string }>(call('fs/folder', { name }))).path,
    /** Show a file selected in Explorer, or open a folder. */
    reveal: async (path: string, folder = false) => { await call('fs/reveal', { path, folder: folder ? 1 : 0 }, ''); },
    open: async (url: string) => { await call('open', { url }, ''); },
    system: () => json<SystemInfo>(call('system')),
  },
  filesystem: {
    /** Replace a file. The old one stays until the new one is complete. */
    writeBinaryFile: async (path: string, data: Data) => { await call('fs/write', { path }, data as BodyInit, 'PUT'); },
    /** Write a piece at a position, leaving the rest of the file alone. */
    writeAt: async (path: string, pos: number, data: Data) => { await call('fs/write', { path, pos }, data as BodyInit, 'PUT'); },
    /** A whole file, however large. */
    readBlob: async (path: string) => (await call('fs/read', { path })).blob(),
    readBinaryFile: async (path: string, o: { pos?: number; size?: number } = {}) => (await call('fs/read', { path, pos: o.pos, size: o.size })).arrayBuffer(),
    readDirectory: (path: string) => json<Entry[]>(call('fs/list', { path })),
    getStats: (path: string) => json<{ size: number; isFile: boolean; isDirectory: boolean; /** Last change, ms since 1970 (0: unknown). */ modified: number }>(call('fs/stat', { path })),
    createDirectory: async (path: string) => { await call('fs/mkdir', { path }, ''); },
    rename: async (path: string, to: string) => { await call('fs/rename', { path, to }, ''); },
    remove: async (path: string) => { await call('fs/remove', { path }, ''); },
    /** To the recycle bin (Windows) instead of gone: a project file the person deletes in an app. */
    trash: async (path: string) => { await call('fs/trash', { path }, ''); },
  },
  clipboard: {
    readText: async () => (await json<{ text: string }>(call('clipboard'))).text,
    writeText: async (text: string) => { await call('clipboard', {}, text); },
  },
  fonts: () => json<FontFace[]>(call('fonts')),
  /** A color, or the colors along a line, from anywhere on any monitor. */
  pick: <T>(mode: 'pick' | 'line') => json<T & { cancel?: boolean }>(call('pick', { mode }, '')),
  types: {
    register: async (openSettings = false) => (await json<{ ok: boolean }>(call('types/register', { settings: openSettings ? 1 : 0 }, ''))).ok,
    redrawIcons: async () => (await json<{ ok: boolean }>(call('types/icons', {}, ''))).ok,
  },
  async picture(type: 'png' | 'jpeg', w: number, h: number, quality = 92): Promise<PictureWriter> {
    const { id } = await json<{ id: number }>(call('picture/start', { type, w, h, quality }, ''));
    const drop = () => call('picture/file', { id }, undefined, 'DELETE').then(() => {}, () => {});
    return {
      rows: async (px) => { await call('picture/rows', { id }, px as BodyInit); },
      finish: async () => { try { await call('picture/finish', { id }, ''); const b = await (await call('picture/file', { id })).blob(); return new Blob([b], { type: `image/${type}` }); } finally { await drop(); } },
      cancel: drop,
    };
  },
  /** Work this app has a Rust version of (desktop/app/src/main.rs). */
  job: async (name: string, query: Record<string, string | number>, data: Data) => (await call(`job/${name}`, query, data as BodyInit)).arrayBuffer(),
  store: {
    list: (dir: string) => json<{ name: string; size: number; modified: number }[]>(call('store/list', { dir })),
    read: async (dir: string, name: string) => (await call('store/file', { dir, name })).blob(),
    write: async (dir: string, name: string, data: Data | string) => { await call('store/file', { dir, name }, data as BodyInit, 'PUT'); },
    /** `trash`: to the recycle bin instead of gone (a project the person deleted). */
    remove: async (dir: string, name: string, trash = false) => { await call('store/file', trash ? { dir, name, trash: '1' } : { dir, name }, undefined, 'DELETE'); },
    settings: async (change: { set?: Record<string, string>; del?: string[]; clear?: boolean }) => { await call('store/settings', {}, JSON.stringify(change)); },
    setMigrated: async () => { await call('store/migrated', {}, ''); },
  },
  window: { focus: () => call('window/focus', {}, '').then(() => {}), fullscreen: () => call('window/fullscreen', {}, '').then(() => {}) },
};
export type Native = typeof api;
/** The desktop side, or null in a browser. */
export const native = (): Native | null => (boot ? api : null);

/* ───── opening and closing ───── */
const closers = new Set<() => unknown>();
/** Finish this before the window closes (it waits). */
export function onClose(f: () => unknown) { closers.add(f); return () => closers.delete(f); }

/** Files the program was started with. */
export const launchFiles = () => boot?.files ?? [];

/** Files double-clicked while the app is open, and the window's close button. Call once, when files can be opened. */
export function listen(open: (path: string) => Promise<void>) {
  if (!boot) return;
  void (async () => {
    for (let wait = 250; ;) {
      try {
        for (const e of await json<{ open?: string[]; close?: boolean }[]>(call('events'))) {
          if (e.close) void finish();
          for (const p of e.open ?? []) await open(p).catch((err) => console.warn('open failed', p, err));
        }
        wait = 250;
      } catch { await new Promise((r) => setTimeout(r, wait)); wait = Math.min(5000, wait * 2); }
    }
  })();
}
async function finish() {
  await call('window/saving', {}, '').catch(() => {});
  // The app's own saving first: it may change settings too.
  for (const f of closers) await Promise.resolve().then(f).catch((e) => console.warn('closing', e));
  await flushSettings();
  await call('window/exit', {}, '').catch(() => {});
}

/* ───── settings on disk ───── */
let changed = new Set<string>(), cleared = false, timer = 0, sending: Promise<void> = Promise.resolve();
const kept = new Map<string, string>(Object.entries(boot?.settings ?? {}));
export function flushSettings(): Promise<void> {
  clearTimeout(timer); timer = 0;
  if (!boot || (!changed.size && !cleared)) return sending;
  const keys = [...changed], clear = cleared;
  changed = new Set(); cleared = false;
  const set: Record<string, string> = {}, del: string[] = [];
  for (const k of keys) if (kept.has(k)) set[k] = kept.get(k)!; else del.push(k);
  sending = sending.then(() => api.store.settings({ set, del, clear })).catch((e) => {
    // Kept for the next try.
    console.warn('settings not saved', e); for (const k of keys) changed.add(k); cleared ||= clear; timer ||= window.setTimeout(flushSettings, 2000);
  });
  return sending;
}
const touch = (k: string) => { changed.add(k); timer ||= window.setTimeout(flushSettings, 120); };

/**
 * localStorage, kept in a file instead of the browser (which stops at 5 MB): the same calls, so nothing else changes.
 * The first time, what the browser holds is brought over; it also stays there untouched.
 */
function installSettings() {
  if (!boot) return;
  let old: Storage | null = null;
  try { old = window.localStorage; } catch { /* none */ }
  if (boot.fresh && old) for (let i = 0; i < old.length; i++) { const k = old.key(i)!; kept.set(k, old.getItem(k)!); touch(k); }
  const s = {
    getItem: (k: string) => kept.get(String(k)) ?? null,
    setItem: (k: string, v: string) => { k = String(k); v = String(v); if (kept.get(k) === v) return; kept.set(k, v); touch(k); },
    removeItem: (k: string) => { k = String(k); if (kept.delete(k)) touch(k); },
    clear: () => { kept.clear(); changed = new Set(); cleared = true; timer ||= window.setTimeout(flushSettings, 120); },
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() { return kept.size; },
  };
  Object.defineProperty(window, 'localStorage', { configurable: true, value: s });
  addEventListener('pagehide', () => void flushSettings());
}
installSettings();
