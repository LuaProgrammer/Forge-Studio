// Which paint the gradient tool (and its control bar) edits: the fill or the stroke, and which row of it in
// Appearance (−1: the main one at the bottom; 0, 1…: the extra fills / strokes stacked over it). An index the
// object doesn't have falls back to the main paint.
import type { Paint, Style, StrokePaint } from '@forge/drawing/model/types';

export type PaintWhich = 'fill' | 'stroke';

const extras = (st: Style, which: PaintWhich): StrokePaint[] => (which === 'fill' ? st.fills : st.strokes) ?? [];

/** Does this style have the extra paint `index`? (−1, the main one, always.) */
export const hasSlot = (st: Style, which: PaintWhich, index: number) => index < 0 || !!extras(st, which)[index];

/** The paint in a slot. */
export function slotPaint(st: Style, which: PaintWhich, index: number): Paint {
  const x = index >= 0 ? extras(st, which)[index] : undefined;
  return x ? x.paint : st[which];
}

/** The style patch that puts `p` in a slot. */
export function slotPatch(st: Style, which: PaintWhich, index: number, p: Paint): Partial<Style> {
  const list = extras(st, which);
  if (index < 0 || !list[index]) return { [which]: p } as Partial<Style>;
  const key = which === 'fill' ? 'fills' : 'strokes';
  return { [key]: list.map((x, i) => (i === index ? { ...x, paint: p } : x)) } as Partial<Style>;
}

/** What a slot is called (Appearance's row names: Fill, Fill 2, Fill 3…). */
export const slotName = (which: PaintWhich, index: number) => `${which === 'fill' ? 'Fill' : 'Stroke'}${index >= 0 ? ` ${index + 2}` : ''}`;
