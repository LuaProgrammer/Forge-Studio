// CMYK Checker (Extensions › Color › CMYK Checker…, like Acrobat's Output Preview): hover anything on the canvas and
// read the ink percentages it would print with — cyan, magenta, yellow, black and the total ink — through the
// press profile picked below (see core/color/cmyk.ts). It reads the page as drawn (blends, opacity, effects included,
// over the page color), the same pixel the Eyedropper would pick. A small readout can follow the pointer too.
import type { Editor } from '../../core/editor';
import type { EyedropperTool } from '../../core/tools/util-tools';
import { CMYK_PROFILES, hexToCmyk, loadCmykProfile, rgbToCmykNaive, type Cmyk, type CmykProfile, type CmykProfileId } from '../../core/color/cmyk';
import { h } from '../dom';
import { PREFS, setPrefs } from '../prefs';
import { Panel } from '../widgets';

const INKS: { key: keyof Cmyk; name: string; color: string }[] = [
  { key: 'c', name: 'Cyan', color: '#00a6e8' }, { key: 'm', name: 'Magenta', color: '#e6007e' },
  { key: 'y', name: 'Yellow', color: '#ffe600' }, { key: 'k', name: 'Black', color: '#1a1a1a' },
];

export class CmykPanel extends Panel {
  private profile: CmykProfile | null = null;
  private hex: string | null = null;
  private tip: HTMLElement | null = null;
  private pending: { world: { x: number; y: number }; clientX: number; clientY: number } | null = null;
  private sampling = false;
  private out: Record<string, HTMLElement> = {};

  constructor(ed: Editor) {
    super(ed, 'cmyk');
    this.load();
    ed.cursorWatchers.add((at) => {
      if (!this.el.isConnected || !this.el.offsetParent) { this.hideTip(); return; }
      if (!at) { this.hideTip(); return; }
      this.pending = at;
      if (this.sampling) return;
      this.sampling = true;
      requestAnimationFrame(() => { this.sampling = false; this.sample(); });
    });
    this.rebuild();
  }

  private pick(): CmykProfileId { const id = PREFS.cmykProfile ?? 'fogra39'; return CMYK_PROFILES.some((p) => p.id === id) ? id : 'fogra39'; }
  private info() { const id = this.pick(); return CMYK_PROFILES.find((p) => p.id === id)!; }
  /** The picked profile's table (a late answer for one no longer picked is dropped). */
  private load() {
    const id = this.pick();
    void loadCmykProfile(id).then((p) => { if (this.pick() === id) { this.profile = p; this.show(); } });
  }
  private decimals() { return PREFS.cmykDecimals ? 1 : 0; }
  private fmt(v: number) { const d = this.decimals(); return `${(Math.round(Math.max(0, v) * 10 ** d) / 10 ** d).toFixed(d)}%`; }

  private sample() {
    const at = this.pending; if (!at) return;
    const eye = this.ed.tools.get('eyedropper') as EyedropperTool | undefined;
    if (!eye) return;
    this.hex = eye.sample(at.world);
    this.show();
    this.moveTip(at.clientX, at.clientY);
  }

  private cmyk(): Cmyk | null {
    if (!this.hex) return null;
    if (!this.profile) { const v = parseInt(this.hex.slice(1), 16); return rgbToCmykNaive((v >> 16) & 255, (v >> 8) & 255, v & 255); }
    return hexToCmyk(this.profile, this.hex);
  }

