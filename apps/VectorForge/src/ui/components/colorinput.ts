// ColorInput: the color box used everywhere a paint is shown — [swatch] [color in the chosen format] | [opacity %].
// The swatch opens the color selector pop-up (Color, Gradient, Pattern, Image); a solid color can also be typed
// straight into the box in any format. Gradients, patterns and images show their name.
import type { Paint } from '@forge/drawing/model/types';
import { paintOpacity, paintPreview } from '@forge/drawing/renderer/paint';
import { h } from '../dom';
import { onColorFormat, readColor, rememberColor } from './colorfmt';
import { NumberBox } from '@forge/controls/numbox';
import { openColorPopup } from './colorpopup';
import type { PaintHost, PaintMode } from './painthost';

export interface ColorInputOptions {
  host: PaintHost;
  /** Leave out the opacity box. */
  noOpacity?: boolean;
  cls?: string;
  /** Called when the pop-up opens (a gradient row selects its stop). */
  onOpen?: () => void;
  /** Open the pop-up in this mode. */
  mode?: PaintMode;
}

export function paintLabel(p: Paint): string {
  switch (p.type) {
    case 'none': return 'None';
    // The compact box shows the hex without “#” (it takes any format typed in); the full selector keeps the formats.
    case 'solid': return p.color.replace('#', '').toUpperCase();
    case 'linear': return 'Linear';
    case 'radial': return 'Radial';
    case 'pattern': return p.name || 'Pattern';
    case 'image': return p.name || 'Image';
    case 'mesh': return `Mesh ${p.rows + 1} × ${p.cols + 1}`;
  }
}

export class ColorInput {
  readonly el: HTMLDivElement;
  readonly host: PaintHost;
  private sw: HTMLButtonElement; private chip: HTMLElement;
  private text: HTMLInputElement;
  private op: NumberBox | null = null;
  private o: ColorInputOptions;
  private off: () => void;

  constructor(o: ColorInputOptions) {
    this.o = o;
    this.host = o.host;
    this.chip = h('i');
    this.sw = h('button', { class: 'ci-sw', title: `${o.host.label}: click for the color selector` }, this.chip);
    this.text = h('input', { type: 'text', class: 'ci-txt', spellcheck: 'false', title: `${o.host.label} — type a color (any format) or click the swatch` });
    if (!o.noOpacity) this.op = new NumberBox({ get: () => this.opacity(), set: (v, f) => this.setOpacity(v / 100, f), min: 0, max: 100, suffix: '%', decimals: 0, title: `${o.host.label} opacity`, prop: 'opacity', cls: 'ci-op', reset: 100 });
    this.el = h('div', { class: `ci${o.cls ? ` ${o.cls}` : ''}` }, this.sw, this.text, this.op ? h('span', { class: 'ci-sep' }) : null, this.op?.el ?? null);
    (this.el as HTMLElement & { __ci?: ColorInput }).__ci = this;
    this.sw.addEventListener('click', () => this.open());
    this.text.addEventListener('pointerdown', (e) => { if (this.text.readOnly) { e.preventDefault(); this.open(); } });
    this.text.addEventListener('focus', () => { if (!this.text.readOnly) requestAnimationFrame(() => this.text.select()); });
    this.text.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') this.text.blur(); if (e.key === 'Escape') { this.sync(true); this.text.blur(); } });
    this.text.addEventListener('change', () => {
      const c = readColor(this.text.value);
      const cur = this.host.get();
      if (c) { this.host.set({ type: 'solid', color: c.color, alpha: c.alpha ?? (cur.type === 'solid' ? cur.alpha : 1), ...(c.cmyk ? { cmyk: c.cmyk } : {}) }, true); rememberColor(c.color); }
      this.sync(true);
    });
    this.text.addEventListener('blur', () => this.sync(true));
    const offFmt = onColorFormat(() => this.sync(true)), offHost = o.host.local ? o.host.subscribe?.(() => this.sync()) : undefined;
    this.off = () => { offFmt(); offHost?.(); };
    this.sync();
  }
  destroy() { this.off(); }
  open() { this.o.onOpen?.(); openColorPopup(this.el, this.host, { mode: this.o.mode, from: this }); }
  private opacity() { const p = this.host.get(); return Math.round((p.type === 'solid' ? p.alpha : p.type === 'none' ? 1 : paintOpacity(p)) * 100); }
  private setOpacity(a: number, f: boolean) {
    const p = this.host.get();
    if (p.type === 'none') return;
    this.host.set(p.type === 'solid' ? { ...p, alpha: a } : { ...p, opacity: a } as Paint, f);
    this.sync();
  }
  /** Redraw from the paint (`force` also rewrites the text while it has focus). */
  sync(force = false) {
    const p = this.host.get();
    this.chip.style.background = p.type === 'none' ? '' : paintPreview(p.type === 'solid' ? { ...p, alpha: 1 } : p);
    this.chip.style.setProperty('--a', String(p.type === 'solid' ? p.alpha : 1));
    this.sw.classList.toggle('none', p.type === 'none');
    this.sw.classList.toggle('multi', p.type !== 'solid' && p.type !== 'none');
    this.text.readOnly = p.type !== 'solid' && p.type !== 'none';
    this.el.classList.toggle('multi', this.text.readOnly);
    if (force || document.activeElement !== this.text) { const t = paintLabel(p); if (this.text.value !== t) this.text.value = t; }
    if (this.op) { this.op.sync(); this.op.el.classList.toggle('disabled', p.type === 'none'); }
  }
}
