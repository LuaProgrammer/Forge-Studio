// The picture formats the sprite sheet and its frames can be saved in. PNG, JPEG and WebP come from the browser's own
// encoder; BMP (24-bit) and TGA (32-bit, with transparency) are written here, as game engines still ask for them.
import { mkCanvas, cx } from '@forge/motion/core/util';

export type ImgFmt = 'png' | 'jpeg' | 'webp' | 'bmp' | 'tga';
export interface ImgFormat { id: ImgFmt; label: string; ext: string; mime: string; /** Keeps transparency. */ alpha: boolean; /** Has a quality setting. */ lossy: boolean; note: string }

export const IMG_FORMATS: ImgFormat[] = [
  { id: 'png', label: 'PNG', ext: 'png', mime: 'image/png', alpha: true, lossy: false, note: 'Lossless, with transparency. What Roblox wants.' },
  { id: 'webp', label: 'WebP', ext: 'webp', mime: 'image/webp', alpha: true, lossy: true, note: 'Small files, with transparency (quality 100 is near lossless).' },
  { id: 'jpeg', label: 'JPEG', ext: 'jpg', mime: 'image/jpeg', alpha: false, lossy: true, note: 'Smallest, but no transparency: it is drawn on the background color.' },
  { id: 'tga', label: 'TGA', ext: 'tga', mime: 'image/x-tga', alpha: true, lossy: false, note: 'Uncompressed 32-bit with transparency, for game engines.' },
  { id: 'bmp', label: 'BMP', ext: 'bmp', mime: 'image/bmp', alpha: false, lossy: false, note: 'Uncompressed 24-bit, no transparency.' },
];
export const imgFormat = (id: string) => IMG_FORMATS.find((f) => f.id === id) ?? IMG_FORMATS[0];

/** What the picture sits on when the format (or the choice) has no transparency. */
export const IMG_BGS: [string, string, string][] = [['none', 'Transparent', ''], ['white', 'White', '#ffffff'], ['black', 'Black', '#000000'], ['gray', 'Gray', '#808080'], ['magenta', 'Magenta', '#ff00ff']];
/** The color to flatten onto: null keeps transparency. Formats without alpha always get one (white by default). */
export function imgBgColor(fmt: ImgFmt, bg: string): string | null {
  const c = IMG_BGS.find((b) => b[0] === bg)?.[2] || '';
  if (c) return c;
  return imgFormat(fmt).alpha ? null : '#ffffff';
}

const u16 = (v: number) => [v & 255, (v >> 8) & 255];
const u32 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];

function bmp(c: HTMLCanvasElement): Blob {
  const w = c.width, h = c.height, px = cx(c).getImageData(0, 0, w, h).data, stride = (w * 3 + 3) & ~3, size = stride * h;
  const out = new Uint8Array(54 + size);
  out.set([0x42, 0x4d, ...u32(54 + size), 0, 0, 0, 0, ...u32(54), ...u32(40), ...u32(w), ...u32(h), ...u16(1), ...u16(24), ...u32(0), ...u32(size), ...u32(2835), ...u32(2835), ...u32(0), ...u32(0)]);
  for (let y = 0; y < h; y++) { let o = 54 + (h - 1 - y) * stride; for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; out[o++] = px[i + 2]; out[o++] = px[i + 1]; out[o++] = px[i]; } }
  return new Blob([out as BlobPart], { type: 'image/bmp' });
}

function tga(c: HTMLCanvasElement): Blob {
  const w = c.width, h = c.height, px = cx(c).getImageData(0, 0, w, h).data, out = new Uint8Array(18 + w * h * 4);
  out.set([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...u16(w), ...u16(h), 32, 0x28]); // uncompressed true-color, 32 bit, 8 alpha bits, top-left origin
  for (let i = 0, o = 18; i < px.length; i += 4) { out[o++] = px[i + 2]; out[o++] = px[i + 1]; out[o++] = px[i]; out[o++] = px[i + 3]; }
  return new Blob([out as BlobPart], { type: 'image/x-tga' });
}

/** The picture as a file's bytes. `bg`: a CSS color to draw it on, or null to keep its transparency. `quality`: 1–100 (JPEG, WebP). */
export async function encodeImage(src: HTMLCanvasElement, fmt: ImgFmt, quality: number, bg: string | null): Promise<Blob> {
  let c = src;
  if (bg) { c = mkCanvas(src.width, src.height); const x = cx(c); x.fillStyle = bg; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0); }
  if (fmt === 'bmp') return bmp(c);
  if (fmt === 'tga') return tga(c);
  const f = imgFormat(fmt), q = Math.max(0.01, Math.min(1, quality / 100));
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, f.mime, f.lossy ? q : undefined));
  if (!blob || blob.type !== f.mime) throw new Error(`This browser cannot save ${f.label}`);
  return blob;
}
