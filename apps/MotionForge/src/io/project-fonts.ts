// Fonts saved inside a project, so it looks the same on a computer that doesn't have them. Saving a .mfproj adds the
// font files its texts use (not the fonts every computer has); opening one installs, for this window only, the ones
// that aren't installed here, and keeps carrying them when it is saved again.
import { primaryFamily } from '@forge/motion/core/css-font';
import { fontUses } from '@forge/motion/core/text';
import { Prefs } from '../state/prefs';
import { toast } from '../ui/components/toast';
import { isSlanted, styleScore, styleWeight, tableAt } from './font-files';
import { FontList, FontSource, GENERIC_UI, PRESET_FONTS, scanFaces } from './fonts';
import { native } from '@forge/desktop';

export interface ProjectFont { family: string; style: string; data: string }
/** All the fonts of one project together may take this much of it (in MotionForge.exe, as much as they need). */
export const FONT_LIMIT = native() ? Infinity : 8 * 1024 * 1024;

/** Read from this computer, for saving into files. */
const local = new Map<string, ProjectFont>();
/** Came inside a file; `installed`: this computer has the font anyway. */
const carried = new Map<string, ProjectFont & { installed: boolean }>();

const keyOf = (f: { family: string; style: string }) => `${f.family.toLowerCase()}|${f.style.toLowerCase()}`;
const size = (f: ProjectFont) => Math.floor(f.data.length * 0.75);
const wanted = (layers: any[]) => fontUses(layers, (L) => primaryFamily(L.font)).filter((u) => !GENERIC_UI.test(u.family) && !PRESET_FONTS.includes(u.family));

function toBase64(buf: ArrayBuffer) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(data: string): ArrayBuffer {
  const s = atob(data), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}
const isVariable = (buf: ArrayBuffer) => buf.byteLength > 12 && tableAt(new DataView(buf), 'fvar') != null;

/** The face of a family closest to a weight and slant, among some fonts. */
function closest<T extends ProjectFont>(fonts: Iterable<T>, family: string, weight: number, italic: boolean): T | null {
  const same = [...fonts].filter((f) => f.family.toLowerCase() === family.toLowerCase());
  return same.sort((a, b) => styleScore(a.style, weight, italic) - styleScore(b.style, weight, italic))[0] ?? null;
}
FontSource.carried = (family, weight, italic) => { const f = closest(carried.values(), family, weight, italic); return f && !f.installed ? fromBase64(f.data) : null; };

/** Whether the computer itself has a family: text in it measures unlike both fallbacks. */
function installed(family: string): boolean {
  const ctx = document.createElement('canvas').getContext('2d')!, probe = 'mmmmmmmmmmlliWQ@#0123456789';
  const width = (font: string) => { ctx.font = `72px ${font}`; return ctx.measureText(probe).width; };
  return ['monospace', 'serif'].some((base) => width(`"${family.replace(/["\\]/g, '')}", ${base}`) !== width(base));
}

/** Read the font files these layers need from this computer, ready to go into a saved file. */
export async function gatherFonts(layers: any[]) {
  if (!Prefs.embedFonts || !wanted(layers).length || !FontList.supported()) return;
  try {
    // A browser asks before it hands out fonts: don't ask in the middle of saving.
    if (!native() && (await navigator.permissions?.query({ name: 'local-fonts' as PermissionName }))?.state !== 'granted') return;
    const faces = await scanFaces(), skipped = new Set<string>();
    for (const use of wanted(layers)) {
      const face = faces.filter((f) => f.family.toLowerCase() === use.family.toLowerCase())
        .sort((a, b) => styleScore(a.style, use.weight, use.italic) - styleScore(b.style, use.weight, use.italic))[0];
      if (!face || local.has(keyOf(face))) continue;
      try { local.set(keyOf(face), { family: face.family, style: face.style, data: toBase64(await face.load()) }); }
      catch (e) { console.warn('font not readable', face.family, face.style, e); skipped.add(face.family); }
    }
    if (skipped.size) toast(`Not saved inside the project (the font file can’t be read): ${[...skipped].join(', ')}`, 4000);
  } catch (e) { console.warn('fonts not gathered', e); }
}

/**
 * The fonts to write with these layers. `all`: a file that may go to another computer. Otherwise (the app's own
 * copies) only those this computer couldn't find again.
 */
export function packFonts(layers: any[], all: boolean): ProjectFont[] {
  const out = new Map<string, ProjectFont>();
  const tooBig = new Set<string>();
  let total = 0;
  const add = (f: ProjectFont) => {
    const k = keyOf(f);
    if (out.has(k)) return;
    if (total + size(f) > FONT_LIMIT) { tooBig.add(f.family); return; }
    total += size(f); out.set(k, { family: f.family, style: f.style, data: f.data });
  };
  for (const use of wanted(layers)) {
    const came = closest(carried.values(), use.family, use.weight, use.italic);
    if (came && !came.installed) add(came);
    else if (all) {
      const mine = Prefs.embedFonts ? closest(local.values(), use.family, use.weight, use.italic) : null;
      const f = mine ?? came;
      if (f) add(f);
    }
  }
  if (all && tooBig.size) toast(`Too large to save inside the project: ${[...tooBig].join(', ')}`, 4000);
  return [...out.values()];
}

/** Take in the fonts of an opened project, before it is drawn. */
export async function loadFonts(fonts: ProjectFont[] | undefined) {
  let added = false;
  for (const f of fonts ?? []) {
    if (!f?.family || !f.data || carried.has(keyOf(f))) continue;
    // Decided per family, before any of its faces is added: an added face would make it look installed.
    const sibling = [...carried.values()].find((x) => x.family.toLowerCase() === f.family.toLowerCase());
    const have = sibling ? sibling.installed : installed(f.family);
    carried.set(keyOf(f), { family: f.family, style: f.style, data: f.data, installed: have });
    if (have) continue;
    try {
      const buf = fromBase64(f.data), variable = isVariable(buf), weight = styleWeight(f.style) ?? 400;
      const face = new FontFace(f.family, buf, { weight: variable ? '100 900' : String(weight), style: isSlanted(f.style) ? 'italic' : 'normal' });
      await face.load();
      document.fonts.add(face);
      const key = f.family.toLowerCase(), was = FontList.carried[key];
      const weights = variable || was?.weights === 0 ? 0 : [...new Set([...(was?.weights || []), weight])].sort((a, b) => a - b);
      FontList.carried[key] = { name: f.family, weights };
      added = true;
    } catch (e) { console.warn('embedded font failed to load', f.family, f.style, e); toast(`The font “${f.family}” inside the project could not be loaded`, 3000); }
  }
  if (added) FontList.changed();
}
