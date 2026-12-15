// Context menus in the SurfacePaint style: icons, shortcuts as keycaps, submenus that open on hover, disabled items
// greyed, keyboard navigation (↑ ↓ → ← Enter Esc). Items can be keymap action ids, so labels, keys and enabled
// states come from the same place as the menu bar.
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';

export type CtxItem = string | null | { head: string } | { label: string; run?: () => void; icon?: IconName; key?: string; disabled?: boolean; check?: boolean; sub?: CtxItem[]; swatch?: string; keep?: boolean; /** The pointer came onto the item (status bar: show where it is). */ hover?: () => void };

let stack: HTMLElement[] = [];
let offFns: (() => void)[] = [];

export function closeContextMenu() { for (const m of stack) m.remove(); stack = []; for (const f of offFns) f(); offFns = []; }

/** Open a menu at (x, y). `icons` gives action ids their icon. */
export function contextMenu(x: number, y: number, items: CtxItem[], keys?: Keymap, icons: Record<string, IconName> = {}, opts: { /** Pressing in the menu leaves the focus where it is (a text box's own menu). */ keepFocus?: boolean } = {}) {
  closeContextMenu();
  const open = (list: CtxItem[], px: number, py: number, depth: number, anchor?: DOMRect) => {
    for (const m of stack.splice(depth)) m.remove();
    const rows: HTMLElement[] = [];
    const menu = h('div', { class: 'cm' });
    if (opts.keepFocus) menu.addEventListener('mousedown', (e) => e.preventDefault());
    let subTimer = 0;
    for (const it of list) {
      if (it === null) { menu.append(h('div', { class: 'cm-sep' })); continue; }
      if (typeof it === 'object' && 'head' in it) { menu.append(h('div', { class: 'cm-head' }, it.head)); continue; }
      let why = '';
      let label: string, run: (() => void) | undefined, icon: IconName | undefined, key = '', disabled = false, check: boolean | undefined, sub: CtxItem[] | undefined, swatch: string | undefined, keep = false, hover: (() => void) | undefined;
      if (typeof it === 'string') {
        const a = keys?.actions.get(it);
        if (!a || !keys) continue;
        label = a.label; run = () => keys.run(it); icon = icons[it]; key = keys.label(it); disabled = !!a.enabled && !a.enabled();
        if (disabled) why = a.why?.() ?? 'Not available right now';
      } else ({ label, run, icon, key = '', disabled = false, check, sub, swatch, keep = false, hover } = it as Exclude<CtxItem, string | null | { head: string }>);
      const row = h('button', { class: `cm-item${disabled ? ' disabled' : ''}${sub ? ' has-sub' : ''}` },
        h('i', { class: 'cm-ic' }, swatch ? h('b', { class: `cm-sw${check ? ' on' : ''}`, style: { background: swatch } }) : check ? svgIcon(ICONS.check, 13) : icon ? svgIcon(ICONS[icon], 16) : null),
        h('span', { class: 'cm-label' }, label),
        key ? h('span', { class: 'cm-key' }, ...key.split('+').flatMap((k, i) => (i ? [h('i', {}, '+'), h('kbd', {}, k)] : [h('kbd', {}, k)]))) : null,
        sub ? svgIcon(ICONS.caret, 10) : null);
      if (why) row.title = why;
      const openSub = () => { if (sub) { const r = row.getBoundingClientRect(); open(sub, r.right - 2, r.top - 4, depth + 1, r); } else for (const m of stack.splice(depth + 1)) m.remove(); };
      row.onpointerenter = () => { hover?.(); rows.forEach((r) => r.classList.remove('hot')); row.classList.add('hot'); clearTimeout(subTimer); subTimer = window.setTimeout(openSub, sub ? 120 : 200); };
      row.onclick = (e) => {
        e.stopPropagation(); if (disabled) return; if (sub) { openSub(); return; }
        // `keep`: toggling items leave the menu open (until a click elsewhere) and flip their own check mark.
        if (keep) { run?.(); check = !check; const ic = row.querySelector('.cm-ic'); if (ic) ic.replaceChildren(...(check ? [svgIcon(ICONS.check, 13)] : [])); row.classList.toggle('checked', !!check); return; }
        closeContextMenu(); run?.();
      };
      (row as HTMLElement & { _open?: () => void })._open = openSub;
      rows.push(row);
      menu.append(row);
    }
    document.body.append(menu);
    const r = menu.getBoundingClientRect();
    let left = px, top = py;
    if (left + r.width > window.innerWidth - 4) left = anchor ? anchor.left - r.width + 2 : window.innerWidth - r.width - 4;
    if (top + r.height > window.innerHeight - 4) top = Math.max(4, window.innerHeight - r.height - 4);
    menu.style.left = `${Math.max(4, left)}px`; menu.style.top = `${top}px`;
    stack[depth] = menu;
  };
  open(items, x, y, 0);
  const down = (e: Event) => { if (!stack.some((m) => m.contains(e.target as Node))) closeContextMenu(); };
  const key = (e: KeyboardEvent) => {
    const menu = stack[stack.length - 1];
    if (!menu) return;
    const rows = [...menu.querySelectorAll<HTMLElement>('.cm-item:not(.disabled)')];
    const cur = rows.findIndex((r) => r.classList.contains('hot'));
    const go = (i: number) => { rows.forEach((r) => r.classList.remove('hot')); rows[(i + rows.length) % rows.length]?.classList.add('hot'); };
    if (e.key === 'Escape') { if (stack.length > 1) stack.pop()!.remove(); else closeContextMenu(); }
    else if (e.key === 'ArrowDown') go(cur + 1);
    else if (e.key === 'ArrowUp') go(cur < 0 ? -1 : cur - 1);
    else if (e.key === 'ArrowRight' && cur >= 0) (rows[cur] as HTMLElement & { _open?: () => void })._open?.();
    else if (e.key === 'ArrowLeft' && stack.length > 1) stack.pop()!.remove();
    else if (e.key === 'Enter' && cur >= 0) rows[cur].click();
    else return;
    e.preventDefault(); e.stopPropagation();
  };
  setTimeout(() => {
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', closeContextMenu);
    offFns.push(() => { document.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); window.removeEventListener('blur', closeContextMenu); });
  });
}
