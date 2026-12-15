import { h, svgIcon } from '../dom';
import { ICONS, type IconName } from '../icons';
import { PREFS, setPrefs } from '../prefs';
import { applyOrder, sectionGrip } from '../sortsections';

export interface Section { id: string; title: string; icon: IconName; el: HTMLElement }

/**
 * Several panels in one, as foldable sections (Inkscape's Fill and Stroke style): each section remembers whether
 * it is open. `focus(id)` opens a section and scrolls to it (Window › Color… opens Fill and Stroke at Color).
 */
export class CombinedPanel {
  readonly el: HTMLDivElement;
  private heads = new Map<string, HTMLElement>();
  constructor(private key: string, sections: Section[]) {
    this.el = h('div', { class: 'combined' });
    const open = PREFS.folds?.[key] ?? Object.fromEntries(sections.map((s, i) => [s.id, i === 0]));
    for (const sec of sections) {
      const head = h('button', { class: `cmb-head${open[sec.id] !== false ? ' open' : ''}` }, svgIcon(ICONS.caret, 9), svgIcon(ICONS[sec.icon], 14), h('span', {}, sec.title));
      const body = h('div', { class: 'cmb-body', hidden: open[sec.id] === false }, sec.el);
      head.onclick = () => { const on = !!body.hidden; body.hidden = !on; head.classList.toggle('open', on); this.save(); };
      this.heads.set(sec.id, head);
      // A single section needs no fold header (Align and Distribute on its own).
      const box = sections.length === 1 ? h('div', { class: 'cmb-sec solo', 'data-sk': sec.id }, body) : h('div', { class: 'cmb-sec', 'data-sk': sec.id }, head, body);
      if (sections.length === 1) body.hidden = false;
      head.append(sectionGrip(box, `cmb:${key}`));
      this.el.append(box);
    }
    applyOrder(this.el, `cmb:${key}`);
  }
  private save() {
    const f = { ...(PREFS.folds ?? {}) };
    f[this.key] = Object.fromEntries([...this.heads].map(([id, hd]) => [id, hd.classList.contains('open')]));
    setPrefs({ folds: f });
  }
  has(id: string) { return this.heads.has(id); }
  focus(id: string) {
    const hd = this.heads.get(id);
    if (!hd) return;
    if (!hd.classList.contains('open')) hd.click();
    requestAnimationFrame(() => hd.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }
}
