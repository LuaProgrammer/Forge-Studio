// Menus, the same in every app: the menu bar (click to open, hover to switch, shortcuts from the app's keys) and
// right-click menus in the SurfacePaint style (icons, shortcuts as keycaps, submenus that open on hover, disabled items
// greyed with the reason as their tip, keyboard navigation ↑ ↓ → ← Enter Esc). Items can be command ids, so labels,
// keys and enabled states come from one place. Icons are the app's, by name (host.ts).
import { h } from './dom';
import { icon } from './host';

/** The app's commands, as menus read them. */
export interface MenuCommand { label: string; run: () => void; enabled?: () => boolean; /** Why it can't run now. */ why?: () => string; /** A toggle: is it on. */ check?: () => boolean }
export interface MenuKeys { actions: { get(id: string): MenuCommand | undefined }; run(id: string): void; /** The first key, as people press it. */ label(id: string): string }
export type CtxItem = string | null | { head: string } | { label: string; run?: () => void; icon?: string; key?: string; disabled?: boolean; check?: boolean; sub?: CtxItem[]; swatch?: string; keep?: boolean; /** The pointer came onto the item (status bar: show where it is). */ hover?: () => void };

let stack: HTMLElement[] = [];
let offFns: (() => void)[] = [];

export function closeContextMenu() { for (const m of stack) m.remove(); stack = []; for (const f of offFns) f(); offFns = []; }

