// Fonts installed on this computer: in VectorForge.exe the desktop side (Rust) reads the Windows font folders and each
// file's family name from its `name` table; in a browser, Chromium's Local Font Access
// (asks once) is used. Results are cached; the canvas can draw any installed family by name.
import { native } from '@forge/desktop';

export interface FontFamily { family: string; styles: string[]; /** Its font files (exe: path and face index in a collection), for OpenType shaping. */ files?: FontFile[] }
export interface FontFile { style: string; path: string; index: number }
const BUILTIN = ['Inter', 'Arial', 'Segoe UI', 'Georgia', 'Impact', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Times New Roman', 'Courier New', 'Comic Sans MS', 'Consolas'];
const KEY = 'vf.fonts.v2';
let cache: FontFamily[] | null = null;
let loading: Promise<FontFamily[]> | null = null;

/** VectorForge.exe: the desktop side reads every font file (desktop/shell/src/fonts.rs). */
async function exeFonts(): Promise<FontFamily[]> {
  const fams = new Map<string, FontFamily>();
  for (const f of await native()!.fonts()) {
    let fam = fams.get(f.family);
    if (!fam) fams.set(f.family, fam = { family: f.family, styles: [], files: [] });
    if (!fam.styles.includes(f.style)) fam.styles.push(f.style);
    fam.files!.push({ style: f.style, path: f.path, index: f.index });
  }
  for (const f of fams.values()) f.styles.sort();
  return [...fams.values()];
}

async function browserFonts(): Promise<FontFamily[]> {
  const q = (window as unknown as { queryLocalFonts?: () => Promise<LocalFont[]> }).queryLocalFonts;
  if (!q) return [];
  try {
    const list = await q();
    const fams = new Map<string, Set<string>>();
    localFonts.clear();
    for (const f of list) {
      if (!fams.has(f.family)) fams.set(f.family, new Set());
      fams.get(f.family)!.add(f.style);
      if (!localFonts.has(f.family)) localFonts.set(f.family, []);
      localFonts.get(f.family)!.push(f);
    }
    return [...fams].map(([family, s]) => ({ family, styles: [...s].sort() }));
  } catch { return []; }
}

const listeners = new Set<(f: FontFamily[]) => void>();
/** Called with the new list whenever a rescan finds a different set of fonts (at launch, or from the reload button). */
export function onFontsChanged(f: (fonts: FontFamily[]) => void): () => void { listeners.add(f); return () => listeners.delete(f); }
const same = (a: FontFamily[] | null, b: FontFamily[]) => !!a && a.length === b.length && a.every((x, i) => x.family === b[i].family && x.styles.join() === b[i].styles.join());
let launchScan = false;

async function scan(): Promise<FontFamily[] | null> {
  const found = native() ? await exeFonts() : await browserFonts();
  if (!found.length) return null;
  return found.sort((a, b) => a.family.localeCompare(b.family));
}

/**
 * The installed fonts, sorted; falls back to a few common ones. `refresh` rescans. The list kept from last time shows
 * at once, but every launch rescans behind it, so a font installed since then appears (listeners hear of it).
 */
export function systemFonts(refresh = false): Promise<FontFamily[]> {
  if (cache && !refresh) return Promise.resolve(cache);
  if (!refresh) {
    try { const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as FontFamily[] | null; if (c?.length) { cache = c; void rescanOnLaunch(); return Promise.resolve(c); } } catch { /* none */ }
  }
  loading ??= (async () => {
    launchScan = true;
    const found = await scan();
    const all = found ?? BUILTIN.map((family) => ({ family, styles: ['Regular'] }));
    cache = all;
    if (found) try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* full */ }
    loading = null;
    return all;
  })();
  return loading;
}

/** Once per launch: read the fonts again behind the saved list (a browser only when it may ask / already allowed). */
async function rescanOnLaunch() {
  if (launchScan) return;
  launchScan = true;
  const found = await scan();
  if (found && !same(cache, found)) { cache = found; try { localStorage.setItem(KEY, JSON.stringify(found)); } catch { /* full */ } listeners.forEach((f) => f(found)); }
}

