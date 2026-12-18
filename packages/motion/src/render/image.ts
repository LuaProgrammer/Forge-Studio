// Image layers: the picture, cropped on each side and run through VectorForge's picture adjustments (exposure,
// contrast… blur, vignette), all of them keyframable. Cropping keeps the rest of the picture where it was, so a crop
// animates like a wipe; the layer's bounds follow the crop.
import { Assets } from '../core/model/project';
import { IMAGE_ADJUST } from '../core/model/schema';
import { FX_SPECS } from '@forge/drawing/paint/imagefx';
import { processedImage } from '@forge/drawing/renderer/paint';

const assetData = new Proxy({} as Record<string, string>, { get: (_t, id) => Assets[id as string]?.data });
const cl = (v: any) => Math.max(0, Math.min(100, +v || 0)) / 100;

/** What is kept of the picture, as fractions of it (x, y from the top left; w, h). */
export function imageCrop(ev: any) {
  let l = cl(ev.imgCropL), r = cl(ev.imgCropR), t = cl(ev.imgCropT), b = cl(ev.imgCropB);
  // Two sides that meet leave a sliver, never less.
  if (l + r > 0.995) { const k = 0.995 / (l + r); l *= k; r *= k; }
  if (t + b > 0.995) { const k = 0.995 / (t + b); t *= k; b *= k; }
  return { x: l, y: t, w: 1 - l - r, h: 1 - t - b };
}
/** The adjustments that are on, in VectorForge's form ({ exposure: 20, … }). */
export function imageAdjust(ev: any) {
  const fx: Record<string, number> = {};
  FX_SPECS.forEach((s, i) => { const v = +ev[IMAGE_ADJUST[i]] || 0; if (v) fx[s.key] = Math.max(s.min, Math.min(s.max, v)); });
  return fx;
}
/** The layer's box in its own units: the kept part of the picture, centered on the whole picture's middle. */
export function imageBounds(L: any, ev: any) {
  const a = Assets[L.asset], w = a ? a.w : 100, h = a ? a.h : 100, c = imageCrop(ev);
  return { x: -w / 2 + c.x * w, y: -h / 2 + c.y * h, w: c.w * w, h: c.h * h };
}
/** Draw the picture (the context is already in the layer's space). */
export function drawImageLayer(ctx: CanvasRenderingContext2D, L: any, ev: any) {
  const a = Assets[L.asset];
  if (!a || !a.img) { ctx.fillStyle = 'rgba(128,128,128,.4)'; ctx.fillRect(-50, -50, 100, 100); return; }
  const c = imageCrop(ev), d = imageBounds(L, ev), fx = imageAdjust(ev);
  if (Object.keys(fx).length) {
    const pic = processedImage({ type: 'image', asset: L.asset, mode: 'crop', crop: c, fx, scale: 100 } as any, assetData);
    if (pic) { ctx.drawImage(pic.canvas as CanvasImageSource, d.x, d.y, d.w, d.h); return; }
  }
  const iw = a.img.naturalWidth || a.img.width || a.w, ih = a.img.naturalHeight || a.img.height || a.h;
  if (c.x === 0 && c.y === 0 && c.w === 1 && c.h === 1) ctx.drawImage(a.img, -a.w / 2, -a.h / 2, a.w, a.h);
  else ctx.drawImage(a.img, c.x * iw, c.y * ih, Math.max(1, c.w * iw), Math.max(1, c.h * ih), d.x, d.y, d.w, d.h);
}
