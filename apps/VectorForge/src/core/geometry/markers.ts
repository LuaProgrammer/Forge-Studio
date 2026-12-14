// Inkscape's markers: shapes at the start, middle nodes and end of a stroke (arrowheads and the like), sized by the
// stroke width × the marker scale. Shapes are in stroke-width units with +x pointing along the path; the end marker
// points forward, the start marker backward (SVG's auto-start-reverse). Besides the presets here, any objects can be
// made into a marker (Object › Objects to Marker); those are kept in the document.
import type { PathData } from '../model/types';

export type MarkerPreset = 'arrow' | 'triangle' | 'concave' | 'rounded' | 'dart' | 'wide' | 'half' | 'open' | 'tail' | 'distance' | 'bar' | 'circle' | 'ring' | 'semicircle' | 'cup' | 'square' | 'openSquare' | 'diamond' | 'openDiamond' | 'stop' | 'cross';
export type MarkerKind = MarkerPreset | `custom:${string}`;
/** One filled piece of a marker; `color` null: the stroke's color. */
export interface MarkerPart { d: string; color: string | null; alpha?: number; evenOdd?: boolean }
/** A marker made from objects. `own`: it keeps the objects' colors instead of following the stroke's. */
export interface CustomMarker { name: string; parts: MarkerPart[]; own?: boolean }

const PRESETS: [MarkerPreset, string, string][] = [
  ['arrow', 'Arrow', 'M1 0L-3 2.4L-2 0L-3 -2.4Z'],
  ['triangle', 'Triangle arrow', 'M1.2 0L-2.6 2.2L-2.6 -2.2Z'],
  ['concave', 'Concave arrow', 'M2.2 0L-3 2.8Q-1 0 -3 -2.8Z'],
  ['rounded', 'Rounded arrow', 'M1.4 0C1.4 0.4 -1.8 2.4 -2.4 2.4C-3 2.4 -3 1.9 -3 0C-3 -1.9 -3 -2.4 -2.4 -2.4C-1.8 -2.4 1.4 -0.4 1.4 0Z'],
  ['dart', 'Dart', 'M3.2 0L-3 1.6L-1.8 0L-3 -1.6Z'],
  ['wide', 'Wide arrow', 'M1.2 0L-2 3.2L-2.8 2.4L-0.4 0L-2.8 -2.4L-2 -3.2Z'],
  ['half', 'Half arrow', 'M1.2 0L-3 -2.8L-1.9 0Z'],
  ['open', 'Open triangle', 'M1.8 0L-2.8 2.8L-2.8 -2.8ZM0.1 0L-1.9 -1.2L-1.9 1.2Z'],
  ['tail', 'Arrow tail', 'M-1 0L-2.6 2.4L-1.4 2.4L0.2 0L-1.4 -2.4L-2.6 -2.4ZM0.8 0L-0.8 2.4L0.4 2.4L2 0L0.4 -2.4L-0.8 -2.4Z'],
  ['distance', 'Dimension end', 'M0 0L-3.2 1.5L-3.2 -1.5ZM0 -2.8L0.8 -2.8L0.8 2.8L0 2.8Z'],
  ['bar', 'Bar', 'M0.6 2.6L-0.6 2.6L-0.6 -2.6L0.6 -2.6Z'],
  ['circle', 'Dot', 'M1.6 0A1.6 1.6 0 1 1 -1.6 0A1.6 1.6 0 1 1 1.6 0Z'],
  ['ring', 'Ring', 'M2 0A2 2 0 1 1 -2 0A2 2 0 1 1 2 0ZM1 0A1 1 0 1 1 -1 0A1 1 0 1 1 1 0Z'],
  ['semicircle', 'Half dot', 'M0 -2A2 2 0 0 1 0 2Z'],
  ['cup', 'Socket', 'M1.8 -2.4C-1.4 -2.4 -1.4 2.4 1.8 2.4L1.8 1.4C-0.1 1.4 -0.1 -1.4 1.8 -1.4Z'],
  ['square', 'Square', 'M1.5 1.5L-1.5 1.5L-1.5 -1.5L1.5 -1.5Z'],
  ['openSquare', 'Open square', 'M1.9 1.9L-1.9 1.9L-1.9 -1.9L1.9 -1.9ZM1 1L1 -1L-1 -1L-1 1Z'],
  ['diamond', 'Diamond', 'M2 0L0 2L-2 0L0 -2Z'],
  ['openDiamond', 'Open diamond', 'M2.5 0L0 2.5L-2.5 0L0 -2.5ZM1.3 0L0 -1.3L-1.3 0L0 1.3Z'],
  ['stop', 'Stop', 'M2 0.83L0.83 2L-0.83 2L-2 0.83L-2 -0.83L-0.83 -2L0.83 -2L2 -0.83Z'],
  ['cross', 'Cross', 'M-1.8 -1.2L-1.2 -1.8L0 -0.6L1.2 -1.8L1.8 -1.2L0.6 0L1.8 1.2L1.2 1.8L0 0.6L-1.2 1.8L-1.8 1.2L-0.6 0Z'],
];
export const MARKERS: [MarkerPreset, string][] = PRESETS.map(([k, name]) => [k, name]);

