// Swatches panel, remade: the document's colors and gradients as two grids, pin markers for the swatch bar, and each
// swatch can be applied to the fill or the stroke (click = the active one, Shift+click = the other).
import { foldSection } from '../sortsections';
import { linkMatching, unlinkGlobal } from '../../core/globalcolors';
import { swatchDraggable } from '../swatchdrag';
import type { Editor } from '../../core/editor';
import type { Swatch } from '@forge/drawing/model/types';
import { paintPreview } from '@forge/drawing/renderer/paint';
import { contextMenu } from '../ctxmenu';
import { askText, askYesNo } from '../dialogs';
import { h, svgIcon, toast } from '../dom';
import { searchField } from '../fields';
import { ICONS } from '../icons';
import { canDelete, deleteSwatch, isGradient, isLockedPin, makeSwatch, markSwatch, MAX_PINS, NONE_ID, NONE_SWATCH, pinnedIds, resetPins, selectionPaints, setPin, swatchList } from '../swatch-lib';
import { fillStrokeWidget, getPaint, Panel, setPaint } from '../widgets';
import { applySwatch } from './color';
import { onPrefs } from '../prefs';

export class SwatchesPanel extends Panel {
  private query = '';
  constructor(ed: Editor) { super(ed, 'swatches'); this.rebuild(); onPrefs(() => this.schedule()); ed.store.on('selection', () => this.schedule()); }
  private save(list: Swatch[], label: string) { this.ed.store.doc.swatches = list; this.ed.store.emit('change'); this.commit(label); this.rebuild(); }

  /** Apply to the active property (Fill or Stroke), or to the other one when `other`. */
  private apply(sw: Swatch, which: 'fill' | 'stroke') {
    const ed = this.ed, was = ed.paintTarget;
    ed.paintTarget = which;
    if (sw.paint.type === 'none') setPaint(ed, sw.paint, which === 'fill' ? 'No fill' : 'No stroke'); else applySwatch(ed, sw.paint);
    ed.paintTarget = was;
    ed.store.emit('change');
  }

  private tile(sw: Swatch, pinned: boolean) {
    const none = sw.id === NONE_ID;
    const b = h('button', { class: `sw${none ? ' none' : ''}${pinned ? ' pinned' : ''}${sw.global ? ' global' : ''}`, title: `${sw.name}${sw.global ? ' (global color: objects using it follow its changes)' : ''}${pinned ? ' (pinned)' : ''}\nClick: active property · Shift+click: the other · right-click: more`, style: none ? {} : { background: paintPreview(sw.paint) } });
    if (pinned && !none) b.append(h('i', { class: 'sw-pin' }));
    markSwatch(b, sw, selectionPaints(this.ed));
    swatchDraggable(b, this.ed, () => sw.paint);
    b.onclick = (e) => { const t = this.ed.paintTarget; this.apply(sw, e.shiftKey ? (t === 'fill' ? 'stroke' : 'fill') : t); };
    b.oncontextmenu = (e) => {
      e.preventDefault();
      contextMenu(e.clientX, e.clientY, [
        { head: sw.name },
        { label: 'Apply to fill', icon: 'color', run: () => this.apply(sw, 'fill') },
        { label: 'Apply to stroke', icon: 'stroke', run: () => this.apply(sw, 'stroke') },
        null,
        pinned ? { label: isLockedPin(sw.id) ? 'Unpin (always pinned)' : 'Unpin from swatch bar', icon: 'pin' as const, disabled: isLockedPin(sw.id), run: () => { setPin(sw.id, false); } }
          : { label: 'Pin to swatch bar', icon: 'pin' as const, run: () => { if (!setPin(sw.id, true)) toast(`The bar holds ${MAX_PINS} pinned swatches — unpin one first.`, 'error'); } },
        ...(sw.paint.type === 'solid' && !none ? [sw.global
          ? { label: 'Make ordinary (objects keep the color)', icon: 'unlink' as const, run: () => { unlinkGlobal(this.ed.store, sw.id); this.save(this.list().map((x) => (x.id === sw.id ? { ...x, global: undefined } : x)), 'Make ordinary swatch'); } }
          : { label: 'Make global (objects in this color follow it)', icon: 'globalColors' as const, run: () => { this.ed.store.doc.swatches = this.list().map((x) => (x.id === sw.id ? { ...x, global: true } : x)); const n = linkMatching(this.ed.store, sw.id); this.save(this.ed.store.doc.swatches, 'Make global color'); toast(`${sw.name} is a global color${n ? `: ${n} ${n === 1 ? 'object' : 'objects'} in it now follow it` : ''}. Change it in Window › Global Colors.`); } }] : []),
        { label: 'Rename…', icon: 'edit' as const, disabled: none, run: () => askText('Rename swatch', 'Name', sw.name, (v) => this.save(this.list().map((x) => (x.id === sw.id ? { ...x, name: v } : x)), 'Rename swatch')) },
        { label: canDelete(sw.id) ? 'Delete' : 'Delete (built in)', icon: 'trash' as const, disabled: !canDelete(sw.id), run: () => askYesNo('Delete swatch', `Delete swatch “${sw.name}”?`, 'Delete', () => { deleteSwatch(this.ed, sw.id); this.rebuild(); }) },
      ]);
    };
    return b;
  }
  private list() { return swatchList(this.ed); }

  build() {
    const ed = this.ed, pins = new Set(pinnedIds());
    const q = this.query.trim().toLowerCase();
    const shown = this.list().filter((s) => !q || s.name.toLowerCase().includes(q));
    const colors = shown.filter((s) => !isGradient(s.paint)), grads = shown.filter((s) => isGradient(s.paint));
    const section = (title: string, items: Swatch[], lead: Swatch[] = []) => foldSection({ key: 'swatches', sk: title, title: `${title} (${items.length})`, sortable: false, cls: 'sw-section', body: [h('div', { class: 'swatch-grid' }, ...lead.map((s) => this.tile(s, true)), ...items.map((s) => this.tile(s, pins.has(s.id))))] });

    const search = searchField('Find a swatch', (v) => { this.query = v; this.rebuild(); const i = this.el.querySelector<HTMLInputElement>('.search-field'); i?.focus(); i?.setSelectionRange(v.length, v.length); });
    search.value = this.query;
    this.el.append(
      h('div', { class: 'row' }, fillStrokeWidget(ed, 'small'), h('span', { class: 'spacer' }),
        this.btn('+ New', () => { const p = getPaint(ed); if (p.type === 'none') { toast('Nothing to save: the active paint is None.', 'error'); return; } makeSwatch(ed, p); this.rebuild(); }, '', 'Save the active fill or stroke as a swatch (pinned to the bar when there is room)'),
        this.btn('Reset', () => askYesNo('Reset swatches', 'Restore the 50 colors, the 10 gradients and the default pins?', 'Reset', () => { delete ed.store.doc.swatches; resetPins(); ed.store.emit('change'); this.commit('Reset swatches'); this.rebuild(); }))),
      search,
      section('Colors', colors, q && !'none'.includes(q) ? [] : [NONE_SWATCH]),
      section('Gradients', grads),
      h('div', { class: 'sw-foot' }, svgIcon(ICONS.pin, 12), h('span', {}, `${pins.size} of ${MAX_PINS} pinned to the swatch bar (None is always first)`), h('span', { class: 'spacer' }), this.btn('Default pins', () => resetPins(), 'small', 'Pin Full White and Pure Black only')),
      this.hint('Click: apply to the active Fill/Stroke · Shift+click: the other one · Right-click: pin, rename, delete'));
  }
}
