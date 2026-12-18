// How large a picture can be exported (kept apart from the exporter so the Export window can check it cheaply).
import { native } from '@forge/desktop';

/** In a browser (VectorCraft's limits): 32 768 px a side and 268 megapixels (2^28 pixels) in all. */
export const RASTER_MAX_SIDE = 32768;
export const RASTER_MAX_PIXELS = 2 ** 28;
/** What the file formats themselves can hold, which is all that limits VectorForge.exe. */
const FORMAT_SIDE: Record<string, number> = { png: 2 ** 31 - 1, jpg: 65535, jpeg: 65535, webp: 16383 };

const kind = (format = 'png') => format.replace(/^image\//, '').toLowerCase();
/** Why an export of this many pixels can't be made (null when it can). `format`: png, jpg or webp (or its MIME type). */
export function rasterLimit(w: number, h: number, format?: string): string | null {
  const f = kind(format), side = native() ? FORMAT_SIDE[f] ?? RASTER_MAX_SIDE : RASTER_MAX_SIDE;
  if (w > side || h > side) return `${w} × ${h} px is too large${native() ? ` for a ${f === 'jpeg' ? 'JPG' : f.toUpperCase()}` : ''}: at most ${side} px a side`;
  if (!native() && w * h > RASTER_MAX_PIXELS) return `${w} × ${h} px is ${Math.round((w * h) / 1e6)} megapixels: at most ${Math.round(RASTER_MAX_PIXELS / 1e6)}`;
  return null;
}
/** The Export window's line about it. */
export const rasterLimitNote = () => (native() ? 'PNG at any size (JPG up to 65,535 px a side, WebP 16,383)' : `Up to ${RASTER_MAX_SIDE.toLocaleString()} px a side, ${Math.round(RASTER_MAX_PIXELS / 1e6)} megapixels`);
