import { cx, mkCanvas } from '@forge/motion/core/util';

/** How far the alphabetic baseline sits below the canvas 'middle' line for a font. */
export function baselineDrop(font: string, size: number) {
  const c = cx(mkCanvas(4, 4));
  if (!c) return size * 0.3;
  c.font = font;
  c.textBaseline = 'alphabetic';
  const a = c.measureText('x').actualBoundingBoxAscent;
  c.textBaseline = 'middle';
  const m = c.measureText('x').actualBoundingBoxAscent;
  const d = a - m;
  return Number.isFinite(d) && d > 0 ? d : size * 0.3;
}
