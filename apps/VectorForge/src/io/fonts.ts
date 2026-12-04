// Fonts installed on this computer (SurfacePaint's fonts.rs, ported): in VectorForge.exe the Windows font folders are
// read directly and each file's family name comes from its `name` table; in a browser, Chromium's Local Font Access
// (asks once) is used. Results are cached; the canvas can draw any installed family by name.
import { native } from '../ui/titlebar';

export interface FontFamily { family: string; styles: string[] }
const BUILTIN = ['Inter', 'Arial', 'Segoe UI', 'Georgia', 'Impact', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Times New Roman', 'Courier New', 'Comic Sans MS', 'Consolas'];
const KEY = 'vf.fonts.v1';
let cache: FontFamily[] | null = null;
let loading: Promise<FontFamily[]> | null = null;

const u16 = (d: DataView, o: number) => (o + 2 <= d.byteLength ? d.getUint16(o) : 0);
const u32 = (d: DataView, o: number) => (o + 4 <= d.byteLength ? d.getUint32(o) : 0);

/** Family (ID 16, else 1) and style (17, else 2) from a font's name table. */
function readNames(name: DataView): [string, string] | null {
  const count = u16(name, 2), so = u16(name, 4), out = new Map<number, string>();
  for (let j = 0; j < count; j++) {
    const r = 6 + j * 12;
    const pid = u16(name, r), lid = u16(name, r + 4), nid = u16(name, r + 6), ln = u16(name, r + 8), off = u16(name, r + 10);
    if (![1, 2, 16, 17].includes(nid)) continue;
    const st = so + off;
    if (st + ln > name.byteLength) continue;
    if (pid === 3 || pid === 0) {
      if (pid === 3 && lid !== 0x409 && lid !== 0 && out.has(nid)) continue;
      let s = '';
      for (let i = 0; i + 1 < ln; i += 2) s += String.fromCharCode(name.getUint16(st + i));
      out.set(nid, s);
    } else if (pid === 1 && !out.has(nid)) {
      let s = '';
      for (let i = 0; i < ln; i++) s += String.fromCharCode(name.getUint8(st + i));
      out.set(nid, s);
    }
  }
  const fam = (out.get(16) ?? out.get(1) ?? '').trim();
  return fam ? [fam, (out.get(17) ?? out.get(2) ?? 'Regular').trim()] : null;
}

async function exeFonts(): Promise<FontFamily[]> {
  const n = native()!;
  const dirs: string[] = [];
  const win = await n.os.getEnv('WINDIR').catch(() => '') || 'C:\\Windows';
  dirs.push(`${win}\\Fonts`);
  const local = await n.os.getEnv('LOCALAPPDATA').catch(() => '');
  if (local) dirs.push(`${local}\\Microsoft\\Windows\\Fonts`);
  const fams = new Map<string, Set<string>>();
  for (const dir of dirs) {
    const list = await n.filesystem.readDirectory(dir).catch(() => []);
    for (const e of list) {
      if (e.type !== 'FILE' || !/\.(ttf|otf|ttc)$/i.test(e.entry)) continue;
      const path = `${dir}\\${e.entry}`;
      try {
        // The header and table directory sit at the start; the name table is read where it is.
        const head = new DataView(await n.filesystem.readBinaryFile(path, { pos: 0, size: 4096 }));
        // A .ttc holds several fonts (often several families): each one's header is read.
        const offs: number[] = [0];
        if (u32(head, 0) === 0x74746366) { // 'ttcf'
          offs.length = 0;
          for (let i = 0, c = Math.min(u32(head, 8), 64); i < c; i++) offs.push(u32(head, 12 + i * 4));
        }
        for (const off of offs) {
          const hd = off ? new DataView(await n.filesystem.readBinaryFile(path, { pos: off, size: 4096 })) : head;
          const num = u16(hd, 4);
          for (let i = 0; i < num; i++) {
            const rec = 12 + i * 16;
            if (u32(hd, rec) !== 0x6e616d65) continue; // 'name'
            const toff = u32(hd, rec + 8), tlen = Math.min(u32(hd, rec + 12), 256 * 1024);
            const nm = readNames(new DataView(await n.filesystem.readBinaryFile(path, { pos: toff, size: tlen })));
            if (nm) { if (!fams.has(nm[0])) fams.set(nm[0], new Set()); fams.get(nm[0])!.add(nm[1]); }
            break;
          }
        }
      } catch { /* unreadable font file */ }
    }
  }
  return [...fams].map(([family, s]) => ({ family, styles: [...s].sort() }));
}

async function browserFonts(): Promise<FontFamily[]> {
  const q = (window as unknown as { queryLocalFonts?: () => Promise<{ family: string; style: string }[]> }).queryLocalFonts;
  if (!q) return [];
  try {
    const list = await q();
    const fams = new Map<string, Set<string>>();
    for (const f of list) { if (!fams.has(f.family)) fams.set(f.family, new Set()); fams.get(f.family)!.add(f.style); }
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
