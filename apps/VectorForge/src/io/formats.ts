// More file formats for export (VectorCraft writes these too): SVGZ (gzipped SVG), BMP (32-bit with alpha), TIFF
// (uncompressed RGBA, unassociated alpha) and ICO (Windows icon: PNG images at several sizes in one file).
import { encodePNG } from './png-encode';

async function gzip(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** SVG text, gzipped (.svgz). */
export async function encodeSVGZ(svg: string): Promise<Blob> {
  return new Blob([await gzip(new TextEncoder().encode(svg)) as BlobPart], { type: 'image/svg+xml' });
}

/** 32-bit BMP with alpha (BITMAPV4HEADER, BGRA masks), rows bottom-up. Straight-alpha RGBA in. */
export function encodeBMP(px: Uint8Array | Uint8ClampedArray, w: number, h: number): Blob {
  const head = 14 + 108, size = head + w * h * 4;
  const b = new Uint8Array(size), v = new DataView(b.buffer);
  b[0] = 0x42; b[1] = 0x4d; v.setUint32(2, size, true); v.setUint32(10, head, true);
  v.setUint32(14, 108, true); v.setInt32(18, w, true); v.setInt32(22, h, true); v.setUint16(26, 1, true); v.setUint16(28, 32, true);
  v.setUint32(30, 3, true); v.setUint32(34, w * h * 4, true); v.setInt32(38, 3780, true); v.setInt32(42, 3780, true);
  // Channel masks (R, G, B, A) and the sRGB color space.
  v.setUint32(54, 0x00ff0000, true); v.setUint32(58, 0x0000ff00, true); v.setUint32(62, 0x000000ff, true); v.setUint32(66, 0xff000000, true);
  v.setUint32(70, 0x73524742, true);
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4, dst = head + y * w * 4;
    for (let x = 0; x < w; x++) { const s = src + x * 4, d = dst + x * 4; b[d] = px[s + 2]; b[d + 1] = px[s + 1]; b[d + 2] = px[s]; b[d + 3] = px[s + 3]; }
  }
  return new Blob([b], { type: 'image/bmp' });
}

/** Uncompressed RGBA TIFF (baseline, unassociated alpha). Straight-alpha RGBA in. */
export function encodeTIFF(px: Uint8Array | Uint8ClampedArray, w: number, h: number, dpi = 96): Blob {
  const tags: [number, number, number, number | number[]][] = []; // tag, type, count, value(s)
  const SHORT = 3, LONG = 4, RATIONAL = 5;
  const dataLen = w * h * 4;
  // Layout: header (8) | pixel data | bits-per-sample (4 shorts) | resolutions (2 rationals) | IFD.
  const bpsAt = 8 + dataLen, resAt = bpsAt + 8, ifdAt = resAt + 16;
  tags.push([256, LONG, 1, w], [257, LONG, 1, h], [258, SHORT, 4, bpsAt], [259, SHORT, 1, 1], [262, SHORT, 1, 2], [273, LONG, 1, 8],
    [277, SHORT, 1, 4], [278, LONG, 1, h], [279, LONG, 1, dataLen], [282, RATIONAL, 1, resAt], [283, RATIONAL, 1, resAt + 8], [284, SHORT, 1, 1], [296, SHORT, 1, 2], [338, SHORT, 1, 2]);
  const size = ifdAt + 2 + tags.length * 12 + 4;
  const b = new Uint8Array(size), v = new DataView(b.buffer);
  b[0] = 0x49; b[1] = 0x49; v.setUint16(2, 42, true); v.setUint32(4, ifdAt, true);
  b.set(px, 8);
  for (let i = 0; i < 4; i++) v.setUint16(bpsAt + i * 2, 8, true);
  v.setUint32(resAt, dpi, true); v.setUint32(resAt + 4, 1, true); v.setUint32(resAt + 8, dpi, true); v.setUint32(resAt + 12, 1, true);
  v.setUint16(ifdAt, tags.length, true);
  tags.forEach(([tag, type, count, val], i) => {
    const o = ifdAt + 2 + i * 12;
    v.setUint16(o, tag, true); v.setUint16(o + 2, type, true); v.setUint32(o + 4, count, true);
    if (type === SHORT && count === 1) v.setUint16(o + 8, val as number, true); else v.setUint32(o + 8, val as number, true);
  });
  v.setUint32(ifdAt + 2 + tags.length * 12, 0, true);
  return new Blob([b], { type: 'image/tiff' });
}

/** The sizes an icon holds. */
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
/** A Windows icon: the picture (any size, centered and fitted into squares) as PNGs at `sizes`. */
export async function encodeICO(src: CanvasImageSource & { width: number; height: number }, sizes = ICO_SIZES): Promise<Blob> {
  const pngs: Uint8Array[] = [];
  for (const s of sizes) {
    const c = document.createElement('canvas'); c.width = s; c.height = s;
    const cx = c.getContext('2d')!;
    const k = Math.min(s / src.width, s / src.height), w = src.width * k, h = src.height * k;
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(src, (s - w) / 2, (s - h) / 2, w, h);
    const px = cx.getImageData(0, 0, s, s).data;
    pngs.push(new Uint8Array(await (await encodePNG(px, s, s)).arrayBuffer()));
  }
  const head = 6 + sizes.length * 16;
  const total = head + pngs.reduce((a, p) => a + p.length, 0);
  const b = new Uint8Array(total), v = new DataView(b.buffer);
  v.setUint16(2, 1, true); v.setUint16(4, sizes.length, true);
  let at = head;
  sizes.forEach((s, i) => {
    const o = 6 + i * 16;
    b[o] = s >= 256 ? 0 : s; b[o + 1] = s >= 256 ? 0 : s; v.setUint16(o + 4, 1, true); v.setUint16(o + 6, 32, true);
    v.setUint32(o + 8, pngs[i].length, true); v.setUint32(o + 12, at, true);
    b.set(pngs[i], at); at += pngs[i].length;
  });
  return new Blob([b], { type: 'image/x-icon' });
}
