// The gradients a document uses (Inkscape's gradient selector lists every gradient of the document): found in the
// fills and strokes of its objects (and the extra ones over them) and in its color swatches, each listed once.
import type { Paint, VDocument } from '@forge/drawing/model/types';
import { kindOf } from '@forge/drawing/paint/gradx';
import { DEFAULT_FIT_BOX, refitPaint, type FitBox } from '@forge/drawing/paint/refit';

export interface DocGradient {
  /** Same for gradients that look alike (same type, kind and colors), wherever they sit. */
  key: string;
  paint: Paint;
  /** The box its points are laid in (the object's own), so it can be moved onto another object. */
  box: FitBox;
  /** How many fills and strokes use it. */
  uses: number;
  /** Where it was first found: a swatch's or an object's name. */
  from: string;
}

const isGrad = (p: Paint | undefined): p is Extract<Paint, { type: 'linear' | 'radial' | 'mesh' }> => !!p && (p.type === 'linear' || p.type === 'radial' || p.type === 'mesh');

/** What makes two gradients "the same one": their colors and kind, not where they sit. */
export function gradientKey(p: Paint): string {
  if (p.type === 'mesh') return `mesh|${JSON.stringify([p.rows, p.cols, p.colors, p.alphas])}`;
  if (p.type === 'linear') {
    const own = p.pts ? p.pts.map((q) => [q.color, q.alpha]) : p.stops.map((s) => [s.offset, s.color, s.alpha]);
    return `linear|${kindOf(p) ?? 'linear'}|${p.smooth || ''}|${JSON.stringify(own)}|${p.layers ? JSON.stringify(p.layers.map((L) => [L.stops, L.smooth])) : ''}`;
  }
  if (p.type === 'radial') return `radial|${p.smooth || ''}|${JSON.stringify(p.stops.map((s) => [s.offset, s.color, s.alpha]))}`;
  return '';
}

/** Every gradient of the document, the ones in use most often first. `box(id)` gives an object's own bounds. */
export function documentGradients(doc: VDocument, box: (id: string) => FitBox | null): DocGradient[] {
  const found = new Map<string, DocGradient>();
  const add = (p: Paint | undefined, b: FitBox, from: string) => {
    if (!isGrad(p)) return;
    const key = gradientKey(p), hit = found.get(key);
    if (hit) hit.uses++;
    else found.set(key, { key, paint: p, box: b, uses: 1, from });
  };
  for (const w of doc.swatches ?? []) add(w.paint, DEFAULT_FIT_BOX, w.name);
  for (const n of Object.values(doc.nodes)) {
    if (!n.style || n.type === 'layer') continue;
    const b = box(n.id) ?? DEFAULT_FIT_BOX, st = n.style;
    add(st.fill, b, n.name); add(st.stroke, b, n.name);
    st.fills?.forEach((x) => add(x.paint, b, n.name));
    st.strokes?.forEach((x) => add(x.paint, b, n.name));
  }
  return [...found.values()].sort((a, b) => b.uses - a.uses);
}

/** A document gradient laid onto another box (mesh points are relative already). */
export const gradientInBox = (g: DocGradient, to: FitBox): Paint => JSON.parse(JSON.stringify(refitPaint(g.paint, g.box, to)));
