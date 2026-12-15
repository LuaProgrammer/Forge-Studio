// A Substance-style asset picker: a popover beside a button with a search box and a grid of thumbnails, your own
// assets (Custom Imports) first, then the presets. Used for generators and filters; works for any asset list.
import { h, esc, bus } from '../util';
import { icon } from '../ui/icons';

export interface PickItem { id: string; name: string; group: string; thumb: string | null; icon: string; title?: string }

/** A thumbnail, or an icon that turns into the picture once the app has rendered it ('fx-thumb' on the bus). */
export function thumbOrWait(id: string, url: string | null, ic: string, size: number) {
  return url ? h('img', { src: url, alt: '', loading: 'lazy', draggable: 'false' }) : h('span.pk-ic', { 'data-fx-thumb': id, html: icon(ic, size) });
}
bus.on('fx-thumb', (id: string, url: string | null) => {
  if (!url) return;
  for (const el of document.querySelectorAll<HTMLElement>(`[data-fx-thumb="${CSS.escape(id)}"]`)) el.replaceWith(h('img', { src: url, alt: '', draggable: 'false' }));
});
export interface PickOptions {
  title: string; items: PickItem[]; current?: string | null; onPick: (id: string) => void;
  /** Extra buttons along the bottom (e.g. "Save as preset…"). */
  footer?: HTMLElement[];
  empty?: string;
  /** Categories down the left (Substance's resource list): All plus each group of the items. */
  tabs?: boolean;
  /** Categories always listed (in this order), even with nothing in them yet; `emptyFor` says why one is empty. */
  groups?: string[]; emptyFor?: Record<string, string>;
}

/** Effects that should open their picker as soon as Properties shows them (a generator or filter just added). */
export const pickHint = { effect: null as number | null };

let pop: HTMLElement | null = null; let anchorEl: HTMLElement | null = null;
const GROUPS = ['Custom', 'Presets'];
const GROUP_LABEL: Record<string, string> = { Custom: 'Custom Imports', Presets: 'Presets' };

export function closePicker() {
  pop?.remove(); pop = null; anchorEl?.classList.remove('open'); anchorEl = null;
  document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', closePicker);
}
function outside(e: Event) { const t = e.target as Node; if (pop && !pop.contains(t) && !anchorEl?.contains(t)) closePicker(); }
export const pickerOpen = () => !!pop;

