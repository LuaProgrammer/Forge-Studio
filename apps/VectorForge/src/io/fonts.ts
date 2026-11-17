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
        let off = 0;
        if (u32(head, 0) === 0x74746366) off = u32(head, 12); // 'ttcf': first font in the collection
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

/** The installed fonts, sorted; falls back to a few common ones. `refresh` rescans. */
export function systemFonts(refresh = false): Promise<FontFamily[]> {
  if (cache && !refresh) return Promise.resolve(cache);
  if (!refresh) {
    try { const c = JSON.parse(localStorage.getItem(KEY) ?? 'null') as FontFamily[] | null; if (c?.length) { cache = c; return Promise.resolve(c); } } catch { /* none */ }
  }
  loading ??= (async () => {
    const found = native() ? await exeFonts() : await browserFonts();
    const all = found.length ? found : BUILTIN.map((family) => ({ family, styles: ['Regular'] }));
    all.sort((a, b) => a.family.localeCompare(b.family));
    cache = all;
    if (found.length) try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* full */ }
    loading = null;
    return all;
  })();
  return loading;
}
/** Fonts found so far without waiting (null until a scan has run). */
export const knownFonts = () => cache;
