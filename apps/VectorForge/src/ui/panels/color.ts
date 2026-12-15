import { linkedPaint } from '../../core/globalcolors';
import type { Editor } from '../../core/editor';
import type { Paint } from '@forge/drawing/model/types';
import { localBounds } from '@forge/drawing/geometry/compute';
import { h } from '../dom';
import { fillStrokeWidget, Panel, setPaint, styleTargets } from '../widgets';
import { syncBinding } from '../fields';
import { ColorSelector } from '../components/colorselector';
import { editorPaintHost } from '../components/painthost';
import { colorFormat, setColorFormat } from '../components/colorfmt';

export { rgbToHsb, hsbToRgb, rgbToHsl, hslToRgb, rgbToCmyk, cmykToRgb } from '../colormath';

/**
 * Color panel (F6): the color selector in place — Color, Gradient, Pattern or Image for the active Fill or Stroke
 * (the widget at the top picks which). The same component as the color pop-ups, so every part behaves the same.
 */
export class ColorPanel extends Panel {
  private selector: ColorSelector | null = null;
  private which: string | null = null;
  constructor(ed: Editor) {
    super(ed, 'color');
    // A CMYK document (New Document › Color Mode) shows colors in CMYK.
    let seen: string | undefined;
    const cm = () => { const d = ed.store.doc, key = `${d.name}|${d.colorMode}`; if (key === seen) return; seen = key; if (d.colorMode === 'cmyk' && colorFormat() !== 'cmyk') setColorFormat('cmyk'); };
    ed.store.on('load', cm); ed.store.onFrame('change', cm);
    ed.store.onFrame('change', () => { if (this.which !== `${ed.paintTarget}${ed.paintIndex}`) this.rebuild(); });
    this.rebuild();
  }
  /** Kept for older callers: edit a gradient stop (the selector shows the stop list). */
  editStop(i: number) { this.ed.gradStop = i; this.selector?.sync(); }
  build() {
    const ed = this.ed;
    this.selector?.destroy();
    this.which = `${ed.paintTarget}${ed.paintIndex}`;
    const host = editorPaintHost(ed, ed.paintTarget, ed.paintIndex);
    this.selector = new ColorSelector(host, { inline: true });
    this.el.append(this.row(fillStrokeWidget(ed, 'small', () => this.schedule()), h('span', { class: 'row-label' }, host.label)), this.selector.el);
    this.bindings.push(syncBinding(this.selector));
  }
}

// ───────────────────────── Swatches ─────────────────────────

export { DEFAULT_SWATCHES } from '../swatch-lib';

/** Gradient swatches are fitted to each object's bounds when applied. */
export function applySwatch(ed: Editor, paint: Paint) {
  // A global color's swatch gives a linked paint (it follows the global color from then on).
  const g = paint.type === 'solid' ? (ed.store.doc.swatches ?? []).find((w) => w.global && w.paint === paint) : undefined;
  if (g) { setPaint(ed, linkedPaint(g), `Apply ${g.name}`); return; }
  if (paint.type !== 'linear' && paint.type !== 'radial') { setPaint(ed, paint, 'Apply swatch'); return; }
  const targets = styleTargets(ed);
  const fit = (b: { x: number; y: number; w: number; h: number }): Paint => paint.type === 'linear'
    ? { ...paint, x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2 }
    : { ...paint, cx: b.x + b.w / 2, cy: b.y + b.h / 2, fx: b.x + b.w / 2, fy: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2 };
  if (!targets.length) { setPaint(ed, fit({ x: 0, y: 0, w: 100, h: 100 }), 'Apply swatch'); return; }
  for (const id of targets) ed.store.update(id, { style: { [ed.paintTarget]: fit(localBounds(ed.store, id) ?? { x: 0, y: 0, w: 100, h: 100 }) } }, true);
  ed.store.emit('change');
  ed.store.commit('Apply swatch');
}

// ───────────────────────── Gradient ─────────────────────────

/** Gradient panel: the color selector's gradient part in place (type, rotation, invert, presets, stops). */
export class GradientPanel extends Panel {
  selected = 0;
  onEditStop: (i: number) => void = () => {};
  private selector: ColorSelector | null = null;
  private which = '';
  constructor(ed: Editor) {
    super(ed, 'gradient'); this.rebuild();
    ed.store.onFrame('change', () => { if (this.which !== `${ed.paintTarget}${ed.paintIndex}`) this.rebuild(); });
  }
  build() {
    const ed = this.ed;
    this.selector?.destroy();
    this.which = `${ed.paintTarget}${ed.paintIndex}`;
    const host = editorPaintHost(ed, ed.paintTarget, ed.paintIndex), p = host.get();
    this.el.append(this.row(fillStrokeWidget(ed, 'small', () => this.schedule()), h('span', { class: 'row-label' }, host.label)));
    if (p.type !== 'linear' && p.type !== 'radial') {
      this.el.append(this.hint('No gradient yet.'), this.row(this.btn('Make a gradient', () => { this.selector = new ColorSelector(editorPaintHost(ed, ed.paintTarget, ed.paintIndex)); this.selector.switchTo('gradient'); this.selector.destroy(); this.schedule(); }, 'primary')),
        this.hint('Or drag across an object with the Gradient tool (G).'));
      return;
    }
    this.selector = new ColorSelector(editorPaintHost(ed, ed.paintTarget, ed.paintIndex), { inline: true, mode: 'gradient' });
    this.el.append(this.selector.el);
    this.bindings.push(syncBinding(this.selector));
  }
}
