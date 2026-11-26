// How large a picture can be exported (kept apart from the exporter so the Export window can check it cheaply).
/** VectorCraft's export limits: 32 768 px a side and 268 megapixels (2^28 pixels) in all. */
export const RASTER_MAX_SIDE = 32768;
export const RASTER_MAX_PIXELS = 2 ** 28;
/** Why an export of this many pixels can't be made (null when it can). */
export function rasterLimit(w: number, h: number): string | null {
  if (w > RASTER_MAX_SIDE || h > RASTER_MAX_SIDE) return `${w} × ${h} px is too large: at most ${RASTER_MAX_SIDE} px a side`;
  if (w * h > RASTER_MAX_PIXELS) return `${w} × ${h} px is ${Math.round((w * h) / 1e6)} megapixels: at most ${Math.round(RASTER_MAX_PIXELS / 1e6)}`;
  return null;
}

