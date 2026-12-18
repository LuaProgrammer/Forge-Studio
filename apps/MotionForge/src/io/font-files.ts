// The fonts installed on this computer, as the desktop side lists them, and which face is closest to what a text wants.
// Nothing here touches the page, so it is tested on its own.
import type { Native } from '@forge/desktop';

export interface Face { family: string; style: string; /** One file with every weight (it has an `fvar` table). */ variable?: boolean; load(): Promise<ArrayBuffer> }
const u16 = (d: DataView, o: number) => (o + 2 <= d.byteLength ? d.getUint16(o) : 0);
const u32 = (d: DataView, o: number) => (o + 4 <= d.byteLength ? d.getUint32(o) : 0);

/** Where a table's record is in a font's table directory (`dir` starts at the directory), or null. */
export function tableAt(dir: DataView, tag: string): number | null {
  const want = [...tag].reduce((n, c) => n * 256 + c.charCodeAt(0), 0);
  for (let i = 0, num = u16(dir, 4); i < num; i++) if (u32(dir, 12 + i * 16) === want) return 12 + i * 16;
  return null;
}

/** Every face installed on this computer (desktop/shell/src/fonts.rs reads the font folders). */
export function desktopFaces(n: Pick<Native, 'fonts'> & { filesystem: Pick<Native['filesystem'], 'readBinaryFile'> }): Promise<Face[]> {
  // A collection (.ttc) holds several fonts: their families are listed, but opentype.js can't read outlines out of one.
  return n.fonts().then((all) => all.map((f) => ({ family: f.family, style: f.style, ...(f.variable ? { variable: true } : {}), load: f.collection ? () => Promise.reject(new Error('font collection')) : () => n.filesystem.readBinaryFile(f.path) })));
}

/* ---- which face is closest to the layer's weight and slant ---- */
const STYLE_ORDER = ['thin', 'extralight', 'light', 'regular', 'medium', 'semibold', 'bold', 'extrabold', 'black'];
const WEIGHT_NAMES: Record<number, string> = { 100: 'thin', 200: 'extralight', 300: 'light', 400: 'regular', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'extrabold', 900: 'black' };
const bareStyle = (style: string) => (style.toLowerCase().replace(/[\s-]+/g, '').replace(/italic|oblique/g, '') || 'regular').replace(/^(normal|book|roman)$/, 'regular').replace('demibold', 'semibold').replace('ultrabold', 'extrabold').replace('ultralight', 'extralight').replace('heavy', 'black');
export const isSlanted = (style: string) => /italic|oblique/i.test(style);
/** The weight a style name stands for (null: a name that isn't a plain weight, like "Condensed"). */
export function styleWeight(style: string): number | null {
  const at = STYLE_ORDER.indexOf(bareStyle(style));
  return at < 0 ? null : (at + 1) * 100;
}
/** How far a face's style is from what's wanted (0 = exactly). */
export function styleScore(style: string, weight: number, italic: boolean) {
  const slanted = isSlanted(style);
  const at = STYLE_ORDER.indexOf(bareStyle(style)), want = STYLE_ORDER.indexOf(WEIGHT_NAMES[Math.round(weight / 100) * 100] ?? 'regular');
  return (slanted === italic ? 0 : 50) + (at < 0 ? 20 : Math.abs(at - want) * 3);
}
