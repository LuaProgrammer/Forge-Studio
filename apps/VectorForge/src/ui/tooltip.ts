// Themed tooltips for every `title` in the app (SurfacePaint): shown after a short rest, key combinations as
// keycaps, the first line in bold when the text has an " — " lead. The browser's own tooltip never shows (the title
// is held aside while the mouse is on the element and put back when it leaves, so code that reads titles still finds
// them). Moving from one tooltip to the next shows the next at once.
import { h } from './dom';

const DELAY = 420, QUICK = 90;
let tip: HTMLElement | null = null, cur: HTMLElement | null = null, held = '', timer = 0, lastHide = 0;
const KEY = /\b((?:Ctrl|Shift|Alt)(?:\s*\+\s*(?:Ctrl|Shift|Alt))*\s*\+\s*(?:[A-Z0-9]|F\d{1,2}|Tab|Enter|Esc|Delete|Space|[[\]()+\-*/^%#!|\\<>.,']|drag|click|wheel)|F\d{1,2}(?![\w]))/g;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Tooltip text as HTML: key combinations become keycaps, single keys in parentheses too: "(R)". */
export function tipHtml(text: string) {
  return esc(text)
    .replace(KEY, (m) => m.split(/\s*\+\s*(?=\S)/).map((k) => (/^[a-z]/.test(k) && k.length > 2 ? `<span class="tip-w">${k}</span>` : `<kbd>${k}</kbd>`)).join('<span class="tip-plus">+</span>'))
    .replace(/\(([A-Z0-9*\\%|#[\]<>.,']|F\d{1,2}|Del|Ins)\)/g, '<kbd>$1</kbd>');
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
function hide() {
  clearTimeout(timer);
  if (cur && held && !cur.getAttribute('title')) cur.setAttribute('title', held);
  if (tip && !tip.hidden) { tip.hidden = true; lastHide = performance.now(); }
  cur = null; held = '';
}

export function initTooltips() {
  document.addEventListener('pointerover', (e) => {
    const el = (e.target as Element)?.closest?.('[title]') as HTMLElement | null;
    if (el === cur) return;
    hide();
    if (!el || e.pointerType === 'touch' || el.closest('.no-tip')) return;
    const t = el.getAttribute('title') || '';
    if (!t.trim()) return;
    cur = el; held = t; el.removeAttribute('title');
    timer = window.setTimeout(() => { if (cur === el && el.isConnected) show(el, held); }, performance.now() - lastHide < 400 ? QUICK : DELAY);
  }, true);
  document.addEventListener('pointerout', (e) => { if (cur && !cur.contains(e.relatedTarget as Node)) hide(); }, true);
  for (const ev of ['pointerdown', 'wheel', 'keydown', 'blur']) window.addEventListener(ev, () => { const c = cur; hide(); if (c && ev === 'pointerdown') lastHide = 0; }, true);
}
