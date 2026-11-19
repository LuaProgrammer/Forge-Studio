// The swatch bar at the bottom of the window (Inkscape's palette): click a color for the fill, Shift+click for the
// stroke, right-click for more. Up to four swatches can be pinned: they sit first and bigger. The colors are the
// document's swatches (Swatches section of Fill and Stroke).
import type { Editor } from '../core/editor';
import type { Paint, Swatch } from '../core/model/types';
import { paintPreview } from '../core/renderer/paint';
import { applySwatch, DEFAULT_SWATCHES } from './panels/color';
import { contextMenu } from './ctxmenu';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { PREFS, setPrefs } from './prefs';
import { setPaint } from './widgets';

const MAX_PINS = 4;

export class SwatchBar {
  readonly el = h('div', { class: 'swatchbar' });
  constructor(private ed: Editor) {
    this.size();
    const re = () => this.render();
    ed.store.on('change', () => { if (this.sig() !== this.last) re(); });
    ed.store.on('load', re);
    this.render();
  }
  private last = '';
  /** The bar's size (drag its top edge): small swatches are `--sb` px, pinned ones twice that each way (four times the area). */
  private size() { this.el.style.setProperty('--sb', `${Math.max(10, Math.min(48, PREFS.swatchSize ?? 16))}px`); }
  private resizer() {
    const g = h('div', { class: 'sb-rz', title: 'Drag to make the swatches bigger or smaller' });
    g.onpointerdown = (e) => {
      g.setPointerCapture(e.pointerId);
      const y0 = e.clientY, s0 = PREFS.swatchSize ?? 16;
      g.onpointermove = (ev) => { setPrefs({ swatchSize: Math.round(Math.max(10, Math.min(48, s0 + (y0 - ev.clientY) / 2))) }); this.size(); };
      g.onpointerup = () => { g.onpointermove = null; };
    };
    return g;
  }
  private list(): Swatch[] { return this.ed.store.doc.swatches ?? DEFAULT_SWATCHES; }
  private sig() { return JSON.stringify(this.list().map((s) => s.paint)) + (PREFS.swatchPins ?? []).join(); }

  private apply(p: Paint, stroke: boolean) {
    const ed = this.ed, was = ed.paintTarget;
    ed.paintTarget = stroke ? 'stroke' : 'fill';
    if (p.type === 'none') setPaint(ed, p, stroke ? 'No stroke' : 'No fill'); else applySwatch(ed, p);
    ed.paintTarget = was;
    ed.store.emit('change');
  }

  private pin(id: string, on: boolean) {
    // Any swatch can be pinned (None too); there is no limit.
    const pins = (PREFS.swatchPins ?? this.list().slice(0, MAX_PINS).map((s) => s.id)).filter((x) => x !== id);
    setPrefs({ swatchPins: on ? [...pins, id] : pins });
    this.render();
  }

  private tile(sw: Swatch, pinned: boolean) {
    const none = sw.paint.type === 'none';
    const b = h('button', { class: `sb-sw${pinned ? ' pinned' : ''}${none ? ' none' : ''}`, title: none ? `None\nClick: no fill · Shift+click: no stroke · right-click: more` : `${sw.name}\nClick: fill · Shift+click: stroke · right-click: more`, style: none ? {} : { background: paintPreview(sw.paint) } }, none ? svgIcon(ICONS.noneSwatch) : null);
    b.onclick = (e) => this.apply(sw.paint, e.shiftKey);
    b.oncontextmenu = (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { head: sw.name },
        { label: 'Set fill', icon: 'color', run: () => this.apply(sw.paint, false) },
        { label: 'Set stroke', icon: 'stroke', run: () => this.apply(sw.paint, true) }, null,
        pinned ? { label: 'Unpin', icon: 'pin', run: () => this.pin(sw.id, false) } : { label: 'Pin (bigger, first)', icon: 'pin', run: () => this.pin(sw.id, true) },
      ]);
    };
    return b;
  }

  render() {
    this.last = this.sig();
    // Until you pin your own, the first four swatches are the big ones.
    const list = this.list(), pins = (PREFS.swatchPins ?? list.slice(0, MAX_PINS).map((s) => s.id)).map((id) => list.find((s) => s.id === id)).filter((s): s is Swatch => !!s);
    // None is a swatch like the others (it can be pinned too); unpinned it sits first.
    const NONE = { id: 'none', name: 'None', paint: { type: 'none' } } as Swatch;
    const all = [NONE, ...list];
    pins.splice(0, pins.length, ...(PREFS.swatchPins ?? list.slice(0, MAX_PINS).map((s) => s.id)).map((id) => all.find((s) => s.id === id)).filter((s): s is Swatch => !!s));
    const none = pins.includes(NONE) ? null : this.tile(NONE, false);
    const strip = h('div', { class: 'sb-strip' }, ...list.filter((s) => !pins.includes(s)).map((s) => this.tile(s, false)));
    // The wheel scrolls the strip sideways.
    strip.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    this.el.replaceChildren(this.resizer(), ...(none ? [none] : []), ...(pins.length ? [h('div', { class: 'sb-pins' }, ...pins.map((s) => this.tile(s, true))), h('i', { class: 'sb-sep' })] : []), strip);
  }
}
