import { BRAND } from '../brand';
// WebGL2 renderer plus the render-target helpers every texture operation uses.
import * as THREE from 'three';

export let renderer: THREE.WebGLRenderer;
export let FLOAT_OK = false;
export let HF: THREE.TextureDataType = THREE.UnsignedByteType;
export let MAX_ANISO = 1;

export function initRenderer(canvas: HTMLCanvasElement) {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  if (!renderer.capabilities.isWebGL2) throw new Error(`${BRAND.name} needs WebGL 2.`);
  const gl = renderer.getContext();
  FLOAT_OK = !!gl.getExtension('EXT_color_buffer_float');
  HF = FLOAT_OK ? THREE.HalfFloatType : THREE.UnsignedByteType;
  MAX_ANISO = renderer.capabilities.getMaxAnisotropy();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x000000, 0);
  // running out of graphics memory (big texture sets) loses the WebGL context: say so instead of showing a black model
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    const d = document.createElement('div'); d.className = 'gl-lost';
    d.innerHTML = '<b>The graphics card ran out of memory</b><p>This usually happens with 4096 × 4096 texture sets, especially several of them. Your work up to the last autosave is safe: reload the page, choose to recover it, and set the texture set size to 2048 in Texture set settings.</p><button class="btn primary" onclick="location.reload()">Reload</button>';
    document.body.appendChild(d);
  });
  return renderer;
}

export type RT = THREE.WebGLRenderTarget & { _bytes: number };
/** Memory held by the app's render targets (layers, channels, history, caches), in bytes. */
export const GPU = { bytes: 0 };
export function makeRT(w: number, h: number, o: { type?: THREE.TextureDataType; mip?: boolean; nearest?: boolean; depth?: boolean; repeat?: boolean } = {}): RT {
  const type = o.type ?? THREE.UnsignedByteType;
  const rt = new THREE.WebGLRenderTarget(w, h, {
    type, format: THREE.RGBAFormat, depthBuffer: !!o.depth, stencilBuffer: false,
    minFilter: o.mip ? THREE.LinearMipmapLinearFilter : o.nearest ? THREE.NearestFilter : THREE.LinearFilter,
    magFilter: o.nearest ? THREE.NearestFilter : THREE.LinearFilter, generateMipmaps: !!o.mip,
    wrapS: o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping, wrapT: o.repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
  }) as RT;
  rt.texture.colorSpace = THREE.NoColorSpace;
  if (o.mip) rt.texture.anisotropy = Math.min(8, MAX_ANISO);
  rt._bytes = w * h * (type === THREE.UnsignedByteType ? 4 : type === THREE.HalfFloatType ? 8 : 16);
  // live total for the status bar (each target counted until it is disposed)
  GPU.bytes += rt._bytes; const disp = rt.dispose.bind(rt); let gone = false;
  rt.dispose = () => { if (!gone) { gone = true; GPU.bytes -= rt._bytes; } disp(); };
  return rt;
}

export const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const fsScene = new THREE.Scene();
const fsQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
fsQuad.frustumCulled = false; fsScene.add(fsQuad);
const uvScene = new THREE.Scene();

/** Full-screen pass into target (null = screen). */
export function pass(mat: THREE.Material, target: THREE.WebGLRenderTarget | null) {
  fsQuad.material = mat;
  renderer.setRenderTarget(target);
  renderer.render(fsScene, fsCam);
}

/** Render a mesh into texture space (its UVs become clip-space positions). */
export function renderUV(mat: THREE.Material, target: THREE.WebGLRenderTarget, mesh: THREE.Mesh, accumulate = false) {
  mesh.material = mat;
  uvScene.clear(); uvScene.add(mesh);
  const ac = renderer.autoClear; renderer.autoClear = !accumulate;
  renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 0);
  renderer.render(uvScene, fsCam);
  renderer.autoClear = ac;
}

export function readRT(rt: THREE.WebGLRenderTarget, w = rt.width, h = rt.height): Uint8Array {
  const px = new Uint8Array(w * h * 4);
  // a background read that is still waiting leaves its buffer bound, and then a direct read gives nothing but zeros
  const gl = renderer.getContext() as WebGL2RenderingContext; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  renderer.readRenderTargetPixels(rt, 0, 0, w, h, px);
  return px;
}

