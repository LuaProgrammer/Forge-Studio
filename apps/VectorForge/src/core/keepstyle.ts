// Keep last used (the Fill & Stroke widget's lock): which properties of the style last given to objects new objects
// start with. Chosen in Preferences › Editing; fill, stroke and stroke width are on by default.
import type { Style } from '@forge/drawing/model/types';

export interface KeepProp { id: string; label: string; keys: (keyof Style)[] }
export const KEEP_PROPS: KeepProp[] = [
  { id: 'fill', label: 'Fill', keys: ['fill'] },
  { id: 'stroke', label: 'Stroke', keys: ['stroke'] },
  { id: 'strokeWidth', label: 'Stroke width', keys: ['strokeWidth'] },
  { id: 'caps', label: 'Caps, corners and miter limit', keys: ['lineCap', 'lineJoin', 'miterLimit'] },
  { id: 'dash', label: 'Dashes', keys: ['dash'] },
  { id: 'align', label: 'Stroke alignment', keys: ['strokeAlign'] },
  { id: 'order', label: 'Stroke order', keys: ['paintOrder'] },
  { id: 'markers', label: 'Markers', keys: ['markerStart', 'markerMid', 'markerEnd', 'markerScale', 'markerAdjust'] },
  { id: 'profile', label: 'Variable width', keys: ['widthProfile'] },
  { id: 'extra', label: 'Extra fills and strokes, paint effects', keys: ['fills', 'strokes', 'fillFx', 'strokeFx'] },
  { id: 'fillRule', label: 'Fill rule', keys: ['fillRule'] },
  { id: 'opacity', label: 'Opacity', keys: ['opacity'] },
  { id: 'blend', label: 'Blend mode', keys: ['blendMode'] },
  { id: 'blur', label: 'Blur', keys: ['blur', 'blurY'] },
];
export const KEEP_DEFAULT = ['fill', 'stroke', 'strokeWidth'];

/** The style keys the chosen properties cover. */
export const keptKeys = (ids: readonly string[]): (keyof Style)[] => KEEP_PROPS.filter((p) => ids.includes(p.id)).flatMap((p) => p.keys);

/** "fill, stroke and stroke width" (for titles and the status bar). */
export function keepSummary(ids: readonly string[]): string {
  const names = KEEP_PROPS.filter((p) => ids.includes(p.id)).map((p) => p.label.toLowerCase());
  if (!names.length) return 'nothing';
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
