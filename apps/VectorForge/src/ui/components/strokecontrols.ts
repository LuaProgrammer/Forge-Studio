// The stroke's marker pickers and stroke order buttons, used by both the Stroke panel and Properties.
import type { Editor } from '../../core/editor';
import { CUSTOM_MARKERS, keepMarkerInDoc, markerName, markerParts, MARKERS, type MarkerKind } from '@forge/drawing/geometry/markers';
import { markerFromPath, removeMarker } from '../../core/markermake';
import { PAINT_ORDERS, type PaintOrder } from '@forge/drawing/model/paintorder';
import { askText } from '../dialogs';
import { h, svgIcon, toast } from '../dom';
import { ICONS, orderIcon } from '../icons';
import { activeStyle, setStyle } from '../widgets';

type Slot = 'markerStart' | 'markerMid' | 'markerEnd';
const SLOTS: [Slot, string][] = [['markerStart', 'Start'], ['markerMid', 'Middle nodes'], ['markerEnd', 'End']];

/** A marker drawn on a little line. */
function preview(slot: Slot, kind: MarkerKind | undefined): HTMLElement {
  const flip = slot === 'markerStart', mid = slot === 'markerMid';
  const x = mid ? 17 : flip ? 10 : 24;
  const shapes = kind ? markerParts(kind).map((p) => `<path d="${p.d}" fill="${p.color ?? 'currentColor'}" fill-opacity="${p.alpha ?? 1}" fill-rule="${p.evenOdd ? 'evenodd' : 'nonzero'}"/>`).join('') : '';
  const el = h('span', { class: 'mk-pv' });
  el.innerHTML = `<svg viewBox="0 0 34 18" width="34" height="18"><path d="M${flip ? x : 2} 9H${flip || mid ? 32 : x}" stroke="currentColor" stroke-width="2" opacity=".45"/><g transform="translate(${x} 9) scale(${flip ? -2.2 : 2.2} 2.2)">${shapes}</g></svg>`;
  return el;
}

let open: HTMLElement | null = null;
const close = () => { open?.remove(); open = null; };

function picker(ed: Editor, anchor: HTMLElement, slot: Slot, done: () => void) {
  close();
  const cur = activeStyle(ed)[slot];
  const put = (kind: MarkerKind | undefined) => { close(); keepMarkerInDoc(ed.store, kind); setStyle(ed, { [slot]: kind } as never, 'Marker'); done(); };
  const item = (kind: MarkerKind | undefined) => {
    const b = h('button', { class: `mk-it${kind === cur ? ' on' : ''}`, title: kind ? markerName(kind) : 'None' }, preview(slot, kind));
    b.onclick = () => put(kind);
    return b;
  };
  const custom = Object.keys(ed.store.doc.customMarkers ?? {}).map((id) => {
    const kind = `custom:${id}` as MarkerKind, m = CUSTOM_MARKERS.get(id)!;
    const own = h('button', { class: `icon-btn small${m.own ? ' active' : ''}`, title: m.own ? 'Keeps its own colors. Click to follow the stroke color' : 'Follows the stroke color. Click to keep its own colors' }, svgIcon(ICONS.swatches, 12));
    own.onclick = () => {
      m.own = !m.own;
      ed.store.doc.customMarkers = { ...ed.store.doc.customMarkers, [id]: m };
      ed.store.commit('Marker color'); ed.store.emit('change');
      picker(ed, anchor, slot, done);
    };
    const del = h('button', { class: 'icon-btn small', title: 'Delete this marker' }, svgIcon(ICONS.trash, 12));
    del.onclick = () => { if (removeMarker(ed.store, kind)) picker(ed, anchor, slot, done); else toast('That marker is in use. Remove it from those strokes first'); };
    return h('div', { class: 'mk-custom' }, item(kind), h('span', { class: 'mk-name' }, m.name), own, del);
  });
  const fromPath = h('button', { class: 'btn' }, 'Custom path…');
  fromPath.onclick = () => {
    close();
    askText('Marker from a path', 'SVG path (d)', '', (v) => {
      const kind = markerFromPath(ed.store, v);
      if (kind) put(kind); else toast('That isn’t SVG path data');
    });
  };
  const pop = h('div', { class: 'cm mk-pop' },
    h('div', { class: 'mk-grid' }, item(undefined), ...MARKERS.map((m) => item(m[0]))),
    custom.length ? h('div', { class: 'cm-head' }, 'Custom') : null, ...custom,
    fromPath,
    h('div', { class: 'hint' }, 'To use your own shape: select it, then Object › Objects to Marker. Its right side points along the line.'));
  document.body.append(pop);
  const r = anchor.getBoundingClientRect(), box = pop.getBoundingClientRect();
  pop.style.left = `${Math.max(6, Math.min(r.left, innerWidth - box.width - 6))}px`;
  pop.style.top = `${r.bottom + 2 + box.height > innerHeight ? Math.max(6, r.top - box.height - 2) : r.bottom + 2}px`;
  open = pop;
  const away = (e: PointerEvent) => {
    if (open !== pop) return document.removeEventListener('pointerdown', away, true);
    if (!pop.contains(e.target as Node)) { close(); document.removeEventListener('pointerdown', away, true); }
  };
  setTimeout(() => document.addEventListener('pointerdown', away, true));
}

/** Start, middle and end marker pickers. `done` redraws the panel. */
export function markerPickers(ed: Editor, done: () => void): HTMLElement {
  return h('div', { class: 'mk-row' }, ...SLOTS.map(([slot, title]) => {
    const b = h('button', { class: 'mk-btn', title: `${title} marker` }, preview(slot, activeStyle(ed)[slot]), svgIcon(ICONS.chevronDown, 9));
    b.onclick = () => picker(ed, b, slot, done);
    return b;
  }));
}

/** Inkscape's six stroke orders. */
export function orderButtons(ed: Editor, done: () => void): HTMLElement {
  const cur: PaintOrder = activeStyle(ed).paintOrder ?? 'normal';
  return h('div', { class: 'order-grid' }, ...PAINT_ORDERS.map(([value, parts, name]) => {
    const b = h('button', { class: `icon-btn${value === cur ? ' active' : ''}`, title: `${name} (bottom to top)` }, orderIcon(parts));
    b.onclick = () => { setStyle(ed, { paintOrder: value === 'normal' ? undefined : value }, 'Stroke order'); done(); };
    return b;
  }));
}
