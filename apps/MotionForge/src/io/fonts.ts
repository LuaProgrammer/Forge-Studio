// Fonts installed on this computer. In MotionForge.exe the Windows font folders are read directly (after VectorForge's
// io/fonts.ts): each file's family and style come from its `name` table, and "Text to shapes" reads the outlines from
// the same files. In a browser, Chromium's Local Font Access (asks once) is used.
import * as opentype from 'opentype.js';
import { h } from '../core/util';
import { Dialog } from '../ui/components/dialog';
import { toast } from '../ui/components/toast';
import { scanFontFolders, styleScore, type Face } from './font-files';
import { KINDS, openFiles } from './files';
import { primaryFamily } from '../core/css-font';
import { native } from './neutralino';

interface LocalFont { family: string; style: string; blob(): Promise<Blob> }
const localFonts = () => (window as unknown as { queryLocalFonts?: () => Promise<LocalFont[]> }).queryLocalFonts;

async function browserFaces(): Promise<Face[]> {
  if (!localFonts()) return [];
  const list = await localFonts()!.call(window);
  return list.map((f) => ({ family: f.family, style: f.style, load: async () => (await f.blob()).arrayBuffer() }));
}

let faces: Promise<Face[]> | null = null;
function scanFaces(): Promise<Face[]> {
  return (faces ??= (native() ? scanFontFolders(native()!) : browserFaces()).then((f) => { if (!f.length) faces = null; return f; }, (e) => { console.warn('local fonts unavailable', e); faces = null; return []; }));
}

/* ================= the font list ================= */
/** The families every font picker offers, whatever is installed (System UI is the default for new text). */
export const PRESET_FONTS = ['Arial', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
export const SYSTEM_UI = 'system-ui, sans-serif';
const KEY = 'mf.fonts.v1';
const saved = (): string[] | null => { try { const l = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return Array.isArray(l) && l.length ? l : null; } catch { return null; } };
const listeners = new Set<() => void>();

/**
 * The installed fonts, read the way VectorForge reads them: the list kept from last time shows at once, every launch
 * reads them again behind it (so a font installed since then appears), and the reload button reads them by hand.
 */
export const FontList = {
  families: saved(),
  supported: () => !!native() || !!localFonts(),
  /** Preset and installed families, by name (without System UI, which every picker lists first). */
  all(): string[] { return [...new Set([...PRESET_FONTS, ...(this.families ?? [])])].sort((a, b) => a.localeCompare(b)); },
  /** Called when a scan finds a different set of fonts. */
  onChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  async load() {
    const found = await scanFaces();
    const families = [...new Set(found.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
    if (!families.length) return false;
    const changed = families.join('|') !== (this.families ?? []).join('|');
    this.families = families;
    try { localStorage.setItem(KEY, JSON.stringify(families)); } catch { /* full */ }
    if (changed) listeners.forEach((f) => f());
    return true;
  },
  /** Read the installed fonts again now. Null when they can't be read here, else the families that are new. */
  async reload(): Promise<{ count: number; added: string[] } | null> {
    const before = new Set(this.families ?? []);
    faces = null;
    if (!this.supported() || !(await this.load())) return null;
    return { count: this.families!.length, added: this.families!.filter((f) => !before.has(f)) };
  },
  /** At every launch: the exe reads the fonts behind the scenes; a browser only if it already has permission. */
  async init() {
    try {
      if (!native()) {
        if (!localFonts() || !navigator.permissions) return;
        const st = await navigator.permissions.query({ name: 'local-fonts' as PermissionName });
        if (st.state !== 'granted') return;
      }
      await this.load();
    } catch { /* keep the saved list */ }
  },
};

/* ================= outlines for text → shapes ================= */
type TextLike = { font?: string; weight?: number | string; italic?: boolean };
export const FontSource = {
  cache: {} as Record<string, opentype.Font>,
  files: {} as Record<string, opentype.Font>,
  family(L: TextLike) { return primaryFamily(L.font); },
  async get(L: TextLike): Promise<opentype.Font | null> {
    const fam = this.family(L), key = `${fam}|${L.weight}|${!!L.italic}`;
    if (this.cache[key]) return this.cache[key];
    if (this.files[fam.toLowerCase()]) return this.files[fam.toLowerCase()];
    const fams = /^(system-ui|sans-serif|-apple-system)$/i.test(fam) ? ['Segoe UI', 'Arial', 'Helvetica', 'Roboto', 'Helvetica Neue', 'Noto Sans', 'DejaVu Sans'] : [fam];
    const all = FontList.supported() ? await scanFaces() : [];
    for (const name of fams) {
      const found = all.filter((f) => f.family.toLowerCase() === name.toLowerCase())
        .sort((a, b) => styleScore(a.style, +(L.weight ?? 400), !!L.italic) - styleScore(b.style, +(L.weight ?? 400), !!L.italic));
      for (const face of found) {
        try { return (this.cache[key] = opentype.parse(await face.load())); } catch (e) { console.warn('font parse failed', face.family, face.style, e); }
      }
    }
    return this.askFile(fam);
  },
  /** The font isn't readable from here: let the user pick its file. */
  askFile(fam: string): Promise<opentype.Font | null> {
    return new Promise((resolve) => {
      const choose = async () => {
        const [f] = await openFiles('Choose the font file', KINDS.fonts);
        if (!f) return resolve(null);
        try { resolve((this.files[fam.toLowerCase()] = opentype.parse(await f.arrayBuffer()))); }
        catch { toast('Could not read that font (.ttf / .otf / .woff work best)', 3000); resolve(null); }
      };
      Dialog.open({
        title: 'Font file needed', width: 420,
        body: h('div', { style: 'line-height:1.5' }, `To turn text into editable shapes, the outlines of “${fam}” are needed and could not be read.`, h('br'), h('br'), 'Choose the font file (Windows keeps them in C:\\Windows\\Fonts). .ttf, .otf and .woff work.'),
        buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Choose font file…', primary: true, value: 'choose' }],
        onClose: (v) => { if (v === 'choose') void choose(); else resolve(null); },
      });
    });
  },
};
