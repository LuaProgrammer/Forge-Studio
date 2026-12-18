import { invert, multiply, type Mat, type Rect } from '@forge/drawing/math/matrix';
import type { Editor } from '../core/editor';
import { localBounds, paintOverflow, selectionBounds } from '@forge/drawing/geometry/compute';
import { engine } from '@forge/drawing/geometry/boolean';
import { rgba } from '@forge/drawing/renderer/paint';
import { download, safeName } from './download';
import { encodePNG, encodePNGStrips } from './png-encode';
import { native } from '@forge/desktop';
import { rasterLimit } from './rasterlimits';
export { RASTER_MAX_PIXELS, RASTER_MAX_SIDE, rasterLimit } from './rasterlimits';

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
  // An isolated radial menu slice keeps its whole square (the menu's center in the middle), so it is never trimmed.
  const framed = !!o.ids?.some((id) => { const n = s.get(id); return n?.type === 'group' && !!n.radialMenu?.isolate; });
  o = { ...o, trim: framed ? false : o.trim ?? (!o.region && !o.localNode && !!o.ids?.length) };
  let r: Rect | null = o.localNode ? localBounds(s, o.localNode) : o.region ?? (o.ids?.length ? selectionBounds(s, o.ids) : { x: 0, y: 0, w: s.doc.width, h: s.doc.height });
  if (!r || r.w <= 0 || r.h <= 0) return null;
  // Strokes and blur extend past geometric bounds — pad so exports never clip them.
  const roots = o.localNode ? [o.localNode] : o.padFor ?? o.ids ?? [];
  const pad = roots.length && (!o.region || o.trim) ? paintOverflow(ed.store, roots, !!o.localNode) : 0;
  r = { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
  r = { x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.x + r.w) - Math.floor(r.x), h: Math.ceil(r.y + r.h) - Math.floor(r.y) };
  let W = Math.max(1, Math.round(r.w * o.scale)), H = Math.max(1, Math.round(r.h * o.scale));
  if (W * H > 8192 * 8192) throw new Error(rasterLimit(W, H) ?? 'Too large for one canvas: use renderRasterBlob');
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
  if (FW * FH > 8192 * 8192) throw new Error(rasterLimit(FW, FH) ?? 'Too large for one canvas: use renderRasterBlob');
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
    const blob = await renderRasterBlob(ed, { ids: opts.ids, scale: sc, bleed: opts.bleed, background: !opts.ids?.length }, 'image/png');
    const file = sc === 1 ? `${base}.png` : `${base}@${sc}x.png`;
    if (blob) { if (opts.write) await opts.write(file, blob); else download(blob, file, 'image/png'); }
  }
}

// ───────────── large exports ─────────────
/** Up to this many pixels the picture is drawn on one canvas; past it, in strips. */
const ONE_CANVAS = 8192 * 8192;
/** Pixels per strip (a strip is the picture's full width, this many pixels tall at most). */
const STRIP_PIXELS = 16 * 1024 * 1024;
/** The widest (and tallest) piece drawn on one canvas. */
const TILE_W = 16384;
/** Rows drawn above and below a strip for the edge bleed, so it spreads across strip seams. */
const BLEED_OVERLAP = 64;

