// The suite's common drawing format. A drawing is VectorForge's document (model/types.ts): every app reads and writes
// that, whatever it keeps inside. Between apps it travels as an SVG that carries the objects themselves (a NodeBundle in
// its metadata): anything can show the SVG, and an app of the suite takes the objects, with their fills, strokes,
// gradients and effects.
//
// What an app has no equivalent for is never thrown away. It writes its own original beside the plain version
// (`node.data.<app>`); when the drawing comes back, `keepChanges` puts the original back with only what was changed in
// between.
import { matrixToTransform, type Mat } from './math/matrix';
import type { CustomMarker } from './geometry/markers';
import type { CustomCorner, VDocument, VNode } from './model/types';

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

/** Of what a clipboard offers, the text to take: the one that carries objects, else the first SVG, else plain text. */
export function drawingOn(clip: { getData(type: string): string } | null | undefined): string {
  const all = ['image/svg+xml', 'text/plain'].map((t) => clip?.getData(t) ?? '');
  return all.find((t) => CLIP_RE.test(t)) ?? all.find((t) => /<svg[\s>]/i.test(t)) ?? all[1];
}

/** The bundle as a drawing of its own (a page the size asked for, or one that fits nothing in particular). */
export function bundleToDocument(b: NodeBundle, page: { name?: string; width?: number; height?: number } = {}): VDocument {
  const nodes: Record<string, VNode> = {};
  for (const n of b.nodes) nodes[n.id] = JSON.parse(JSON.stringify(n)) as VNode;
  for (const r of b.roots) {
    const n = nodes[r.id];
    if (!n) continue;
    // Where it sat in its own document, now directly on the page.
    n.transform = n.parent ? matrixToTransform(r.world as Mat, n.transform.pivotX, n.transform.pivotY) : n.transform;
    n.parent = null;
  }
  return {
    format: 'vectorforge', version: 1, name: page.name ?? 'Drawing', width: page.width ?? 512, height: page.height ?? 512,
    background: { color: '#ffffff', alpha: 0 }, nodes, root: b.roots.map((r) => r.id).filter((id) => nodes[id]), guides: [],
    assets: { ...b.assets }, ...(b.symbols ? { symbols: b.symbols } : {}),
    ...(b.customCorners ? { customCorners: b.customCorners } : {}), ...(b.customMarkers ? { customMarkers: b.customMarkers } : {}),
  };
}

/** An SVG without the objects it carries (after its colors or shapes were changed by something that only knows SVG). */
export const stripBundle = (svg: string) => svg.replace(new RegExp(`<metadata>\\s*<${CLIP_TAG}[\\s\\S]*?</${CLIP_TAG}>\\s*</metadata>`), '');

/** The bundle with some colors swapped for others (`from` and `to` as #rrggbb), everywhere its paints use them. */
export function recolorBundle(b: NodeBundle, swap: Record<string, string>): NodeBundle {
  const to = new Map(Object.entries(swap).map(([k, v]) => [k.toLowerCase(), v]));
  const walk = (v: unknown, key = ''): unknown => {
    if (typeof v === 'string') return to.get(v.toLowerCase()) ?? v;
    if (Array.isArray(v)) return v.map((x) => walk(x));
    // An app's own original stays as it is: the difference is what it takes over when the drawing comes back.
    if (v && typeof v === 'object') return key === 'data' ? v : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    return v;
  };
  return { ...b, nodes: walk(b.nodes) as VNode[] };
}

type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain => !!v && typeof v === 'object' && !Array.isArray(v);
/** The same value, give or take rounding (a hundredth of a unit). Missing and undefined are the same. */
export function same(a: unknown, b: unknown, tol = 0.011): boolean {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= tol || (Number.isNaN(a) && Number.isNaN(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i], tol));
  if (isPlain(a) && isPlain(b)) return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k], tol));
  return (a === undefined || a === null) && (b === undefined || b === null);
}

/**
 * An app's own object after a trip through another app: `original`, with what differs between `was` (how it looked when
 * it left) and `now` (how it came back). What the other app never knew about stays exactly as it was.
 */
export function keepChanges<T extends object>(original: T, was: object, now: object, skip: string[] = []): T {
  const out = { ...(original as Plain) }, w = was as Plain, n = now as Plain;
  for (const k of new Set([...Object.keys(w), ...Object.keys(n)])) {
    if (skip.includes(k) || same(w[k], n[k])) continue;
    if (n[k] === undefined) delete out[k];
    else if (isPlain(out[k]) && isPlain(w[k]) && isPlain(n[k]) && (n[k] as Plain).type === (w[k] as Plain).type) out[k] = keepChanges(out[k] as Plain, w[k] as Plain, n[k] as Plain);
    else out[k] = n[k];
  }
  return out as T;
}
