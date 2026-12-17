// Loads image files (library maps, embedded project images, brush alphas) into GPU textures, with a small cache.
import type * as THREE from 'three';
import { imageTexture, disposeImageTexture } from '../gl/gpu';
import { bus } from '../util';

interface Entry { tex: THREE.Texture | null; p: Promise<THREE.Texture | null>; err?: string; last: number; hasAlpha?: boolean }
const cache = new Map<string, Entry>();
export const embedBlobs = new Map<string, Blob>(); // key -> original image bytes (saved inside projects)
import { RES } from './core';
import { procBlob } from '../painting/procbrush';
import { procTex } from '../proc/procmat';
const maxSize = () => Math.max(2048, RES); // library maps: 2K, or full size for a 4K texture set

/** Drawings kept as vectors (decals/svgdecal.ts), drawn at the size their url names. */
export const vectorPicture = { draw: null as null | ((url: string) => Promise<HTMLCanvasElement>) };

async function load(url: string, e: Entry) {
  try {
    // procedural brushes are drawn from their settings (the url holds them)
    let blob: Blob | HTMLCanvasElement | null; const vec = url.startsWith('svg:');
    if (url.startsWith('proc:')) { blob = await procBlob(url); if (!blob) throw new Error('Unknown procedural brush'); }
    else if (vec) blob = await vectorPicture.draw!(url);
    else {
      const r = await fetch(url);
      if (!r.ok) throw new Error(r.status === 404 ? 'File not found' : r.statusText);
      blob = await r.blob();
    }
    const t = await imageTexture(blob, vec ? 8192 : maxSize(), true, vec);
    e.tex = t; e.last = performance.now();
    bus.emit('tex-loaded', url);
    return t;
  } catch (err: any) {
    e.err = err?.message || String(err);
    bus.emit('tex-failed', url, e.err);
    return null;
  }
}

/** Returns the texture when ready, or null while it loads (a 'tex-loaded' event fires when done). */
export function getTex(url: string): THREE.Texture | null {
  if (url.startsWith('pmat:')) return procTex(url);   // a procedural material's tile, built on the GPU
  let e = cache.get(url);
  if (!e) { e = { tex: null, p: null as any, last: performance.now() }; cache.set(url, e); e.p = load(url, e); }
  e.last = performance.now();
  return e.tex;
}
/** The picture if it is here already; asks for nothing. */
export const readyTex = (url: string): THREE.Texture | null => { const e = cache.get(url); if (e?.tex) e.last = performance.now(); return e?.tex ?? null; };
export function texError(url: string) { return cache.get(url)?.err || null; }
export function loadTex(url: string): Promise<THREE.Texture | null> { getTex(url); return cache.get(url)!.p; }

/** Drop textures no layer uses any more (keeps a few recent ones for quick undo). */
export function syncTextures(needed: Set<string>, keep = 6) {
  const unused = [...cache.entries()].filter(([u, e]) => !needed.has(u) && e.tex).sort((a, b) => b[1].last - a[1].last);
  for (const [u, e] of unused.slice(keep)) { disposeImageTexture(e.tex); cache.delete(u); }
}
