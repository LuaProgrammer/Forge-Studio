/**
 * Minimal PNG encoder for straight (non-premultiplied) RGBA.
 *
 * Canvas `toBlob` can't keep color in fully transparent pixels (canvas pixels are
 * premultiplied), which would throw away the alpha edge-bleed. Encoding the raw buffer
 * ourselves preserves it. Uses the browser's native zlib (`CompressionStream('deflate')`).
 */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(cs);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/** Encode RGBA8 pixels (row-major, straight alpha) as a PNG blob. Uses the "Sub" filter per row. */
export async function encodePNG(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): Promise<Blob> {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const o = y * (stride + 1), r = y * stride;
    raw[o] = 1; // Sub filter
    for (let x = 0; x < stride; x++) raw[o + 1 + x] = (rgba[r + x] - (x >= 4 ? rgba[r + x - 4] : 0)) & 0xff;
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array(0))];
  return new Blob(parts as BlobPart[], { type: 'image/png' });
}

/**
 * Encode a large picture as a PNG one strip of rows at a time: each strip is filtered and streamed through the
 * compressor, so only one strip of raw pixels is held at once. `strip(y, h)` returns rows [y, y + h) as RGBA8.
 */
export async function encodePNGStrips(width: number, height: number, rows: number, strip: (y: number, h: number) => Uint8Array | Uint8ClampedArray): Promise<Blob> {
  const stride = width * 4;
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  const parts: BlobPart[] = [];
  // Read the compressed bytes as they come; each piece becomes an IDAT chunk.
  const reading = (async () => {
    const reader = cs.readable.getReader();
    for (;;) { const { value, done } = await reader.read(); if (done) break; if (value?.length) parts.push(chunk('IDAT', value) as BlobPart); }
  })();
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(rows, height - y), px = strip(y, h);
    const raw = new Uint8Array((stride + 1) * h);
    for (let j = 0; j < h; j++) {
      const o = j * (stride + 1), r = j * stride;
      raw[o] = 1; // Sub filter
      for (let x = 0; x < stride; x++) raw[o + 1 + x] = (px[r + x] - (x >= 4 ? px[r + x - 4] : 0)) & 0xff;
    }
    await writer.write(raw);
    await new Promise<void>((res) => setTimeout(res, 0));
  }
  await writer.close();
  await reading;
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6;
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), ...parts, chunk('IEND', new Uint8Array(0))] as BlobPart[], { type: 'image/png' });
}
