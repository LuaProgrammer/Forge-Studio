// Taking objects out of a document and putting them into one (the clipboard, the Library panel): every node of the
// picked objects as JSON, where each picked object sits in the world, and the pictures they use.
import type { Store } from './model/store';
import type { CustomCorner, VNode } from './model/types';
import type { CustomMarker } from './geometry/markers';
import { registerCorner } from './geometry/corners';
import { registerMarker } from './geometry/markers';
import { invert, matrixToTransform, multiply, type Mat } from './math/matrix';
import { uid } from './model/factory';
import { isContainer } from './model/types';
import { selectionBounds } from './geometry/compute';
import { byPaintOrder, topLevelSelection, translateWorld } from './commands';

export interface NodeBundle {
  nodes: VNode[]; roots: { id: string; world: number[] }[]; assets: Record<string, string>;
  /** The custom corner profiles and markers of the document they came from, so they look the same in another one. */
  customCorners?: Record<string, CustomCorner>;
  customMarkers?: Record<string, CustomMarker>;
  /**
   * Originals that clones in the bundle point at but that weren't picked (a clone's source elsewhere, a symbol's
   * master): carried along so the clones stay clones. Placed hidden (outside the layers) where they aren't already.
   */
  masters?: string[];
  /** Those of them that were symbols (Symbols panel entries). */
  symbols?: { id: string; name: string; key?: string }[];
}

/** A copy of objects (with everything inside them and the pictures they use). */
export function captureNodes(s: Store, ids = topLevelSelection(s)): NodeBundle {
  const roots = byPaintOrder(s, ids);
  const nodes: VNode[] = [];
  const assets: Record<string, string> = {};
  const taken = new Set<string>();
  const take = (id: string) => {
    for (const nid of [id, ...s.descendants(id)]) {
      if (taken.has(nid) || !s.get(nid)) continue;
      taken.add(nid);
      const n = JSON.parse(JSON.stringify(s.get(nid))) as VNode;
      nodes.push(n);
      if (n.type === 'image' && s.doc.assets[n.asset]) assets[n.asset] = s.doc.assets[n.asset];
      for (const p of [n.style.fill, n.style.stroke]) if (p.type === 'image' && s.doc.assets[p.asset]) assets[p.asset] = s.doc.assets[p.asset];
    }
  };
  for (const id of roots) take(id);
  // Clones whose original wasn't picked: the original comes along (as a hidden master), and so on for clones in it.
  const masters: string[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n.type !== 'clone' || taken.has(n.ref) || !s.get(n.ref)) continue;
    masters.push(n.ref);
    take(n.ref);
  }
  const symbols = (s.doc.symbols ?? []).filter((x) => masters.includes(x.id));
  return { nodes, roots: roots.map((id) => ({ id, world: [...s.worldMatrix(id)] })), assets, ...docExtras(s), ...(masters.length ? { masters } : {}), ...(symbols.length ? { symbols: JSON.parse(JSON.stringify(symbols)) } : {}) };
}

/**
 * Put a copy of a bundle into the document (new ids, the insertion layer). With `center`, centered there. With `into`,
 * the copies go inside that container instead, each at `offset × its saved world matrix` in the container's own space.
 */
