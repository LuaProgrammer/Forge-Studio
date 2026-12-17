// Rich text (SurfacePaint's text decals, ported): the text stays plain (`TextNode.text`) and letters with a style of
// their own are kept as character runs (`TextNode.runs`: color, bold, italic, underline). Everything else (font,
// size, the fill's paint, stroke) is the text object's own. A run's color replaces the fill for those letters.
import type { TextNode, TextRun } from '../model/types';
import { canvasTextSettings, casedText, runWidth, typeEpoch } from './typeset';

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

// ───────────── text boxes: wrapping ─────────────
let wrapCtx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
const wrapMeasurer = () => {
  if (wrapCtx === undefined) {
    wrapCtx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d')
      : typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  }
  return wrapCtx;
};
const wrapCache = new WeakMap<TextNode, { key: string; text: string }>();
/**
 * The text as it is laid out: for a text box (`boxWidth`), the spaces where a line wraps become line breaks. Only
 * spaces are swapped, one character for one, so character offsets (rich text runs) stay valid. A word longer than
 * the box keeps its own line.
 */
export function shownText(t: TextNode): string {
  const W = t.boxWidth;
  if (!(W && W > 0) || t.onPath || t.inShape) return casedText(t);
  const key = JSON.stringify([t.text, t.runs, W, t.fontFamily, t.fontSize, t.fontWeight, t.fontStyle, t.letterSpacing, t.caps, t.ot, t.axes, t.kerning, t.wordSpacing, typeEpoch]);
  const hit = wrapCache.get(t);
  if (hit && hit.key === key) return hit.text;
  const ctx = wrapMeasurer(), cs = charStyles(t.text, t.runs), src = casedText(t);
  // Width of text[a, b), piece by piece (styles change the font), with the letter spacing after each letter.
  const width = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b;) {
      let j = i + 1;
      while (j < b && sameStyle(cs[j], cs[i])) j++;
      const piece = src.slice(i, j);
      if (ctx) { ctx.font = pieceFont(t, cs[i]); canvasTextSettings(ctx, t); w += runWidth(t, piece, ctx.font, () => ctx.measureText(piece).width); } else w += piece.length * t.fontSize * 0.55;
      w += piece.length * t.letterSpacing;
      i = j;
    }
    return w - (b > a ? t.letterSpacing : 0);
  };
  const out = src.split('');
  let lineStart = 0, lastSpace = -1;
  for (let i = 0; i <= src.length; i++) {
    const ch = src[i];
    if (i === src.length || ch === '\n') { lineStart = i + 1; lastSpace = -1; continue; }
    if (ch === ' ') { lastSpace = i; continue; }
    // At the end of each word: if it runs past the box, wrap at the space before it (if the line has one).
    const next = src[i + 1];
    if (next !== undefined && next !== ' ' && next !== '\n') continue;
    if (lastSpace >= lineStart && width(lineStart, i + 1) > W) {
      out[lastSpace] = '\n';
      lineStart = lastSpace + 1; lastSpace = -1;
    }
  }
  const text = out.join('');
  wrapCache.set(t, { key, text });
  return text;
}

/** The text's lines, each cut into pieces of one style. */
export function styledLines(t: TextNode): TextPiece[][] {
  const text = shownText(t);
  const cs = charStyles(t.text, t.runs), out: TextPiece[][] = [[]];
  let cur: TextPiece | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\n') { out.push([]); cur = null; continue; }
    if (cur && sameStyle(cur.cs, cs[i])) cur.text += ch;
    else { cur = { text: ch, cs: cs[i] }; out[out.length - 1].push(cur); }
  }
  return out;
}

/** The weight a letter is drawn with in a text of weight `base`: bold makes light or regular text 700, not-bold makes bold text regular. */
export function letterWeight(base: number, cs: CharStyle): number {
  if (cs.bold === undefined) return base;
  if (cs.bold) return base >= 600 ? base : 700;
  return base >= 600 ? 400 : base;
}
export const pieceWeight = (t: TextNode, cs: CharStyle) => letterWeight(t.fontWeight, cs);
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