/** GPU texture rows are bottom-up; image rows top-down. */
/** PNG bytes of GPU pixels (rows bottom-up), without going through a canvas when the server encodes natively. */
export function pixelsBlob(px: Uint8Array, w: number, h: number): Promise<Blob> {
  if (nativeEncode.on) return encodeNative({ px, w, h }).catch(() => { nativeEncode.on = false; return canvasBlob(pixelsToCanvas(px, w, h)); });
  return canvasBlob(pixelsToCanvas(px, w, h));
}
export function pixelsToCanvas(px: Uint8Array, w: number, h: number) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!; const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  ctx.putImageData(img, 0, 0);
  // a canvas keeps colors premultiplied: where alpha is 0 the color would be lost (black). Keep the straight pixels
  // so PNG export can write them exactly (holes keep their color, which also avoids dark fringes in game).
  let hasAlpha = false; for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 255) { hasAlpha = true; break; }
  if (hasAlpha) (c as any).__straight = { data: img.data, w, h };
  (c as any).__raw = { px, w, h };
  return c;
}
/** In the desktop app the built-in server encodes PNGs natively (faster, and several at once on all cores). */
export const nativeEncode = { on: false };
async function encodeNative(raw: { px: Uint8Array; w: number; h: number }) {
  const r = await fetch(`/api/encode-png?w=${raw.w}&h=${raw.h}&flip=1`, { method: 'POST', body: raw.px as any });
  if (!r.ok) throw new Error('native encode failed');
  return await r.blob();
}
export const canvasBlob = (c: HTMLCanvasElement, type = 'image/png', q?: number): Promise<Blob> => {
  const raw = (c as any).__raw;
  if (nativeEncode.on && raw && type === 'image/png') return encodeNative(raw).catch(() => { nativeEncode.on = false; return canvasBlob(c, type, q); });
  const st = (c as any).__straight; if (st && type === 'image/png') return encodePNG(st.data, st.w, st.h);
  return new Promise<Blob>((r, j) => c.toBlob((b) => (b ? r(b) : j(new Error('Could not encode image'))), type, q));
};
/** Straight-alpha RGBA PNG (no premultiplication), deflated with the browser's CompressionStream. */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length); const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i); out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
}
export async function encodePNG(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Promise<Blob> {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1); }
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer); dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return new Blob([sig, chunk('IHDR', ihdr), chunk('IDAT', z), chunk('IEND', new Uint8Array())], { type: 'image/png' });
}

/** Load an image file into a raw (non color-managed) texture, row 0 = bottom. */
/** `pre`: colors multiplied by their opacity, so edges stay clean when it is drawn smaller (texture.userData.pre; only decals' vector drawings). */
export async function imageTexture(blob: Blob | HTMLCanvasElement, maxSize = 4096, repeat = false, pre = false) {
  const premultiplyAlpha = pre ? 'premultiply' : 'none';
  let bmp = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha, colorSpaceConversion: 'none' });
  if (Math.max(bmp.width, bmp.height) > maxSize) {
    const s = maxSize / Math.max(bmp.width, bmp.height);
    const w = Math.max(1, Math.round(bmp.width * s)), hh = Math.max(1, Math.round(bmp.height * s));
    const b2 = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha, colorSpaceConversion: 'none', resizeWidth: w, resizeHeight: hh, resizeQuality: 'high' });
    bmp.close(); bmp = b2;
  }
  const t = new THREE.Texture(bmp as any);
  t.flipY = false; t.colorSpace = THREE.NoColorSpace; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = Math.min(8, MAX_ANISO);
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.needsUpdate = true; if (pre) t.userData.pre = true;
  (t as any)._w = bmp.width; (t as any)._h = bmp.height;
  return t;
}
export function disposeImageTexture(t: THREE.Texture | null | undefined) {
  if (!t) return;
  const img = t.image as any;
  t.dispose();
  if (img && typeof img.close === 'function') img.close();
}