export function placeNodes(s: Store, b: NodeBundle, center?: { x: number; y: number }, into?: { parent: string; offset: Mat }): string[] {
  Object.assign(s.doc.assets, b.assets);
  // Custom corners and markers the objects may use: added to this document (its own of the same id win).
  for (const [id, c] of Object.entries(b.customCorners ?? {})) if (!s.doc.customCorners?.[id]) { s.doc.customCorners = { ...(s.doc.customCorners ?? {}), [id]: c }; registerCorner(id, c); }
  for (const [id, m] of Object.entries(b.customMarkers ?? {})) if (!s.doc.customMarkers?.[id]) { s.doc.customMarkers = { ...(s.doc.customMarkers ?? {}), [id]: m }; registerMarker(id, m); }
  // Masters this document already has (the same document): the clones keep pointing at them, nothing new is added.
  const masterSet = new Set(b.masters ?? []);
  const inBundleOf = (id: string): string | null => { for (let n = b.nodes.find((x) => x.id === id); n; n = n.parent ? b.nodes.find((x) => x.id === n!.parent) : undefined) if (masterSet.has(n.id)) return n.id; return null; };
  const reuse = new Set([...masterSet].filter((id) => !!s.get(id)));
  const skip = new Set(b.nodes.filter((n) => { const m = inBundleOf(n.id); return m !== null && reuse.has(m); }).map((n) => n.id));
  const map = new Map(b.nodes.filter((n) => !skip.has(n.id)).map((n) => [n.id, uid()]));
  const parent = into?.parent ?? s.insertionParent();
  const pinv = into ? into.offset : invert(s.worldMatrix(parent));
  const created: string[] = [];
  for (const src of b.nodes) {
    if (skip.has(src.id)) continue;
    const n = JSON.parse(JSON.stringify(src)) as VNode;
    n.id = map.get(src.id)!;
    if (isContainer(n)) n.children = n.children.map((ch) => map.get(ch)!);
    // Clones point at the copy of their original (or at the original this document already has).
    if (n.type === 'clone') n.ref = map.get(n.ref) ?? n.ref;
    // A carried master: kept outside the layers, as symbol masters are.
    if (masterSet.has(src.id)) {
      n.parent = null;
      s.doc.nodes[n.id] = n;
      const sym = b.symbols?.find((x) => x.id === src.id);
      if (sym) s.doc.symbols = [...(s.doc.symbols ?? []), { ...sym, id: n.id }];
      continue;
    }
    const root = b.roots.find((r) => r.id === src.id);
    if (root) {
      n.parent = parent;
      n.transform = matrixToTransform(multiply(pinv, root.world as Mat), n.transform.pivotX, n.transform.pivotY);
      s.doc.nodes[n.id] = n;
      s.childrenOf(parent).push(n.id);
      created.push(n.id);
    } else { n.parent = map.get(src.parent!) ?? null; s.doc.nodes[n.id] = n; }
  }
  // Placed objects come in folded in the Layers panel (their groups closed), however they were saved.
  for (const src of b.nodes) { const n = s.doc.nodes[map.get(src.id)!]; if (n && isContainer(n) && n.type !== 'layer') (n as { expanded?: boolean }).expanded = false; }
  for (const id of created) s.changed(id);
  s.emit('structure');
  if (center) {
    const bb = selectionBounds(s, created);
    if (bb) for (const id of created) translateWorld(s, id, Math.round(center.x - (bb.x + bb.w / 2)), Math.round(center.y - (bb.y + bb.h / 2)));
  }
  return created;
}

/** The document's custom corners and markers, for a bundle. */
export function docExtras(s: Store): Pick<NodeBundle, 'customCorners' | 'customMarkers'> {
  const out: Pick<NodeBundle, 'customCorners' | 'customMarkers'> = {};
  if (s.doc.customCorners && Object.keys(s.doc.customCorners).length) out.customCorners = JSON.parse(JSON.stringify(s.doc.customCorners));
  if (s.doc.customMarkers && Object.keys(s.doc.customMarkers).length) out.customMarkers = JSON.parse(JSON.stringify(s.doc.customMarkers));
  return out;
}

// The clipboard between windows and documents: copied SVG carries the objects themselves (every property, live
// corners, path effects, stroke settings) in a metadata element, so pasting into VectorForge anywhere gives the same
// objects back, while other apps just see the SVG.
const CLIP_TAG = 'vectorforge-clip';
const CLIP_RE = new RegExp(`<${CLIP_TAG}[^>]*>([A-Za-z0-9+/=\\s]+)</${CLIP_TAG}>`);

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function fromBase64(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** The SVG with the bundle tucked inside it (as metadata, ignored by other apps). */
export function embedBundle(svg: string, b: NodeBundle): string {
  const meta = `<metadata><${CLIP_TAG} xmlns="https://vectorforge.app/clip" version="1">${toBase64(JSON.stringify(b))}</${CLIP_TAG}></metadata>`;
  const end = svg.lastIndexOf('</svg>');
  return end >= 0 ? svg.slice(0, end) + meta + svg.slice(end) : svg + meta;
}

/** The bundle a copied SVG carries, if it came from VectorForge. */
export function extractBundle(text: string): NodeBundle | null {
  const m = CLIP_RE.exec(text);
  if (!m) return null;
  try {
    const b = JSON.parse(fromBase64(m[1])) as NodeBundle;
    return Array.isArray(b?.nodes) && Array.isArray(b?.roots) ? { ...b, assets: b.assets ?? {} } : null;
  } catch { return null; }
}
