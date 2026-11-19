// Local libraries (Illustrator's Libraries panel, VectorCraft's presets): objects saved once and placed again in any
// document. Kept in the app's own storage (OPFS, with localStorage as a fallback), so every project sees them.
import type { NodeBundle } from '../core/placement';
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
  kind?: 'graphic' | 'style';
  style?: import('../core/model/types').Style;
}
export interface Library { id: string; name: string; items: LibItem[] }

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
