// Stroke order (SVG paint-order, Inkscape's Stroke style › Order): which of the fill, the stroke and the markers is
// painted first. The values are SVG's own, in their shortest form.
export type PaintOrder = 'normal' | 'stroke' | 'markers' | 'fill markers' | 'stroke markers' | 'markers stroke';
export type PaintPart = 'fill' | 'stroke' | 'markers';

/** Every order with its parts bottom to top and its name, in Inkscape's button order. */
export const PAINT_ORDERS: [PaintOrder, [PaintPart, PaintPart, PaintPart], string][] = [
  ['normal', ['fill', 'stroke', 'markers'], 'Fill, stroke, markers'],
  ['stroke', ['stroke', 'fill', 'markers'], 'Stroke, fill, markers'],
  ['fill markers', ['fill', 'markers', 'stroke'], 'Fill, markers, stroke'],
  ['markers', ['markers', 'fill', 'stroke'], 'Markers, fill, stroke'],
  ['stroke markers', ['stroke', 'markers', 'fill'], 'Stroke, markers, fill'],
  ['markers stroke', ['markers', 'stroke', 'fill'], 'Markers, stroke, fill'],
];

/** The parts, bottom to top. */
export const orderParts = (po?: PaintOrder) => (PAINT_ORDERS.find((o) => o[0] === po) ?? PAINT_ORDERS[0])[1];
export const strokeUnder = (po?: PaintOrder) => { const p = orderParts(po); return p.indexOf('stroke') < p.indexOf('fill'); };

const fromParts = (p: PaintPart[]): PaintOrder | undefined => {
  const v = PAINT_ORDERS.find((o) => o[1].join() === p.join())![0];
  return v === 'normal' ? undefined : v;
};
/** The order with the stroke under (or over) the fill, the markers staying where they are. */
export function withStrokeUnder(po: PaintOrder | undefined, under: boolean): PaintOrder | undefined {
  if (strokeUnder(po) === under) return po === 'normal' ? undefined : po;
  return fromParts(orderParts(po).map((x) => (x === 'fill' ? 'stroke' : x === 'stroke' ? 'fill' : x)));
}
/** SVG's paint-order value: the parts named come first, the rest follow in the usual order. */
export function parsePaintOrder(s: string | undefined): PaintOrder | undefined {
  const named = [...new Set((s ?? '').trim().split(/\s+/).filter((x): x is PaintPart => x === 'fill' || x === 'stroke' || x === 'markers'))];
  return fromParts([...named, ...(['fill', 'stroke', 'markers'] as const).filter((x) => !named.includes(x))]);
}
