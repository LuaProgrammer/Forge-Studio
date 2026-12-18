// A row of tabs over a list of sections (Substance's Properties filter): a tab shows only its sections; clicking it again,
// or All, shows them all. In All, scrolling lights the tab of the section at the top. Sections say which tab they belong
// to with `data-tab`; anything without one (notes, bars) always shows. Tabs show their names where the bar is wide enough.
import { h } from './dom';
import { icon } from './host';

export interface FilterTab { k: string; label: string; icon: string; title?: string }
export interface FilterBarOpts {
  /** The tabs in their order (All comes first by itself). Only those with sections in `box` are drawn. */
  tabs: FilterTab[];
  /** The sections' parent. */
  box: HTMLElement;
  /** The tab in use: 'all' or one of `tabs`. */
  get: () => string;
  /** Remember the tab picked. */
  set: (k: string) => void;
  /** Fewer tabs than this besides All: no bar (default 2). */
  least?: number;
  /** The All tab's icon. */
  allIcon?: string;
}
export interface FilterBar { el: HTMLElement | null; /** Hide what the tab doesn't show; `off`: show everything (while searching). */ apply(off?: boolean): void }

const tabOf = (x: Element) => (x as HTMLElement).dataset?.tab;

export function filterBar(o: FilterBarOpts): FilterBar {
  const present = new Set([...o.box.children].map(tabOf).filter(Boolean));
  const tabs = o.tabs.filter((t) => present.has(t.k));
  let off = false;
  const cur = () => { const k = o.get(); return tabs.some((t) => t.k === k) ? k : 'all'; };
  const apply = (searching = off) => {
    off = searching; const k = searching ? 'all' : cur();
    for (const x of [...o.box.children] as HTMLElement[]) { const t = tabOf(x); x.classList.toggle('ft-hide', !!t && k !== 'all' && t !== k); }
    if (!el) return;
    el.classList.toggle('ft-off', searching);
    for (const b of el.querySelectorAll<HTMLElement>('.ft-tab')) { const on = b.dataset.k === k; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
    spy();
  };
  if (tabs.length < (o.least ?? 2)) { for (const x of o.box.children) x.classList.remove('ft-hide'); return { el: null, apply: () => {} }; }
  const mk = (t: FilterTab) => {
    const b = h('button', { type: 'button', class: 'ft-tab', role: 'tab', 'data-k': t.k, title: t.title ?? (t.k === 'all' ? 'Show every section' : `Show only ${t.label}`) }, icon(t.icon, 14), h('span', { class: 'ft-l' }, t.label));
    b.addEventListener('click', () => { const k = t.k === 'all' || cur() === t.k ? 'all' : t.k; o.set(k); apply(false); if (scroller) scroller.scrollTop = 0; });
    return b;
  };
  const el = h('div', { class: 'ft-bar', role: 'tablist', 'aria-label': 'Show only' }, mk({ k: 'all', label: 'All', icon: o.allIcon ?? 'cards' }), ...tabs.map(mk));
  // In All: the tab of the section at the top is lit (dimmer than a picked one)
  let scroller: HTMLElement | null = null;
  function spy() {
    if (!el.isConnected) { scroller?.removeEventListener('scroll', spy); return; }
    let near = '';
    if (cur() === 'all' && !off && scroller) {
      const top = scroller.getBoundingClientRect().top + el.offsetHeight + 12;
      for (const x of [...o.box.children] as HTMLElement[]) { const t = tabOf(x); if (t && x.offsetParent && x.getBoundingClientRect().top <= top) near = t; }
      if (scroller.scrollTop < 4) near = '';
    }
    for (const b of el.querySelectorAll<HTMLElement>('.ft-tab')) b.classList.toggle('near', !!near && b.dataset.k === near);
  }
  requestAnimationFrame(() => {
    for (let p: HTMLElement | null = el.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) { scroller = p; break; }
    scroller?.addEventListener('scroll', spy, { passive: true }); spy();
  });
  return { el, apply };
}

/** Filter tabs over a panel's sections (each `.vsec` with `data-tab`, from foldSection's `tab`): the bar goes first in
 *  `box`, and the tab picked is remembered per kind of selection. */
export function sectionTabs(box: HTMLElement, o: { tabs: FilterTab[]; kind: string; memory: { get: (kind: string) => string | undefined; set: (kind: string, tab: string) => void }; allIcon?: string }): FilterBar {
  const fb = filterBar({ tabs: o.tabs, box, get: () => o.memory.get(o.kind) ?? 'all', set: (k) => o.memory.set(o.kind, k), allIcon: o.allIcon });
  if (fb.el) box.prepend(fb.el);
  fb.apply();
  return fb;
}
