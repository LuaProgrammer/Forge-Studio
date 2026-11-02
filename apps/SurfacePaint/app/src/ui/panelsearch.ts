// A search box for long panels (Tool properties, Properties): typing hides every setting whose label (or tooltip)
// does not match. A section whose title matches shows whole; folded sections with a match open while searching.
import { h } from '../util';
import { icon } from './icons';

const txt = (el: HTMLElement) => (el.textContent + ' ' + (el.getAttribute('title') || '') + ' ' + [...el.querySelectorAll('[title],[aria-label],[placeholder]')]
  .map((x) => (x.getAttribute('title') || '') + ' ' + (x.getAttribute('aria-label') || '') + ' ' + (x.getAttribute('placeholder') || '')).join(' ')).toLowerCase();
/** Elements that always stay (tabs, the multi-selection bar). */
const KEEP = '.tooltabs, .multibar, .ps-empty';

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
      const head = c.querySelector(':scope > .sec-hrow') as HTMLElement | null; const body = c.querySelector(':scope > .sec-b') as HTMLElement | null;
      if (head && txt(head).includes(q)) { c.classList.add('ps-open'); any = true; continue; }
      let hit = false;
      if (body) for (const r of [...body.children] as HTMLElement[]) { const m = txt(r).includes(q); r.classList.toggle('ps-hide', !m); hit ||= m; }
      c.classList.toggle('ps-hide', !hit); if (hit) { c.classList.add('ps-open'); any = true; }
    } else { const m = txt(c).includes(q); c.classList.toggle('ps-hide', !m); any ||= m; }
  }
  if (!any) root.appendChild(h('div.ps-empty.dim', { text: 'Nothing here matches.' }));
}
