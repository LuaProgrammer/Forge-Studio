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
  /**
   * Cut the picture down to what is painted (its visible bounds: strokes, blur and markers in, the empty room the
   * worst-case stroke allowance leaves out). For exports of objects; areas (page, artboard, custom) keep their size.
   */
  trim?: boolean;
  /** Objects whose strokes and blur may reach past `region` (the area is grown for them, then trimmed). */
  padFor?: string[];
  /** Empty room added around the picture, in document px (the Export window's Padding). */
  margin?: { x: number; y: number };
}

/** Render the document (or given nodes) to a canvas at `scale`, cropped to integer pixel bounds. */
export function rasterize(ed: Editor, o: RasterOptions): { canvas: HTMLCanvasElement; origin: Rect } | null {
  const r = renderRaster(ed, { ...o, bleed: false });
  return r ? { canvas: r.canvas, origin: r.origin } : null;
}

/** Render and return straight-alpha RGBA pixels (edge-bled if requested). */
export function renderRaster(ed: Editor, o: RasterOptions): { canvas: HTMLCanvasElement; pixels: Uint8ClampedArray; width: number; height: number; origin: Rect } | null {
  const s = ed.store;
  // Objects without an area are cut to what they paint, unless asked otherwise.
  o = { ...o, trim: o.trim ?? (!o.region && !o.localNode && !!o.ids?.length) };
  let r: Rect | null = o.localNode ? localBounds(s, o.localNode) : o.region ?? (o.ids?.length ? selectionBounds(s, o.ids) : { x: 0, y: 0, w: s.doc.width, h: s.doc.height });
  if (!r || r.w <= 0 || r.h <= 0) return null;
  // Strokes and blur extend past geometric bounds — pad so exports never clip them.
  const roots = o.localNode ? [o.localNode] : o.padFor ?? o.ids ?? [];
  const pad = roots.length && (!o.region || o.trim) ? paintOverflow(ed.store, roots, !!o.localNode) : 0;
  r = { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
  r = { x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.x + r.w) - Math.floor(r.x), h: Math.ceil(r.y + r.h) - Math.floor(r.y) };
  let W = Math.max(1, Math.round(r.w * o.scale)), H = Math.max(1, Math.round(r.h * o.scale));
  if (W * H > 8192 * 8192) throw new Error('Export too large');
  // The art first, on its own (no background), so it can be trimmed to what is painted.
  let art = document.createElement('canvas');
  art.width = W; art.height = H;
  const actx = art.getContext('2d', { willReadFrequently: true })!;
  let base: Mat = [o.scale, 0, 0, o.scale, -r.x * o.scale, -r.y * o.scale];
  if (o.localNode) base = multiply(base, invert(s.worldMatrix(o.localNode)));
  const only = o.localNode ? [o.localNode] : o.ids;
  ed.renderer.draw(actx, base, s.doc.root, only?.length ? { only: new Set(only) } : {});
  actx.setTransform(1, 0, 0, 1, 0, 0);
  if (o.trim) {
    const t = alphaBox(actx.getImageData(0, 0, W, H).data, W, H);
    if (t && (t.x || t.y || t.w !== W || t.h !== H)) {
      const c = document.createElement('canvas'); c.width = t.w; c.height = t.h;
      c.getContext('2d')!.drawImage(art, -t.x, -t.y);
      art = c;
      r = { x: r.x + t.x / o.scale, y: r.y + t.y / o.scale, w: t.w / o.scale, h: t.h / o.scale };
      W = t.w; H = t.h;
    }
  }
  // Padding: empty room around it (whole pixels at this scale).
  const mx = Math.max(0, Math.round((o.margin?.x ?? 0) * o.scale)), my = Math.max(0, Math.round((o.margin?.y ?? 0) * o.scale));
  if (mx || my) r = { x: r.x - mx / o.scale, y: r.y - my / o.scale, w: r.w + (2 * mx) / o.scale, h: r.h + (2 * my) / o.scale };
  const FW = W + 2 * mx, FH = H + 2 * my;
  if (FW * FH > 8192 * 8192) throw new Error('Export too large');
  const canvas = document.createElement('canvas');
  canvas.width = FW; canvas.height = FH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  if (o.bgColor && o.bgColor.alpha > 0) { ctx.fillStyle = rgba(o.bgColor.color, o.bgColor.alpha); ctx.fillRect(0, 0, FW, FH); }
  else if (o.background && s.doc.background.alpha > 0) { ctx.fillStyle = rgba(s.doc.background.color, s.doc.background.alpha); ctx.fillRect(0, 0, FW, FH); }
  ctx.drawImage(art, mx, my);
  const img = ctx.getImageData(0, 0, FW, FH);
  // Bleed on the raw buffer: putImageData would discard RGB of alpha-0 pixels again.
  if (o.bleed) engine().alphaBleed(img.data, FW, FH);
  return { canvas, pixels: img.data, width: FW, height: FH, origin: r };
}

/** The smallest pixel box holding every pixel with any alpha; null when nothing is painted. */
export function alphaBox(d: Uint8ClampedArray, W: number, H: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) {
    const row = y * W * 4;
    for (let x = 0; x < W; x++) if (d[row + x * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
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
