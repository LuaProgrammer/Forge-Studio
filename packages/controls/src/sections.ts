// Rearrangeable panel sections (Blender): every section header has a grip; drag it up or down to move the section.
// The order is kept per panel by the app (setSectionMemory). Sections are the container's children with `data-sk`.
import { h } from './dom';
import { icon } from './host';
import { sortDrag } from './dragflow';

export interface SectionPrefs { sectionOrder?: Record<string, string[]>; folds?: Record<string, Record<string, boolean>> }
let read: () => SectionPrefs = () => ({}), write: (p: SectionPrefs) => void = () => {};
/** Where the app keeps its sections' order and folds. */
export function setSectionMemory(get: () => SectionPrefs, set: (p: SectionPrefs) => void) { read = get; write = set; }

const items = (box: HTMLElement) => [...box.children].filter((c): c is HTMLElement => c instanceof HTMLElement && !!c.dataset.sk);

/** Put the sections in the saved order; sections the list doesn't know keep their place. */
export function applyOrder(box: HTMLElement, key: string) {
  const order = read().sectionOrder?.[key];
  if (!order?.length) return;
  const list = items(box);
  const rank = (el: HTMLElement) => { const i = order.indexOf(el.dataset.sk!); return i < 0 ? Infinity : i; };
  const known = list.filter((el) => rank(el) < Infinity);
  const sorted = [...known].sort((a, b) => rank(a) - rank(b));
  // Swap the known ones into the slots the known ones had (placeholders keep the slots).
  const marks = known.map((el) => { const m = document.createComment('sk'); el.replaceWith(m); return m; });
  marks.forEach((m, i) => m.replaceWith(sorted[i]));
}

function save(box: HTMLElement, key: string) {
  const now = items(box).map((el) => el.dataset.sk!);
  const old = read().sectionOrder?.[key] ?? [];
  // Sections not shown right now keep their spot after the one they followed.
  const out = [...now];
  old.forEach((k, i) => {
    if (out.includes(k)) return;
    const prev = old.slice(0, i).reverse().find((p) => out.includes(p));
    out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, k);
  });
  write({ sectionOrder: { ...(read().sectionOrder ?? {}), [key]: out } });
}

/** A grip for a section's header. */
export function sectionGrip(sec: HTMLElement, key: string) {
  const g = h('span', { class: 'sec-grip', title: 'Drag to move this section' }, icon('grip', 10));
  g.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); });
  g.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const box = sec.parentElement;
    if (!box) return;
    const list = items(box);
    const scroll = (() => { for (let p: HTMLElement | null = box; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p; return null; })();
    sortDrag(e, {
      el: sec, items: list, maxHeight: 44, scroll,
      card: { title: sec.querySelector('.vsec-t')?.textContent?.trim() || sec.dataset.sk || 'Section', icon: icon('grip', 14) },
      drop: (to) => {
        const rest = list.filter((x) => x !== sec), next = rest[to];
        if (next) box.insertBefore(sec, next); else rest[rest.length - 1]?.after(sec);
        save(box, key);
      },
    });
  });
  return g;
}

// ───── Foldable sections (Blender's panels, SurfacePaint's bands): one look for every list of settings ─────

const folded = (key: string, sk: string, def: boolean) => { const v = read().folds?.[key]?.[sk]; return v === undefined ? !def : !v; };
function setFold(key: string, sk: string, open: boolean) {
  const f = { ...(read().folds ?? {}) };
  f[key] = { ...(f[key] ?? {}), [sk]: open };
  write({ folds: f });
}

export interface SectionOpts {
  /** The panel (fold state and order are kept per panel). */
  key: string;
  /** The section's own key (its title by default). */
  sk?: string;
  title: string;
  body: (HTMLElement | null | false)[];
  icon?: string;
  /** Open the first time it is shown (default: open). */
  open?: boolean;
  /** Small controls at the right of the header (they don't fold it). */
  actions?: HTMLElement[];
  /** Can be dragged into another order (default: yes). */
  sortable?: boolean;
  /** Extra classes for the section. */
  cls?: string;
}

/**
 * A section: a header band (arrow on the left, title, actions, grip) over its body. Click the header (or Enter / Space)
 * to fold it; drag the grip to move it. Folds are remembered per panel; Ctrl+click folds or opens every section there.
 */
export function foldSection(o: SectionOpts): HTMLElement {
  const sk = o.sk ?? o.title.split(' · ')[0];
  const body = h('div', { class: 'vsec-b' }, ...o.body);
  const arrow = icon('caret', 9);
  arrow.classList.add('vsec-arrow');
  const head = h('header', { class: 'vsec-h', tabindex: '0', role: 'button', title: 'Click to fold or open · Ctrl+click: all sections' },
    arrow, o.icon ? icon(o.icon, 13) : null, h('span', { class: 'vsec-t' }, o.title), ...(o.actions ?? []));
  const sec = h('section', { class: `vsec${o.cls ? ` ${o.cls}` : ''}`, 'data-sk': sk }, head, body);
  if (o.sortable !== false) head.append(sectionGrip(sec, o.key));
  const set = (open: boolean, save = true) => {
    sec.classList.toggle('closed', !open);
    head.setAttribute('aria-expanded', String(open));
    if (save) setFold(o.key, sk, open);
  };
  set(!folded(o.key, sk, o.open ?? true), false);
  const toggle = (e: MouseEvent | KeyboardEvent) => {
    const open = sec.classList.contains('closed');
    if (e.ctrlKey || e.metaKey) {
      // Every section in this panel the same way.
      sec.parentElement?.querySelectorAll<HTMLElement>(':scope > .vsec').forEach((x) => { x.classList.toggle('closed', !open); x.querySelector('.vsec-h')?.setAttribute('aria-expanded', String(open)); setFold(o.key, x.dataset.sk!, open); });
      return;
    }
    set(open);
  };
  head.addEventListener('click', (e) => { if ((e.target as HTMLElement).closest('.sec-grip, button, input, select, label, .dd')) return; toggle(e); });
  head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } });
  return sec;
}

/** Open a folded section (and the ones around it), as a click on its header does. */
export function openSection(el: Element | null | undefined) {
  for (let s = el?.closest('.vsec'); s; s = s.parentElement?.closest('.vsec')) if (s.classList.contains('closed')) s.querySelector<HTMLElement>(':scope > .vsec-h')?.click();
}

/**
 * Turn a block of settings headed by <h3>s (Preferences, dialogs) into sections: each heading and what follows it
 * up to the next one. `forceOpen` shows them all open without remembering it (search results).
 */
export function sectionize(box: HTMLElement, key: string, forceOpen = false) {
  const kids = [...box.children] as HTMLElement[];
  if (!kids.some((k) => k.tagName === 'H3')) return;
  const out: HTMLElement[] = [];
  let cur: { title: string; body: HTMLElement[]; hidden: boolean } | null = null;
  const flush = () => {
    if (!cur) return;
    const sec = foldSection({ key, title: cur.title, body: cur.body });
    if (forceOpen) sec.classList.remove('closed');
    if (cur.hidden && cur.body.every((b) => b.hidden)) sec.hidden = true;
    out.push(sec);
  };
  for (const k of kids) {
    if (k.tagName === 'H3') { flush(); cur = { title: k.textContent ?? '', body: [], hidden: !!k.hidden }; continue; }
    if (cur) cur.body.push(k); else out.push(k);
  }
  flush();
  box.replaceChildren(...out);
  applyOrder(box, key);
}
