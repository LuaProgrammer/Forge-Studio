// A large preview that pops up beside a thumbnail when you rest the mouse on it (like Substance): layer, mask and
// effect thumbnails, Library cards, picker items and the image slots in Properties.
//
//   - elements can register their own source: hoverPreview(el, () => canvas | url | null, caption?, description?)
//   - any <img> inside .card-img, .pk-it, .pk-btn, .slot-thumb or .acell gets one automatically (its own picture,
//     the card's name, and the rest of its tooltip as the description).
// The name and description sit in a strip under the picture, never over it; the small system tooltip of the element
// is held back while the preview is open (so it cannot cover the picture either).
import { h } from '../util';

type Src = HTMLCanvasElement | string | null;
type Info = { src: () => Src; cap?: () => string; desc?: () => string };
const reg = new WeakMap<Element, Info>();
const AUTO = '.card-img, .pk-it, .pk-btn, .slot-thumb, .acell';
const DELAY = 380;

let tip: HTMLElement | null = null; let timer = 0; let over: Element | null = null;

/** Give an element a hover preview (the source is asked for when the preview opens, so it can render on demand). */
export function hoverPreview(el: HTMLElement, src: () => Src, cap?: () => string, desc?: () => string) { reg.set(el, { src, cap, desc }); el.classList.add('has-hpv'); }

/** Elements whose title was taken away while the preview is open, and the title to give back. */
let heldTitles: [Element, string][] = [];
const titleHolders = (el: Element) => { const out: Element[] = []; for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) if (e.hasAttribute('title')) { out.push(e); if (e.matches('.card, .pk-it, .pk-btn')) break; } for (const d of el.querySelectorAll('[title]')) out.push(d); return out; };
function releaseTitles() { for (const [e, t] of heldTitles) if (!e.hasAttribute('title')) e.setAttribute('title', t); heldTitles = []; }
export function hideHoverPreview() { clearTimeout(timer); timer = 0; tip?.remove(); tip = null; over = null; releaseTitles(); }

/** The description from an element's tooltip: its lines, without the one that repeats the name. */
function descFromTitle(el: Element, name: string) {
  const t = (el.closest('[title]')?.getAttribute('title') || el.querySelector('[title]')?.getAttribute('title') || '').trim();
  return t.split('\n').map((l) => l.trim()).filter((l) => l && l !== name).join('\n');
}
function sourceOf(el: Element): Info | null {
  const r = reg.get(el); if (r) return r;
  const img = el.querySelector('img') as HTMLImageElement | null;
  if (!img?.src) return null;
  const name = (el.closest('.card, .pk-it')?.querySelector('.card-name, span:not(.pk-ic)') as HTMLElement | null)?.textContent || '';
  const desc = descFromTitle(el, name);
  return { src: () => img.src, cap: name ? () => name : undefined, desc: desc ? () => desc : undefined };
}
function targetOf(t: EventTarget | null): Element | null {
  if (!(t instanceof Element)) return null;
  const own = t.closest('.has-hpv'); if (own) return own;
  const auto = t.closest(AUTO); return auto && auto.querySelector('img') ? auto : null;
}

function show(el: Element) {
  const s = sourceOf(el); if (!s || !el.isConnected) return;
  const v = s.src(); if (!v) return;
  tip?.remove();
  const pic = typeof v === 'string' ? h('img', { src: v, alt: '' }) : v;
  if (typeof v !== 'string') pic.classList.add('hpv-cv');
  const cap = s.cap?.(); const desc = s.desc?.();
  tip = h('div.hpv', { 'aria-hidden': 'true' }, h('div.hpv-pic', {}, pic),
    cap || desc ? h('div.hpv-info', {}, cap ? h('div.hpv-cap', { text: cap }) : '', desc ? h('div.hpv-desc', { text: desc }) : '') : '');
  document.body.appendChild(tip);
  // hold back the element's own small tooltip while the big preview shows the same text
  releaseTitles(); for (const e of titleHolders(el)) { heldTitles.push([e, e.getAttribute('title')!]); e.removeAttribute('title'); }
  // right beside the thumbnail; on the left when there is no room on the right; kept on screen
  const r = el.getBoundingClientRect(); const w = tip.offsetWidth, hh = tip.offsetHeight;
  let x = r.right + 10; if (x + w > innerWidth - 6) x = r.left - w - 10; x = Math.max(6, x);
  const y = Math.max(6, Math.min(innerHeight - hh - 6, r.top + r.height / 2 - hh / 2));
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}

document.addEventListener('pointerover', (e) => {
  if (e.pointerType === 'touch') return;
  const t = targetOf(e.target); if (t === over) return;
  hideHoverPreview(); if (!t) return;
  over = t; timer = window.setTimeout(() => show(t), DELAY);
}, true);
document.addEventListener('pointerdown', hideHoverPreview, true);
document.addEventListener('wheel', hideHoverPreview, { capture: true, passive: true });
document.addEventListener('dragstart', hideHoverPreview, true);
window.addEventListener('blur', hideHoverPreview);
