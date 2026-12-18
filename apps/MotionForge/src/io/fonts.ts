// Fonts installed on this computer. In MotionForge.exe the Windows font folders are read directly (after VectorForge's
// io/fonts.ts): each file's family and style come from its `name` table, and "Text to shapes" reads the outlines from
// the same files. In a browser, Chromium's Local Font Access (asks once) is used.
import * as opentype from 'opentype.js';
import { h } from '@forge/motion/core/util';
import { Dialog } from '../ui/components/dialog';
import { toast } from '../ui/components/toast';
import { desktopFaces, styleScore, styleWeight, type Face } from './font-files';
import { KINDS, openFiles } from './files';
import { primaryFamily } from '@forge/motion/core/css-font';
import { native } from '@forge/desktop';

interface LocalFont { family: string; style: string; blob(): Promise<Blob> }
const localFonts = () => (window as unknown as { queryLocalFonts?: () => Promise<LocalFont[]> }).queryLocalFonts;

async function browserFaces(): Promise<Face[]> {
  if (!localFonts()) return [];
  const list = await localFonts()!.call(window);
  return list.map((f) => ({ family: f.family, style: f.style, load: async () => (await f.blob()).arrayBuffer() }));
}

let faces: Promise<Face[]> | null = null;
export function scanFaces(): Promise<Face[]> {
  return (faces ??= (native() ? desktopFaces(native()!) : browserFaces()).then((f) => { if (!f.length) faces = null; return f; }, (e) => { console.warn('local fonts unavailable', e); faces = null; return []; }));
}

/* ================= the font list ================= */
/** The families every font picker offers, whatever is installed (System UI is the default for new text). */
export const PRESET_FONTS = ['Arial', 'Comic Sans MS', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
export const SYSTEM_UI = 'system-ui, sans-serif';
const KEY = 'mf.fonts.v1';
const saved = (): string[] | null => { try { const l = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return Array.isArray(l) && l.length ? l : null; } catch { return null; } };
const listeners = new Set<() => void>();
/** Per family (lower case): the weights it has; 0 = a variable font, which has them all. */
type Weights = Record<string, number[] | 0>;
const WEIGHT_KEY = 'mf.fonts.weights.v1';
const savedWeights = (): Weights => { try { return JSON.parse(localStorage.getItem(WEIGHT_KEY) ?? 'null') || {}; } catch { return {}; } };
function weightsFrom(found: Face[]): Weights {
  const out: Weights = {};
  for (const f of found) {
    const key = f.family.toLowerCase(), w = styleWeight(f.style);
    if (f.variable) out[key] = 0;
    else if (w && out[key] !== 0) (out[key] ||= [] as number[]).includes(w) || (out[key] as number[]).push(w);
  }
  for (const k in out) if (out[k]) (out[k] as number[]).sort((a, b) => a - b);
  return out;
}
export const GENERIC_UI = /^(system-ui|sans-serif|-apple-system)$/i;

export const WEIGHT_LABELS: Record<number, string> = { 100: 'Thin', 200: 'Extra light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra bold', 900: 'Black' };
/** What a text offers when its font's own weights aren't known. */
const ANY_WEIGHTS = [300, 400, 500, 600, 700, 800, 900];

/**
 * The installed fonts, read the way VectorForge reads them: the list kept from last time shows at once, every launch
 * reads them again behind it (so a font installed since then appears), and the reload button reads them by hand.
 */
export const FontList = {
  families: saved(),
  weights: savedWeights(),
  /** Fonts that came inside an opened project and aren't installed here, with their weights. */
  carried: {} as Record<string, { name: string; weights: number[] | 0 }>,
  /** The weights a family really has, or null when that isn't known (all are offered then). */
  weightsOf(family: string): number[] | null {
    // System UI is Segoe UI on Windows.
    const key = (GENERIC_UI.test(family) ? 'Segoe UI' : family).toLowerCase();
    const w = this.carried[key]?.weights ?? this.weights[key];
    return w ? w : null;
  },
  /** The choices for a weight dropdown over these texts: [value, label]. */
  weightChoices(layers: any[]): [number, string][] {
    const lists = layers.map((L) => this.weightsOf(primaryFamily(L.font))), known = lists.every(Boolean);
    const real = new Set<number>(known ? lists.flatMap((l) => l!) : ANY_WEIGHTS);
    const all = new Set([...real, ...layers.map((L) => +(L.weight || 700))]);
    return [...all].sort((a, b) => a - b).map((w) => [w, (WEIGHT_LABELS[w] ?? String(w)) + (real.has(w) ? '' : ' (not in this font)')]);
  },
  /** After a font change: move the text to the nearest weight the new font has. */
  fitWeight(L: any) {
    const have = this.weightsOf(primaryFamily(L.font)), w = L.weight || 700;
    if (have && !have.includes(w)) L.weight = [...have].sort((a, b) => Math.abs(a - w) - Math.abs(b - w) || (w >= 500 ? b - a : a - b))[0];
  },
  supported: () => !!native() || !!localFonts(),
  /** Preset and installed families, by name (without System UI, which every picker lists first). */
  all(): string[] { return [...new Set([...PRESET_FONTS, ...(this.families ?? []), ...Object.values<{ name: string }>(this.carried).map((c) => c.name)])].sort((a, b) => a.localeCompare(b)); },
  /** The picker's list changed from outside a scan. */
  changed() { listeners.forEach((f) => f()); },
  /** Called when a scan finds a different set of fonts. */
  onChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; },
  async load() {
    const found = await scanFaces();
    const families = [...new Set(found.map((f) => f.family))].sort((a, b) => a.localeCompare(b));
    if (!families.length) return false;
    const weights = weightsFrom(found);
    const changed = families.join('|') !== (this.families ?? []).join('|') || JSON.stringify(weights) !== JSON.stringify(this.weights);
    this.families = families;
    this.weights = weights;
    try { localStorage.setItem(KEY, JSON.stringify(families)); localStorage.setItem(WEIGHT_KEY, JSON.stringify(weights)); } catch { /* full */ }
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
  /** The outlines of a font that came inside a project (set by io/project-fonts). */
  carried: (_family: string, _weight: number, _italic: boolean): ArrayBuffer | null => null,
  async get(L: TextLike): Promise<opentype.Font | null> {
    const fam = this.family(L), key = `${fam}|${L.weight}|${!!L.italic}`;
    if (this.cache[key]) return this.cache[key];
    if (this.files[fam.toLowerCase()]) return this.files[fam.toLowerCase()];
    const carried = this.carried(fam, +(L.weight ?? 400), !!L.italic);
    if (carried) { try { return (this.cache[key] = opentype.parse(carried)); } catch (e) { console.warn('font parse failed', fam, e); } }
    const fams = GENERIC_UI.test(fam) ? ['Segoe UI', 'Arial', 'Helvetica', 'Roboto', 'Helvetica Neue', 'Noto Sans', 'DejaVu Sans'] : [fam];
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