interface Plan { r: Rect; W: number; H: number; base: Mat; only?: string[] }
/** The area, size and matrix an export draws with (before trimming and padding). */
function plan(ed: Editor, o: RasterOptions): Plan | null {
  const s = ed.store;
  // An isolated radial menu slice keeps its whole square (the menu's center in the middle), so it is never trimmed.
  const framed = !!o.ids?.some((id) => { const n = s.get(id); return n?.type === 'group' && !!n.radialMenu?.isolate; });
  o = { ...o, trim: framed ? false : o.trim ?? (!o.region && !o.localNode && !!o.ids?.length) };
  let r: Rect | null = o.localNode ? localBounds(s, o.localNode) : o.region ?? (o.ids?.length ? selectionBounds(s, o.ids) : { x: 0, y: 0, w: s.doc.width, h: s.doc.height });
  if (!r || r.w <= 0 || r.h <= 0) return null;
  const roots = o.localNode ? [o.localNode] : o.padFor ?? o.ids ?? [];
  const pad = roots.length && (!o.region || o.trim) ? paintOverflow(s, roots, !!o.localNode) : 0;
  r = { x: r.x - pad, y: r.y - pad, w: r.w + pad * 2, h: r.h + pad * 2 };
  r = { x: Math.floor(r.x), y: Math.floor(r.y), w: Math.ceil(r.x + r.w) - Math.floor(r.x), h: Math.ceil(r.y + r.h) - Math.floor(r.y) };
  const W = Math.max(1, Math.round(r.w * o.scale)), H = Math.max(1, Math.round(r.h * o.scale));
  let base: Mat = [o.scale, 0, 0, o.scale, -r.x * o.scale, -r.y * o.scale];
  if (o.localNode) base = multiply(base, invert(s.worldMatrix(o.localNode)));
  const only = o.localNode ? [o.localNode] : o.ids;
  return { r, W, H, base, only: only?.length ? only : undefined };
}

/** The art (no background) of rows [y0, y0 + h) of the planned picture, columns [x0, x0 + w). */
function artStrip(ed: Editor, p: Plan, x0: number, y0: number, w: number, h: number): { ctx: { getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray } }; c: HTMLCanvasElement } {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Not enough memory to export this large a picture');
  const [a, b, cc, d, e, f] = p.base;
  ed.renderer.draw(ctx, [a, b, cc, d, e - x0, f - y0], ed.store.doc.root, p.only ? { only: new Set(p.only) } : {});
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { c, ctx };
}

/**
 * Render an export to a file blob (PNG, JPG or WebP), up to the export limits. Small pictures go through
 * `renderRaster`; large ones are drawn in strips, and a large PNG is compressed strip by strip so the whole picture
 * is never held twice.
 */
