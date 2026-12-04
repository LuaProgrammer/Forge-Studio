// Themed tooltips for every `title` in the app (SurfacePaint): shown after a short rest, key combinations as
// keycaps (as the keys to press: "Shift+5", not "%"), the first line in bold when the text has an " — " lead. The browser's own tooltip never shows (the title
// is held aside while the mouse is on the element and put back when it leaves, so code that reads titles still finds
// them). Moving from one tooltip to the next shows the next at once.
import { h } from './dom';
import { displayKey } from './keyname';

const DELAY = 420, QUICK = 90;
let tip: HTMLElement | null = null, cur: HTMLElement | null = null, held = '', timer = 0, lastHide = 0;
const KEY = /\b((?:Ctrl|Shift|Alt)(?:\s*\+\s*(?:Ctrl|Shift|Alt))*\s*\+\s*(?:[A-Z0-9]|F\d{1,2}|Tab|Enter|Esc|Delete|Space|[[\]()+\-*/^%#!|\\<>.,']|drag|click|wheel)|F\d{1,2}(?![\w]))/g;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Keycaps for a combination ("Shift+5": two caps), words such as "drag" as plain words. */
const caps = (combo: string) => combo.split(/\+(?=.)/).map((k) => (/^[a-z]/.test(k) && k.length > 2 ? `<span class="tip-w">${k}</span>` : `<kbd>${esc(k)}</kbd>`)).join('<span class="tip-plus">+</span>');

/** Tooltip text as HTML: key combinations become keycaps, single keys in parentheses too: "(R)". */
export function tipHtml(text: string) {
  return esc(text)
    .replace(KEY, (m) => caps(displayKey(m.replace(/\s*\+\s*/g, '+').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))))
    .replace(/\(([A-Z0-9*\\%|#[\]<>.,']|&lt;|&gt;|F\d{1,2}|Del|Ins)\)/g, (_m, k: string) => caps(displayKey(k.replace('&lt;', '<').replace('&gt;', '>'))));
}

function show(el: HTMLElement, text: string) {
  if (!tip) { tip = h('div', { class: 'vf-tip', role: 'tooltip' }); document.body.append(tip); }
  const [first, ...rest] = text.split(/\s+—\s+|\n/);
  tip.innerHTML = `<div class="tip-main">${tipHtml(first)}</div>` + rest.map((l) => `<div class="tip-more">${tipHtml(l)}</div>`).join('');
  tip.classList.remove('on'); tip.style.left = '0px'; tip.style.top = '0px'; tip.hidden = false;
  const r = el.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
  let x = r.left + r.width / 2 - tw / 2, y = r.bottom + 6;
  if (y + th > window.innerHeight - 4) y = r.top - th - 6;
  x = Math.max(4, Math.min(window.innerWidth - tw - 4, x)); y = Math.max(4, y);
  tip.style.left = `${x}px`; tip.style.top = `${y}px`;
  requestAnimationFrame(() => tip?.classList.add('on'));
}
/**
 * Every element with a title under the pointer, the hovered one and all its ancestors, has its title held aside while
 * the pointer is there: the browser shows the nearest title up the tree, so taking only the innermost one away let
 * the plain system box show for the box around it. A title written while it's held (a panel rebuilding its button)
 * is caught and held too. Clicking hides our tooltip but keeps the titles held until the pointer leaves.
 */
const heldAll = new Map<HTMLElement, string>();
const watch = typeof MutationObserver !== 'undefined' ? new MutationObserver((list) => {
  for (const m of list) {
    const el = m.target as HTMLElement;
    const t = el.getAttribute('title');
    if (t === null || !heldAll.has(el)) continue;
    heldAll.set(el, t); el.removeAttribute('title');
    if (el === cur) held = t;
  }
}) : null;
function holdChain(el: HTMLElement) {
  for (let a: HTMLElement | null = el; a; a = a.parentElement) {
    if (heldAll.has(a)) continue;
    const t = a.getAttribute('title');
    if (t === null) continue;
    heldAll.set(a, t); a.removeAttribute('title');
    watch?.observe(a, { attributes: true, attributeFilter: ['title'] });
  }
}
function releaseAll() {
  watch?.disconnect();
  for (const [el, t] of heldAll) if (el.getAttribute('title') === null) el.setAttribute('title', t);
  heldAll.clear();
}
function hideTip() {
  clearTimeout(timer);
  if (tip && !tip.hidden) { tip.hidden = true; lastHide = performance.now(); }
}
function hide() {
  hideTip();
  releaseAll();
  cur = null; held = '';
}

export function initTooltips() {
  document.addEventListener('pointerover', (e) => {
    const target = e.target as HTMLElement;
    const el = (target?.closest?.('[title]') ?? null) as HTMLElement | null;
    // Still inside the element whose tooltip is up (its title is held, so closest() no longer finds it).
    if (cur && cur.contains(target)) { if (el) holdChain(el); return; }
    hide();
    if (!el || e.pointerType === 'touch') return;
    const t = el.getAttribute('title') || '';
    holdChain(el);
    if (!t.trim() || el.closest('.no-tip')) return;
    cur = el; held = t;
    timer = window.setTimeout(() => { if (cur === el && el.isConnected) show(el, held); }, performance.now() - lastHide < 400 ? QUICK : DELAY);
  }, true);
  document.addEventListener('pointerout', (e) => {
    const to = e.relatedTarget as Node | null;
    if (cur && !cur.contains(to)) hide();
    else if (!cur && heldAll.size && ![...heldAll.keys()].some((el) => el.contains(to))) releaseAll();
  }, true);
  for (const ev of ['pointerdown', 'wheel', 'keydown']) window.addEventListener(ev, () => { hideTip(); if (ev === 'pointerdown') lastHide = 0; }, true);
  window.addEventListener('blur', hide, true);
}
