// Local libraries (Illustrator's Libraries panel, VectorCraft's presets): objects saved once and placed again in any
// document. Kept in the app's own storage (OPFS, with localStorage as a fallback), so every project sees them.
import type { NodeBundle } from '@forge/drawing/placement';
import { opfsDir, writeFile } from './project';

export interface LibItem {
  id: string;
  name: string;
  /** When it was added (ms). */
  created: number;
  /** PNG data URL, ≤ 160 px. */
  thumb: string;
  /** Its size in document units, for the list view. */
  w: number; h: number;
  data: NodeBundle;
  /** A style preset (VectorCraft's): fill, stroke, width, opacity, effects; applied to the selection on click. */
  kind?: 'graphic' | 'style' | 'color' | 'text';
  style?: import('@forge/drawing/model/types').Style;
  /** A saved color (a solid color or a gradient), for `kind: 'color'`. */
  paint?: import('@forge/drawing/model/types').Paint;
  /** A saved text style, for `kind: 'text'`. */
  text?: TextPreset;
  /** Bumped each time the item is updated: linked copies older than this are refreshed (core/liblink.ts). */
  ver?: number;
  /** The group it sits in inside its library (unset: ungrouped). */
  group?: string;
}
/** A text style: the font settings and color of a text object. */
export interface TextPreset {
  fontFamily: string; fontSize: number; fontWeight: number; fontStyle: 'normal' | 'italic';
  lineHeight: number; letterSpacing: number; align: 'start' | 'middle' | 'end';
  fill?: import('@forge/drawing/model/types').Paint;
}
export interface Library { id: string; name: string; items: LibItem[]; /** Its groups, in order (empty ones too). */ groups?: string[] }

const FILE = 'libraries.json';
const KEY = 'vf.libraries';
let libs: Library[] = [{ id: 'my', name: 'My Library', items: [] }];
let loaded = false;
const listeners = new Set<() => void>();
export const onLibraries = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };
const changed = () => { listeners.forEach((f) => f()); void save(); };

/** Read the libraries once (call early; the panel redraws when they arrive). */
export async function loadLibraries() {
  if (loaded) return libs;
  loaded = true;
  let text: string | null = null;
  try { const dir = await opfsDir('library'); if (dir) text = await (await (await dir.getFileHandle(FILE)).getFile()).text(); } catch { /* none yet */ }
  if (!text) try { text = localStorage.getItem(KEY); } catch { /* */ }
  if (text) try { const got = JSON.parse(text) as Library[]; if (Array.isArray(got) && got.length) libs = got; } catch { /* broken: start fresh */ }
  listeners.forEach((f) => f());
  return libs;
}
async function save() {
  const text = JSON.stringify(libs);
  const dir = await opfsDir('library').catch(() => null);
  if (dir) { await writeFile(dir, FILE, text).catch(() => {}); return; }
  try { localStorage.setItem(KEY, text); } catch { /* full */ }
}

export const libraries = () => libs;
export const libraryById = (id: string) => libs.find((l) => l.id === id) ?? libs[0];
export function addLibrary(name: string) { const l: Library = { id: `lib${Date.now().toString(36)}`, name, items: [] }; libs.push(l); changed(); return l; }
export function renameLibrary(id: string, name: string) { const l = libraryById(id); if (l) { l.name = name; changed(); } }
export function deleteLibrary(id: string) { if (libs.length <= 1) return; libs = libs.filter((l) => l.id !== id); changed(); }
export function addItem(libId: string, item: Omit<LibItem, 'id' | 'created'>) {
  const it: LibItem = { ...item, id: `li${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, created: Date.now() };
  libraryById(libId).items.unshift(it);
  changed();
  return it;
}
export function renameItem(libId: string, id: string, name: string) { const it = libraryById(libId).items.find((x) => x.id === id); if (it) { it.name = name; changed(); } }
export function removeItem(libId: string, id: string) { const l = libraryById(libId); l.items = l.items.filter((x) => x.id !== id); changed(); }
export function moveItem(fromLib: string, id: string, toLib: string) {
  const a = libraryById(fromLib), b = libraryById(toLib), it = a.items.find((x) => x.id === id);
  if (!it || a === b) return;
  a.items = a.items.filter((x) => x !== it); b.items.unshift(it); changed();
}

/** An item by id, in whichever library holds it (links only keep the item's id). */
export function findItem(id: string): { lib: Library; item: LibItem } | null {
  for (const lib of libs) { const item = lib.items.find((x) => x.id === id); if (item) return { lib, item }; }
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
    l.items.forEach((x, i) => { if ((x.group ?? '') === (it.group ?? '') && (x.kind ?? 'graphic') === (it.kind ?? 'graphic')) at = i; });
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

// ───── Library files (.vflib): a whole library in one JSON file, to move it to another computer or share it ─────
export const LIB_FORMAT = 'vectorforge-library';
export const LIB_EXT = '.vflib';
export function libraryFileText(libId: string): string {
  const l = libraryById(libId);
  return JSON.stringify({ format: LIB_FORMAT, version: 1, library: { name: l.name, groups: l.groups ?? [], items: l.items } });
}
/**
 * Read a library file as a new library (named after it, numbered if the name is taken). Items keep their ids, so
 * linked copies placed from the file's library on another computer follow it here too; an id already here gets
 * a new one (the copy is then a separate item).
 */
export function importLibraryText(text: string): Library {
  const got = JSON.parse(text) as { format?: string; library?: { name?: string; groups?: string[]; items?: LibItem[] } };
  if (got?.format !== LIB_FORMAT || !Array.isArray(got.library?.items)) throw new Error('Not a VectorForge library file');
  const taken = new Set(libs.flatMap((l) => l.items.map((x) => x.id)));
  const items = got.library!.items.filter((x) => x && typeof x === 'object' && typeof x.name === 'string').map((x) => {
    const it = { ...x };
    if (!it.id || taken.has(it.id)) it.id = `li${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    taken.add(it.id);
    return it;
  });
  let name = got.library!.name || 'Imported library';
  const names = new Set(libs.map((l) => l.name));
  if (names.has(name)) { let i = 2; while (names.has(`${name} ${i}`)) i++; name = `${name} ${i}`; }
  const l: Library = { id: `lib${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, name, items, groups: (got.library!.groups ?? []).filter((g) => typeof g === 'string') };
  libs.push(l);
  changed();
  return l;
}
