// The swatch bar at the bottom of the window. Left to right: None (always first, always pinned), the pinned swatches
// (up to ten, the same size as the rest), a divider, then every other swatch — colors, then gradients (the Swatches panel's + New saves new ones). Click applies to the fill, Shift+click to the stroke; any swatch works for either.
import { swatchDraggable } from './swatchdrag';
import type { Editor } from '../core/editor';
import type { Paint, Swatch } from '@forge/drawing/model/types';
import { paintPreview } from '@forge/drawing/renderer/paint';
import { applySwatch } from './panels/color';
import { contextMenu } from './ctxmenu';
import { h, toast } from './dom';
import { onPrefs, PREFS, setPrefs, SWATCH_DEFAULTS } from './prefs';
import { canDelete, deleteSwatch, isGradient, isLockedPin, markSwatch, MAX_PINS, NONE_SWATCH, pinnedIds, selectionPaints, setPin, swatchList } from './swatch-lib';
import { setPaint } from './widgets';

export class SwatchBar {
  readonly el = h('div', { class: 'swatchbar' });
  constructor(private ed: Editor) {
    this.size();
    ed.store.onFrame('change', () => { if (this.sig() !== this.last) this.render(); });
    ed.store.on('load', () => this.render());
    ed.store.on('selection', () => this.mark());
    ed.store.onFrame('change', () => this.mark());
    onPrefs(() => { this.size(); if (this.sig() !== this.last) this.render(); });
    this.render();
  }
  private last = '';
  /** The bar's size (drag its top edge): every swatch is `--sb` px square, pinned ones included. */
  /** Sizes: `--sb` swatch size, `--sb-pin` pinned size (Preferences: pinned %, default 125), `--sb-gap` padding between swatches. */
  private size() {
    const sb = Math.max(10, Math.min(48, PREFS.swatchSize ?? 24));
    this.el.style.setProperty('--sb', `${sb}px`);
    this.el.style.setProperty('--sb-pin', `${Math.round(sb * (PREFS.swatchPinScale ?? SWATCH_DEFAULTS.pinScale) / 100)}px`);
    this.el.style.setProperty('--sb-gap', `${PREFS.swatchGap ?? SWATCH_DEFAULTS.gap}px`);
  }
  private resizer() {
    const g = h('div', { class: 'sb-rz', title: 'Drag to make the swatches bigger or smaller' });
    g.onpointerdown = (e) => {
      g.setPointerCapture(e.pointerId);
      const y0 = e.clientY, s0 = PREFS.swatchSize ?? 24;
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
    const b: HTMLButtonElement = h('button', { class: `sb-sw${pinned ? ' pinned' : ''}${none ? ' none' : ''}${isGradient(sw.paint) ? ' grad' : ''}`, title: `${sw.name}\nClick: fill · Shift+click: stroke · drag onto an object (Shift: its stroke) · right-click: more`, style: none ? {} : { background: paintPreview(sw.paint) } });
    b.onclick = (e) => this.apply(sw.paint, e.shiftKey);
    swatchDraggable(b, this.ed, () => sw.paint);
    b.oncontextmenu = (e) => {
      e.preventDefault();
      // Swatches that always stay pinned (None, Full White, Pure Black) still list Unpin and Delete, greyed out, so it's
      // clear why they can't go.
      const locked = isLockedPin(sw.id);
      contextMenu(e.clientX, e.clientY, [
        { head: sw.name },
        { label: 'Apply to fill', icon: 'color', run: () => this.apply(sw.paint, false) },
        { label: 'Apply to stroke', icon: 'stroke', run: () => this.apply(sw.paint, true) },
        null,
        pinned ? { label: locked ? 'Unpin (always pinned)' : 'Unpin', icon: 'pin' as const, disabled: locked, run: () => this.pin(sw.id, false) } : { label: 'Pin to the left', icon: 'pin' as const, run: () => this.pin(sw.id, true) },
        { label: canDelete(sw.id) ? 'Remove swatch' : 'Remove swatch (built in)', icon: 'trash' as const, disabled: !canDelete(sw.id), run: () => { if (deleteSwatch(this.ed, sw.id)) { this.render(); toast(`Removed “${sw.name}” — Ctrl+Z brings it back`); } } },
      ]);
    };
    b.dataset.sw = sw.id;
    return b;
  }

  /** Mark the first selected object's fill and stroke among the swatches. */
  private mark() {
    const cur = selectionPaints(this.ed), byId = new Map([NONE_SWATCH, ...swatchList(this.ed)].map((s) => [s.id, s]));
    this.el.querySelectorAll<HTMLElement>('.sb-sw').forEach((el) => { const sw = byId.get(el.dataset.sw ?? ''); if (sw) markSwatch(el, sw, cur); });
  }

  render() {
    this.last = this.sig();
    const list = swatchList(this.ed), pins = pinnedIds().map((id) => list.find((s) => s.id === id)).filter((s): s is Swatch => !!s);
    const rest = list.filter((s) => !pins.includes(s));
    const colors = rest.filter((s) => !isGradient(s.paint)), grads = rest.filter((s) => isGradient(s.paint));
    const strip = h('div', { class: 'sb-strip' }, ...colors.map((s) => this.tile(s, false)), ...(colors.length && grads.length ? [h('i', { class: 'sb-sep thin' })] : []), ...grads.map((s) => this.tile(s, false)));
    // The wheel scrolls the strip sideways.
    strip.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
    this.el.replaceChildren(this.resizer(), h('div', { class: 'sb-pins' }, this.tile(NONE_SWATCH, true), ...pins.map((s) => this.tile(s, true))), h('i', { class: 'sb-sep' }), strip);
    this.mark();
  }
}
