// Fonts installed on this computer. In MotionForge.exe the Windows font folders are read directly (after VectorForge's
// io/fonts.ts): each file's family and style come from its `name` table, and "Text to shapes" reads the outlines from
// the same files. In a browser, Chromium's Local Font Access (asks once) is used.
import * as opentype from 'opentype.js';
import { h } from '../core/util';
import { selLayer } from '../state/app-state';
import { Dialog } from '../ui/components/dialog';
import { toast } from '../ui/components/toast';
import { Props } from '../ui/properties/panel';
import { scanFontFolders, styleScore, type Face } from './font-files';
import { KINDS, openFiles } from './files';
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
export const FontList = {
  defaults: ['system-ui, sans-serif', 'Arial', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Segoe UI', 'Georgia', 'Times New Roman', 'Courier New', 'Consolas', 'Impact', 'Comic Sans MS'],
  families: null as string[] | null,
  supported: () => !!native() || !!localFonts(),
  async load() {
    const found = await scanFaces();
    const families = [...new Set(found.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
    if (!families.length) return false;
    this.families = families;
    return true;
  },
  /** At startup: the exe reads the fonts behind the scenes; a browser only if it already has permission. */
  async init() {
    try {
      if (!native()) {
        if (!localFonts() || !navigator.permissions) return;
        const st = await navigator.permissions.query({ name: 'local-fonts' as PermissionName });
        if (st.state !== 'granted') return;
      }
      if (await this.load() && selLayer()?.type === 'text') Props.build();
    } catch { /* keep the built-in list */ }
  },
};

/* ================= outlines for text → shapes ================= */
type TextLike = { font?: string; weight?: number | string; italic?: boolean };
export const FontSource = {
  cache: {} as Record<string, opentype.Font>,
  files: {} as Record<string, opentype.Font>,
  family(L: TextLike) { return String(L.font || 'system-ui').split(',')[0].trim().replace(/^["']|["']$/g, ''); },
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