/** Custom markers by id (`custom:<id>`): filled from each opened or imported document and from Objects to Marker. */
export const CUSTOM_MARKERS = new Map<string, CustomMarker>();
export function registerMarker(id: string, m: CustomMarker) { CUSTOM_MARKERS.set(id, m); }

const customOf = (k: MarkerKind) => (k.startsWith('custom:') ? CUSTOM_MARKERS.get(k.slice(7)) : undefined);

export const markerName = (k: MarkerKind) => (k.startsWith('custom:') ? customOf(k)?.name ?? 'Custom (missing)' : PRESETS.find((p) => p[0] === k)?.[1] ?? k);

/** What a marker paints (nothing for a custom one this session doesn't know). */
export function markerParts(k: MarkerKind): MarkerPart[] {
  if (k.startsWith('custom:')) {
    const m = customOf(k);
    return m ? m.parts.map((p) => (m.own ? p : { ...p, color: null, alpha: undefined })) : [];
  }
  const p = PRESETS.find((x) => x[0] === k);
  return p ? [{ d: p[2], color: null, evenOdd: true }] : [];
}

/** A document that uses a custom marker keeps a copy of it, so the file opens the same elsewhere. */
export function keepMarkerInDoc(store: { doc: { customMarkers?: Record<string, CustomMarker> } }, k: MarkerKind | undefined) {
  if (!k?.startsWith('custom:')) return;
  const id = k.slice(7), m = CUSTOM_MARKERS.get(id);
  if (!m || store.doc.customMarkers?.[id]) return;
  store.doc.customMarkers = { ...(store.doc.customMarkers ?? {}), [id]: m };
}

/** How far a marker reaches from its node, in stroke widths (for export padding and visual bounds). */
export const MARKER_REACH = 4;

export interface MarkerSpot { x: number; y: number; a: number; at: 'start' | 'mid' | 'end' }

/** One marker's own placement: turned by `rotate` (°), moved `along` the line (outward at the ends) and `across` it. */
export interface MarkerSlotAdjust { rotate?: number; along?: number; across?: number }
export type MarkerAdjust = Partial<Record<'start' | 'mid' | 'end', MarkerSlotAdjust>>;
/** Where a marker goes: its spot, sized k (stroke width × marker size), with its own turn and offset. */
export function markerMatrix(sp: MarkerSpot, k: number, adj?: MarkerSlotAdjust): [number, number, number, number, number, number] {
  const a = sp.a + ((adj?.rotate ?? 0) * Math.PI) / 180, c = Math.cos(a) * k, s = Math.sin(a) * k;
  const ca = Math.cos(sp.a), sa = Math.sin(sp.a), ox = adj?.along ?? 0, oy = adj?.across ?? 0;
  return [c, s, -s, c, sp.x + ca * ox - sa * oy, sp.y + sa * ox + ca * oy];
}
/** How far the markers' offsets move them off their nodes (px), for bounds. */
export const markerShift = (adj?: MarkerAdjust) => Math.max(0, ...Object.values(adj ?? {}).map((v) => Math.hypot(v?.along ?? 0, v?.across ?? 0)));

/** Where markers go on a path, with the direction (radians) at each spot. */
export function markerSpots(d: PathData): MarkerSpot[] {
  const out: MarkerSpot[] = [];
  const dir = (ax: number, ay: number, ...pts: [number, number][]) => { for (const [x, y] of pts) if (Math.hypot(x - ax, y - ay) > 1e-6) return Math.atan2(y - ay, x - ax); return 0; };
  for (const sp of d) {
    const ns = sp.nodes, n = ns.length;
    if (n < 2) continue;
    const outDir = (i: number) => { const a = ns[i], b = ns[(i + 1) % n]; return dir(a.x, a.y, [a.ox, a.oy], [b.ix, b.iy], [b.x, b.y]); };
    const inDir = (i: number) => { const a = ns[(i - 1 + n) % n], b = ns[i]; return dir(b.x, b.y, [b.ix, b.iy], [a.ox, a.oy], [a.x, a.y]) + Math.PI; };
    out.push({ x: ns[0].x, y: ns[0].y, a: outDir(0) + Math.PI, at: 'start' });
    const last = sp.closed ? 0 : n - 1;
    for (let i = 1; i < (sp.closed ? n : n - 1); i++) {
      const a1 = inDir(i), a2 = outDir(i);
      out.push({ x: ns[i].x, y: ns[i].y, a: Math.atan2(Math.sin(a1) + Math.sin(a2), Math.cos(a1) + Math.cos(a2)), at: 'mid' });
    }
    out.push({ x: ns[last].x, y: ns[last].y, a: inDir(last), at: 'end' });
  }
  return out;
}
