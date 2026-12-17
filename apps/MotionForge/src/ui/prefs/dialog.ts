// Edit › Preferences, laid out as in VectorForge: categories down the left with a search box over them.
// Add a pane to CATEGORIES, or a row to a pane (rows.ts).
import { h } from '../../core/util';
import { Prefs, setPrefs } from '../../state/prefs';
import { Dialog } from '../components/dialog';
import { sectionize } from '../sortsections';
import { shortcutsPane } from '../dialogs/shortcuts';
import { cachePane } from './cache';
import { canvasPane } from './canvas';
import { editingPane } from './editing';
import { filesPane } from './files';
import { interfacePane } from './interface';

/** Rows a search can match, one level each. */
const ROWS = '.pf-row, .gset-row, .gset-check, .pslider, label.chkl, .krow, .theme-sw';

const CATEGORIES: { id: string; name: string; build: () => HTMLElement[] }[] = [
  { id: 'interface', name: 'Interface', build: interfacePane },
  { id: 'canvas', name: 'Canvas', build: canvasPane },
  { id: 'editing', name: 'Editing', build: editingPane },
  { id: 'keyboard', name: 'Keyboard', build: () => [shortcutsPane()] },
  { id: 'files', name: 'Files', build: filesPane },
  { id: 'cache', name: 'Cache', build: cachePane },
];

export function prefsDialog(tab?: string) {
  const find = h('input', { type: 'search', class: 'inp prefs-find', placeholder: 'Search settings…' }) as HTMLInputElement;
  find.onkeydown = (e) => { if (e.key !== 'Escape') e.stopPropagation(); };
  const nav = h('nav', { class: 'prefs-nav' }, find), pane = h('div', { class: 'prefs-pane' });
  const buttons = new Map<string, HTMLElement>();
  // The shortcut list listens for key presses while recording: stop it before it leaves the page.
  const leave = () => pane.querySelectorAll('.kedit').forEach((k) => (k as HTMLElement & { _stop?: () => void })._stop?.());
  let current = CATEGORIES.some((c) => c.id === (tab ?? Prefs.prefsTab)) ? tab ?? Prefs.prefsTab : 'interface';
  const show = (id: string) => {
    leave();
    current = id;
    setPrefs({ prefsTab: id });
    find.value = '';
    for (const [k, b] of buttons) { b.classList.toggle('active', k === id); b.querySelector('.prefs-n')?.remove(); }
    pane.replaceChildren(...CATEGORIES.find((c) => c.id === id)!.build());
    // Each heading and its settings become a foldable, movable section (remembered per page).
    sectionize(pane, `prefs:${id}`);
  };
  // Search: every pane at once, only the matching rows, under each pane's name (with counts on the categories).
  find.oninput = () => {
    const q = find.value.trim().toLowerCase();
    if (!q) { show(current); return; }
    leave();
    const out: HTMLElement[] = [];
    for (const c of CATEGORIES) {
      const box = h('div', { class: 'prefs-sec' }, ...c.build()) as HTMLElement;
      let n = 0;
      box.querySelectorAll<HTMLElement>(ROWS).forEach((r) => { const hit = (r.textContent ?? '').toLowerCase().includes(q) || (r.title ?? '').toLowerCase().includes(q); r.hidden = !hit; if (hit) n++; });
      // The shortcut list keeps only the group names that still have a row, without its own search bar and notes.
      box.querySelectorAll<HTMLElement>('.kedit > :not(.klist)').forEach((x) => { x.hidden = true; });
      box.querySelectorAll<HTMLElement>('.kgroup').forEach((g) => { let any = false; for (let x = g.nextElementSibling as HTMLElement | null; x && !x.classList.contains('kgroup'); x = x.nextElementSibling as HTMLElement | null) any ||= !x.hidden; g.hidden = !any; });
      // Whole blocks that aren't rows (headings, notes) are left out of the results.
      for (const kid of [...box.children] as HTMLElement[]) if (!kid.matches(ROWS) && !kid.querySelector(ROWS)) kid.hidden = true;
      const b = buttons.get(c.id)!;
      b.classList.remove('active');
      b.querySelector('.prefs-n')?.remove();
      if (n) { sectionize(box, `prefs:${c.id}`, true); b.append(h('span', { class: 'prefs-n' }, String(n))); out.push(h('h2', { class: 'prefs-cat' }, c.name), box); }
    }
    pane.replaceChildren(...(out.length ? out : [h('p', { class: 'hint' }, 'No setting matches.')]));
  };
  for (const c of CATEGORIES) { const b = h('button', { 'data-id': c.id, onclick: () => show(c.id) }, c.name); buttons.set(c.id, b); nav.append(b); }
  Dialog.open({ title: 'Preferences', width: 760, body: h('div', { class: 'prefs' }, nav, pane), buttons: [], onClose: leave });
  show(current);
  setTimeout(() => find.focus(), 50);
}
export function keysDialog() { prefsDialog('keyboard'); }