  /** Put the current reading into the panel and the pointer readout. */
  private show() {
    const v = this.cmyk(), o = this.out;
    if (!o.swatch) return;
    o.swatch.style.background = this.hex ?? 'transparent';
    o.hex.textContent = this.hex ? this.hex.toUpperCase() : '—';
    const tac = v ? v.c + v.m + v.y + v.k : 0, limit = this.info().tac;
    for (const ink of INKS) {
      o[`v${ink.key}`].textContent = v ? this.fmt(v[ink.key]) : '—';
      o[`b${ink.key}`].style.width = `${v ? Math.min(100, Math.max(0, v[ink.key])) : 0}%`;
    }
    o.tac.textContent = v ? this.fmt(tac) : '—';
    const over = !!v && tac > limit + 0.5;
    o.tacRow.classList.toggle('over', over);
    o.tacRow.title = over ? `Above the ${limit}% total ink limit of this press condition: it may not dry or may set off.` : `Total area coverage (limit ${limit}%)`;
    const rich = !!v && v.k > 95 && v.c + v.m + v.y > 30;
    o.note.textContent = !v ? 'Hover the canvas to read the inks under the pointer.'
      : rich ? 'Rich black: black plus color inks under it.' : v.c + v.m + v.y < 1.5 && v.k > 0.5 ? 'Black ink only.' : '';
    if (this.tip) {
      this.tip.replaceChildren(h('i', { style: `background:${this.hex ?? 'transparent'}` }),
        ...(v ? INKS.map((ink) => h('span', {}, h('b', { style: `color:${ink.key === 'k' ? 'var(--text-hi)' : ink.color}` }, ink.key.toUpperCase()), ` ${this.fmt(v[ink.key])}`)) : []),
        ...(v ? [h('span', { class: over ? 'over' : '' }, h('b', {}, 'Σ'), ` ${this.fmt(tac)}`)] : []));
    }
  }

  private moveTip(x: number, y: number) {
    if (!PREFS.cmykTip) { this.hideTip(); return; }
    if (!this.tip) { this.tip = h('div', { class: 'cmyk-tip' }); document.body.append(this.tip); this.show(); }
    const r = this.tip.getBoundingClientRect();
    const left = x + 18 + r.width > innerWidth ? x - 14 - r.width : x + 18, top = y + 20 + r.height > innerHeight ? y - 14 - r.height : y + 20;
    this.tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    this.tip.hidden = false;
  }
  private hideTip() { if (this.tip) this.tip.hidden = true; }

  build() {
    const o = this.out = {} as Record<string, HTMLElement>;
    o.swatch = h('i', { class: 'cmyk-sw' });
    o.hex = h('span', { class: 'cmyk-hex' }, '—');
    o.tac = h('b', {}, '—');
    o.tacRow = h('div', { class: 'cmyk-row cmyk-tac' }, h('span', { class: 'cmyk-name' }, 'Total ink'), h('span', { class: 'cmyk-bar' }), o.tac);
    o.note = h('p', { class: 'hint cmyk-note' });
    const rows = INKS.map((ink) => {
      o[`v${ink.key}`] = h('b', {}, '—');
      o[`b${ink.key}`] = h('i', { style: `background:${ink.color}` });
      return h('div', { class: 'cmyk-row' }, h('span', { class: 'cmyk-name' }, h('i', { class: 'cmyk-dot', style: `background:${ink.color}` }), ink.name), h('span', { class: 'cmyk-bar' }, o[`b${ink.key}`]), o[`v${ink.key}`]);
    });
    this.el.append(
      h('div', { class: 'row cmyk-head' }, o.swatch, o.hex),
      ...rows, o.tacRow, o.note,
      this.select<CmykProfileId>('Profile', CMYK_PROFILES.map((p) => [p.id, p.name]), () => this.pick(), (v) => { setPrefs({ cmykProfile: v }); this.load(); this.rebuild(); }),
      this.hint(`${this.info().note}.${this.pick() === 'naive' ? ' Keep the artwork in RGB and print it as it is; a press profile would only dull it.' : ` Ink limit ${this.info().tac} %.`}`),
      this.check('Readout next to the pointer', () => !!PREFS.cmykTip, (v) => { setPrefs({ cmykTip: v }); if (!v) this.hideTip(); }, 'Show the four inks beside the pointer while it is over the canvas'),
      this.check('One decimal', () => !!PREFS.cmykDecimals, (v) => { setPrefs({ cmykDecimals: v }); this.show(); }),
      this.hint('Reads the page as it is drawn, over the page color, and converts it with relative colorimetric intent and black point compensation — Acrobat’s and Illustrator’s defaults.'),
    );
    this.show();
  }
}
