// Procedural materials as fill-layer materials: their tiles are textures with "pmat:" urls, built on the GPU when a
// layer asks for them. While a setting is dragged, a small preview is built first and the full size once it settles.
import * as THREE from 'three';
import { MaterialSource } from '../core/state';
import { RES } from '../core/core';
import { requestRender } from '../core/core';
import { bus } from '../util';
import { makeRT, pass, readRT, pixelsToCanvas, RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';
import { evaluate, disposeMaps, procDef, procDefaults, ProcDef, ProcMaps, PROC_DEFS } from './engine';
import './materials';
import { stackDef, type MatDoc } from './stack';
export { PROC_DEFS, procDef, procDefaults };

/** A procedural material's settings, kept with the layer (and in projects). `res` 0: the texture set's size. */
export interface ProcSettings { id: string; params: Record<string, any>; res: number; /** a Material Lab material: its layer stack */ stack?: MatDoc }
const CHS = ['color', 'rough', 'metal', 'height', 'normal', 'ao'] as const;

function hash(s: string) { let a = 0x811c9dc5, b = 0x9e3779b1; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13); } return (a >>> 0).toString(36) + (b >>> 0).toString(36); }
const registry = new Map<string, ProcSettings>();   // hash → settings
/** The material a fill layer uses for a procedural material with these settings. */
export function procMaterial(st: ProcSettings): MaterialSource | null {
  // a Material Lab stack: registered under its fingerprint (and carried along, so projects keep it)
  if (st.stack) { const sd = stackDef(st.stack); st = { ...st, id: sd.id }; }
  const def = procDef(st.id); if (!def) return null;
  const stack = (def as any).stack as MatDoc | undefined;
  const params = { ...procDefaults(def), ...st.params };
  const h = hash(JSON.stringify([st.id, params])); registry.set(h, { ...st, params });
  const res = st.res ? String(st.res) : 'auto';
  const maps: MaterialSource['maps'] = {};
  for (const c of [...CHS, ...((def as any).extra || [])]) (maps as any)[c] = { url: `pmat:${h}@${res}/${c}` };
  return { kind: 'procedural' as any, id: stack ? 'mat:' + def.id : 'mat:proc/' + def.id, name: def.name, maps, normalFormat: 'gl', source: 'Procedural', proc: { id: st.id, params, res: st.res || 0, ...(stack ? { stack } : {}) } } as MaterialSource;
}
export const isProc = (m: MaterialSource | null | undefined): m is MaterialSource & { proc: ProcSettings } => !!m && (m as any).kind === 'procedural' && !!(m as any).proc;
/** The size a procedural material is built at. */
export const procSize = (res: number) => Math.max(128, Math.min(4096, res || RES));

// ---------------------------------------------------------------- built tiles, by hash and size
interface Built { maps: ProcMaps; last: number }
const built = new Map<string, Built>();            // "hash@size"
const wanted = new Map<string, number>();          // "hash@size" → when it was last asked for
const PREVIEW = 256;
const latest = new Map<string, Built>();   // material id → its last build
/** The texture for a "pmat:" url, or null while it is built (a 'tex-loaded' event fires when it is ready). A smaller
 *  build of the same material stands in meanwhile. */
