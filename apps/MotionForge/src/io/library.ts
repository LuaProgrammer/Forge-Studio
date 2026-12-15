// Libraries (the panel is ui/library/panel.ts, after VectorForge's): layers and groups with their animation, animation
// presets, effects, easing curves, styles, colors and text styles, saved once and used in any composition. They live in the
// app's own storage (io/storage.ts), outside any project. The built-in Starter library (library/starter.ts) is not saved.
import { readText, writeText } from './storage';

export type LibKind = 'graphic' | 'anim' | 'fx' | 'ease' | 'style' | 'color' | 'text';
/** Layers with the composition they were made in, so they keep their timing and can be drawn on their own. */
export interface LayerBundle { w: number; h: number; fps: number; duration: number; layers: any[]; assets?: Record<string, any>; fonts?: any[]; /** Where they sit: x, y, width, height. */ box: [number, number, number, number] }
/** Keyframes and motion helpers, kept relative to where the layer rests (library/apply.ts). */
export interface AnimPreset { props: Record<string, { how: 'add' | 'mul' | 'set'; ref: any; k: { t: number; v: any; e: any }[]; px?: boolean }>; mods?: Record<string, any[]>; textAnim?: any; text?: Record<string, any>; duration: number; mblur?: boolean; mb?: any }
/** Effects and their settings. */
export interface FxPreset { fx: Record<string, boolean>; props: Record<string, any>; extra?: Record<string, any>; blend?: string; mblur?: boolean; mb?: any }
export interface LibItem {
  id: string;
  name: string;
  kind: LibKind;
  created: number;
  /** PNG data URL of its still picture (graphics; the rest is drawn from its data). */
  thumb?: string;
  data?: LayerBundle;
  anim?: AnimPreset;
  fx?: FxPreset;
  ease?: any;
  /** Saved fill / stroke properties and their static settings. */
  style?: { props: Record<string, any>; extra: Record<string, any> };
  paint?: any;
  text?: { props: Record<string, any>; extra: Record<string, any> };
  /** Goes up each time the item's layers change: linked copies older than this are refreshed (library/links.ts). */
  ver?: number;
  /** The group it sits in inside its library (unset: ungrouped). */
  group?: string;
  /** What it does, for its tip (built-in items). */
  note?: string;
}
export interface Library { id: string; name: string; items: LibItem[]; /** Its groups, in order (empty ones too). */ groups?: string[]; /** Comes with the app: it can be used but not changed. */ builtin?: boolean }

const FILE = 'libraries.json';
let libs: Library[] = [{ id: 'my', name: 'My Library', items: [] }];
let loaded: Promise<Library[]> | null = null;
let builtin: Library | null = null;
const listeners = new Set<() => void>();
export const onLibraries = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
let writing: Promise<unknown> = Promise.resolve();
const tell = () => listeners.forEach((f) => f());
const changed = () => { tell(); const text = JSON.stringify(libs); writing = writing.then(() => writeText('library', FILE, text)).then((ok) => { if (ok === false) failed(); }); };
let failed = () => {};
export const onLibraryFull = (fn: () => void) => { failed = fn; };
export function setBuiltin(l: Library) { builtin = l; tell(); }

