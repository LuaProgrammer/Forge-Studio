// Inkscape's markers: shapes at the start, middle nodes and end of a stroke (arrowheads and the like), filled with the
// stroke's color and sized by the stroke width × the marker scale. Shapes are in stroke-width units with +x pointing
// along the path; the end marker points forward, the start marker backward (SVG's auto-start-reverse).
import type { PathData } from '../model/types';

export type MarkerKind = 'arrow' | 'triangle' | 'circle' | 'square' | 'diamond' | 'bar';
export const MARKERS: [MarkerKind, string][] = [['arrow', 'Arrow'], ['triangle', 'Triangle'], ['circle', 'Dot'], ['square', 'Square'], ['diamond', 'Diamond'], ['bar', 'Bar']];

/** The marker's outline as SVG path data (stroke-width units, tip at the node for arrows). */
export function markerD(k: MarkerKind): string {
  switch (k) {
    case 'arrow': return 'M1 0L-3 2.4L-2 0L-3 -2.4Z';
    case 'triangle': return 'M1.2 0L-2.6 2.2L-2.6 -2.2Z';
    case 'circle': return 'M1.6 0A1.6 1.6 0 1 1 -1.6 0A1.6 1.6 0 1 1 1.6 0Z';
    case 'square': return 'M1.5 1.5L-1.5 1.5L-1.5 -1.5L1.5 -1.5Z';
    case 'diamond': return 'M2 0L0 2L-2 0L0 -2Z';
    case 'bar': return 'M0.6 2.6L-0.6 2.6L-0.6 -2.6L0.6 -2.6Z';
  }
}
/** How far a marker reaches from its node, in stroke widths (for export padding). */
export const MARKER_REACH = 3.2;

export interface MarkerSpot { x: number; y: number; a: number; at: 'start' | 'mid' | 'end' }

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