/** Read the installed fonts again now (the reload button). Resolves with how many families are new. */
export async function reloadFonts(): Promise<{ fonts: FontFamily[]; added: string[] }> {
  const before = new Set((cache ?? []).map((f) => f.family));
  launchScan = true;
  const found = await scan();
  if (!found) return { fonts: cache ?? [], added: [] };
  const changed = !same(cache, found);
  cache = found;
  try { localStorage.setItem(KEY, JSON.stringify(found)); } catch { /* full */ }
  if (changed) listeners.forEach((f) => f(found));
  return { fonts: found, added: found.map((f) => f.family).filter((f) => !before.has(f)) };
}
/** Fonts found so far without waiting (null until a scan has run). */
export const knownFonts = () => cache;

// ───── font files for OpenType shaping (core/geometry/typeset.ts) ─────
interface LocalFont { family: string; style: string; blob(): Promise<Blob> }
/** Browser: Local Font Access's entries by family (their files are read when needed). */
const localFonts = new Map<string, LocalFont[]>();
/** Font files added in this session (tests, or a font file opened on its own): family → style → bytes. */
const added = new Map<string, { style: string; data: ArrayBuffer }[]>();
export function addFontFile(family: string, style: string, data: ArrayBuffer) {
  if (!added.has(family)) added.set(family, []);
  added.get(family)!.push({ style, data });
}

const WEIGHTS: [RegExp, number][] = [[/thin|hairline/i, 100], [/extra ?light|ultra ?light/i, 200], [/semi ?light|demi ?light/i, 350], [/light/i, 300],
  [/medium/i, 500], [/semi ?bold|demi ?bold/i, 600], [/extra ?bold|ultra ?bold/i, 800], [/black|heavy/i, 900], [/bold/i, 700]];
/** The weight a style name means (Regular 400, Bold 700, Semibold 600…). */
export const styleWeight = (style: string) => WEIGHTS.find(([re]) => re.test(style))?.[1] ?? 400;
const styleItalic = (style: string) => /italic|oblique/i.test(style);
/** The style closest to a weight and slant (the slant counts most). */
function closest<T extends { style: string }>(list: T[], weight: number, italic: boolean): T | null {
  let best: T | null = null, score = Infinity;
  for (const f of list) {
    const s = Math.abs(styleWeight(f.style) - weight) + (styleItalic(f.style) !== italic ? 1000 : 0) + (/variable|\bVF\b/i.test(f.style) ? -1 : 0);
    if (s < score) { score = s; best = f; }
  }
  return best;
}
const famKey = (s: string) => s.toLowerCase();

/** A family's font file nearest to a weight / slant: its bytes and face index, or null when there is none to read. */
export async function fontFileFor(family: string, weight: number, italic: boolean): Promise<{ data: ArrayBuffer; index: number; style: string; family: string } | null> {
  const fk = famKey(family);
  const own = [...added].find(([f]) => famKey(f) === fk);
  if (own) { const f = closest(own[1], weight, italic); if (f) return { data: f.data, index: 0, style: f.style, family: own[0] }; }
  const n = native();
  if (n) {
    const fam = (cache ?? (await systemFonts())).find((f) => famKey(f.family) === fk);
    const f = fam?.files ? closest(fam.files, weight, italic) : null;
    if (!f) return null;
    try { return { data: await n.filesystem.readBinaryFile(f.path), index: f.index, style: f.style, family: fam!.family }; } catch { return null; }
  }
  if (!localFonts.size) await browserFonts();
  const list = [...localFonts].find(([f]) => famKey(f) === fk);
  const f = list ? closest(list[1], weight, italic) : null;
  if (!f) return null;
  try { return { data: await (await f.blob()).arrayBuffer(), index: 0, style: f.style, family: list![0] }; } catch { return null; }
}
