// The Preferences window's inside, the same in every app: pages down the left under a search box, the page on the right
// with each heading and its settings as a foldable, movable section. Searching looks through every page at once and shows
// only the matching settings, under their page's name, with a count on each page. The app gives the pages and its window.
import { h } from './dom';
import { sectionize } from './sections';

export interface PrefsPage { id: string; name: string; build: () => HTMLElement[]; /** An icon (SVG) before the name. */ icon?: SVGElement | null }
export interface PrefsBodyOptions {
  pages: PrefsPage[];
  /** The page to show first (the last one seen, kept by the app). */
  start?: string;
  /** Remember the page shown. */
  remember?: (id: string) => void;
  /** The app's own setting rows a search can match (the shared ones are always included). */
  rows?: string;
  /** Before a page goes away (stop anything listening for keys). */
  leave?: () => void;
}
/** Rows of the shared parts a search can match. */
const SHARED_ROWS = '.sk-row, .gset-row, .gset-check';

export function preferencesBody(o: PrefsBodyOptions): { el: HTMLElement; show: (id: string) => void; focus: () => void } {
  const rows = [SHARED_ROWS, o.rows].filter(Boolean).join(', ');
  const find = h('input', { type: 'search', class: 'prefs-find', placeholder: 'Search settings…', title: 'Find a setting on any page', 'data-own-keys': '' }) as HTMLInputElement;
  find.addEventListener('keydown', (e) => { if (e.key === 'Escape' && find.value) { e.preventDefault(); e.stopPropagation(); find.value = ''; show(cur); return; } if (e.key !== 'Escape') e.stopPropagation(); });
  const nav = h('nav', { class: 'prefs-nav' }, find), pane = h('div', { class: 'prefs-pane' });
  const buttons = new Map<string, HTMLElement>();
  let cur = o.pages.some((p) => p.id === o.start) ? o.start! : o.pages[0].id;
  const show = (id: string) => {
    o.leave?.();
    cur = id; o.remember?.(id);
    find.value = '';
    for (const [k, b] of buttons) { b.classList.toggle('active', k === id); b.querySelector('.prefs-n')?.remove(); }
    pane.replaceChildren(...o.pages.find((p) => p.id === id)!.build());
    // Each heading and its settings become a foldable, movable section (remembered per page).
    sectionize(pane, `prefs:${id}`);
  };
  find.oninput = () => {
    const q = find.value.trim().toLowerCase();
    if (!q) { show(cur); return; }
    o.leave?.();
    const out: HTMLElement[] = [];
    for (const p of o.pages) {
      const box = h('div', { class: 'prefs-sec' }, ...p.build());
      let n = 0;
      box.querySelectorAll<HTMLElement>(rows).forEach((r) => { const hit = (r.textContent ?? '').toLowerCase().includes(q) || (r.title ?? '').toLowerCase().includes(q); r.hidden = !hit; if (hit) n++; });
      // The shortcuts editor shows only its matching rows, under the groups that still have one.
      box.querySelectorAll<HTMLElement>('.sk > :not(.sk-list)').forEach((x) => { x.hidden = true; });
      box.querySelectorAll<HTMLElement>('.sk-group').forEach((g) => { let any = false; for (let x = g.nextElementSibling as HTMLElement | null; x && !x.classList.contains('sk-group'); x = x.nextElementSibling as HTMLElement | null) if (!x.hidden) any = true; g.hidden = !any; });
      // Whole blocks that aren't rows (headings, notes) are left out unless they match themselves.
      for (const c of [...box.children] as HTMLElement[]) if (!c.matches(rows) && !c.querySelector(rows)) c.hidden = c.tagName === 'H3' || !(c.textContent ?? '').toLowerCase().includes(q);
      const b = buttons.get(p.id)!;
      b.classList.remove('active'); b.querySelector('.prefs-n')?.remove();
      if (n) { sectionize(box, `prefs:${p.id}`, true); b.append(h('span', { class: 'prefs-n' }, String(n))); out.push(h('h2', { class: 'prefs-cat' }, p.name), box); }
    }
    pane.replaceChildren(...(out.length ? out : [h('p', { class: 'hint' }, 'No setting matches.')]));
  };
  for (const p of o.pages) { const b = h('button', { type: 'button', 'data-id': p.id, title: `Show the ${p.name} settings`, onclick: () => show(p.id) }, p.icon ?? null, p.name); buttons.set(p.id, b); nav.append(b); }
  const el = h('div', { class: 'prefs' }, nav, pane);
  show(cur);
  return { el, show, focus: () => setTimeout(() => find.focus(), 50) };
}
