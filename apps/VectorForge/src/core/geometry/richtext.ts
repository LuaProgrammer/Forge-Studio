// Rich text (SurfacePaint's text decals, ported): the text stays plain (`TextNode.text`) and letters with a style of
// their own are kept as character runs (`TextNode.runs`: color, bold, italic, underline). Everything else (font,
// size, the fill's paint, stroke) is the text object's own. A run's color replaces the fill for those letters.
import type { TextNode, TextRun } from '../model/types';

export type CharStyle = Omit<TextRun, 's' | 'e'>;
const KEYS: (keyof CharStyle)[] = ['color', 'bold', 'italic', 'under'];

/** One style per character (empty objects where the text's own style applies). */
export function charStyles(text: string, runs: TextRun[] | undefined): CharStyle[] {
  const cs: CharStyle[] = Array.from({ length: text.length }, () => ({}));
  for (const r of runs ?? []) {
    const a = Math.max(0, r.s), b = Math.min(text.length, r.e);
    for (let i = a; i < b; i++) for (const k of KEYS) if (r[k] !== undefined) (cs[i] as Record<string, unknown>)[k] = r[k];
  }
  return cs;
}

export const sameStyle = (a: CharStyle, b: CharStyle) => KEYS.every((k) => a[k] === b[k]);
const empty = (c: CharStyle) => KEYS.every((k) => c[k] === undefined);

/** Per-character styles back into runs (adjacent equal styles merged, unstyled letters left out). */
export function toRuns(cs: CharStyle[]): TextRun[] {
  const out: TextRun[] = [];
  let i = 0;
  while (i < cs.length) {
    let j = i + 1;
    while (j < cs.length && sameStyle(cs[j], cs[i])) j++;
    if (!empty(cs[i])) { const r: TextRun = { s: i, e: j }; for (const k of KEYS) if (cs[i][k] !== undefined) (r as unknown as Record<string, unknown>)[k] = cs[i][k]; out.push(r); }
    i = j;
  }
  return out;
}

/** Runs for the node, or undefined when none are left (keeps documents tidy). */
export const runsOrNone = (cs: CharStyle[]) => { const r = toRuns(cs); return r.length ? r : undefined; };

export const hasRuns = (t: TextNode) => !!t.runs?.length;

/** A piece of one line that shares one style. */
export interface TextPiece { text: string; cs: CharStyle }

/** The text's lines, each cut into pieces of one style. */
export function styledLines(t: TextNode): TextPiece[][] {
  const cs = charStyles(t.text, t.runs), out: TextPiece[][] = [[]];
  let cur: TextPiece | null = null;
  for (let i = 0; i < t.text.length; i++) {
    const ch = t.text[i];
    if (ch === '\n') { out.push([]); cur = null; continue; }
    if (cur && sameStyle(cur.cs, cs[i])) cur.text += ch;
    else { cur = { text: ch, cs: cs[i] }; out[out.length - 1].push(cur); }
  }
  return out;
}

/** The weight a piece is drawn with: bold makes a light or regular text 700, not-bold makes a bold text regular. */
export function pieceWeight(t: TextNode, cs: CharStyle): number {
  if (cs.bold === undefined) return t.fontWeight;
  if (cs.bold) return t.fontWeight >= 600 ? t.fontWeight : 700;
  return t.fontWeight >= 600 ? 400 : t.fontWeight;
}
export const pieceItalic = (t: TextNode, cs: CharStyle) => cs.italic ?? t.fontStyle === 'italic';
/** The CSS / canvas font of a piece. */
export const pieceFont = (t: TextNode, cs: CharStyle) => `${pieceItalic(t, cs) ? 'italic' : 'normal'} ${pieceWeight(t, cs)} ${t.fontSize}px ${t.fontFamily}`;

/**
 * Keep the runs on the same letters after the text was edited outside the rich editor (Find & Replace, the old plain
 * box): the common start and end keep their styles, the changed middle takes the style of the letter before it.
 */
export function remapRuns(oldText: string, newText: string, runs: TextRun[] | undefined): TextRun[] | undefined {
  if (!runs?.length || oldText === newText) return runs;
  const cs = charStyles(oldText, runs);
  let a = 0;
  while (a < oldText.length && a < newText.length && oldText[a] === newText[a]) a++;
  let b = 0;
  while (b < oldText.length - a && b < newText.length - a && oldText[oldText.length - 1 - b] === newText[newText.length - 1 - b]) b++;
  const mid = newText.length - a - b, fill = a > 0 ? cs[a - 1] : (cs[a] ?? {});
  return runsOrNone([...cs.slice(0, a), ...Array.from({ length: mid }, () => ({ ...fill })), ...cs.slice(oldText.length - b)]);
}