/** Read the libraries once (the panel redraws when they arrive). */
export function loadLibraries() {
  return loaded ??= (async () => {
    const text = await readText('library', FILE);
    if (text) try { const got = JSON.parse(text) as Library[]; if (Array.isArray(got) && got.length) libs = got; } catch { /* broken: start fresh */ }
    tell();
    return libs;
  })();
}
const newId = () => `li${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Your libraries, then the built-in one. */
export const libraries = () => (builtin ? [...libs, builtin] : libs);
export const ownLibraries = () => libs;
export const libraryById = (id: string) => libraries().find((l) => l.id === id) ?? libs[0];
/** Where things are saved when `id` is the built-in library: your first one. */
export const writable = (id: string) => { const l = libraryById(id); return l.builtin ? libs[0] : l; };
export function addLibrary(name: string) { const l: Library = { id: `lib${Date.now().toString(36)}`, name, items: [] }; libs.push(l); changed(); return l; }
export function renameLibrary(id: string, name: string) { const l = libraryById(id); if (l) { l.name = name; changed(); } }
export function deleteLibrary(id: string) { if (libs.length <= 1) return; libs = libs.filter((l) => l.id !== id); changed(); }
export function addItem(libId: string, item: Omit<LibItem, 'id' | 'created'>) {
  const it: LibItem = { ...item, id: newId(), created: Date.now() };
  writable(libId).items.unshift(it);
  changed();
  return it;
}
export function renameItem(libId: string, id: string, name: string) { const it = libraryById(libId).items.find((x) => x.id === id); if (it) { it.name = name; changed(); } }
export function removeItem(libId: string, id: string) { const l = libraryById(libId); l.items = l.items.filter((x) => x.id !== id); changed(); }
export function moveItem(fromLib: string, id: string, toLib: string) {
  const a = libraryById(fromLib), b = libraryById(toLib), it = a.items.find((x) => x.id === id);
  if (!it || a === b) return;
  if (b.builtin) return;
  if (a.builtin) b.items.unshift({ ...it, id: newId(), group: undefined }); else { a.items = a.items.filter((x) => x !== it); b.items.unshift(it); }
  changed();
}

/** An item by id, in whichever library holds it (links only keep the item's id). */
export function findItem(id: string): { lib: Library; item: LibItem } | null {
  for (const lib of libraries()) { const item = lib.items.find((x) => x.id === id); if (item) return { lib, item }; }
  return null;
}
/** Change an item's objects (or anything else); a new version when its objects change. */
export function updateItem(libId: string, id: string, patch: Partial<LibItem>) {
  const it = libraryById(libId).items.find((x) => x.id === id);
  if (!it) return null;
  Object.assign(it, patch);
  if (patch.data) it.ver = (it.ver ?? 1) + 1;
  changed();
  return it;
}
/** Move an item before another one (or to the end of its group / the list), taking that item's group. */
export function reorderItem(libId: string, id: string, before: string | null, group?: string | null) {
  const l = libraryById(libId), it = l.items.find((x) => x.id === id);
  if (!it || id === before) return;
  l.items = l.items.filter((x) => x !== it);
  const target = before ? l.items.find((x) => x.id === before) : undefined;
  if (group !== undefined) { if (group) it.group = group; else delete it.group; }
  else if (target) { if (target.group) it.group = target.group; else delete it.group; }
  if (target) l.items.splice(l.items.indexOf(target), 0, it);
  else {
    // The end of its group: after the last item of that group (or at the very end).
    let at = -1;
    l.items.forEach((x, i) => { if ((x.group ?? '') === (it.group ?? '') && x.kind === it.kind) at = i; });
    l.items.splice(at + 1 || l.items.length, 0, it);
  }
  changed();
}
/** A library's groups, in order: its own list plus any group an item names. */
export function groupsOf(libId: string): string[] {
  const l = libraryById(libId), out = [...(l.groups ?? [])];
  for (const it of l.items) if (it.group && !out.includes(it.group)) out.push(it.group);
  return out;
}
export function addGroup(libId: string, name: string) { const l = libraryById(libId); l.groups = [...groupsOf(libId).filter((g) => g !== name), name]; changed(); }
export function renameGroup(libId: string, from: string, to: string) {
  const l = libraryById(libId);
  l.groups = groupsOf(libId).map((g) => (g === from ? to : g)).filter((g, i, a) => a.indexOf(g) === i);
  for (const it of l.items) if (it.group === from) it.group = to;
  changed();
}
/** Remove a group; its items stay, ungrouped. */
export function removeGroup(libId: string, name: string) {
  const l = libraryById(libId);
  l.groups = groupsOf(libId).filter((g) => g !== name);
  for (const it of l.items) if (it.group === name) delete it.group;
  changed();
}

// ───── Library files (.mflib): a whole library in one JSON file, to move it to another computer or share it ─────
export const LIB_FORMAT = 'motionforge-library';
export const LIB_EXT = '.mflib';
export function libraryFileText(libId: string): string {
  const l = libraryById(libId);
  return JSON.stringify({ format: LIB_FORMAT, version: 1, library: { name: l.name, groups: l.groups ?? [], items: l.items } });
}
/**
 * Read a library file as a new library (numbered if its name is taken). Items keep their ids, so linked copies placed from
 * it on another computer follow it here too; an id already here gets a new one.
 */
export function importLibraryText(text: string): Library {
  const got = JSON.parse(text) as { format?: string; library?: { name?: string; groups?: string[]; items?: LibItem[] } };
  if (got?.format !== LIB_FORMAT || !Array.isArray(got.library?.items)) throw new Error('Not a library file');
  const taken = new Set(libraries().flatMap((l) => l.items.map((x) => x.id)));
  const items = got.library!.items.filter((x) => x && typeof x === 'object' && typeof x.name === 'string' && typeof x.kind === 'string').map((x) => {
    const it = { ...x };
    if (!it.id || taken.has(it.id)) it.id = newId();
    taken.add(it.id);
    return it;
  });
  let name = got.library!.name || 'Imported library';
  const names = new Set(libraries().map((l) => l.name));
  if (names.has(name)) { let i = 2; while (names.has(`${name} ${i}`)) i++; name = `${name} ${i}`; }
  const l: Library = { id: `lib${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name, items, groups: (got.library!.groups ?? []).filter((g) => typeof g === 'string') };
  libs.push(l);
  changed();
  return l;
}