/** Open a menu at (x, y). `icons` gives action ids their icon. */
export function contextMenu(x: number, y: number, items: CtxItem[], keys?: MenuKeys, icons: Record<string, string> = {}, opts: { /** Pressing in the menu leaves the focus where it is (a text box's own menu). */ keepFocus?: boolean } = {}) {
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
      let label: string, run: (() => void) | undefined, ic: string | undefined, key = '', disabled = false, check: boolean | undefined, sub: CtxItem[] | undefined, swatch: string | undefined, keep = false, hover: (() => void) | undefined;
      if (typeof it === 'string') {
        const a = keys?.actions.get(it);
        if (!a || !keys) continue;
        label = a.label; run = () => keys.run(it); ic = icons[it]; key = keys.label(it); disabled = !!a.enabled && !a.enabled(); check = a.check?.();
        if (disabled) why = a.why?.() ?? 'Not available right now';
      } else ({ label, run, icon: ic, key = '', disabled = false, check, sub, swatch, keep = false, hover } = it as Exclude<CtxItem, string | null | { head: string }>);
      const row = h('button', { class: `cm-item${disabled ? ' disabled' : ''}${sub ? ' has-sub' : ''}` },
        h('i', { class: 'cm-ic' }, swatch ? h('b', { class: `cm-sw${check ? ' on' : ''}`, style: { background: swatch } }) : check ? icon('check', 13) : ic ? icon(ic, 16) : null),
        h('span', { class: 'cm-label' }, label),
        key ? h('span', { class: 'cm-key' }, ...key.split('+').flatMap((k, i) => (i ? [h('i', {}, '+'), h('kbd', {}, k)] : [h('kbd', {}, k)]))) : null,
        sub ? icon('caret', 10) : null);
      if (why) row.title = why;
      const openSub = () => { if (sub) { const r = row.getBoundingClientRect(); open(sub, r.right - 2, r.top - 4, depth + 1, r); } else for (const m of stack.splice(depth + 1)) m.remove(); };
      row.onpointerenter = () => { hover?.(); rows.forEach((r) => r.classList.remove('hot')); row.classList.add('hot'); clearTimeout(subTimer); subTimer = window.setTimeout(openSub, sub ? 120 : 200); };
      row.onclick = (e) => {
        e.stopPropagation(); if (disabled) return; if (sub) { openSub(); return; }
        // `keep`: toggling items leave the menu open (until a click elsewhere) and flip their own check mark.
        if (keep) { run?.(); check = !check; const box = row.querySelector('.cm-ic'); if (box) box.replaceChildren(...(check ? [icon('check', 13)] : [])); row.classList.toggle('checked', !!check); return; }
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

/** A menu entry: an action id (label and shortcut come from the keymap), a separator, or a custom item. */
export type BarItem = string | null | { label: string; run: () => void; check?: () => boolean; key?: string } | { label: string; sub: BarItem[] };

/** Classic menu bar: click to open, hover to switch menus, shortcuts shown from the active key scheme. */
export class MenuBar {
  readonly el: HTMLDivElement;
  constructor(private keys: MenuKeys, menus: [string, BarItem[]][], private icons: Record<string, string> = {}) {
    this.el = h('div', { class: 'menubar' });
    for (const [title, items] of menus) this.el.append(this.menu(title, items));
    document.addEventListener('pointerdown', (e) => { if (!(e.target as HTMLElement).closest('.menu')) this.closeAll(); });
    window.addEventListener('blur', () => this.closeAll());
  }
  closeAll() { this.el.querySelectorAll('.menu.open').forEach((m) => m.classList.remove('open')); }
  /**
   * The rows of one pop-up. Commands that can't run now (most need a selection) are grayed out, and the reason shows
   * as their tooltip ("Select an object first"). Their state is read when the pop-up they are in opens — a menu when
   * it drops down, a submenu when the pointer reaches it — never before, so nothing is computed for menus not shown.
   */
  private items(items: BarItem[]): HTMLElement[] {
    return items.map((it) => {
      if (it === null) return h('div', { class: 'menu-sep' });
      if (typeof it === 'string') {
        const a = this.keys.actions.get(it);
        if (!a) return h('div', { class: 'menu-item disabled' }, it);
        const ic = this.icons[it];
        const b = h('button', { class: `menu-item${a.check ? ' checkable' : ''}`, onclick: (e: Event) => { if (b.classList.contains('disabled')) { e.stopPropagation(); return; } this.closeAll(); a.run(); } }, h('i', { class: 'mi-ic' }, ic ? icon(ic, 16) : null), h('span', {}, a.label), h('kbd', {}, this.keys.label(it)));
        (b as HTMLElement & { _state?: () => void })._state = () => {
          const off = !!a.enabled && !a.enabled();
          b.classList.toggle('disabled', off);
          if (off) b.title = a.why?.() ?? 'Not available right now'; else b.removeAttribute('title');
          if (a.check) b.classList.toggle('checked', a.check());
        };
        return b;
      }
      if ('sub' in it) {
        const pop = h('div', { class: 'menu-pop sub' }, ...this.items(it.sub));
        const row = h('div', { class: 'menu-item has-sub' }, h('i', { class: 'mi-ic' }), h('span', {}, it.label), h('kbd', {}, icon('caret', 9)), pop);
        row.addEventListener('pointerenter', (e) => { if (e.target === row) MenuBar.refresh(pop); });
        return row;
      }
      return h('button', { class: `menu-item${it.check ? ' checkable' : ''}`, onclick: () => { this.closeAll(); it.run(); }, onpointerenter: (e: Event) => { if (it.check) (e.currentTarget as HTMLElement).classList.toggle('checked', it.check()); } },
        h('i', { class: 'mi-ic' }), h('span', {}, it.label), h('kbd', {}, it.key ?? ''));
    });
  }
  /** Read the enabled state of a pop-up's own rows (not its submenus': they are read when they open). */
  static refresh(pop: HTMLElement) {
    for (const el of pop.children) (el as HTMLElement & { _state?: () => void })._state?.();
  }
  private menu(title: string, items: BarItem[]) {
    const pop = h('div', { class: 'menu-pop' });
    const wrap = h('div', { class: 'menu' }, h('button', { class: 'menu-btn' }, title), pop);
    const fill = () => { pop.replaceChildren(...this.items(items)); MenuBar.refresh(pop); pop.querySelectorAll<HTMLElement>('.checkable').forEach((el) => el.dispatchEvent(new Event('pointerenter'))); };
    wrap.querySelector('.menu-btn')!.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = wrap.classList.contains('open');
      this.closeAll();
      if (!open) { fill(); wrap.classList.add('open'); }
    });
    wrap.addEventListener('pointerenter', () => { if (this.el.querySelector('.menu.open') && !wrap.classList.contains('open')) { this.closeAll(); fill(); wrap.classList.add('open'); } });
    return wrap;
  }
}
