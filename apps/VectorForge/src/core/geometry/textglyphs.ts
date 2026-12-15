// Where a text object's letters go: one list of runs shared by everything that paints or traces text (the renderer,
// and `textOutlines` for effects, clips and exports), for straight, rich and on-a-path text alike.
import type { Mat, Rect } from '../math/matrix';
import type { Store } from '../model/store';
import type { TextNode } from '../model/types';
import { fontString, pieceWidth, textBaseline, textLayout } from './compute';
import { hasRuns, pieceFont, styledLines } from './richtext';
import { textPathBounds, textPathLayout } from './textpath';
import { shapeTextLayout } from './textshape';
import { runPath2D, shapeRun, wantsShaping, type Shaped } from './typeset';

export interface GlyphRun {
  /** The letters drawn in one call (empty: only an underline). */
  text: string;
  x: number; y: number;
  font: string;
  /** The letter's own placement in the text's space (text on a path). */
  m?: Mat;
  /** The run's own color (rich text): replaces the main fill. */
  color?: string;
  under?: { x: number; y: number; w: number; h: number };
  /** Shaped by HarfBuzz (OpenType features, variable axes): the letters' outlines, drawn instead of the text. */
  path?: Path2D | null;
  shaped?: { sh: Shaped; x: number; y: number };
}
export interface TextGlyphs {
  runs: GlyphRun[];
  align: CanvasTextAlign;
  letterSpacing: number;
  /** The letters' box in the text's own space. */
  box: Rect;
  /** Every run has its own matrix (text on a path). */
  placed: boolean;
  /** The text (its kerning, caps and word spacing settings for the canvas). */
  node?: TextNode;
}

/** `store` is only needed for text on a path (null: laid out straight). */
export function textGlyphs(store: Store | null, t: TextNode): TextGlyphs {
  const T = layoutGlyphs(store, t);
  T.node = t;
  if (wantsShaping(t)) shapeGlyphs(t, T);
  return T;
}

/** Shaped text: each run's letters as outlines, placed where the canvas would have drawn the run. */
const paths = new WeakMap<Shaped, Map<string, Path2D | null>>();
function shapeGlyphs(t: TextNode, T: TextGlyphs) {
  for (const r of T.runs) {
    if (!r.text) continue;
    const sh = shapeRun(t, r.text, r.font);
    if (!sh) continue;
    // The canvas aligns by the run's whole width (letter spacing included).
    const full = sh.width + t.letterSpacing * r.text.length;
    const x = T.align === 'center' ? r.x - full / 2 : T.align === 'right' ? r.x - full : r.x;
    let byPos = paths.get(sh);
    if (!byPos) { byPos = new Map(); paths.set(sh, byPos); }
    const k = `${x}|${r.y}`;
    if (!byPos.has(k)) byPos.set(k, runPath2D(sh, x, r.y));
    r.path = byPos.get(k)!;
    r.shaped = { sh, x, y: r.y };
  }
}

function layoutGlyphs(store: Store | null, t: TextNode): TextGlyphs {
  const underH = Math.max(0.5, t.fontSize * 0.06);
  const tp = store && t.onPath ? textPathLayout(store, t) : null;
  if (tp) {
    const plain = fontString(t);
    const runs = tp.glyphs.map((g): GlyphRun => {
      // Rich text: the letter's own weight / slant, its color, its underline (spaces too).
      const own = g.cs.bold !== undefined || g.cs.italic !== undefined;
      return {
        text: g.ch.trim() ? g.ch : '', x: 0, y: 0, m: g.m, font: own ? pieceFont(t, g.cs) : plain, color: g.cs.color,
        under: g.cs.under ? { x: 0, y: t.fontSize * 0.1, w: g.adv, h: underH } : undefined,
      };
    });
    const box = textPathBounds(tp, t.fontSize) ?? { x: 0, y: 0, w: 0, h: 0 };
    return { runs, align: 'left', letterSpacing: 0, box, placed: true };
  }
  const ts = store && t.inShape ? shapeTextLayout(store, t) : null;
  if (ts) {
    // Inside a shape: each span from its own left edge, piece by piece.
    const runs: GlyphRun[] = [], plain = fontString(t);
    for (const sp of ts.spans) {
      let x = sp.x;
      for (const p of sp.pieces) {
        const pw = pieceWidth(t, p);
        const own = p.cs.bold !== undefined || p.cs.italic !== undefined;
        runs.push({ text: p.text, x, y: sp.y, font: own ? pieceFont(t, p.cs) : plain, color: p.cs.color, under: p.cs.under ? { x, y: sp.y + t.fontSize * 0.1, w: pw - t.letterSpacing, h: underH } : undefined });
        x += pw;
      }
    }
    return { runs, align: 'left', letterSpacing: t.letterSpacing, box: ts.box, placed: false };
  }
  const L = textLayout(t), runs: GlyphRun[] = [];
  const ax = t.align === 'middle' ? L.width / 2 : t.align === 'end' ? L.width : 0;
  const box = { x: 0, y: 0, w: L.width, h: L.height };
  if (hasRuns(t)) {
    // Rich text: piece by piece from the line's left end.
    styledLines(t).forEach((pieces, i) => {
      const y = textBaseline(t, i), w = L.widths[i];
      let x = t.align === 'middle' ? ax - w / 2 : t.align === 'end' ? ax - w : 0;
      for (const p of pieces) {
        const pw = pieceWidth(t, p);
        runs.push({ text: p.text, x, y, font: pieceFont(t, p.cs), color: p.cs.color, under: p.cs.under ? { x, y: y + t.fontSize * 0.1, w: pw - t.letterSpacing, h: underH } : undefined });
        x += pw;
      }
    });
    return { runs, align: 'left', letterSpacing: t.letterSpacing, box, placed: false };
  }
  const font = fontString(t);
  L.lines.forEach((line, i) => runs.push({ text: line, x: ax, y: textBaseline(t, i), font }));
  return { runs, align: t.align === 'middle' ? 'center' : t.align === 'end' ? 'right' : 'left', letterSpacing: t.letterSpacing, box, placed: false };
}