export async function renderRasterBlob(ed: Editor, o: RasterOptions, mime: string, quality = 0.92): Promise<Blob | null> {
  const p = plan(ed, o);
  if (!p) return null;
  const mx = Math.max(0, Math.round((o.margin?.x ?? 0) * o.scale)), my = Math.max(0, Math.round((o.margin?.y ?? 0) * o.scale));
  const tooBig = rasterLimit(p.W + 2 * mx, p.H + 2 * my, mime);
  if (tooBig) throw new Error(tooBig);
  const png = mime === 'image/png';
  if ((p.W + 2 * mx) * (p.H + 2 * my) <= ONE_CANVAS) {
    const r = renderRaster(ed, o);
    if (!r) return null;
    // VectorForge.exe packs PNGs on every processor core.
    const n = native();
    if (png && n) { const out = await n.picture('png', r.width, r.height); await out.rows(r.pixels); return out.finish(); }
    if (png && o.bleed) return encodePNG(r.pixels, r.width, r.height);
    return new Promise<Blob | null>((res) => r.canvas.toBlob(res, mime, quality));
  }
  // Trim: find what is painted, strip by strip.
  let box = { x: 0, y: 0, w: p.W, h: p.H };
  const trim = !o.ids?.some((id) => { const n = ed.store.get(id); return n?.type === 'group' && !!n.radialMenu?.isolate; }) && (o.trim ?? (!o.region && !o.localNode && !!o.ids?.length));
  // A canvas is at most 32 767 px wide: wider pictures are drawn in columns.
  const colsOf = (w: number) => Array.from({ length: Math.ceil(w / TILE_W) }, (_, i) => [i * TILE_W, Math.min(TILE_W, w - i * TILE_W)] as const);
  if (trim) {
    let x0 = p.W, y0 = p.H, x1 = -1, y1 = -1;
    for (const [tx, tw] of colsOf(p.W)) {
      const rows = Math.min(TILE_W, Math.max(1, Math.floor(STRIP_PIXELS / tw)));
      for (let y = 0; y < p.H; y += rows) {
        const h = Math.min(rows, p.H - y), { ctx } = artStrip(ed, p, tx, y, tw, h);
        const t = alphaBox(ctx.getImageData(0, 0, tw, h).data, tw, h);
        if (t) { x0 = Math.min(x0, tx + t.x); x1 = Math.max(x1, tx + t.x + t.w - 1); y0 = Math.min(y0, y + t.y); y1 = Math.max(y1, y + t.y + t.h - 1); }
        await idle();
      }
    }
    if (x1 < 0) return null;
    box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  const FW = box.w + 2 * mx, FH = box.h + 2 * my;
  const bg = o.bgColor && o.bgColor.alpha > 0 ? rgba(o.bgColor.color, o.bgColor.alpha) : o.background && ed.store.doc.background.alpha > 0 ? rgba(ed.store.doc.background.color, ed.store.doc.background.alpha) : null;
  const srows = Math.min(TILE_W - 2 * BLEED_OVERLAP, Math.max(1, Math.floor(STRIP_PIXELS / FW)));
  /** Final rows [y, y + h) (padding and background included), straight-alpha RGBA. */
  const strip = (y: number, h: number): Uint8ClampedArray => {
    const ov = o.bleed && !bg ? BLEED_OVERLAP : 0;
    const top = Math.max(0, y - ov), bottom = Math.min(FH, y + h + ov), sh = bottom - top;
    const tiles = colsOf(FW), whole = tiles.length > 1 ? new Uint8ClampedArray(FW * sh * 4) : null;
    let px = whole!;
    for (const [tx, tw] of tiles) {
      const c = document.createElement('canvas');
      c.width = tw; c.height = sh;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Not enough memory to export this large a picture');
      if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, tw, sh); }
      // The art that lands in this tile (the padding has none).
      const ay0 = Math.max(0, top - my), ay1 = Math.min(box.h, bottom - my), ax0 = Math.max(0, tx - mx), ax1 = Math.min(box.w, tx + tw - mx);
      if (ay1 > ay0 && ax1 > ax0) { const { c: art } = artStrip(ed, p, box.x + ax0, box.y + ay0, ax1 - ax0, ay1 - ay0); ctx.drawImage(art, mx + ax0 - tx, my + ay0 - top); }
      const d = ctx.getImageData(0, 0, tw, sh).data;
      if (!whole) px = d; else for (let r = 0; r < sh; r++) whole.set(d.subarray(r * tw * 4, (r + 1) * tw * 4), (r * FW + tx) * 4);
    }
    if (ov) engine().alphaBleed(px, FW, sh);
    return px.subarray((y - top) * FW * 4, (y - top + h) * FW * 4);
  };
  const n = native();
  if (n && mime !== 'image/webp') {
    // VectorForge.exe: rows go to the desktop side as they are drawn, so the picture is never held here.
    const out = await n.picture(png ? 'png' : 'jpeg', FW, FH, Math.round(quality * 100));
    try { for (let y = 0; y < FH; y += srows) { const h = Math.min(srows, FH - y); await out.rows(strip(y, h)); await idle(); } return await out.finish(); }
    catch (e) { await out.cancel(); throw e; }
  }
  if (png) return encodePNGStrips(FW, FH, srows, strip);
  // JPG / WebP need the whole picture on one canvas.
  const out = document.createElement('canvas');
  out.width = FW; out.height = FH;
  const octx = out.getContext('2d');
  if (!octx || out.width !== FW) throw new Error(`${FW} × ${FH} px is more than this browser can encode as ${mime === 'image/jpeg' ? 'JPG' : 'WebP'}: export it as PNG`);
  for (let y = 0; y < FH; y += srows) { const h = Math.min(srows, FH - y); octx.putImageData(new ImageData(new Uint8ClampedArray(strip(y, h)), FW, h), 0, y); await idle(); }
  return new Promise<Blob | null>((res) => out.toBlob(res, mime, quality));
}

const idle = () => new Promise<void>((r) => setTimeout(r, 0));
