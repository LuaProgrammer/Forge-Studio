// Themed dropdowns (SurfacePaint): every <select> opens our own list instead of the operating system's light popup.
// The <select> stays the source of truth (value + change event), so no code that uses selects has to change.
import { h, svgIcon } from './dom';
import { ICONS } from './icons';

let open: { list: HTMLElement; sel: HTMLSelectElement; off: () => void } | null = null;

function close() { if (!open) return; open.off(); open.list.remove(); open = null; }

function show(sel: HTMLSelectElement) {
  close();
  const r = sel.getBoundingClientRect();
  const items: HTMLElement[] = [];
  let active = sel.selectedIndex;
  const rows: HTMLElement[] = [];
  const add = (o: HTMLOptionElement) => {
    const i = Array.prototype.indexOf.call(sel.options, o) as number;
    const b = h('button', { class: `dd-item${i === sel.selectedIndex ? ' on' : ''}${o.disabled ? ' disabled' : ''}` },
      h('i', { class: 'dd-check' }, i === sel.selectedIndex ? svgIcon(ICONS.check, 12) : null), h('span', {}, o.textContent ?? ''));
    b.onpointerenter = () => { active = i; mark(); };
    b.onclick = () => { if (o.disabled) return; pick(i); };
    (b as HTMLElement & { _i?: number })._i = i;
    rows.push(b);
    items.push(b);
  };
  for (const ch of Array.from(sel.children)) {
    if (ch instanceof HTMLOptGroupElement) { items.push(h('div', { class: 'dd-group' }, ch.label)); for (const o of Array.from(ch.children)) if (o instanceof HTMLOptionElement) add(o); }
    else if (ch instanceof HTMLOptionElement) add(ch);
  }
  const list = h('div', { class: 'dd-list', role: 'listbox' }, ...items);
  document.body.append(list);
  list.style.minWidth = `${Math.max(r.width, 120)}px`;
  const lh = list.offsetHeight, below = window.innerHeight - r.bottom - 6;
  list.style.left = `${Math.min(r.left, window.innerWidth - list.offsetWidth - 4)}px`;
  list.style.top = `${lh <= below || below > r.top ? r.bottom + 2 : Math.max(4, r.top - lh - 2)}px`;
  list.style.maxHeight = `${Math.max(120, lh <= below || below > r.top ? below : r.top - 6)}px`;
  const mark = () => rows.forEach((b) => b.classList.toggle('hot', (b as HTMLElement & { _i?: number })._i === active));
  const pick = (i: number) => {
    close();
    if (i !== sel.selectedIndex) { sel.selectedIndex = i; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })); }
    sel.focus();
  };
  mark();
  rows.find((b) => (b as HTMLElement & { _i?: number })._i === sel.selectedIndex)?.scrollIntoView({ block: 'nearest' });
  const key = (e: KeyboardEvent) => {
    const idx = rows.map((b) => (b as HTMLElement & { _i?: number })._i!).filter((i) => !sel.options[i].disabled);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); sel.focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const k = idx.indexOf(active);
      active = idx[Math.max(0, Math.min(idx.length - 1, (k < 0 ? 0 : k) + (e.key === 'ArrowDown' ? 1 : -1)))];
      mark(); rows.find((b) => (b as HTMLElement & { _i?: number })._i === active)?.scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (idx.includes(active)) pick(active); }
  };
  const down = (e: Event) => { if (!list.contains(e.target as Node) && e.target !== sel) close(); };
  window.addEventListener('keydown', key, true);
  document.addEventListener('pointerdown', down, true);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  open = { list, sel, off: () => { window.removeEventListener('keydown', key, true); document.removeEventListener('pointerdown', down, true); window.removeEventListener('blur', close); window.removeEventListener('resize', close); } };
}

export function installThemedSelects() {
  document.addEventListener('mousedown', (e) => {
    const sel = (e.target as HTMLElement)?.closest?.('select');
    if (!(sel instanceof HTMLSelectElement) || e.button !== 0 || sel.disabled || sel.multiple) return;
    e.preventDefault();
    if (open?.sel === sel) { close(); return; }
    sel.focus();
    show(sel);
  }, true);
  // Keyboard users: Alt+↓ or F4 open the list too, as with the native one.
  document.addEventListener('keydown', (e) => {
    const sel = e.target;
    if (sel instanceof HTMLSelectElement && ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4')) { e.preventDefault(); show(sel); }
  }, true);
}
