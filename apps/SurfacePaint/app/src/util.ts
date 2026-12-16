// Small shared helpers: DOM, math, colors, events.

export const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector(s) as T;
export const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => Array.from(r.querySelectorAll(s)) as T[];
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const esc = (s: unknown) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

export function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
export function rgbToHex(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((x) => Math.round(clamp(x, 0, 1) * 255).toString(16).padStart(2, '0')).join('');
}
export const isHex = (s: string) => /^#?[0-9a-f]{6}$/i.test(s.trim());
export const normHex = (s: string) => '#' + s.trim().replace('#', '').toLowerCase();

let down = false;
if (typeof window !== 'undefined') { const set = (v: boolean) => (e: PointerEvent) => { if (e.isPrimary) down = v; }; window.addEventListener('pointerdown', set(true), true); for (const k of ['pointerup', 'pointercancel'] as const) window.addEventListener(k, set(false), true); }
/** Run `fn` after `ms` without another change; a drag counts as one change however long it pauses. Returns what stops it. */
export function settled(ms: number, fn: () => void): () => void {
  let t = window.setTimeout(function go() { if (down) t = window.setTimeout(go, 120); else fn(); }, ms);
  return () => clearTimeout(t);
}

/** Build a DOM element: h('div.cls#id', {attrs}, children) */
export function h<K extends keyof HTMLElementTagNameMap>(sel: K | string, attrs: Record<string, any> = {}, ...kids: any[]): HTMLElement {
  const m = sel.match(/^([a-z0-9]+)?((?:[.#][\w-]+)*)$/i);
  const el = document.createElement((m && m[1]) || 'div');
  if (m && m[2]) for (const part of m[2].match(/[.#][\w-]+/g) || []) {
    if (part[0] === '.') el.classList.add(part.slice(1)); else el.id = part.slice(1);
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, String(sv)); else (el.style as any)[sk] = sv; } }
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'class') el.className = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of kids.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Tiny typed event bus */
type Handler = (...a: any[]) => void;
class Bus {
  private m = new Map<string, Set<Handler>>();
  on(ev: string, fn: Handler) { if (!this.m.has(ev)) this.m.set(ev, new Set()); this.m.get(ev)!.add(fn); return () => this.m.get(ev)!.delete(fn); }
  emit(ev: string, ...a: any[]) { const s = this.m.get(ev); if (s) for (const fn of [...s]) { try { fn(...a); } catch (e) { console.error(e); } } }
}
export const bus = new Bus();

export function debounce<F extends (...a: any[]) => void>(fn: F, ms: number) {
  let t = 0 as any;
  const d = (...a: any[]) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  (d as any).flush = () => { clearTimeout(t); fn(); };
  return d as F & { flush(): void };
}

export function fmtBytes(n: number) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
export function fmtAgo(t: number) {
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 50) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return new Date(t).toLocaleDateString();
}
export const uid = (() => { let i = 1; return () => i++; })();
export const randKey = () => Math.random().toString(36).slice(2, 10);

// RGB <-> HSV (all 0..1)
export function rgb2hsv(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d > 1e-6) {
    if (mx === r) hh = ((g - b) / d) % 6; else if (mx === g) hh = (b - r) / d + 2; else hh = (r - g) / d + 4;
    hh /= 6; if (hh < 0) hh += 1;
  }
  return [hh, mx > 0 ? d / mx : 0, mx];
}
export function hsv2rgb(hh: number, s: number, v: number): [number, number, number] {
  const f = (n: number) => { const k = (n + hh * 6) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}
