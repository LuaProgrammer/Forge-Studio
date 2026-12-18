// Preferences › Cache: pick what to clear, or clear everything that can be rebuilt.
import { h } from '@forge/motion/core/util';
import { CACHE_ITEMS, clearCaches, visibleCaches } from '../../io/cache';
import { toast } from '../components/toast';
import { heading, hint } from './rows';

export function cachePane(): HTMLElement[] {
  const items = visibleCaches(), boxes = new Map<string, HTMLInputElement>(), sizes = new Map<string, HTMLElement>();
  const list = h('div', { class: 'cache-list' });
  for (const c of items) {
    const box = h('input', { type: 'checkbox', checked: c.safe }) as HTMLInputElement, size = h('span', { class: 'unit cache-size' }, '…');
    boxes.set(c.id, box); sizes.set(c.id, size);
    list.append(h('label', { class: 'chkl cache-row', title: c.note }, box, h('span', { class: 'cache-txt' }, h('b', null, c.name), h('span', { class: 'unit' }, c.note)), size));
  }
  const measure = () => { for (const c of items) void c.size().then((s) => { sizes.get(c.id)!.textContent = s || 'empty'; }, () => { sizes.get(c.id)!.textContent = ''; }); };
  const run = async (ids: string[]) => {
    if (!ids.length) return toast('Tick what to clear first');
    const bad = await clearCaches(ids);
    toast(bad.length ? `Could not clear: ${bad.join(', ')}` : ids.length === 1 ? 'Cache cleared' : `${ids.length} caches cleared`, 2400);
    measure();
  };
  measure();
  return [
    heading('Cache'),
    hint('A cache is a copy the app keeps to be quicker. Clearing it never touches your projects, settings or shortcuts; the app just builds it again. Do it when something looks stale or an icon is wrong.'),
    list,
    h('div', { class: 'pf-ctl cache-btns' },
      h('button', { class: 'btn sm primary', onclick: () => void run(items.filter((c) => boxes.get(c.id)!.checked).map((c) => c.id)) }, 'Clear selected'),
      h('button', { class: 'btn sm', title: 'Everything above that is only a copy, not Recent files', onclick: () => void run(items.filter((c) => c.safe).map((c) => c.id)) }, 'Clear all caches'),
    ),
  ];
}