export function procTex(url: string): THREE.Texture | null {
  const m = /^pmat:([^@]+)@([^/]+)\/(\w+)$/.exec(url); if (!m) return null;
  const st = registry.get(m[1]); if (!st) return null;
  const n = m[2] === 'auto' ? procSize(0) : procSize(+m[2]); const ch = m[3] as keyof ProcMaps;
  const key = `${m[1]}@${n}`; const b = built.get(key);
  if (b) { b.last = performance.now(); return b.maps[ch]?.texture ?? null; }
  wanted.set(key, performance.now()); schedule();
  const pv = built.get(`${m[1]}@${PREVIEW}`) || [...built.entries()].find(([k]) => k.startsWith(m[1] + '@'))?.[1];
  if (pv) { pv.last = performance.now(); return pv.maps[ch]?.texture ?? null; }
  // nothing of these settings yet (a slider is moving): the last build of the same material stands in, so the layer
  // does not flash empty
  const prev = latest.get(st.id); if (prev && [...built.values()].includes(prev)) return prev.maps[ch]?.texture ?? null;
  return null;
}
let timer = 0; let lastAsk = 0;
function schedule() { lastAsk = performance.now(); if (!timer) timer = window.setTimeout(run, 16); }
function run() {
  timer = 0; if (!wanted.size) return;
  // newest first; while settings are still changing, a quick preview, and the full size once they settle (200 ms)
  const [key] = [...wanted.entries()].sort((a, b) => b[1] - a[1])[0];
  const [h, ns] = key.split('@'); const n = +ns; const st = registry.get(h);
  const def = st ? procDef(st.id) : null;
  if (!st || !def) { wanted.delete(key); timer = window.setTimeout(run, 0); return; }
  // a Material Lab material waits for its Library pictures (getTex starts loading them)
  if ((def as any).ready && !(def as any).ready()) { timer = window.setTimeout(run, 150); return; }
  const settling = performance.now() - lastAsk < 200;
  const pkey = `${h}@${PREVIEW}`;
  if (n > PREVIEW && !built.has(pkey) && ![...built.keys()].some((k) => k.startsWith(h + '@'))) build(def, st, pkey, PREVIEW);
  else if (settling && n > PREVIEW) { timer = window.setTimeout(run, 60); return; }
  else { build(def, st, key, n); wanted.delete(key); }
  // older requests for other settings of the same drag are dropped once a newer one exists
  for (const [k, t] of wanted) if (performance.now() - t > 1500) wanted.delete(k);
  if (wanted.size) timer = window.setTimeout(run, 16);
}
function build(def: ProcDef, st: ProcSettings, key: string, n: number) {
  try { const b: Built = { maps: evaluate(def, st.params, n), last: performance.now() }; built.set(key, b); latest.set(def.id, b); }
  catch (e) { console.error('procedural material', def.id, e); return; }
  trim(); bus.emit('tex-loaded', 'pmat:' + key); requestRender();
}
/** Keep the recently used builds (a few materials at full size, previews are small). */
function trim() {
  const ents = [...built.entries()].sort((a, b) => b[1].last - a[1].last);
  let big = 0, small = 0;
  for (const [k, b] of ents) {
    const n = +k.split('@')[1]; const over = n > PREVIEW ? ++big > 6 : ++small > 30;
    if (over) { disposeMaps(b.maps); built.delete(k); }
  }
}
/** Build right away (thumbnails, tests). */
export function procBuildNow(st: ProcSettings, n: number): ProcMaps | null {
  const def = procDef(st.id); if (!def) return null;
  return evaluate(def, { ...procDefaults(def), ...st.params }, n);
}

// ---------------------------------------------------------------- small pictures of a tile (for slots in the panels)
const thumbs = new Map<string, string>();
let thumbRT: RT | null = null;
const shrink = passMat(`uniform sampler2D uA; varying vec2 vUv; void main(){ gl_FragColor = vec4(texture2D(uA, vUv).rgb, 1.0); }`, { uA: { value: null } });
/** An image url for showing a tile in the interface ("pmat:" urls are not files); '' until it is built. */
export function procDisplayUrl(url: string, N = 96): string {
  if (!url.startsWith('pmat:')) return url;
  const k = url + '#' + N; const c = thumbs.get(k); if (c) return c;
  const t = procTex(url); if (!t) return '';
  if (!thumbRT || thumbRT.width !== N) { thumbRT?.dispose(); thumbRT = makeRT(N, N); }
  shrink.uniforms.uA.value = t; pass(shrink, thumbRT); shrink.uniforms.uA.value = null;
  const u = pixelsToCanvas(readRT(thumbRT, N, N), N, N).toDataURL();
  thumbs.set(k, u); if (thumbs.size > 200) thumbs.delete(thumbs.keys().next().value!);
  return u;
}
