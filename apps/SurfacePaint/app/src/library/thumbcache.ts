// Thumbnails kept on disk (Library/.cache/thumbs), so the shelf only loads small pictures and draws nothing. Each
// picture is named by a fingerprint of what it shows (the asset's settings, the preview model, and the version of the
// code that draws it), so a changed preset or an app update simply asks for a new name.
//
// Everything that shows a thumbnail just puts <img src="/thumbs/<key>.png" loading="lazy"> on screen. The browser only
// asks for the ones that scroll into view; a missing picture (an error event) is drawn then, stored, and every image
// with that name is pointed at it. Nothing else in the interface is rebuilt.
import { api } from '../io/api';

declare const __THUMB_VER__: string;
const VER = typeof __THUMB_VER__ === 'string' ? __THUMB_VER__ : 'dev';

/** A 32-hex-digit fingerprint of `parts` (and the drawing code's version). */
export function thumbKey(...parts: unknown[]): string {
  const s = VER + '\u0000' + parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join('\u0000');
  const h = [0x811c9dc5, 0x9e3779b1, 0x85ebca6b, 0xc2b2ae35];
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); for (let k = 0; k < 4; k++) h[k] = Math.imul(h[k] ^ c, 0x01000193 + k * 0x2f) ^ (h[k] >>> (13 + k)); }
  return h.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/** A per-model counter, raised when your preview model file is replaced so its pictures are drawn again. */
export function epoch(model: string): number { try { return +(localStorage.getItem('thumbEpoch:' + model) || 0); } catch { return 0; } }
export function bumpEpoch(model: string) { try { localStorage.setItem('thumbEpoch:' + model, String(epoch(model) + 1)); } catch { /* private window */ } }

type Draw = () => Promise<Blob | null>;
const drawers = new Map<string, Draw>();       // key → how to draw it, for the pictures handed out
const ready = new Map<string, string | null>(); // key → object URL drawn this session (null: no picture)
const queue: string[] = []; let busy = false;
let gate: () => Promise<void> = async () => {};
/** Something to wait for before each drawing (a project opening has the GPU first). */
export function setThumbGate(g: () => Promise<void>) { gate = g; }

/** The url of the picture for `key`: the one drawn this session, or the stored one (drawn on demand if missing). */
export function thumbUrl(key: string, draw: Draw): string | null {
  if (ready.has(key)) return ready.get(key)!;
  drawers.set(key, draw);
  return api.thumbUrl(key);
}
/** Draw it now if it is not stored (for tests and for pictures shown outside an <img>). */
export function requestThumb(key: string) { if (!ready.has(key) && !queue.includes(key) && drawers.has(key)) { queue.push(key); if (!busy) void drain(); } }

const listeners: ((key: string, url: string | null) => void)[] = [];
export function onThumbReady(f: (key: string, url: string | null) => void) { listeners.push(f); }

async function drain() {
  busy = true;
  try {
    let t0 = performance.now();
    while (queue.length) {
      await gate();
      const key = queue.pop()!;   // the newest first: what just scrolled into view
      const draw = drawers.get(key); let url: string | null = null;
      try {
        const b = draw ? await draw() : null;
        if (b) { url = URL.createObjectURL(b); api.putThumb(key, b).catch(() => {}); }
      } catch (e) { console.warn('thumbnail', key, e); }
      ready.set(key, url);
      for (const img of document.querySelectorAll<HTMLImageElement>(`img[src$="/thumbs/${key}.png"]`)) { if (url) img.src = url; img.classList.remove('tk-wait'); if (!url) img.classList.add('tk-none'); }
      for (const f of listeners) f(key, url);
      if (queue.length && performance.now() - t0 > 12) { await new Promise((r) => requestAnimationFrame(() => r(null))); t0 = performance.now(); }
    }
  } finally { busy = false; }
}

// a stored picture that is not there yet: hide the broken image and draw it
document.addEventListener('error', (e) => {
  const t = e.target; if (!(t instanceof HTMLImageElement)) return;
  const m = /\/thumbs\/([0-9a-f]{8,40})\.png$/.exec(t.getAttribute('src') || ''); if (!m || !drawers.has(m[1])) return;
  t.classList.add('tk-wait'); requestThumb(m[1]);
}, true);
