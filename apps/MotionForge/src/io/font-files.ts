// Reading the Windows font folders (MotionForge.exe): each file's family and style come from its `name` table, so no
// font has to be loaded until its outlines are wanted. Nothing here touches the page, so it is tested on its own.

export interface Face { family: string; style: string; load(): Promise<ArrayBuffer> }
/** The parts of Neutralino this needs. */
export interface FontHost {
  os: { getEnv(name: string): Promise<string> };
  filesystem: {
    readDirectory(path: string): Promise<{ entry: string; type: string }[]>;
    readBinaryFile(path: string, opts?: { pos?: number; size?: number }): Promise<ArrayBuffer>;
  };
}

const u16 = (d: DataView, o: number) => (o + 2 <= d.byteLength ? d.getUint16(o) : 0);
const u32 = (d: DataView, o: number) => (o + 4 <= d.byteLength ? d.getUint32(o) : 0);

/** Family (name ID 16, else 1) and style (17, else 2) from a font's name table. */
export function readNames(name: DataView): [string, string] | null {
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

/** Every face in the system's and the user's font folders. */
export async function scanFontFolders(n: FontHost): Promise<Face[]> {
  const win = (await n.os.getEnv('WINDIR').catch(() => '')) || 'C:\\Windows';
  const dirs = [`${win}\\Fonts`];
  const local = await n.os.getEnv('LOCALAPPDATA').catch(() => '');
  if (local) dirs.push(`${local}\\Microsoft\\Windows\\Fonts`);
  const faces: Face[] = [];
  for (const dir of dirs) {
    for (const e of await n.filesystem.readDirectory(dir).catch(() => [])) {
      if (e.type !== 'FILE' || !/\.(ttf|otf|ttc)$/i.test(e.entry)) continue;
      const path = `${dir}\\${e.entry}`;
      const read = (pos: number, size: number) => n.filesystem.readBinaryFile(path, { pos, size }).then((b) => new DataView(b));
      try {
        const head = await read(0, 4096);
        // A .ttc holds several fonts: their families are listed, but opentype.js can't read outlines out of one.
        const collection = u32(head, 0) === 0x74746366; // 'ttcf'
        const offs = collection ? Array.from({ length: Math.min(u32(head, 8), 64) }, (_, i) => u32(head, 12 + i * 4)) : [0];
        for (const off of offs) {
          const hd = off ? await read(off, 4096) : head;
          for (let i = 0, num = u16(hd, 4); i < num; i++) {
            const rec = 12 + i * 16;
            if (u32(hd, rec) !== 0x6e616d65) continue; // 'name'
            const names = readNames(await read(u32(hd, rec + 8), Math.min(u32(hd, rec + 12), 256 * 1024)));
            if (names) faces.push({ family: names[0], style: names[1], load: collection ? () => Promise.reject(new Error('font collection')) : () => n.filesystem.readBinaryFile(path) });
            break;
          }
        }
      } catch { /* unreadable font file */ }
    }
  }
  return faces;
}

/* ---- which face is closest to the layer's weight and slant ---- */
const STYLE_ORDER = ['thin', 'extralight', 'light', 'regular', 'medium', 'semibold', 'bold', 'extrabold', 'black'];
const WEIGHT_NAMES: Record<number, string> = { 100: 'thin', 200: 'extralight', 300: 'light', 400: 'regular', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'extrabold', 900: 'black' };
/** How far a face's style is from what's wanted (0 = exactly). */
export function styleScore(style: string, weight: number, italic: boolean) {
  const s = style.toLowerCase().replace(/[\s-]+/g, '');
  const slanted = s.includes('italic') || s.includes('oblique');
  const bare = (s.replace(/italic|oblique/g, '') || 'regular').replace(/^(normal|book|roman)$/, 'regular').replace('demibold', 'semibold').replace('ultrabold', 'extrabold').replace('heavy', 'black');
  const at = STYLE_ORDER.indexOf(bare), want = STYLE_ORDER.indexOf(WEIGHT_NAMES[Math.round(weight / 100) * 100] ?? 'regular');
  return (slanted === italic ? 0 : 50) + (at < 0 ? 20 : Math.abs(at - want) * 3);
}
