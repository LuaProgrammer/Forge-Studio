// ColorSelector: one component for every paint — Color, Gradient, Pattern or Image (the buttons along the top),
// plus None. It edits whatever "paint host" it is given (an object's fill or stroke, a gradient stop, a preset
// color…). Used in the color pop-up, and in place by the Color and Gradient panels.
import type { Paint } from '@forge/drawing/model/types';
import { presetPattern } from '@forge/drawing/paint/patterns';
import { h, svgIcon } from '../../dom';
import { ICONS, type IconName } from '../../icons';
import { modeOf, type PaintHost, type PaintMode } from '../painthost';
import { fitGradient, GradientBody } from './gradient';
import { ImageBody } from './image';
import { PatternBody } from './pattern';
import { SolidPicker, type ColorValue } from './solid';

const MODES: [PaintMode, IconName, string][] = [['color', 'paintSolid', 'Color'], ['gradient', 'gradient', 'Gradient'], ['pattern', 'pattern', 'Pattern'], ['image', 'image', 'Image']];

export interface ColorSelectorOptions { mode?: PaintMode; inline?: boolean }

export class ColorSelector {
  readonly el: HTMLDivElement;
  readonly host: PaintHost;
  mode: PaintMode;
  /** Called when the mode changes (the pop-up switches the canvas tool for gradients). */
  onMode: (m: PaintMode) => void = () => {};
  private tabs = new Map<PaintMode, HTMLButtonElement>();
  private noneBtn: HTMLButtonElement | null = null;
  private body: HTMLElement;
  private part: { el: HTMLElement; sync(): void; destroy?(): void } | null = null;
  /** The last paint of each kind, so switching back and forth keeps them. */
  private memory: Partial<Record<PaintMode, Paint>> = {};
  private lastColor: ColorValue = { color: '#808080', alpha: 1 };

  constructor(host: PaintHost, o: ColorSelectorOptions = {}) {
    this.host = host;
    const allowed = host.modes ?? MODES.map((m) => m[0]);
    const cur = host.get();
    this.mode = o.mode && allowed.includes(o.mode) ? o.mode : modeOf(cur) ?? allowed[0];
    if (cur.type === 'solid') this.lastColor = { color: cur.color, alpha: cur.alpha };
    const bar = h('div', { class: 'cs-modes' });
    // None first, right beside Color: the quickest way to clear a paint.
    if (host.allowNone !== false) {
      this.noneBtn = h('button', { class: 'cs-mode cs-none-btn', title: 'None (no paint)' }, svgIcon(ICONS.none, 15));
      this.noneBtn.onclick = () => { const p = this.host.get(); const m = modeOf(p); if (m) this.memory[m] = p; this.host.set({ type: 'none' }, true); this.sync(); };
      bar.append(this.noneBtn, h('span', { class: 'cs-sep' }));
    }
    if (allowed.length > 1) for (const [m, ic, title] of MODES) {
      if (!allowed.includes(m)) continue;
      const b = h('button', { class: 'cs-mode', title, 'data-mode': m }, svgIcon(ICONS[ic], 15));
      b.onclick = () => this.switchTo(m);
      this.tabs.set(m, b);
      bar.append(b);
    }
    this.body = h('div', { class: 'cs-body' });
    this.el = h('div', { class: `cs${o.inline ? ' inline' : ''}` }, bar, this.body);
    this.build();
  }

  /** Switch to a mode, turning the current paint into that kind (or bringing back the last one of that kind). */
  switchTo(m: PaintMode) {
    const p = this.host.get();
    const now = modeOf(p);
    if (now === m) { if (this.mode !== m) { this.mode = m; this.build(); this.onMode(m); } return; }
    if (now) this.memory[now] = p;
    if (p.type === 'solid') this.lastColor = { color: p.color, alpha: p.alpha };
    const base = p.type === 'solid' ? { color: p.color, alpha: p.alpha } : p.type === 'linear' || p.type === 'radial' ? { color: p.stops[0]?.color ?? '#808080', alpha: p.stops[0]?.alpha ?? 1 } : this.lastColor;
    const b = this.host.bounds?.() ?? { x: 0, y: 0, w: 100, h: 100 };
    let next: Paint | null = this.memory[m] ?? null;
    if (m === 'gradient' && next && (next.type === 'linear' || next.type === 'radial')) next = fitGradient(next.type, next.stops, b, next);
    if (!next) {
      if (m === 'color') next = { type: 'solid', color: base.color, alpha: base.alpha };
      else if (m === 'gradient') next = fitGradient('linear', [{ offset: 0, color: base.color, alpha: base.alpha }, { offset: 1, color: base.color, alpha: 0 }], b);
      else if (m === 'pattern') next = presetPattern('dots', base.color, 'none');
    }
    this.mode = m;
    if (next) this.host.set(next, true); // Image waits for a picture
    if (this.host.ed && m === 'gradient') this.host.ed.gradStop = 0;
    this.build();
    this.onMode(m);
  }

  private build() {
    this.part?.destroy?.();
    const host = this.host;
    if (this.mode === 'color') {
      const solid = (): ColorValue => { const p = host.get(); return p.type === 'solid' ? { color: p.color, alpha: p.alpha, cmyk: p.cmyk } : this.lastColor; };
      const picker = new SolidPicker({
        get: solid, ed: host.ed,
        set: (c, f) => { this.lastColor = c; host.set({ type: 'solid', color: c.color, alpha: c.alpha, ...(c.cmyk ? { cmyk: c.cmyk } : {}) }, f); this.syncTabs(); },
        onPaint: (p) => { host.set(p, true); const m = modeOf(p); if (m && m !== this.mode) { this.mode = m; this.build(); this.onMode(m); } },
      });
      this.part = picker;
    } else if (this.mode === 'gradient') this.part = new GradientBody(host);
    else if (this.mode === 'pattern') this.part = new PatternBody(host);
    else this.part = new ImageBody(host);
    this.body.replaceChildren(this.part.el);
    this.body.dataset.mode = this.mode;
    this.syncTabs();
  }
  private syncTabs() {
    const p = this.host.get();
    for (const [m, b] of this.tabs) b.classList.toggle('on', m === this.mode && p.type !== 'none');
    this.noneBtn?.classList.toggle('on', p.type === 'none');
    this.el.classList.toggle('is-none', p.type === 'none');
  }
  /** Follow a change made elsewhere (undo, the canvas, another box). */
  sync() {
    const m = modeOf(this.host.get());
    if (m && m !== this.mode) { this.mode = m; this.build(); this.onMode(m); return; }
    this.syncTabs();
    this.part?.sync();
  }
  destroy() { this.part?.destroy?.(); }
}
