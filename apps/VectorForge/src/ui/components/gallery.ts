// Gallery (SurfacePaint's generator picker): a pop-up beside a button with a search box, categories down the left
// and the items as picture tiles or as a list with descriptions. A switch toggles tiles / list and a slider sets the
// picture size; both are remembered per gallery. Pictures are made on demand, as the tiles show.
// Keys: type to search, Enter picks the first match, arrows move between items, Esc closes.
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';
import { PREFS, setPrefs } from '../prefs';
import { Slider } from '@forge/controls/slider';

export interface GalleryItem {
  id: string;
  name: string;
  /** Category (the tabs down the left). */
  group: string;
  /** One line: what it does (tooltip; shown under the name in the list). */
  desc?: string;
  /** Its picture: SVG markup or an element, made the first time the item shows. */
  thumb: () => string | HTMLElement;
  /** A small tag on the tile ("New"…). */
  tag?: string;
  /** The item can be taken out of the gallery (the user's own): a × on the tile, and Delete when it has focus. */
  onRemove?: () => void;
}
export interface GalleryOptions {
  title: string;
  items: GalleryItem[];
  /** Category order (others follow in the order they appear). */
  groups?: string[];
  /** Where the view and picture size are remembered. */
  key: string;
  onPick: (id: string) => void;
  /** The current item (highlighted). */
  current?: string | null;
  /** Buttons in the gallery's head (Add selection…), each re-reading `items()` afterwards when it returns true. */
  actions?: { label: string; icon: import('../icons').IconName; title?: string; disabled?: boolean; run: () => boolean | void }[];
  /** The items again after an action or a removal (the gallery redraws with them). */
  reload?: () => GalleryItem[];
}

const MIN = 48, MAX = 160, DEF = 84;
let open: { el: HTMLElement; anchor: HTMLElement; close: () => void } | null = null;
export const galleryOpen = () => !!open;
export function closeGallery() { open?.close(); }

