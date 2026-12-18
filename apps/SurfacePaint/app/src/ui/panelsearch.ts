// A search box for long panels (Properties, Layers): typing hides every setting whose label (or tooltip)
// does not match. A section whose title matches shows whole; folded sections with a match open while searching.
import { h } from '../util';
import { icon } from './icons';

const txt = (el: HTMLElement) => (el.textContent + ' ' + (el.getAttribute('title') || '') + ' ' + [...el.querySelectorAll('[title],[aria-label],[placeholder]')]
  .map((x) => (x.getAttribute('title') || '') + ' ' + (x.getAttribute('aria-label') || '') + ' ' + (x.getAttribute('placeholder') || '')).join(' ')).toLowerCase();
/** Elements that always stay (tabs, the multi-selection bar). */
const KEEP = '.ft-bar, .multibar, .tool-link, .next-decal, .ps-empty';

/** The search field; `onChange` runs as the text changes. Esc clears it. */
export function panelSearch(placeholder: string, onChange: (q: string) => void) {
  const input = h('input.txt.search', { type: 'search', placeholder, 'aria-label': placeholder, spellcheck: 'false' }) as HTMLInputElement;
  input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape' && input.value) { input.value = ''; onChange(''); } });
  input.addEventListener('input', () => onChange(input.value));
  const el = h('div.searchbox.psearch', { html: icon('search', 13) }, input);
  return { el, q: () => input.value.trim().toLowerCase() };
}

/** Show only what matches `q` in a rendered panel. */
export function filterPanel(root: HTMLElement, q: string) {
  root.querySelector(':scope > .ps-empty')?.remove();
  for (const x of root.querySelectorAll('.ps-hide, .ps-open')) x.classList.remove('ps-hide', 'ps-open');
  if (!q) return;
  let any = false;
  for (const c of [...root.children] as HTMLElement[]) {
    if (c.matches(KEEP)) continue;
    if (c.matches('section.sec')) {
      const head = c.querySelector(':scope > .vsec-h') as HTMLElement | null; const body = c.querySelector(':scope > .vsec-b') as HTMLElement | null;
      if (head && txt(head).includes(q)) { c.classList.add('ps-open'); any = true; continue; }
      let hit = false;
      if (body) for (const r of [...body.children] as HTMLElement[]) {
        // a folding group: its rows one by one, and it opens while searching
        if (r.matches('.subgrp')) {
          const gh = r.querySelector(':scope > .sg-h') as HTMLElement, gb = r.querySelector(':scope > .sg-b') as HTMLElement;
          if (txt(gh).includes(q)) { r.classList.add('ps-open'); hit = true; continue; }
          let gHit = false; for (const x of [...gb.children] as HTMLElement[]) { const m = txt(x).includes(q); x.classList.toggle('ps-hide', !m); gHit ||= m; }
          r.classList.toggle('ps-hide', !gHit); if (gHit) r.classList.add('ps-open'); hit ||= gHit; continue;
        }
        const m = txt(r).includes(q); r.classList.toggle('ps-hide', !m); hit ||= m;
      }
      c.classList.toggle('ps-hide', !hit); if (hit) { c.classList.add('ps-open'); any = true; }
    } else { const m = txt(c).includes(q); c.classList.toggle('ps-hide', !m); any ||= m; }
  }
  if (!any) root.appendChild(h('div.ps-empty.dim', { text: 'Nothing here matches.' }));
}

/** Filter a flat list of settings under headings (`head` matches the heading rows): a row shows when its text matches;
 *  a heading shows when it or one of its rows does (a matching heading shows its whole group). */
export function filterFlat(root: HTMLElement, q: string, head = '.ml-sub, .sub-h, .gx-lh') {
  root.querySelector(':scope > .ps-empty')?.remove();
  const kids = ([...root.children] as HTMLElement[]).filter((c) => !c.matches('.ps-empty'));
  for (const c of kids) c.classList.remove('ps-hide');
  if (!q) return;
  let any = false; let group: { h: HTMLElement | null; rows: HTMLElement[] }[] = [{ h: null, rows: [] }];
  for (const c of kids) { if (c.matches(head)) group.push({ h: c, rows: [] }); else group[group.length - 1].rows.push(c); }
  group = group.filter((g) => g.h || g.rows.length);
  for (const g of group) {
    const whole = !!g.h && txt(g.h).includes(q); let hit = false;
    for (const r of g.rows) { const m = whole || txt(r).includes(q); r.classList.toggle('ps-hide', !m); hit ||= m; }
    if (g.h) g.h.classList.toggle('ps-hide', !hit && !whole); any ||= hit || whole;
  }
  if (!any) root.appendChild(h('div.ps-empty.dim', { text: 'Nothing here matches.' }));
}
