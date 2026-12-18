// A folding group inside a section (the second and last level of folding): a heading that says what is inside when
// folded (`summary`), a dot when something differs from its defaults, and for a feature that can be switched on, its
// switch (turning it on opens the group, turning it off folds it).
import { h } from './dom';
import { icon } from './host';

export interface SubGroupOpts {
  title: string;
  body: (HTMLElement | null | false)[];
  /** What is inside, in two or three words, shown at the right while folded. */
  summary?: () => string;
  /** Something differs from its defaults: a dot after the title. */
  changed?: () => boolean;
  /** A feature with a switch: the switch sits on the heading. */
  toggle?: { get: () => boolean; set: (on: boolean) => void; title: string };
  /** Open the first time (default: folded). */
  open?: boolean;
  /** Where its fold is kept. */
  memory?: { get: () => boolean | undefined; set: (open: boolean) => void };
  title_?: string;
}
export type SubGroup = HTMLElement & { refresh: () => void; setOpen: (open: boolean, keep?: boolean) => void };

export function subGroup(o: SubGroupOpts): SubGroup {
  const caret = icon('caret', 9); caret.classList.add('sg-arrow');
  const sum = h('span', { class: 'sg-sum' }), dot = h('i', { class: 'sg-dot', title: 'Changed from its defaults' });
  const sw = o.toggle ? h('button', { type: 'button', class: 'sg-sw', title: o.toggle.title }) : null;
  const head = h('div', { class: 'sg-h', role: 'button', tabindex: '0', title: o.title_ ?? 'Click to fold or open' }, caret, h('span', { class: 'sg-t' }, o.title), dot, sum, sw);
  const body = h('div', { class: 'sg-b' }, ...o.body);
  const el = h('div', { class: 'subgrp', 'data-sg': o.title }, head, body) as unknown as SubGroup;
  el.setOpen = (open, keep = true) => { el.classList.toggle('closed', !open); head.setAttribute('aria-expanded', String(open)); if (keep) o.memory?.set(open); };
  el.refresh = () => {
    const on = o.toggle ? o.toggle.get() : true;
    if (sw) { sw.textContent = on ? 'on' : 'off'; sw.classList.toggle('on', on); sw.setAttribute('aria-pressed', String(on)); }
    sum.textContent = o.toggle && !on ? '' : o.summary?.() ?? '';
    dot.hidden = !o.changed?.();
    el.classList.toggle('sg-offline', !on);
  };
  const was = o.memory?.get();
  el.setOpen(was ?? o.open ?? false, false);
  el.refresh();
  sw?.addEventListener('click', (e) => { e.stopPropagation(); const on = !o.toggle!.get(); o.toggle!.set(on); el.setOpen(on); el.refresh(); });
  const flip = () => el.setOpen(el.classList.contains('closed'));
  head.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('.sg-sw')) return; flip(); });
  head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });
  // what it says follows the settings inside it
  let queued = 0; const later = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; el.refresh(); }); };
  for (const ev of ['input', 'change', 'click', 'pointerup', 'keyup']) body.addEventListener(ev, later);
  return el;
}
