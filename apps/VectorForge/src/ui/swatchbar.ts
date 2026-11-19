// The swatch bar at the bottom of the window. Left to right: None (always first, always pinned), the pinned swatches
// (up to ten, drawn bigger), a divider, then every other swatch — colors, then gradients — and a round + that saves the
// active paint as a new swatch. Click applies to the fill, Shift+click to the stroke; any swatch works for either.
import type { Editor } from '../core/editor';
import type { Paint, Swatch } from '../core/model/types';
import { paintPreview } from '../core/renderer/paint';
import { applySwatch } from './panels/color';
import { contextMenu } from './ctxmenu';
import { h, svgIcon, toast } from './dom';
import { ICONS } from './icons';
import { onPrefs, PREFS, setPrefs } from './prefs';
import { isGradient, makeSwatch, MAX_PINS, NONE_ID, NONE_SWATCH, pinnedIds, setPin, swatchList } from './swatch-lib';
import { getPaint, setPaint } from './widgets';

export class SwatchBar {
  readonly el = h('div', { class: 'swatchbar' });
  constructor(private ed: Editor) {
    this.size();
    ed.store.on('change', () => { if (this.sig() !== this.last) this.render(); });
    ed.store.on('load', () => this.render());
    onPrefs(() => { if (this.sig() !== this.last) this.render(); });
    this.render();
  }
  private last = '';
  /** The bar's size (drag its top edge): small swatches are `--sb` px, pinned ones twice that each way. */
  private size() { this.el.style.setProperty('--sb', `${Math.max(10, Math.min(48, PREFS.swatchSize ?? 16))}px`); }
  private resizer() {
    const g = h('div', { class: 'sb-rz', title: 'Drag to make the swatches bigger or smaller' });
    g.onpointerdown = (e) => {
      g.setPointerCapture(e.pointerId);
      const y0 = e.clientY, s0 = PREFS.swatchSize ?? 16;
      g.onpointermove = (ev) => { setPrefs({ swatchSize: Math.round(Math.max(10, Math.min(48, s0 + (y0 - ev.clientY) / 2))) }, true); this.size(); };
      g.onpointerup = () => { g.onpointermove = null; setPrefs({ swatchSize: PREFS.swatchSize }); };
    };
    return g;
  }
  private sig() { return JSON.stringify(swatchList(this.ed).map((s) => [s.id, s.paint])) + pinnedIds().join(); }

  private apply(p: Paint, stroke: boolean) {
    const ed = this.ed, was = ed.paintTarget;
    ed.paintTarget = stroke ? 'stroke' : 'fill';
    if (p.type === 'none') setPaint(ed, p, stroke ? 'No stroke' : 'No fill'); else applySwatch(ed, p);
    ed.paintTarget = was;
    ed.store.emit('change');
  }

  private pin(id: string, on: boolean) {
    if (!setPin(id, on)) toast(`The bar holds ${MAX_PINS} pinned swatches — unpin one first.`, 'error');
    this.render();
  }

  private tile(sw: Swatch, pinned: boolean) {
    const none = sw.paint.type === 'none';
    const b = h('button', { class: `sb-sw${pinned ? ' pinned' : ''}${none ? ' none' : ''}${isGradient(sw.paint) ? ' grad' : ''}`, title: `${sw.name}\nClick: fill · Shift+click: stroke · right-click: more`, style: none ? {} : { background: paintPreview(sw.paint) } }, none ? svgIcon(ICONS.noneSwatch) : null);
    b.onclick = (e) => this.apply(sw.paint, e.shiftKey);
    b.oncontextmenu = (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { head: sw.name },
        { label: 'Apply to fill', icon: 'color', run: () => this.apply(sw.paint, false) },
        { label: 'Apply to stroke', icon: 'stroke', run: () => this.apply(sw.paint, true) },
        ...(sw.id === NONE_ID ? [] : [null, pinned ? { label: 'Unpin', icon: 'pin' as const, run: () => this.pin(sw.id, false) } : { label: 'Pin to the left', icon: 'pin' as const, run: () => this.pin(sw.id, true) }]),
      ]);
    };
    return b;
  }

  /** The round + saves what the fill (or stroke, whichever is active) currently shows. */
  private plus() {
    const b = h('button', { class: 'sb-plus', title: 'Save the active fill or stroke as a swatch (and pin it)' }, svgIcon(ICONS.plus, 12));
    b.onclick = () => {
      const p = getPaint(this.ed);
      if (p.type === 'none') { toast('Nothing to save: the active paint is None.', 'error'); return; }
      const r = makeSwatch(this.ed, p);
      if (!r.pinned) toast(`Saved. The bar already holds ${MAX_PINS} pinned swatches, so it sits in the list.`);
      this.render();
    };
    return b;
  }

  render() {
    this.last = this.sig();
    const list = swatchList(this.ed), pins = pinnedIds().map((id) => list.find((s) => s.id === id)).filter((s): s is Swatch => !!s);
    const rest = list.filter((s) => !pins.includes(s));
    const colors = rest.filter((s) => !isGradient(s.paint)), grads = rest.filter((s) => isGradient(s.paint));
    const strip = h('div', { class: 'sb-strip' }, ...colors.map((s) => this.tile(s, false)), ...(colors.length && grads.length ? [h('i', { class: 'sb-sep thin' })] : []), ...grads.map((s) => this.tile(s, false)));
    // The wheel scrolls the strip sideways.
    strip.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    this.el.replaceChildren(this.resizer(), h('div', { class: 'sb-pins' }, this.tile(NONE_SWATCH, true), ...pins.map((s) => this.tile(s, true))), h('i', { class: 'sb-sep' }), strip, this.plus());
  }
}
