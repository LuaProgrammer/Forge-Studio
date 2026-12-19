// Themed tooltips for every `title` in an app, one copy for all of them: shown after a short rest, key combinations as
// keycaps (as the keys to press: "Shift+5", not "%"), the first line set apart when the text has a " — " lead (or a new
// line). The browser's own tooltip never shows: the title is held aside while the pointer is on the element and put
// back when it leaves, so code that reads titles still finds them. Moving from one tooltip to the next shows it at once.
//
// Always on top: the tooltip lives in the browser's top layer (a manual popover), above every panel, window, menu and
// z-index there is, and it is put there again each time it shows, so it is above things opened after it too.
import { h } from './dom';
import { displayKey } from './shortcuts';

export interface TooltipOptions {
  /** The app's own class for the bubble's look (`vf-tip`, `sp-tip`); `forge-tip` is always added. */
  cls?: string;
  /** Split the text into a lead and more lines at " — " as well as at new lines (default true). */
  dashLead?: boolean;
}

const DELAY = 420, QUICK = 90;
let tip: HTMLElement | null = null, cur: HTMLElement | null = null, held = '', timer = 0, lastHide = 0;
let opts: TooltipOptions = {};
const KEY = /\b((?:Ctrl|Shift|Alt|Cmd)(?:\s*\+\s*(?:Ctrl|Shift|Alt|Cmd))*\s*\+\s*(?:[A-Z0-9]|F\d{1,2}|Tab|Enter|Esc|Delete|Space|[[\]()+\-*/^%#!|\\<>.,']|drag|click|wheel|right[- ]click|right drag|double-click)|F\d{1,2}(?![\w-]))/g;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/** Keycaps for a combination ("Shift+5": two caps), words such as "drag" as plain words. */
const caps = (combo: string) => combo.split(/\+(?=.)/).map((k) => (/^[a-z]/.test(k) && k.length > 2 ? `<span class="tip-w">${k}</span>` : `<kbd>${esc(k)}</kbd>`)).join('<span class="tip-plus">+</span>');

/** Tooltip text as HTML: key combinations become keycaps, single keys in parentheses too: "(R)". */
export function tipHtml(text: string) {
  return esc(text)
    .replace(KEY, (m) => caps(displayKey(m.replace(/\s*\+\s*/g, '+').replace(/&lt;/g, '<').replace(/&gt;/g, '>'))))
    .replace(/\(([A-Z0-9*\\%|#[\]<>.,']|&lt;|&gt;|F\d{1,2}|Del|Ins)\)/g, (_m, k: string) => caps(displayKey(k.replace('&lt;', '<').replace('&gt;', '>'))));
}

/** Into the top layer (again), so it is above everything, things opened since the last time included. */
function lift(el: HTMLElement) {
  const p = el as HTMLElement & { showPopover?: () => void; hidePopover?: () => void };
  if (!p.showPopover) return;
  try { if (el.matches(':popover-open')) p.hidePopover!(); p.showPopover(); } catch { /* not supported: the z-index holds */ }
}
/** Put any hover card in the top layer too (tool cards): above every panel and window. Call after it is on the page. */
export function onTop(el: HTMLElement) {
  if (!el.hasAttribute('popover')) { el.setAttribute('popover', 'manual'); el.classList.add('forge-top'); }
  lift(el);
}
function drop(el: HTMLElement) {
  const p = el as HTMLElement & { hidePopover?: () => void };
  try { if (p.hidePopover && el.matches(':popover-open')) p.hidePopover(); } catch { /* nothing to do */ }
}

function show(el: HTMLElement, text: string) {
  if (!tip) {
    tip = h('div', { class: `forge-top forge-tip${opts.cls ? ` ${opts.cls}` : ''}`, role: 'tooltip' });
    tip.setAttribute('popover', 'manual');
    document.body.append(tip);
  }
  const [first, ...rest] = text.split(opts.dashLead === false ? /\n/ : /\s+—\s+|\n/);
  tip.innerHTML = `<div class="tip-main">${tipHtml(first)}</div>` + rest.map((l) => `<div class="tip-more">${tipHtml(l)}</div>`).join('');
  tip.classList.remove('on'); tip.style.left = '0px'; tip.style.top = '0px'; tip.hidden = false;
  lift(tip);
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
  if (tip && !tip.hidden) { tip.hidden = true; drop(tip); lastHide = performance.now(); }
}
function hide() {
  hideTip();
  releaseAll();
  cur = null; held = '';
}

let started = false;
export function initTooltips(o: TooltipOptions = {}) {
  opts = o;
  if (started) return; started = true;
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
