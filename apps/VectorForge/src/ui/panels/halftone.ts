// Halftone panel (Extensions › Pixelate › Color Halftone…): Illustrator's / Photoshop's color halftone as a live
// effect, in its own panel like Inkscape's effect dialogs. Mono by default; only the color sets the dots (a
// half-transparent part keeps the whole effect).
//  • Live preview on (the default): every change shows on the selection at once (and is one undo step when done).
//  • Live preview off: the settings wait here; Apply puts them on the selection.
import type { Editor } from '../../core/editor';
import type { VNode } from '../../core/model/types';
import { HALFTONE_ANGLES, HALFTONE_DEFAULT, type Halftone, type HalftoneMode } from '../../core/paint/halftone';
import { h } from '../dom';
import { PREFS, setPrefs } from '../prefs';
import { activeStyle, Panel } from '../widgets';

type Draft = Halftone;
const CHANNELS: Record<HalftoneMode, string[]> = { cmyk: ['Cyan', 'Magenta', 'Yellow', 'Black'], rgb: ['Red', 'Green', 'Blue'], mono: ['Dots'] };

export class HalftonePanel extends Panel {
  /** The settings being edited (staged while live preview is off). */
  private draft: Draft | null = null;
  private forIds = '';
  constructor(ed: Editor) { super(ed, 'halftone'); this.rebuild(); }

  private live() { return PREFS.halftoneLive !== false; }
  private current(): (Halftone & { on: boolean }) | undefined { return activeStyle(this.ed).halftone; }

  /** Put halftone settings (or none) on every selected object. */
  private put(ht: (Halftone & { on: boolean }) | undefined, final: boolean) {
    const s = this.ed.store;
    for (const id of this.ids) { const n = s.get(id) as VNode; s.update(id, { style: { ...n.style, halftone: ht } }, true); }
    s.emit('change');
    if (final) s.commit(ht?.on ? 'Color halftone' : 'Remove halftone');
    this.ed.requestRender();
  }
  /** A setting changed: into the draft, and onto the selection when previewing live. */
  private change(p: Partial<Draft>, final: boolean, redraw = false) {
    this.draft = { ...this.draft!, ...p };
    if (this.live()) this.put({ ...this.draft, on: true }, final);
    if (redraw) this.schedule();
  }

  build() {
    const ids = this.ids;
    if (!ids.length) { this.el.append(this.hint('Select objects to turn them into halftone dots.')); this.draft = null; return; }
    const key = ids.join();
    const cur = this.current();
    if (key !== this.forIds || !this.draft) { this.forIds = key; this.draft = { ...HALFTONE_DEFAULT, ...(cur ?? {}) }; }
    const d = () => this.draft!;
    const on = !!cur?.on;
    const live = this.check('Live preview', () => this.live(), (v) => {
      setPrefs({ halftoneLive: v });
      if (v) this.put({ ...d(), on: true }, true);
      this.schedule();
    }, 'Show every change on the selection at once (off: change the settings, then Apply)');
    const names = CHANNELS[d().mode];
    this.el.append(
      h('div', { class: 'row ht-top' }, live, h('span', { class: 'ht-state' }, on ? 'On' : 'Off')),
      this.select('Inks', [['mono', 'Mono (black dots)'], ['cmyk', 'CMYK (print)'], ['rgb', 'RGB (light)']], () => d().mode, (v) => this.change({ mode: v, angles: HALFTONE_ANGLES[v] }, true, true)),
      this.select('Dot', [['round', 'Round'], ['square', 'Square'], ['line', 'Line']], () => d().shape ?? 'round', (v) => this.change({ shape: v }, true)),
      this.slider('Max. radius', () => d().radius, (v, f) => this.change({ radius: Math.max(1, v) }, f), 1, 64, 0.5, 'px'),
      this.check(d().mode === 'rgb' ? 'Paper (black under the dots)' : 'Paper (white under the dots)', () => d().paper !== false, (v) => this.change({ paper: v }, true), 'Off: only the dots, on transparency'),
      h('div', { class: 'plabel' }, 'Screen angles'),
      h('div', { class: 'ht-angles' }, ...names.map((nm, i) => this.num(nm, () => d().angles[i] ?? HALFTONE_ANGLES[d().mode][i], (v, f) => { const a = [...d().angles]; a[i] = ((v % 360) + 360) % 360; this.change({ angles: a }, f); }, { suffix: '°', title: `${nm} screen angle`, prop: null, min: -360, max: 360 }))),
      this.row(this.btn('Default angles', () => this.change({ angles: HALFTONE_ANGLES[d().mode] }, true, true))),
      this.row(
        !this.live() || !on ? this.btn(on ? 'Apply' : 'Apply halftone', () => { this.put({ ...d(), on: true }, true); this.schedule(); }, 'primary') : null,
        on ? this.btn('Remove', () => { this.put(undefined, true); this.schedule(); }) : null,
      ),
      this.hint('Only the color sets the dots: half-transparent parts keep the whole effect. The dots are clipped to the object’s shape.'),
    );
  }
}
