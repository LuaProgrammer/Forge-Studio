// Animation files made of whole pictures, written here without a library: animated WebP, animated PNG and QuickTime MOV with
// PNG frames (lossless, with transparency; video editors take it). Each takes finished PNG or WebP files, one per frame.
const enc = new TextEncoder();
/** Bytes, numbers and texts one after another. `u(value, size)` is big-endian, `l` little-endian. */
const u = (v: number, n: number) => { const b = new Uint8Array(n); for (let i = n - 1; i >= 0; i--) { b[i] = v % 256; v = Math.floor(v / 256); } return b; };
const l = (v: number, n: number) => u(v, n).reverse();
const join = (...parts: (Uint8Array | string)[]) => { const ps = parts.map((p) => (typeof p === 'string' ? enc.encode(p) : p)), out = new Uint8Array(ps.reduce((s, p) => s + p.length, 0)); let at = 0; for (const p of ps) { out.set(p, at); at += p.length; } return out; };
const text = (b: Uint8Array, at: number, n = 4) => String.fromCharCode(...b.subarray(at, at + n));

/* ---------- animated WebP ---------- */
const riff = (id: string, data: Uint8Array) => join(id, l(data.length, 4), data, data.length & 1 ? new Uint8Array(1) : new Uint8Array(0));
export function animatedWebP(frames: Uint8Array[], W: number, H: number, delays: number[]): Blob {
  let alpha = false;
  const parts = frames.map((f, i) => {
    // A single picture is RIFF · WEBP · chunks; a frame keeps its pixels (and their transparency) only.
    const keep: Uint8Array[] = [];
    for (let at = 12; at + 8 <= f.length;) { const id = text(f, at), n = f[at + 4] | (f[at + 5] << 8) | (f[at + 6] << 16) | (f[at + 7] << 24), end = at + 8 + n + (n & 1); if (id === 'ALPH' || id === 'VP8 ' || id === 'VP8L') keep.push(f.subarray(at, end)); if (id === 'ALPH' || (id === 'VP8L' && (f[at + 12] & 0x10))) alpha = true; at = end; }
    // (No blending: each frame replaces the one before.)
    return riff('ANMF', join(l(0, 3), l(0, 3), l(W - 1, 3), l(H - 1, 3), l(delays[i], 3), l(2, 1), ...keep));
  });
  const body = [riff('VP8X', join(l(alpha ? 0x12 : 0x02, 1), l(0, 3), l(W - 1, 3), l(H - 1, 3))), riff('ANIM', join(l(0, 4), l(0, 2))), ...parts];
  const size = 4 + body.reduce((s, b) => s + b.length, 0);
  return new Blob([join('RIFF', l(size, 4), 'WEBP'), ...body] as BlobPart[], { type: 'image/webp' });
}

/* ---------- animated PNG ---------- */
let table: Uint32Array | null = null;
function crc(b: Uint8Array) {
  if (!table) { table = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } }
  let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = table[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;
}
const chunk = (id: string, data: Uint8Array) => { const b = join(id, data); return join(u(data.length, 4), b, u(crc(b), 4)); };
const pngChunks = (f: Uint8Array) => { const out: { id: string; data: Uint8Array }[] = []; for (let at = 8; at + 8 <= f.length;) { const n = ((f[at] << 24) | (f[at + 1] << 16) | (f[at + 2] << 8) | f[at + 3]) >>> 0; out.push({ id: text(f, at + 4), data: f.subarray(at + 8, at + 8 + n) }); at += 12 + n; } return out; };
/** `fps` may have decimals; every frame lasts 1000 / (1000 · fps) of a second. */
export function animatedPNG(frames: Uint8Array[], W: number, H: number, fps: number): Blob {
  const den = Math.round(fps * 100) <= 65535 ? Math.round(fps * 100) : Math.round(fps), num = Math.round(den / fps);
  const out: Uint8Array[] = [frames[0].subarray(0, 8)]; let seq = 0;
  frames.forEach((f, i) => {
    const cs = pngChunks(f);
    if (!i) out.push(chunk('IHDR', cs[0].data), chunk('acTL', join(u(frames.length, 4), u(0, 4))));
    out.push(chunk('fcTL', join(u(seq++, 4), u(W, 4), u(H, 4), u(0, 4), u(0, 4), u(num, 2), u(den, 2), u(0, 1), u(0, 1))));
    for (const c of cs) if (c.id === 'IDAT') out.push(i ? chunk('fdAT', join(u(seq++, 4), c.data)) : chunk('IDAT', c.data));
  });
  out.push(chunk('IEND', new Uint8Array(0)));
  return new Blob(out as BlobPart[], { type: 'image/png' });
}

