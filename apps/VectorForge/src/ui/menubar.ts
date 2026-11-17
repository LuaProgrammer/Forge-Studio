import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';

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
  private items(items: MenuItem[]): HTMLElement[] {
    return items.map((it) => {
      if (it === null) return h('div', { class: 'menu-sep' });
      if (typeof it === 'string') {
        const a = this.keys.actions.get(it);
        if (!a) return h('div', { class: 'menu-item disabled' }, it);
        const ic = this.icons[it];
        const b = h('button', { class: 'menu-item', onclick: () => { this.closeAll(); a.run(); } }, h('i', { class: 'mi-ic' }, ic ? svgIcon(ICONS[ic], 16) : null), h('span', {}, a.label), h('kbd', {}, this.keys.label(it)));
        b.onpointerenter = () => b.classList.toggle('disabled', !!a.enabled && !a.enabled());
        return b;
      }
      if ('sub' in it) {
        const pop = h('div', { class: 'menu-pop sub' }, ...this.items(it.sub));
        return h('div', { class: 'menu-item has-sub' }, h('i', { class: 'mi-ic' }), h('span', {}, it.label), h('kbd', {}, svgIcon(ICONS.caret, 9)), pop);
      }
      return h('button', { class: `menu-item${it.check ? ' checkable' : ''}`, onclick: () => { this.closeAll(); it.run(); }, onpointerenter: (e: Event) => { if (it.check) (e.currentTarget as HTMLElement).classList.toggle('checked', it.check()); } },
        h('i', { class: 'mi-ic' }), h('span', {}, it.label), h('kbd', {}, it.key ?? ''));
    });
  }
  private menu(title: string, items: MenuItem[]) {
    const pop = h('div', { class: 'menu-pop' });
    const wrap = h('div', { class: 'menu' }, h('button', { class: 'menu-btn' }, title), pop);
    const fill = () => { pop.replaceChildren(...this.items(items)); pop.querySelectorAll<HTMLElement>('.checkable').forEach((el) => el.dispatchEvent(new Event('pointerenter'))); };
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
