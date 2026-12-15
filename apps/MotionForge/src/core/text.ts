// A text layer's letters: the runs that style some of them (VectorForge's rich text: color, bold, italic, underline),
// the kerning between pairs of letters, and keeping both on the same letters when the text is edited.
import { charStyles, remapRuns, runsOrNone, type CharStyle } from '../vforge/core/geometry/richtext';
import type { TextRun } from '../vforge/core/model/types';

export type { CharStyle, TextRun };
/** Extra space before the character at an offset, in thousandths of the font size (Illustrator's kerning unit). */
export type Kerns = Record<string, number>;
/** One press of Alt+← / Alt+→. */
export const KERN_STEP = 20;

export const isStyled = (L: any) => !!(L.runs?.length || (L.kerns && Object.keys(L.kerns).length));

/** The weight a letter is drawn with: bold makes light or regular text 700, not-bold makes bold text regular. */
export function letterWeight(base: number, cs: CharStyle) {
  if (cs.bold === undefined) return base;
  if (cs.bold) return base >= 600 ? base : 700;
  return base >= 600 ? 400 : base;
}

/** Kerning kept on the same pairs of letters after an edit: pairs inside what changed are dropped. */
export function remapKerns(oldText: string, newText: string, kerns?: Kerns): Kerns | undefined {
  if (!kerns || oldText === newText) return kerns;
  const max = Math.min(oldText.length, newText.length);
  let a = 0;
  while (a < max && oldText[a] === newText[a]) a++;
  let b = 0;
  while (b < max - a && oldText[oldText.length - 1 - b] === newText[newText.length - 1 - b]) b++;
  const out: Kerns = {};
  for (const key in kerns) {
    const i = +key;
    if (i < a) out[i] = kerns[key];
    else if (i > oldText.length - b) out[i + newText.length - oldText.length] = kerns[key];
  }
  return Object.keys(out).length ? out : undefined;
}

function put(L: any, key: 'runs' | 'kerns', v: unknown) { if (v) L[key] = v; else delete L[key]; }

/** New words for a text layer. `runs`: the styles as the editor has them; without it they follow the edit. */
export function setLayerText(L: any, text: string, runs?: TextRun[] | null) {
  const old = String(L.text ?? '');
  put(L, 'kerns', remapKerns(old, text, L.kerns));
  put(L, 'runs', runs !== undefined ? runs : remapRuns(old, text, L.runs));
  L.text = text;
}
export const setRuns = (L: any, runs: TextRun[] | undefined) => put(L, 'runs', runs);

/** Widen or tighten the gap before each of these characters. */
export function addKern(L: any, offsets: number[], by: number) {
  const out: Kerns = { ...(L.kerns ?? {}) };
  for (const i of offsets) {
    if (i <= 0 || i >= String(L.text ?? '').length) continue;
    const v = (out[i] ?? 0) + by;
    if (v) out[i] = v; else delete out[i];
  }
  put(L, 'kerns', Object.keys(out).length ? out : undefined);
}

/** The font faces a composition's texts are drawn with: each family with the weights and slants used. */
export function fontUses(layers: any[], family: (L: any) => string) {
  const out = new Map<string, { family: string; weight: number; italic: boolean }>();
  const add = (f: string, weight: number, italic: boolean) => out.set(`${f}|${weight}|${italic}`, { family: f, weight, italic });
  for (const L of layers) {
    if (L.type !== 'text') continue;
    const f = family(L), base = L.weight || 700, italic = !!L.italic;
    add(f, base, italic);
    for (const r of (L.runs ?? []) as TextRun[]) add(f, letterWeight(base, r), r.italic ?? italic);
  }
  return [...out.values()];
}

/** Set one style on the whole text: the letters' own values of it go. */
export function styleWhole(L: any, k: 'color' | 'bold' | 'italic' | 'under', on?: boolean) {
  const cs = charStyles(String(L.text ?? ''), L.runs);
  for (const c of cs) { delete c[k]; if (k === 'under' && on) c.under = true; }
  put(L, 'runs', runsOrNone(cs));
  if (k === 'bold') L.weight = on ? Math.max(700, L.weight || 700) : 400;
  if (k === 'italic') L.italic = !!on;
}
/** Is a style on for the whole text? */
export function wholeHas(L: any, k: 'bold' | 'italic' | 'under') {
  const text = String(L.text ?? ''), cs = charStyles(text, L.runs);
  const own = k === 'bold' ? (L.weight || 700) >= 600 : k === 'italic' ? !!L.italic : false;
  return text.length ? cs.every((c) => c[k] ?? own) : own;
}