export function openPicker(anchor: HTMLElement, o: PickOptions) {
  if (pop && anchorEl === anchor) { closePicker(); return; }
  closePicker();
  anchorEl = anchor; anchor.classList.add('open');
  let q = ''; let tab = '';
  const search = h('input.ap-q', { type: 'search', placeholder: 'Search', 'aria-label': 'Search ' + o.title.toLowerCase() }) as HTMLInputElement;
  const grid = h('div.pk-grid', { role: 'listbox', 'aria-label': o.title });
  const render = () => {
    grid.innerHTML = '';
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = o.items.filter((it) => (!tab || it.group === tab) && words.every((w) => (it.name + ' ' + (it.title || '') + ' ' + it.group).toLowerCase().includes(w)));
    if (!list.length) { grid.appendChild(h('p.pk-empty', { html: q ? `Nothing matches “${esc(q)}”.` : (tab && o.emptyFor?.[tab]) || o.empty || 'Nothing here yet.' })); return; }
    const sorted = [...list].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
    let last = '';
    for (const it of sorted) {
      if (it.group !== last && new Set(list.map((x) => x.group)).size > 1) { last = it.group; grid.appendChild(h('div.pk-group', { text: GROUP_LABEL[it.group] || it.group })); }
      const b = h('button.pk-it' + (it.id === o.current ? '.on' : ''), { type: 'button', role: 'option', 'aria-selected': String(it.id === o.current), title: it.title ? `${it.name}\n${it.title}` : it.name },
        thumbOrWait(it.id, it.thumb, it.icon, 26),
        h('span', { text: it.name }));
      b.addEventListener('click', () => { closePicker(); o.onPick(it.id); });
      grid.appendChild(b);
    }
  };
  search.addEventListener('input', () => { q = search.value; render(); });
  search.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); if (search.value) { search.value = ''; q = ''; render(); } else closePicker(); }
    if (e.key === 'Enter') { const first = grid.querySelector<HTMLButtonElement>('.pk-it'); if (first) first.click(); }
    if (e.key === 'ArrowDown') { e.preventDefault(); grid.querySelector<HTMLButtonElement>('.pk-it')?.focus(); }
  });
  grid.addEventListener('keydown', (e) => {
    const items = [...grid.querySelectorAll<HTMLButtonElement>('.pk-it')]; const i = items.indexOf(document.activeElement as HTMLButtonElement); if (i < 0) return;
    const cols = Math.max(1, Math.round(grid.clientWidth / (items[0]?.offsetWidth || 70)));
    const go = (j: number) => { e.preventDefault(); items[Math.max(0, Math.min(items.length - 1, j))]?.focus(); };
    if (e.key === 'ArrowRight') go(i + 1); else if (e.key === 'ArrowLeft') go(i - 1); else if (e.key === 'ArrowDown') go(i + cols); else if (e.key === 'ArrowUp') { if (i < cols) { e.preventDefault(); search.focus(); } else go(i - cols); }
    else if (e.key === 'Escape') { e.preventDefault(); closePicker(); }
  });
  // categories: each group with its count, picked to show only that group
  let tabsEl: HTMLElement | null = null;
  if (o.tabs) {
    const groups = [...new Set([...(o.groups || []), ...o.items.map((it) => it.group)])];
    tabsEl = h('div.pk-tabs', { role: 'tablist' });
    const paint = () => { for (const b of tabsEl!.children) b.classList.toggle('on', (b as HTMLElement).dataset.g === tab); };
    for (const g of ['', ...groups]) {
      const n = g ? o.items.filter((it) => it.group === g).length : o.items.length;
      const b = h('button.pk-tab', { type: 'button', role: 'tab', 'data-g': g }, h('span', { text: g ? GROUP_LABEL[g] || g : 'All' }), h('em', { text: String(n) }));
      b.addEventListener('click', () => { tab = g; paint(); render(); search.focus(); }); tabsEl.appendChild(b);
    }
    // open on the current item's category
    const cur = o.items.find((it) => it.id === o.current); if (cur && groups.length > 1) tab = cur.group;
    paint();
  }
  pop = h('div.pk-pop' + (o.tabs ? '.pk-tabbed' : ''), { role: 'dialog', 'aria-label': o.title },
    h('div.ap-head', {}, h('b', { text: o.title }), search), tabsEl ? h('div.pk-body', {}, tabsEl, grid) : grid,
    o.footer?.length ? h('div.pk-foot', {}, ...o.footer) : '');
  document.body.appendChild(pop);
  render();
  // under the button; above it when there is no room below; and always wholly on screen (footer included)
  const place = () => {
    if (!pop) return;
    const r = anchor.getBoundingClientRect(); const pw = pop.offsetWidth, ph = pop.offsetHeight;
    const x = Math.min(window.innerWidth - pw - 8, Math.max(8, r.right - pw)); let y = r.bottom + 4;
    if (y + ph > window.innerHeight - 8) y = r.top - ph - 4;
    y = Math.max(8, Math.min(y, window.innerHeight - ph - 8));
    pop.style.left = x + 'px'; pop.style.top = y + 'px';
  };
  place(); requestAnimationFrame(place);
  search.focus();
  // scroll the current one into view
  grid.querySelector('.pk-it.on')?.scrollIntoView({ block: 'nearest' });
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); window.addEventListener('resize', closePicker); });
}

/** The big button that shows the chosen asset and opens the picker (Substance's generator / filter slot). */
export function pickerButton(o: { label: string; thumb: string | null; icon: string; title: string; open: (btn: HTMLElement) => void; id?: string | null }) {
  const b = h('button.pk-btn', { type: 'button', title: o.title, 'aria-haspopup': 'dialog' },
    o.id ? thumbOrWait(o.id, o.thumb, o.icon, 20) : o.thumb ? h('img', { src: o.thumb, alt: '', draggable: 'false' }) : h('span.pk-ic', { html: icon(o.icon, 20) }),
    h('span.pk-name', { text: o.label }), h('span.pk-caret', { html: icon('chevronDown', 11) }));
  b.addEventListener('click', () => o.open(b));
  return b;
}