export function openGallery(anchor: HTMLElement, o: GalleryOptions) {
  if (open && open.anchor === anchor) { open.close(); return; }
  open?.close();
  const saved = PREFS.galleries?.[o.key] ?? {};
  const st = { list: !!saved.list, size: Math.max(MIN, Math.min(MAX, saved.size ?? DEF)), q: '', tab: '' };
  const keep = () => setPrefs({ galleries: { ...(PREFS.galleries ?? {}), [o.key]: { list: st.list, size: st.size } } });
  const groups: string[] = [...new Set([...(o.groups ?? []), ...o.items.map((i) => i.group)])].filter((g) => o.items.some((i) => i.group === g));
  const pics = new Map<string, string | HTMLElement>();
  const picOf = (it: GalleryItem) => { if (!pics.has(it.id)) { try { pics.set(it.id, it.thumb()); } catch { pics.set(it.id, ''); } } return pics.get(it.id)!; };

  const search = h('input', { class: 'gal-q', type: 'search', placeholder: 'Search', 'aria-label': `Search ${o.title.toLowerCase()}` }) as HTMLInputElement;
  const grid = h('div', { class: 'gal-grid', role: 'listbox', 'aria-label': o.title });
  const tabs = h('div', { class: 'gal-tabs', role: 'tablist' });
  const lazy = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) {
      const el = e.target as HTMLElement, it = o.items.find((i) => i.id === el.dataset.id);
      lazy.unobserve(el);
      if (!it) continue;
      const p = picOf(it);
      if (typeof p === 'string') el.innerHTML = p; else el.replaceChildren(p.cloneNode(true));
    }
  }, { root: grid });

  const render = () => {
    grid.classList.toggle('list', st.list);
    grid.style.setProperty('--gal', `${st.size}px`);
    const words = st.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = o.items.filter((it) => (!st.tab || it.group === st.tab) && words.every((w) => `${it.name} ${it.desc ?? ''} ${it.group}`.toLowerCase().includes(w)));
    grid.replaceChildren();
    if (!list.length) { grid.append(h('p', { class: 'hint gal-empty' }, st.q ? `Nothing matches “${st.q}”.` : 'Nothing here.')); return; }
    for (const g of groups) {
      const inG = list.filter((it) => it.group === g);
      if (!inG.length) continue;
      if (!st.tab) grid.append(h('div', { class: 'gal-sec' }, g));
      for (const it of inG) {
        const pic = h('span', { class: 'gal-pic', 'data-id': it.id });
        const b = h('button', { class: `gal-it${it.id === o.current ? ' on' : ''}`, type: 'button', role: 'option', title: it.desc ? `${it.name}\n${it.desc}` : it.name },
          pic, h('span', { class: 'gal-n' }, it.name), st.list && it.desc ? h('span', { class: 'gal-d' }, it.desc) : null, it.tag ? h('i', { class: 'gal-tag' }, it.tag) : null);
        b.onclick = () => { close(); o.onPick(it.id); };
        if (it.onRemove) {
          const x = h('span', { class: 'gal-x', role: 'button', title: `Remove “${it.name}”` }, svgIcon(ICONS.close, 10));
          x.onclick = (e) => { e.stopPropagation(); it.onRemove!(); refresh(); };
          b.onkeydown = (e) => { if (e.key === 'Delete') { e.preventDefault(); e.stopPropagation(); it.onRemove!(); refresh(); } };
          b.append(x);
        }
        grid.append(b);
        lazy.observe(pic);
      }
    }
  };
  /** The items changed (one was added or removed): tabs, counts and tiles again. */
  const refresh = () => {
    if (!o.reload) { render(); return; }
    o.items = o.reload();
    groups.splice(0, groups.length, ...[...new Set([...(o.groups ?? []), ...o.items.map((i) => i.group)])].filter((g) => o.items.some((i) => i.group === g)));
    pics.clear();
    if (st.tab && !groups.includes(st.tab)) st.tab = '';
    buildTabs(); render();
  };
  const paintTabs = () => { for (const b of tabs.children) b.classList.toggle('on', (b as HTMLElement).dataset.g === st.tab); };
  const buildTabs = () => {
    tabs.replaceChildren();
    for (const g of ['', ...groups]) {
      const b = h('button', { class: 'gal-tab', type: 'button', role: 'tab', 'data-g': g }, g || 'All', h('span', { class: 'gal-count' }, String(g ? o.items.filter((i) => i.group === g).length : o.items.length)));
      b.onclick = () => { st.tab = g; paintTabs(); render(); };
      tabs.append(b);
    }
    paintTabs();
  };
  buildTabs();

  const viewBtn = (list: boolean) => {
    const b = h('button', { class: `icon-btn small${st.list === list ? ' active' : ''}`, type: 'button', title: list ? 'Show as a list' : 'Show as pictures', 'aria-pressed': String(st.list === list) }, svgIcon(list ? ICONS.menu : ICONS.grid, 14));
    b.onclick = () => { st.list = list; keep(); for (const x of views.children) x.classList.toggle('active', x === b); render(); };
    return b;
  };
  const views = h('div', { class: 'gal-views' });
  views.append(viewBtn(false), viewBtn(true));
  const size = new Slider({ integer: true, label: 'Size', get: () => st.size, set: (v, f) => { st.size = Math.round(Math.max(MIN, Math.min(MAX, v))); grid.style.setProperty('--gal', `${st.size}px`); if (f) keep(); }, min: MIN, max: MAX, step: 1, suffix: 'px', compact: true, def: DEF, hardMax: MAX, title: 'Picture size', cls: 'gal-size' });

  const el = h('div', { class: 'gal-pop', role: 'dialog', 'aria-label': o.title },
    h('div', { class: 'gal-head' }, h('b', {}, o.title), search, ...(o.actions ?? []).map((a) => {
      const b = h('button', { class: 'icon-btn small gal-act', type: 'button', title: a.title ?? a.label, disabled: !!a.disabled }, svgIcon(ICONS[a.icon], 14));
      b.onclick = () => { if (a.run()) refresh(); };
      return b;
    })),
    h('div', { class: 'gal-body' }, tabs, grid),
    h('div', { class: 'gal-foot' }, views, size.el));
  document.body.append(el);
  render();

  // Beside the button: below it, or above when there's no room; kept on screen.
  const place = () => {
    const r = anchor.getBoundingClientRect(), w = el.offsetWidth, hh = el.offsetHeight;
    let x = r.left, y = r.bottom + 4;
    if (y + hh > innerHeight - 8) y = Math.max(8, r.top - hh - 4);
    if (x + w > innerWidth - 8) x = Math.max(8, innerWidth - w - 8);
    el.style.left = `${x}px`; el.style.top = `${y}px`;
  };
  place();

  search.oninput = () => { st.q = search.value; render(); };
  search.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') grid.querySelector<HTMLButtonElement>('.gal-it')?.click();
    if (e.key === 'ArrowDown') { e.preventDefault(); grid.querySelector<HTMLButtonElement>('.gal-it')?.focus(); }
    if (e.key === 'Escape') close();
  };
  grid.onkeydown = (e) => {
    const items = [...grid.querySelectorAll<HTMLButtonElement>('.gal-it')], i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { close(); return; }
    if (i < 0) return;
    const cols = st.list ? 1 : Math.max(1, Math.round(grid.clientWidth / (items[0].offsetWidth || 80)));
    const to = { ArrowRight: i + 1, ArrowLeft: i - 1, ArrowDown: i + cols, ArrowUp: i - cols }[e.key];
    if (to === undefined) return;
    e.preventDefault(); e.stopPropagation();
    if (to < 0 && e.key === 'ArrowUp') { search.focus(); return; }
    items[Math.max(0, Math.min(items.length - 1, to))]?.focus();
  };
  const outside = (e: Event) => { const t = e.target as Node; if (!el.contains(t) && !anchor.contains(t) && !(t as HTMLElement).closest?.('.dd-list')) close(); };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
  function close() {
    lazy.disconnect(); el.remove(); anchor.classList.remove('open');
    document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', close); document.removeEventListener('keydown', onKey);
    if (open?.el === el) open = null;
  }
  anchor.classList.add('open');
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); window.addEventListener('resize', close); document.addEventListener('keydown', onKey); });
  open = { el, anchor, close };
  search.focus();
  return { el, close };
}
