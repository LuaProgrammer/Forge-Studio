// Font picker (SurfacePaint's): every installed font, each shown in its own face, with a search box. Fonts are read
// from the computer the first time it opens (Rescan in its menu reads them again).
import { systemFonts, type FontFamily } from '../io/fonts';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';

const primary = (css: string) => css.split(',')[0].trim().replace(/^["']|["']$/g, '');

export function fontButton(get: () => string, set: (family: string) => void) {
  const label = h('span', { class: 'fp-name' });
  const b = h('button', { class: 'fp-btn', title: 'Font' }, label, svgIcon(ICONS.chevronDown, 10));
  const paint = () => { const f = primary(get()); label.textContent = f; label.style.fontFamily = `"${f}"`; };
  paint();
  b.onclick = () => openFontPicker(b, get(), (f) => { set(f); paint(); });
  (b as HTMLElement & { _paint?: () => void })._paint = paint;
  return b;
}

let open: HTMLElement | null = null;
export function openFontPicker(anchor: HTMLElement, current: string, pick: (family: string) => void) {
  open?.remove();
  const find = h('input', { type: 'search', class: 'fp-find', placeholder: 'Search fonts…', spellcheck: 'false' });
  const list = h('div', { class: 'fp-list' }, h('p', { class: 'hint' }, 'Reading your fonts…'));
  const rescan = h('button', { class: 'icon-btn small', title: 'Read the installed fonts again' }, svgIcon(ICONS.redo, 12));
  const pop = h('div', { class: 'cm fp-pop' }, h('div', { class: 'fp-top' }, find, rescan), list);
  const r = anchor.getBoundingClientRect();
  pop.style.left = `${Math.min(r.left, window.innerWidth - 300)}px`;
  pop.style.top = `${Math.min(r.bottom + 2, window.innerHeight - 380)}px`;
  document.body.append(pop);
  open = pop;
  const cur = primary(current);
  let all: FontFamily[] = [];
  const fill = () => {
    const q = find.value.trim().toLowerCase();
    const shown = all.filter((f) => !q || f.family.toLowerCase().includes(q)).slice(0, 400);
    list.replaceChildren(...shown.map((f) => {
      const it = h('button', { class: `fp-it${f.family === cur ? ' on' : ''}`, title: `${f.family} · ${f.styles.join(', ')}` }, h('span', { style: { fontFamily: `"${f.family}"` } }, f.family), h('small', {}, String(f.styles.length)));
      it.onclick = () => { close(); pick(f.family); };
      return it;
    }), ...(shown.length ? [] : [h('p', { class: 'hint' }, 'No font matches.')]));
    list.querySelector('.on')?.scrollIntoView({ block: 'center' });
  };
  const load = (refresh: boolean) => systemFonts(refresh).then((f) => { all = f; fill(); });
  rescan.onclick = () => { list.replaceChildren(h('p', { class: 'hint' }, 'Reading your fonts…')); void load(true); };
  find.oninput = fill;
  find.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Escape') close(); if (e.key === 'Enter') (list.querySelector('.fp-it') as HTMLElement | null)?.click(); };
  const close = () => { pop.remove(); if (open === pop) open = null; document.removeEventListener('pointerdown', off, true); };
  const off = (e: Event) => { if (!pop.contains(e.target as Node) && e.target !== anchor) close(); };
  setTimeout(() => document.addEventListener('pointerdown', off, true));
  void load(false);
  find.focus();
}
