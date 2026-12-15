// Object › Objects to Marker (Inkscape's): the selected objects, as they look, become a marker for any stroke. Their
// middle goes on the node and their right-hand side points along the path. Also a marker from SVG path data.
import type { Store } from '@forge/drawing/model/store';
import type { PathData, VNode } from '@forge/drawing/model/types';
import { registerMarker, type CustomMarker, type MarkerKind, type MarkerPart } from '@forge/drawing/geometry/markers';
import { inkGeometry, nodeGeometry } from '@forge/drawing/geometry/compute';
import { pathBounds, pathToSVG, transformPath } from '@forge/drawing/geometry/path';
import { parsePathData } from '@forge/drawing/geometry/svgpath';
import { strokePath } from './geometry/stroke-curves';
import { paintColor } from '@forge/drawing/renderer/paint';
import { byPaintOrder, topLevelSelection } from '@forge/drawing/commands';
import { uid } from '@forge/drawing/model/factory';

/** The longer side of a new marker, in stroke widths (like the presets; Marker size changes it). */
export const NEW_MARKER_SIZE = 5;

type Piece = Omit<MarkerPart, 'd'> & { d: PathData };

/** Center the pieces on the origin, `NEW_MARKER_SIZE` stroke widths across. */
function fitPieces(pieces: Piece[]): MarkerPart[] | null {
  const b = pathBounds(pieces.flatMap((p) => p.d));
  if (!b || !(Math.max(b.w, b.h) > 1e-9)) return null;
  const k = NEW_MARKER_SIZE / Math.max(b.w, b.h);
  return pieces.map((p) => ({ ...p, d: pathToSVG(transformPath(p.d, [k, 0, 0, k, -(b.x + b.w / 2) * k, -(b.y + b.h / 2) * k])) }));
}

function add(store: Store, name: string, parts: MarkerPart[], own: boolean): MarkerKind {
  const id = uid('mk'), marker: CustomMarker = { name, parts, own };
  registerMarker(id, marker);
  store.doc.customMarkers = { ...(store.doc.customMarkers ?? {}), [id]: marker };
  store.commit('New marker');
  return `custom:${id}`;
}

const nextName = (store: Store) => `Marker ${Object.keys(store.doc.customMarkers ?? {}).length + 1}`;

export function markerFromObjects(store: Store, ids = topLevelSelection(store)): MarkerKind | null {
  const pieces: Piece[] = [];
  const walk = (id: string) => {
    const n = store.get(id) as VNode | undefined;
    if (!n || !n.visible) return;
    if (n.type === 'group' || n.type === 'layer') { for (const c of n.children) walk(c); return; }
    const local = n.type === 'text' ? inkGeometry(store, id) : nodeGeometry(store, id);
    if (!local?.length) return;
    const m = store.worldMatrix(id), st = n.style, k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    if (st.fill.type !== 'none') pieces.push({ d: transformPath(local, m), color: paintColor(st.fill), alpha: st.fill.type === 'solid' ? st.fill.alpha : 1, evenOdd: st.fillRule === 'evenodd' || n.type === 'boolean' });
    if (st.stroke.type !== 'none' && st.strokeWidth > 0) pieces.push({ d: transformPath(strokePath(local, st, k), m), color: paintColor(st.stroke), alpha: st.stroke.type === 'solid' ? st.stroke.alpha : 1, evenOdd: true });
  };
  for (const id of byPaintOrder(store, ids)) walk(id);
  const parts = fitPieces(pieces);
  if (!parts) return null;
  // Drawn in one color, it takes the color of whatever stroke it is put on; in several, it keeps its own.
  const own = new Set(parts.map((p) => p.color)).size > 1;
  return add(store, ids.length === 1 ? store.get(ids[0])!.name : nextName(store), parts, own);
}

export function markerFromPath(store: Store, data: string): MarkerKind | null {
  // Accepts bare path data or a pasted <path d="…">.
  const quoted = /\sd\s*=\s*["']([^"']+)["']/.exec(data);
  let d: PathData;
  try { d = parsePathData(quoted ? quoted[1] : data); } catch { return null; }
  const parts = fitPieces([{ d, color: null, evenOdd: true }]);
  return parts ? add(store, nextName(store), parts, false) : null;
}

/** Take a custom marker out of the document's list; refused while an object uses it. */
export function removeMarker(store: Store, kind: MarkerKind): boolean {
  if (Object.values(store.doc.nodes).some((n) => [n.style.markerStart, n.style.markerMid, n.style.markerEnd].includes(kind))) return false;
  const list = { ...(store.doc.customMarkers ?? {}) };
  delete list[kind.slice(7)];
  store.doc.customMarkers = list;
  store.commit('Delete marker');
  return true;
}
