// DropButton: a compact button that shows the current choice (an icon or a small preview, then its name) with a ▾,
// and opens the app's one drop-down list (listpop) to pick another. Used where a choice is made from a short list
// that isn't typed into: the status bar's focused artboard and canvas background. Like the other components it is a
// class with `el` and `sync()`, so it can be swapped for a Dropdown or anything else without touching its users.
import { h, svgIcon } from '../dom';
import { ICONS, type IconName } from '../icons';
import { openList, type ListItem, type ListPop } from '@forge/controls/listpop';

export interface DropButtonOptions {
  /** The items to offer (asked for each time the list opens, so it is always current). */
  items: () => ListItem[];
  /** The value shown as chosen (checked in the list). */
  value: () => string | null;
  /** A list of switches instead of one choice: which values are on (a pick toggles one and keeps the list open). */
  checked?: (value: string) => boolean;
  /** Something was picked. */
  pick: (value: string) => void;
  /** What the button says for the chosen value. */
  label: () => string;
  /** Leading icon, or a function that makes a small preview element (a color swatch…). */
  icon?: IconName | (() => HTMLElement);
  title?: string;
  cls?: string;
  minWidth?: number;
}

export class DropButton {
  readonly el: HTMLButtonElement;
  private pop: ListPop | null = null;
  constructor(private o: DropButtonOptions) {
    this.el = h('button', { class: `dbtn ${o.cls ?? ''}`.trim(), title: o.title ?? '' });
    this.el.addEventListener('pointerdown', (e) => e.preventDefault());
    this.el.onclick = (e) => {
      e.stopPropagation();
      if (this.pop) { this.pop.close(); return; }
      this.pop = openList(this.el, o.items(), { selected: o.value(), checked: o.checked, minWidth: o.minWidth ?? 160, pick: (v) => { o.pick(v); this.sync(); }, onClose: () => { this.pop = null; this.el.classList.remove('open'); } });
      this.el.classList.add('open');
    };
    this.sync();
  }
  /** Show the current choice again. */
  sync() {
    const ic = this.o.icon;
    const lead = !ic ? null : typeof ic === 'function' ? ic() : svgIcon(ICONS[ic], 12);
    this.el.replaceChildren(...(lead ? [lead] : []), h('span', { class: 'dbtn-label' }, this.o.label()), svgIcon(ICONS.chevronDown, 8));
  }
}
