// A large preview that pops up beside a thumbnail when you rest the mouse on it (like Substance): layer, mask and
// effect thumbnails, Library cards, picker items and the image slots in Properties.
//
//   - elements can register their own source: hoverPreview(el, () => canvas | url | null, caption?)
//   - any <img> inside .card-img, .pk-it, .pk-btn, .slot-thumb or .acell gets one automatically (its own picture).
import { h } from '../util';

type Src = HTMLCanvasElement | string | null;
const reg = new WeakMap<Element, { src: () => Src; cap?: () => string }>();
const AUTO = '.card-img, .pk-it, .pk-btn, .slot-thumb, .acell';
const SIZE = 240, DELAY = 380;

let tip: HTMLElement | null = null; let timer = 0; let over: Element | null = null;

/** Give an element a hover preview (the source is asked for when the preview opens, so it can render on demand). */
export function hoverPreview(el: HTMLElement, src: () => Src, cap?: () => string) { reg.set(el, { src, cap }); el.classList.add('has-hpv'); }

export function hideHoverPreview() { clearTimeout(timer); timer = 0; tip?.remove(); tip = null; over = null; }

function sourceOf(el: Element): { src: () => Src; cap?: () => string } | null {
  const r = reg.get(el); if (r) return r;
  const img = el.querySelector('img') as HTMLImageElement | null;
  if (!img?.src) return null;
  const name = (el.closest('.card, .pk-it')?.querySelector('.card-name, span:not(.pk-ic)') as HTMLElement | null)?.textContent || '';
  return { src: () => img.src, cap: name ? () => name : undefined };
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
  const cap = s.cap?.();
  tip = h('div.hpv', { 'aria-hidden': 'true' }, h('div.hpv-pic', {}, pic), cap ? h('div.hpv-cap', { text: cap }) : '');
  document.body.appendChild(tip);
  // right beside the thumbnail; on the left when there is no room on the right; kept on screen
  const r = el.getBoundingClientRect(); const w = SIZE + 12, hh = SIZE + (cap ? 34 : 12);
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