/* ---------- QuickTime MOV with PNG frames ---------- */
const box = (id: string, ...parts: (Uint8Array | string)[]) => { const b = join(...parts); return join(u(b.length + 8, 4), id, b); };
export function movPNG(frames: Uint8Array[], W: number, H: number, fps: number): Blob {
  // Time is counted in 600ths of a second where that is exact, else in frames · 1000.
  const scale = Math.abs(600 / fps - Math.round(600 / fps)) < 1e-9 ? 600 : Math.round(fps * 1000), step = Math.round(scale / fps), n = frames.length, dur = n * step, zero = (k: number) => new Uint8Array(k);
  const bytes = frames.reduce((s, f) => s + f.length, 0), big = bytes > 0xfffffff0, head = box('ftyp', 'qt  ', u(0x200, 4), 'qt  ');
  const mdat = big ? join(u(1, 4), 'mdat', u(bytes + 16, 8)) : join(u(bytes + 8, 4), 'mdat');
  let at = head.length + mdat.length; const places = frames.map((f) => { const p = at; at += f.length; return p; });
  const matrix = join(u(0x10000, 4), zero(12), u(0x10000, 4), zero(12), u(0x40000000, 4));
  const stsd = box('stsd', u(0, 4), u(1, 4), box('png ', zero(6), u(1, 2), zero(4), 'MFrg', u(512, 4), u(512, 4), u(W, 2), u(H, 2), u(72 * 65536, 4), u(72 * 65536, 4), u(0, 4), u(1, 2), u(3, 1), 'PNG', zero(28), u(32, 2), u(0xffff, 2)));
  const stbl = box('stbl', stsd, box('stts', u(0, 4), u(1, 4), u(n, 4), u(step, 4)), box('stsc', u(0, 4), u(1, 4), u(1, 4), u(1, 4), u(1, 4)),
    box('stsz', u(0, 4), u(0, 4), u(n, 4), ...frames.map((f) => u(f.length, 4))), box(big ? 'co64' : 'stco', u(0, 4), u(n, 4), ...places.map((p) => u(p, big ? 8 : 4))));
  const handler = (kind: string, sub: string, name: string) => box('hdlr', u(0, 4), kind, sub, zero(12), u(name.length, 1), name);
  const minf = box('minf', box('vmhd', u(1, 4), u(0x40, 2), u(0x8000, 2), u(0x8000, 2), u(0x8000, 2)), handler('dhlr', 'url ', 'DataHandler'), box('dinf', box('dref', u(0, 4), u(1, 4), box('url ', u(1, 4)))), stbl);
  const mdia = box('mdia', box('mdhd', u(0, 4), zero(8), u(scale, 4), u(dur, 4), u(0, 2), u(0, 2)), handler('mhlr', 'vide', 'VideoHandler'), minf);
  const trak = box('trak', box('tkhd', u(0xf, 4), zero(8), u(1, 4), zero(4), u(dur, 4), zero(8), u(0, 2), u(0, 2), u(0, 2), zero(2), matrix, u(W * 65536, 4), u(H * 65536, 4)), mdia);
  const moov = box('moov', box('mvhd', u(0, 4), zero(8), u(scale, 4), u(dur, 4), u(0x10000, 4), u(0x100, 2), zero(10), matrix, zero(24), u(2, 4)), trak);
  return new Blob([head, mdat, ...frames, moov] as BlobPart[], { type: 'video/quicktime' });
}
