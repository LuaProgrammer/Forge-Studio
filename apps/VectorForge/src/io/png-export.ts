import { invert, multiply, type Mat, type Rect } from '../core/math/matrix';
import type { Editor } from '../core/editor';
import { localBounds, paintOverflow, selectionBounds } from '../core/geometry/compute';
import { engine } from '../core/geometry/boolean';
import { rgba } from '../core/renderer/paint';
import { download, safeName } from './download';
import { encodePNG } from './png-encode';

export interface RasterOptions {
  ids?: string[];
  scale: number;
  /** Pixelfix-style alpha edge bleed (prevents dark halos on Roblox ImageLabels). */
  bleed: boolean;
  background?: boolean;
  /** Fill the background with this color instead (#rrggbb, alpha 0…1). */
  bgColor?: { color: string; alpha: number };
  region?: Rect;
  /** Render this node in its own local (unrotated, unscaled) space — used for 9-slice assets. */
  localNode?: string;
}

/** Render the document (or given nodes) to a canvas at `scale`, cropped to integer pixel bounds. */
export function rasterize(ed: Editor, o: RasterOptions): { canvas: HTMLCanvasElement; origin: Rect } | null {
  const r = renderRaster(ed, { ...o, bleed: false });
  return r ? { canvas: r.canvas, origin: r.origin } : null;
}

/** Render and return straight-alpha RGBA pixels (edge-bled if requested). */
export function renderRaster(ed: Editor, o: RasterOptions): { canvas: HTMLCanvasElement; pixels: Uint8ClampedArray; width: number; height: number; origin: Rect } | null {
  const s = ed.store;
  let r: Rect | null = o.localNode ? localBounds(s, o.localNode) : o.region ?? (o.ids?.length ? selectionBounds(s, o.ids) : { x: 0, y: 0, w: s.doc.width, h: s.doc.height });
  if (!r || r.w <= 0 || r.h <= 0) return null;
  // Strokes and blur extend past geometric bounds — pad so exports never clip them.
  const roots = o.localNode ? [o.localNode] : o.ids ?? [];
  const pad = roots.length ? paintOverflow(ed.store, roots, !!o.localNode) : 0;
  r = { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
  r = { x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.x + r.w) - Math.floor(r.x), h: Math.ceil(r.y + r.h) - Math.floor(r.y) };
  const W = Math.max(1, Math.round(r.w * o.scale)), H = Math.max(1, Math.round(r.h * o.scale));
  if (W * H > 8192 * 8192) throw new Error('Export too large');
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  if (o.bgColor && o.bgColor.alpha > 0) { ctx.fillStyle = rgba(o.bgColor.color, o.bgColor.alpha); ctx.fillRect(0, 0, W, H); }
  else if (o.background && s.doc.background.alpha > 0) { ctx.fillStyle = rgba(s.doc.background.color, s.doc.background.alpha); ctx.fillRect(0, 0, W, H); }
  let base: Mat = [o.scale, 0, 0, o.scale, -r.x * o.scale, -r.y * o.scale];
  if (o.localNode) base = multiply(base, invert(s.worldMatrix(o.localNode)));
  const only = o.localNode ? [o.localNode] : o.ids;
  ed.renderer.draw(ctx, base, s.doc.root, only?.length ? { only: new Set(only) } : {});
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const img = ctx.getImageData(0, 0, W, H);
  // Bleed on the raw buffer: putImageData would discard RGB of alpha-0 pixels again.
  if (o.bleed) engine().alphaBleed(img.data, W, H);
  return { canvas, pixels: img.data, width: W, height: H, origin: r };
}

export async function exportPNG(ed: Editor, opts: { ids?: string[]; scales: number[]; bleed: boolean; name?: string; write?: (name: string, blob: Blob) => Promise<unknown> }) {
  const base = safeName(opts.name ?? ed.store.doc.name);
  for (const sc of opts.scales) {
    const r = renderRaster(ed, { ids: opts.ids, scale: sc, bleed: opts.bleed, background: !opts.ids?.length });
    if (!r) continue;
    const blob = opts.bleed ? await encodePNG(r.pixels, r.width, r.height) : await new Promise<Blob | null>((res) => r.canvas.toBlob(res, 'image/png'));
    const file = sc === 1 ? `${base}.png` : `${base}@${sc}x.png`;
    if (blob) { if (opts.write) await opts.write(file, blob); else download(blob, file, 'image/png'); }
  }
}
