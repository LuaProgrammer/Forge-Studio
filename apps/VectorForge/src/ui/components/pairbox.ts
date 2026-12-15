// Two number boxes with a link between them (Inkscape's directional blur X / Y, any value pair that is usually equal):
// linked (the default), either box sets both; unlinked, each its own. Built from the shared NumberBox.
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';
import { NumberBox } from '@forge/controls/numbox';

export interface PairBoxOptions {
  labels: [string, string];
  get: [() => number, () => number];
  /** Both values (equal while linked); `final` as in NumberBox. */
  set: (a: number, b: number, final: boolean) => void;
  linked: () => boolean;
  setLinked: (v: boolean) => void;
  min?: number; max?: number; step?: number; suffix?: string; decimals?: number; integer?: boolean;
  title?: string;
  cls?: string;
}

export class PairBox {
  readonly el: HTMLDivElement;
  readonly a: NumberBox;
  readonly b: NumberBox;
  private link: HTMLButtonElement;
  constructor(private o: PairBoxOptions) {
    const box = (i: 0 | 1) => new NumberBox({
      label: o.labels[i], title: `${o.title ?? ''} ${o.labels[i]}`.trim(), get: o.get[i], min: o.min, max: o.max, step: o.step, suffix: o.suffix, decimals: o.decimals, integer: o.integer, prop: null,
      set: (v, f) => { if (o.linked()) o.set(v, v, f); else if (i === 0) o.set(v, o.get[1](), f); else o.set(o.get[0](), v, f); this.sync(); },
    });
    this.a = box(0); this.b = box(1);
    this.link = h('button', { class: 'icon-btn small pb-link', type: 'button' });
    this.link.onclick = () => {
      const v = !o.linked();
      o.setLinked(v);
      // Linking makes them equal (to the first).
      if (v) o.set(o.get[0](), o.get[0](), true);
      this.sync();
    };
    this.el = h('div', { class: `pairbox${o.cls ? ` ${o.cls}` : ''}` }, this.a.el, this.link, this.b.el);
    this.sync();
  }
  sync() {
    const on = this.o.linked();
    this.link.classList.toggle('active', on);
    this.link.title = on ? `${this.o.title ?? 'Values'} linked: one value for both — click to set them apart` : `${this.o.title ?? 'Values'} apart — click to link them`;
    this.link.replaceChildren(svgIcon(on ? ICONS.link : ICONS.unlink, 13));
    this.a.sync(); this.b.sync();
  }
}
