import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './glyphs';
import type { Keymap } from './keys';

/** A menu entry: an action id (label and shortcut come from the keymap), a separator, or a custom item. */
export type MenuItem = string | null | { label: string; run: () => void; check?: () => boolean; key?: string } | { label: string; sub: MenuItem[] };

/** Classic menu bar: click to open, hover to switch menus, shortcuts shown from the active key scheme. */
export class MenuBar {
  readonly el: HTMLDivElement;
  constructor(private keys: Keymap, menus: [string, MenuItem[]][], private icons: Record<string, IconName> = {}) {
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
  private items(items: MenuItem[]): HTMLElement[] {
    return items.map((it) => {
      if (it === null) return h('div', { class: 'menu-sep' });
      if (typeof it === 'string') {
        const a = this.keys.actions.get(it);
        if (!a) return h('div', { class: 'menu-item disabled' }, it);
        const ic = this.icons[it];
        const b = h('button', { class: `menu-item${a.check ? ' checkable' : ''}`, onclick: (e: Event) => { if (b.classList.contains('disabled')) { e.stopPropagation(); return; } this.closeAll(); a.run(); } }, h('i', { class: 'mi-ic' }, ic ? svgIcon(ICONS[ic], 16) : null), h('span', {}, a.label), h('kbd', {}, this.keys.label(it)));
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
        const row = h('div', { class: 'menu-item has-sub' }, h('i', { class: 'mi-ic' }), h('span', {}, it.label), h('kbd', {}, svgIcon(ICONS.caret, 9)), pop);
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
  private menu(title: string, items: MenuItem[]) {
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
